import express, { type Express, type Response } from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { env } from '@market/shared';

export interface RouteTarget {
  prefix: string;
  target: string;
}

export function defaultRoutes(): RouteTarget[] {
  return [
    { prefix: '/api/auth', target: env('AUTH_URL', `http://localhost:${env('AUTH_PORT', '4001')}`) },
    { prefix: '/api/vendors', target: env('VENDORS_URL', `http://localhost:${env('VENDORS_PORT', '4002')}`) },
    { prefix: '/api/catalog', target: env('CATALOG_URL', `http://localhost:${env('CATALOG_PORT', '4003')}`) },
    { prefix: '/api/orders', target: env('ORDERS_URL', `http://localhost:${env('ORDERS_PORT', '4004')}`) },
  ];
}

export function findWebDist(): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'web/dist'),
    path.resolve(process.cwd(), '../../web/dist'),
    path.resolve(__dirname, '../../../web/dist'),
  ];
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ?? null;
}

export function attachWeb(service: Express, webDist: string | null): void {
  if (!webDist) {
    service.get('/', (_req, res) => {
      res.status(200).json({
        service: 'marketplace gateway',
        hint: 'Web build not found. Run "npm run build:web", or use the Vite dev server on :5173.',
      });
    });
    return;
  }
  service.use(express.static(webDist, { index: 'index.html', maxAge: '1h' }));
  service.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
}

export function createGateway(routes: RouteTarget[] = defaultRoutes()): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors({ origin: env('CORS_ORIGIN', '*') }));

  app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'gateway' }));

  for (const route of routes) {
    app.use(
      route.prefix,
      createProxyMiddleware({
        target: route.target,
        changeOrigin: true,
        xfwd: true,
        on: {
          error: (err, _req, res) => {
            console.error(`[gateway] ${route.prefix} -> ${route.target}:`, err.message);
            const response = res as unknown as Response;
            if (typeof response.status === 'function' && !response.headersSent) {
              response.status(502).json({ error: `${route.prefix} is unavailable` });
            }
          },
        },
      }),
    );
  }

  app.get('/api/health', async (_req, res) => {
    const results = await Promise.all(
      routes.map(async (route) => {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 2500);
          const response = await fetch(`${route.target}/health`, { signal: controller.signal });
          clearTimeout(timer);
          return { service: route.prefix.replace('/api/', ''), ok: response.ok };
        } catch {
          return { service: route.prefix.replace('/api/', ''), ok: false };
        }
      }),
    );
    res.json({ gateway: 'ok', services: results });
  });

  attachWeb(app, findWebDist());
  return app;
}
