import { envInt } from '@market/shared';
import { initAuth } from './app';

async function main(): Promise<void> {
  const app = await initAuth();
  const port = envInt('AUTH_PORT', 4001);
  app.listen(port, '0.0.0.0', () => console.log(`[auth] listening on http://localhost:${port}`));
}

main().catch((err) => {
  console.error('[auth] failed to start', err);
  process.exit(1);
});
