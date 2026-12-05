import { config as loadEnv } from 'dotenv';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnv({ path: path.resolve(__dirname, '../../.env') });
loadEnv();

const emailArg = process.argv[2]?.trim().toLowerCase();
if (!emailArg || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailArg)) {
  console.error('Usage: npm run promote-admin --workspace=@zoiko/database -- <email>');
  process.exit(1);
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_URL is required (set it in the root .env file).');
}

const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 });

async function main(): Promise<void> {
  try {
    const res = await pool.query<{
      user_id: string;
      email: string;
      role: string;
      two_factor_enabled: boolean;
    }>(
      `UPDATE users
       SET role = 'admin', updated_at = now()
       WHERE email = $1
       RETURNING user_id, email, role, two_factor_enabled`,
      [emailArg],
    );
    const row = res.rows[0];
    if (!row) {
      console.error(`No user found with email: ${emailArg}`);
      process.exitCode = 1;
      return;
    }
    console.log(`Promoted ${row.email} (${row.user_id}) to role=${row.role}`);
    if (!row.two_factor_enabled) {
      console.warn('Warning: two_factor_enabled is false. Enable 2FA on this account before accessing /admin.');
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
