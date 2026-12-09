import { envInt } from '@market/shared';
import { initVendors } from './app';

async function main(): Promise<void> {
  const app = await initVendors();
  const port = envInt('VENDORS_PORT', 4002);
  app.listen(port, '0.0.0.0', () => console.log(`[vendors] listening on http://localhost:${port}`));
}

main().catch((err) => {
  console.error('[vendors] failed to start', err);
  process.exit(1);
});
