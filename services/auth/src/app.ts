import express, { type Express, type Router } from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import {
  ApiError,
  asyncHandler,
  callService,
  createPool,
  env,
  errorHandler,
  migrate,
  notFound,
  requireAuth,
  signToken,
  waitForDatabase,
  type AuthUser,
  type Role,
} from '@market/shared';
import type { Pool } from 'pg';

const DDL = `
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'customer' CHECK (role IN ('customer','vendor','admin')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx ON users (lower(email));
`;

interface UserRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: Role;
  created_at: string;
}

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(160),
  password: z.string().min(8, 'Use at least 8 characters').max(100),
  role: z.enum(['customer', 'vendor']).default('customer'),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

function publicUser(row: UserRow): AuthUser & { createdAt: string } {
  return { id: row.id, name: row.name, email: row.email, role: row.role, createdAt: row.created_at };
}

export function buildAuthRouter(pool: Pool, vendorsUrl: string): Router {
  const router = express.Router();

  router.get('/health', (_req, res) => {
    res.json({ service: 'auth', status: 'ok' });
  });

  router.post(
    '/register',
    asyncHandler(async (req, res) => {
      const body = registerSchema.parse(req.body);
      const hash = await bcrypt.hash(body.password, 10);
      let row: UserRow;
      try {
        const result = await pool.query<UserRow>(
          `INSERT INTO users (name, email, password_hash, role)
           VALUES ($1, lower($2), $3, $4)
           RETURNING *`,
          [body.name, body.email, hash, body.role],
        );
        row = result.rows[0];
      } catch (err) {
        if ((err as { code?: string }).code === '23505') {
          throw new ApiError(409, 'An account with this email already exists');
        }
        throw err;
      }

      if (row.role === 'vendor') {
        // Create the pending shop in the vendors service. Registration must
        // still succeed if that call fails; the dashboard can retry.
        try {
          await callService(`${vendorsUrl}`, '/internal/ensure', {
            method: 'POST',
            body: { userId: row.id, name: row.name, email: row.email },
          });
        } catch (err) {
          console.warn('[auth] could not create vendor shop:', (err as Error).message);
        }
      }

      const user = publicUser(row);
      res.status(201).json({ token: signToken(user), user });
    }),
  );

  router.post(
    '/login',
    asyncHandler(async (req, res) => {
      const body = loginSchema.parse(req.body);
      const result = await pool.query<UserRow>('SELECT * FROM users WHERE lower(email) = lower($1)', [body.email]);
      const row = result.rows[0];
      if (!row || !(await bcrypt.compare(body.password, row.password_hash))) {
        throw new ApiError(401, 'Wrong email or password');
      }
      const user = publicUser(row);
      res.json({ token: signToken(user), user });
    }),
  );

  router.get(
    '/me',
    requireAuth(),
    asyncHandler(async (req, res) => {
      const result = await pool.query<UserRow>('SELECT * FROM users WHERE id = $1', [req.user!.id]);
      if (!result.rows[0]) throw new ApiError(404, 'User not found');
      res.json({ user: publicUser(result.rows[0]) });
    }),
  );

  router.patch(
    '/me',
    requireAuth(),
    asyncHandler(async (req, res) => {
      const { name } = z.object({ name: z.string().trim().min(2).max(80) }).parse(req.body);
      const result = await pool.query<UserRow>('UPDATE users SET name = $1 WHERE id = $2 RETURNING *', [
        name,
        req.user!.id,
      ]);
      if (!result.rows[0]) throw new ApiError(404, 'User not found');
      const user = publicUser(result.rows[0]);
      res.json({ user, token: signToken(user) });
    }),
  );

  router.get(
    '/users',
    requireAuth('admin'),
    asyncHandler(async (req, res) => {
      const q = String(req.query.q ?? '').trim();
      const limit = Math.min(100, Number(req.query.limit ?? 50) || 50);
      const result = await pool.query<UserRow>(
        `SELECT * FROM users
         WHERE ($1 = '' OR name ILIKE '%' || $1 || '%' OR email ILIKE '%' || $1 || '%')
         ORDER BY created_at DESC LIMIT $2`,
        [q, limit],
      );
      res.json({ users: result.rows.map(publicUser) });
    }),
  );

  router.patch(
    '/users/:id/role',
    requireAuth('admin'),
    asyncHandler(async (req, res) => {
      const { role } = z.object({ role: z.enum(['customer', 'vendor', 'admin']) }).parse(req.body);
      if (req.params.id === req.user!.id && role !== 'admin') {
        throw new ApiError(400, 'You cannot remove your own admin role');
      }
      const result = await pool.query<UserRow>('UPDATE users SET role = $1 WHERE id = $2 RETURNING *', [
        role,
        req.params.id,
      ]);
      if (!result.rows[0]) throw new ApiError(404, 'User not found');
      res.json({ user: publicUser(result.rows[0]) });
    }),
  );

  return router;
}

export const AUTH_DDL = DDL;

export async function seedAdmin(pool: Pool): Promise<void> {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) return;
  const existing = await pool.query('SELECT id FROM users WHERE lower(email) = lower($1)', [email]);
  if (existing.rowCount && existing.rowCount > 0) return;
  const hash = await bcrypt.hash(password, 10);
  await pool.query(
    `INSERT INTO users (name, email, password_hash, role) VALUES ('Marketplace Admin', lower($1), $2, 'admin')
     ON CONFLICT DO NOTHING`,
    [email, hash],
  );
  console.log(`[auth] seeded admin ${email}`);
}

let app: Express | null = null;

export async function initAuth(): Promise<Express> {
  if (app) return app;
  const pool = createPool('auth');
  await waitForDatabase(pool);
  await migrate(pool, 'auth', AUTH_DDL);
  await seedAdmin(pool);

  const service = express();
  service.use(cors({ origin: env('CORS_ORIGIN', '*') }));
  service.use(express.json({ limit: '1mb' }));
  service.use(
    buildAuthRouter(pool, env('VENDORS_URL', `http://localhost:${env('VENDORS_PORT', '4002')}`)),
  );
  service.use(notFound);
  service.use(errorHandler);
  app = service;
  return service;
}
