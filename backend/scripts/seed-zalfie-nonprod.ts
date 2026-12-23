// Writes the proposed Zalfie sample catalog into a NON-PRODUCTION database. Refuses to run in production.
import { config } from '../src/config.js';
import { pool } from '../src/db/pool.js';
import { seedZalfieNonProd } from '../src/zalfie/seed.js';
import { PostgresZalfieCatalogStore } from '../src/zalfie/store-postgres.js';

try {
  const result = await seedZalfieNonProd(new PostgresZalfieCatalogStore(pool), config.NODE_ENV);
  console.log(`Seeded ${result.plans} Zalfie plan rows (proposed values, non-production only).`);
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
