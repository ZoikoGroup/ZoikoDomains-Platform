// Decrypt a backup made with BACKUP_ENCRYPTION_KEY: writes <file without .enc> (a .sql.gz).
// Usage: BACKUP_ENCRYPTION_KEY=... node database/scripts/decrypt-backup.mjs backups/<file>.sql.gz.enc
import { createDecipheriv, createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const [file] = process.argv.slice(2);
const key = process.env.BACKUP_ENCRYPTION_KEY ?? '';
if (!file || !file.endsWith('.enc') || key.length < 32) {
  console.error('Usage: BACKUP_ENCRYPTION_KEY=<key> node database/scripts/decrypt-backup.mjs <backup>.sql.gz.enc');
  process.exit(1);
}
const buf = readFileSync(file);
if (buf.subarray(0, 4).toString() !== 'ZKB1') {
  console.error('Not a Zoiko encrypted backup');
  process.exit(1);
}
const decipher = createDecipheriv('aes-256-gcm', createHash('sha256').update(key).digest(), buf.subarray(4, 16));
decipher.setAuthTag(buf.subarray(buf.length - 16));
try {
  const plain = Buffer.concat([decipher.update(buf.subarray(16, buf.length - 16)), decipher.final()]);
  const out = file.slice(0, -4);
  writeFileSync(out, plain, { mode: 0o600 });
  console.log(`decrypted: ${out}`);
} catch {
  console.error('Decryption failed: wrong key or damaged file');
  process.exit(1);
}
