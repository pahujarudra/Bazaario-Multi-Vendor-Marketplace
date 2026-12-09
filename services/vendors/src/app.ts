import express, { type Express, type Router } from 'express';
import cors from 'cors';
import { z } from 'zod';
import type { Pool } from 'pg';
import {
  ApiError,
  asyncHandler,
  callService,
  createPool,
  env,
  errorHandler,
  internalOnly,
  migrate,
  notFound,
  requireAuth,
  slugify,
  VENDOR_STATUSES,
  waitForDatabase,
  type VendorStatus,
} from '@market/shared';

const DDL = `
CREATE TABLE IF NOT EXISTS vendors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE,
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '',
  logo_url text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendors_status_idx ON vendors (status);
`;

interface VendorRow {
  id: string;
  user_id: string;
  name: string;
  slug: string;
  description: string;
  logo_url: string;
  status: VendorStatus;
  created_at: string;
  updated_at: string;
}

function publicVendor(row: VendorRow) {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    logoUrl: row.logo_url,
    status: row.status,
    createdAt: row.created_at,
  };
}

async function uniqueSlug(pool: Pool, name: string, ignoreId?: string): Promise<string> {
  const base = slugify(name);
  for (let i = 0; i < 50; i++) {
    const candidate = i === 0 ? base : `${base}-${i + 1}`;
    const existing = await pool.query('SELECT id FROM vendors WHERE slug = $1 AND ($2::uuid IS NULL OR id <> $2)', [
      candidate,
      ignoreId ?? null,
    ]);
    if (existing.rowCount === 0) return candidate;
  }
  return `${base}-${Date.now().toString(36)}`;
}

const shopSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(2000).optional().default(''),
  logoUrl: z.string().trim().max(500).optional().default(''),
});

export function buildVendorsRouter(pool: Pool, catalogUrl: string): Router {
  const router = express.Router();

  router.get('/health', (_req, res) => {
    res.json({ service: 'vendors', status: 'ok' });
  });

  // --- Public storefront ---------------------------------------------------
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const q = String(req.query.q ?? '').trim();
      const result = await pool.query<VendorRow>(
        `SELECT * FROM vendors WHERE status = 'approved'
         AND ($1 = '' OR name ILIKE '%' || $1 || '%' OR description ILIKE '%' || $1 || '%')
         ORDER BY created_at DESC LIMIT 60`,
        [q],
      );
      res.json({ vendors: result.rows.map(publicVendor) });
    }),
  );

  // --- A vendor's own shop -------------------------------------------------
  router.get(
    '/me',
    requireAuth('vendor', 'admin'),
    asyncHandler(async (req, res) => {
      const result = await pool.query<VendorRow>('SELECT * FROM vendors WHERE user_id = $1', [req.user!.id]);
      if (!result.rows[0]) throw new ApiError(404, 'No shop yet');
      res.json({ vendor: publicVendor(result.rows[0]) });
    }),
  );

  router.post(
    '/me',
    requireAuth('vendor'),
    asyncHandler(async (req, res) => {
      const body = shopSchema.partial().parse(req.body ?? {});
      const existing = await pool.query<VendorRow>('SELECT * FROM vendors WHERE user_id = $1', [req.user!.id]);
      if (existing.rows[0]) {
        res.json({ vendor: publicVendor(existing.rows[0]) });
        return;
      }
      const name = body.name ?? `${req.user!.name}'s Shop`;
      const slug = await uniqueSlug(pool, name);
      const result = await pool.query<VendorRow>(
        `INSERT INTO vendors (user_id, name, slug, description, logo_url)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [req.user!.id, name, slug, body.description ?? '', body.logoUrl ?? ''],
      );
      res.status(201).json({ vendor: publicVendor(result.rows[0]) });
    }),
  );

  router.patch(
    '/me',
    requireAuth('vendor'),
    asyncHandler(async (req, res) => {
      const body = shopSchema.partial().parse(req.body);
      const existing = await pool.query<VendorRow>('SELECT * FROM vendors WHERE user_id = $1', [req.user!.id]);
      if (!existing.rows[0]) throw new ApiError(404, 'No shop yet');
      const current = existing.rows[0];
      const slug = body.name ? await uniqueSlug(pool, body.name, current.id) : current.slug;
      const result = await pool.query<VendorRow>(
        `UPDATE vendors SET name = $1, description = $2, logo_url = $3, slug = $4, updated_at = now()
         WHERE id = $5 RETURNING *`,
        [
          body.name ?? current.name,
          body.description ?? current.description,
          body.logoUrl ?? current.logo_url,
          slug,
          current.id,
        ],
      );
      res.json({ vendor: publicVendor(result.rows[0]) });
    }),
  );

  // --- Admin ---------------------------------------------------------------
  router.get(
    '/admin/all',
    requireAuth('admin'),
    asyncHandler(async (req, res) => {
      const q = String(req.query.q ?? '').trim();
      const status = String(req.query.status ?? '').trim();
      const result = await pool.query<VendorRow>(
        `SELECT * FROM vendors
         WHERE ($1 = '' OR name ILIKE '%' || $1 || '%' OR description ILIKE '%' || $1 || '%')
           AND ($2 = '' OR status = $2)
         ORDER BY (status = 'pending') DESC, created_at DESC
         LIMIT 200`,
        [q, status],
      );
      const counts = await pool.query<{ status: string; count: string }>(
        'SELECT status, count(*)::text AS count FROM vendors GROUP BY status',
      );
      res.json({
        vendors: result.rows.map(publicVendor),
        counts: Object.fromEntries(counts.rows.map((r) => [r.status, Number(r.count)])),
      });
    }),
  );

  router.patch(
    '/admin/:id/status',
    requireAuth('admin'),
    asyncHandler(async (req, res) => {
      const { status } = z.object({ status: z.enum(VENDOR_STATUSES) }).parse(req.body);
      const result = await pool.query<VendorRow>(
        'UPDATE vendors SET status = $1, updated_at = now() WHERE id = $2 RETURNING *',
        [status, req.params.id],
      );
      if (!result.rows[0]) throw new ApiError(404, 'Vendor not found');

      if (status === 'suspended') {
        // Hide the shop's listings too. Best effort: approval still succeeds.
        try {
          await callService(catalogUrl, `/internal/vendor/${req.params.id}/archive`, { method: 'POST' });
        } catch (err) {
          console.warn('[vendors] could not archive products:', (err as Error).message);
        }
      }
      res.json({ vendor: publicVendor(result.rows[0]) });
    }),
  );

  // --- Service-to-service --------------------------------------------------
  router.post(
    '/internal/ensure',
    internalOnly,
    asyncHandler(async (req, res) => {
      const body = z
        .object({ userId: z.string().uuid(), name: z.string().min(1).max(80), email: z.string().email().optional() })
        .parse(req.body);
      const existing = await pool.query<VendorRow>('SELECT * FROM vendors WHERE user_id = $1', [body.userId]);
      if (existing.rows[0]) {
        res.json({ vendor: publicVendor(existing.rows[0]) });
        return;
      }
      const name = `${body.name}'s Shop`;
      const slug = await uniqueSlug(pool, name);
      const inserted = await pool.query<VendorRow>(
        `INSERT INTO vendors (user_id, name, slug, description)
         VALUES ($1, $2, $3, '')
         ON CONFLICT (user_id) DO UPDATE SET updated_at = now()
         RETURNING *`,
        [body.userId, name, slug],
      );
      res.status(201).json({ vendor: publicVendor(inserted.rows[0]) });
    }),
  );

  router.get(
    '/internal/by-user/:userId',
    internalOnly,
    asyncHandler(async (req, res) => {
      const result = await pool.query<VendorRow>('SELECT * FROM vendors WHERE user_id = $1', [req.params.userId]);
      if (!result.rows[0]) throw new ApiError(404, 'No shop for this user');
      res.json({ vendor: publicVendor(result.rows[0]) });
    }),
  );

  router.get(
    '/internal/bulk',
    internalOnly,
    asyncHandler(async (req, res) => {
      const ids = String(req.query.ids ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 100);
      if (ids.length === 0) {
        res.json({ vendors: [] });
        return;
      }
      const result = await pool.query<Pick<VendorRow, 'id' | 'name' | 'slug' | 'status'>>(
        'SELECT id, name, slug, status FROM vendors WHERE id = ANY($1::uuid[])',
        [ids],
      );
      res.json({ vendors: result.rows });
    }),
  );

  router.get(
    '/internal/:id',
    internalOnly,
    asyncHandler(async (req, res) => {
      const result = await pool.query<VendorRow>('SELECT * FROM vendors WHERE id = $1', [req.params.id]);
      if (!result.rows[0]) throw new ApiError(404, 'Vendor not found');
      res.json({ vendor: publicVendor(result.rows[0]) });
    }),
  );

  // Must stay after the static routes above.
  router.get(
    '/:slug',
    asyncHandler(async (req, res) => {
      const result = await pool.query<VendorRow>(
        'SELECT * FROM vendors WHERE slug = $1 AND status = $2',
        [req.params.slug, 'approved'],
      );
      if (!result.rows[0]) throw new ApiError(404, 'Shop not found');
      res.json({ vendor: publicVendor(result.rows[0]) });
    }),
  );

  return router;
}

export const VENDORS_DDL = DDL;

let app: Express | null = null;

export async function initVendors(): Promise<Express> {
  if (app) return app;
  const pool = createPool('vendors');
  await waitForDatabase(pool);
  await migrate(pool, 'vendors', VENDORS_DDL);

  const service = express();
  service.use(cors({ origin: env('CORS_ORIGIN', '*') }));
  service.use(express.json({ limit: '1mb' }));
  service.use(
    buildVendorsRouter(pool, env('CATALOG_URL', `http://localhost:${env('CATALOG_PORT', '4003')}`)),
  );
  service.use(notFound);
  service.use(errorHandler);
  app = service;
  return service;
}
