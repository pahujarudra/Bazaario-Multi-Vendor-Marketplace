import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { env, envInt, boolEnv, createSeedPool } from '@market/shared';
import { initAuth } from '@market/auth-service';
import { initVendors } from '@market/vendors-service';
import { initCatalog } from '@market/catalog-service';
import { initOrders } from '@market/orders-service';
import { seedDemoData } from './seedDemo';

function findWebDist(): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'web/dist'),
    path.resolve(process.cwd(), '../../web/dist'),
    path.resolve(__dirname, '../../../web/dist'),
  ];
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ?? null;
}

async function main(): Promise<void> {
  const port = envInt('PORT', 3000);

  // In this mode every service runs in one process, so point the internal
  // service URLs back at this server. A separately deployed service can still
  // override any of these with its own URL.
  const self = `http://127.0.0.1:${port}`;
  process.env.AUTH_URL = process.env.AUTH_URL?.includes('/api/auth') ? process.env.AUTH_URL : `${self}/api/auth`;
  process.env.VENDORS_URL = process.env.VENDORS_URL?.includes('/api/vendors') ? process.env.VENDORS_URL : `${self}/api/vendors`;
  process.env.CATALOG_URL = process.env.CATALOG_URL?.includes('/api/catalog') ? process.env.CATALOG_URL : `${self}/api/catalog`;
  process.env.ORDERS_URL = process.env.ORDERS_URL?.includes('/api/orders') ? process.env.ORDERS_URL : `${self}/api/orders`;

  // The four services start together for a single-container deployment. Each
  // still owns its schema, routes and database pool, so they can be split
  // back into separate processes without code changes.
  const [auth, vendors, catalog, orders] = await Promise.all([
    initAuth(),
    initVendors(),
    initCatalog(),
    initOrders(),
  ]);

  // A hosted demo gets its demo accounts and catalog on the first boot. The
  // seed is idempotent, so a restart does not duplicate anything.
  if (boolEnv('SEED_DEMO_DATA')) {
    console.log('[standalone] seeding demo data (SEED_DEMO_DATA=true)');
    const pool = createSeedPool();
    try {
      await seedDemoData(pool);
      console.log('[standalone] demo data ready');
    } finally {
      await pool.end();
    }
  }

  const app = express();
  app.disable('x-powered-by');
  app.use(cors({ origin: env('CORS_ORIGIN', '*') }));

  app.get('/health', (_req, res) => res.json({ status: 'ok', mode: 'standalone' }));
  app.get('/api/health', (_req, res) =>
    res.json({ gateway: 'ok', mode: 'standalone', services: ['auth', 'vendors', 'catalog', 'orders'] }),
  );
  app.use('/api/auth', auth);
  app.use('/api/vendors', vendors);
  app.use('/api/catalog', catalog);
  app.use('/api/orders', orders);

  const webDist = findWebDist();
  if (webDist) {
    app.use(express.static(webDist, { index: 'index.html', maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
  } else {
    app.get('/', (_req, res) => {
      res.json({ status: 'ok', hint: 'Run "npm run build:web" to serve the marketplace UI from here.' });
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`[standalone] marketplace on http://localhost:${port}`);
    console.log(`[standalone] web UI: ${webDist ?? 'not built (API only)'}`);
  });
}

main().catch((err) => {
  console.error('[standalone] failed to start', err);
  process.exit(1);
});
