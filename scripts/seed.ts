/**
 * Demo data for the marketplace. Run it after Postgres is up:
 *   npm run seed
 * It is safe to run again: accounts, shops and products are upserted.
 */
import 'dotenv/config';
import { createSeedPool } from '@market/shared';
import { seedDemoData, seedCredentialsLine } from '../apps/standalone/src/seedDemo';

const pool = createSeedPool();

seedDemoData(pool)
  .then(async () => {
    console.log(seedCredentialsLine());
    await pool.end();
  })
  .catch(async (err) => {
    console.error('Seed failed:', err);
    await pool.end();
    process.exit(1);
  });
