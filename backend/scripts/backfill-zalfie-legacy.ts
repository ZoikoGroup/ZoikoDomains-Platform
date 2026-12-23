// Marks every published website that has no Zalfie entitlement yet as legacy_free (keeps working, no end date).
// Safe to run more than once. Run it again just before charging rules are enforced.
import { pool } from '../src/db/pool.js';
import { PostgresZalfieEntitlementStore } from '../src/zalfie/entitlement-store-postgres.js';

try {
  const added = await new PostgresZalfieEntitlementStore(pool).backfillLegacyFree();
  console.log(`Marked ${added} published website(s) as legacy_free.`);
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
