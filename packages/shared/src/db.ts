import { Pool, type PoolConfig } from 'pg';
import { env, envInt, boolEnv } from './config';

/**
 * Connection settings shared by the service pools and by tooling such as the
 * seed script. Managed Postgres often needs TLS, which is off by default here
 * because a local or Docker Postgres usually has no certificate.
 */
export function poolConfig(): PoolConfig {
  return {
    connectionString: env('DATABASE_URL', 'postgres://postgres:postgres@localhost:5432/marketplace'),
    max: envInt('DB_POOL_MAX', 10),
    ssl: boolEnv('DATABASE_SSL') ? { rejectUnauthorized: false } : undefined,
  };
}

/** A pool without a schema search_path, for scripts that touch every schema. */
export function createSeedPool(): Pool {
  const pool = new Pool(poolConfig());
  pool.on('error', (err) => console.error('[seed] idle client error', err.message));
  return pool;
}

/**
 * Each service gets its own Postgres schema. The schema acts as the service's
 * private database boundary even when a single Postgres instance is used.
 */
export function createPool(schema: string): Pool {
  const pool = new Pool({
    ...poolConfig(),
    application_name: `marketplace-${schema}`,
    options: `-c search_path=${schema},public`,
  });
  pool.on('error', (err) => {
    console.error(`[${schema}] idle client error`, err.message);
  });
  return pool;
}

export async function migrate(pool: Pool, schema: string, ddl: string): Promise<void> {
  await pool.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
  await pool.query(ddl);
}

export async function waitForDatabase(pool: Pool, attempts = 20): Promise<void> {
  for (let i = 1; i <= attempts; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      if (i === attempts) throw err;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}
