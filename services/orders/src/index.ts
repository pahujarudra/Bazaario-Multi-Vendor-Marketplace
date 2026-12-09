import { envInt } from '@market/shared';
import { initOrders } from './app';

async function main(): Promise<void> {
  const app = await initOrders();
  const port = envInt('ORDERS_PORT', 4004);
  app.listen(port, '0.0.0.0', () => console.log(`[orders] listening on http://localhost:${port}`));
}

main().catch((err) => {
  console.error('[orders] failed to start', err);
  process.exit(1);
});
