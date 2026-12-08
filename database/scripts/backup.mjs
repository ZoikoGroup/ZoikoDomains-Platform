// Dump the Zoiko Domains Postgres database to backups/<timestamp>.sql.gz and keep the newest N.
// Usage: npm run db:backup            (local docker container "zoiko-domains-db")
//        DATABASE_URL=... npm run db:backup   (any reachable server, needs pg_dump on PATH)
// Schedule it daily (Task Scheduler / cron) and copy the backups/ folder off this machine.
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { createGzip } from 'node:zlib';
import { join } from 'node:path';

const KEEP = Number(process.env.BACKUP_KEEP ?? 14);
const dir = join(process.cwd(), 'backups');
mkdirSync(dir, { recursive: true });
const file = join(dir, `zoiko-domains-${new Date().toISOString().replace(/[:.]/g, '-')}.sql.gz`);

const [cmd, args] = process.env.DATABASE_URL
  ? ['pg_dump', ['--no-owner', '--no-privileges', process.env.DATABASE_URL]]
  : ['docker', ['exec', process.env.DB_CONTAINER ?? 'zoiko-domains-db', 'sh', '-c', 'pg_dump --no-owner --no-privileges -U "$POSTGRES_USER" "$POSTGRES_DB"']];

const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'] });
const out = createWriteStream(file);
child.stdout.pipe(createGzip()).pipe(out);

const exited = new Promise((resolve) => child.on('close', resolve));
const written = new Promise((resolve) => out.on('close', resolve));
const code = await exited;
await written;
if (code !== 0) {
  console.error(`backup failed (pg_dump exit ${code})`);
  try { unlinkSync(file); } catch { /* ignore */ }
  process.exit(1);
}
const old = readdirSync(dir).filter((f) => f.endsWith('.sql.gz')).sort().reverse().slice(KEEP);
for (const f of old) unlinkSync(join(dir, f));
console.log(`backup written: ${file} (kept newest ${KEEP})`);
