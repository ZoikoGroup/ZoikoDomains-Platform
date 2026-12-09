// Dump the Zoiko Domains Postgres database to backups/<timestamp>.sql.gz and keep the newest N.
// Usage: npm run db:backup            (local docker container "zoiko-domains-db")
//        DATABASE_URL=... npm run db:backup   (any reachable server, needs pg_dump on PATH)
// Schedule it daily (Task Scheduler / cron) and copy the backups/ folder off this machine.
//
// Backups hold customer data and password hashes, so:
// - files are created readable by the owner only (0600, folder 0700);
// - with BACKUP_ENCRYPTION_KEY set (32+ characters) they are encrypted (AES-256-GCM) and named
//   .sql.gz.enc. Decrypt with: node database/scripts/decrypt-backup.mjs <file>
//   Store the key separately from the backups: without it they cannot be restored.
import { spawn } from 'node:child_process';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { chmodSync, createWriteStream, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { createGzip } from 'node:zlib';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const KEEP = Number(process.env.BACKUP_KEEP ?? 14);
const rawKey = process.env.BACKUP_ENCRYPTION_KEY ?? '';
if (rawKey && rawKey.length < 32) {
  console.error('BACKUP_ENCRYPTION_KEY must be at least 32 characters');
  process.exit(1);
}
const dir = join(process.cwd(), 'backups');
mkdirSync(dir, { recursive: true, mode: 0o700 });
try { chmodSync(dir, 0o700); } catch { /* not supported on every filesystem */ }
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const file = join(dir, `zoiko-domains-${stamp}.sql.gz${rawKey ? '.enc' : ''}`);

/** Format: "ZKB1" | iv(12) | ciphertext | tag(16). */
function encryptor(key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', createHash('sha256').update(key).digest(), iv);
  let started = false;
  return new Transform({
    transform(chunk, _enc, cb) {
      if (!started) { started = true; this.push(Buffer.concat([Buffer.from('ZKB1'), iv])); }
      cb(null, cipher.update(chunk));
    },
    flush(cb) {
      if (!started) this.push(Buffer.concat([Buffer.from('ZKB1'), iv]));
      this.push(cipher.final());
      cb(null, cipher.getAuthTag());
    },
  });
}

const [cmd, args] = process.env.DATABASE_URL
  ? ['pg_dump', ['--no-owner', '--no-privileges', process.env.DATABASE_URL]]
  : ['docker', ['exec', process.env.DB_CONTAINER ?? 'zoiko-domains-db', 'sh', '-c', 'pg_dump --no-owner --no-privileges -U "$POSTGRES_USER" "$POSTGRES_DB"']];

const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'] });
const exited = new Promise((resolve) => child.on('close', resolve));
const stages = [child.stdout, createGzip(), ...(rawKey ? [encryptor(rawKey)] : []), createWriteStream(file, { mode: 0o600 })];
const written = pipeline(...stages).then(() => null, (err) => err);
const code = await exited;
const writeErr = await written;
if (code !== 0 || writeErr) {
  console.error(`backup failed (${writeErr ? writeErr.message : `pg_dump exit ${code}`})`);
  try { unlinkSync(file); } catch { /* ignore */ }
  process.exit(1);
}
const old = readdirSync(dir).filter((f) => /\.sql\.gz(\.enc)?$/.test(f)).sort().reverse().slice(KEEP);
for (const f of old) unlinkSync(join(dir, f));
console.log(`backup written: ${file}${rawKey ? ' (encrypted)' : ''} (kept newest ${KEEP})`);
if (!rawKey) console.warn('note: set BACKUP_ENCRYPTION_KEY to encrypt backups before copying them off this machine');
