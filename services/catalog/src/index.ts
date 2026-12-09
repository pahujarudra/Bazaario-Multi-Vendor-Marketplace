import { envInt } from '@market/shared';
import { initCatalog } from './app';

async function main(): Promise<void> {
  const app = await initCatalog();
  const port = envInt('CATALOG_PORT', 4003);
  app.listen(port, '0.0.0.0', () => console.log(`[catalog] listening on http://localhost:${port}`));
}

main().catch((err) => {
  console.error('[catalog] failed to start', err);
  process.exit(1);
});
