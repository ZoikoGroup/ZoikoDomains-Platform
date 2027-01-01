import { config as loadEnv } from 'dotenv';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnv({ path: path.resolve(__dirname, '../../.env') });
loadEnv();

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_URL is required (set it in the root .env file).');
}

const pool = new pg.Pool({ connectionString: databaseUrl, max: 5 });
const dir = path.resolve(__dirname, '../migrations');

/**
 * Migrations that were renamed to give every file a unique numeric prefix.
 * Databases that applied the old filename are updated in place so the file is
 * not applied a second time. Order of execution did not change.
 */
const RENAMED: Record<string, string> = {
  '009_totp_2fa.sql': '010_totp_2fa.sql',
  '010_session_location.sql': '011_session_location.sql',
  '010_user_profile_fields.sql': '012_user_profile_fields.sql',
  '011_account_security_info.sql': '013_account_security_info.sql',
  '012_step_up_verification.sql': '014_step_up_verification.sql',
  // Renumbered after main added 060_mailbox_cancel_at_renewal and 064-066.
  '061_normalize_postcodes.sql': '064_normalize_postcodes.sql',
  '060_admin_customer_notes.sql': '062_admin_customer_notes.sql',
  '061_admin_customer_notes.sql': '062_admin_customer_notes.sql',
  '061_user_suspension.sql': '063_user_suspension.sql',
  '062_user_suspension.sql': '063_user_suspension.sql',
  '062_admin_roles.sql': '067_admin_roles.sql',
  '063_admin_roles.sql': '067_admin_roles.sql',
  '064_admin_roles.sql': '067_admin_roles.sql',
  '065_billing_controls.sql': '068_billing_controls.sql',
  '066_fraud_queue.sql': '069_fraud_queue.sql',
  '067_job_runs.sql': '070_job_runs.sql',
  '068_registrar_diagnostics.sql': '071_registrar_diagnostics.sql',
  '069_icann_compliance_holds.sql': '072_icann_compliance_holds.sql',
  // Renumbered: main added its own 089_website_ai_images.sql, clashing with the mail column.
  '089_mailbox_zoikomail_id.sql': '093_mailbox_zoikomail_id.sql',
};

/** Fail fast if two migration files share a numeric prefix (ambiguous ordering). */
function assertUniquePrefixes(files: string[]): void {
  const seen = new Map<string, string>();
  for (const f of files) {
    const prefix = f.split('_')[0] ?? f;
    const other = seen.get(prefix);
    if (other) throw new Error(`Duplicate migration prefix ${prefix}: ${other} and ${f}`);
    seen.set(prefix, f);
  }
}

/** Apply pending SQL migrations in filename order, each in its own transaction. */
async function migrate(): Promise<void> {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  {
    // Rewrite old names newest-first so a new name is never claimed twice.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const [oldName, newName] of Object.entries(RENAMED).reverse()) {
        await client.query(
          `UPDATE schema_migrations SET version = $2
             WHERE version = $1 AND NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = $2)`,
          [oldName, newName],
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
  const applied = new Set(
    (await pool.query<{ version: string }>('SELECT version FROM schema_migrations')).rows.map((r) => r.version),
  );
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  assertUniquePrefixes(files);

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = await readFile(path.join(dir, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
      await client.query('COMMIT');
      console.log(`applied ${file}`);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
  console.log('migrations up to date');
}

migrate()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
