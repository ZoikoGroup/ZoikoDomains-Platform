import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * Encrypts small secrets at rest (e.g. TOTP seeds) with AES-256-GCM.
 * Key: DATA_ENCRYPTION_KEY (any string of 32+ characters; hashed to 256 bits).
 * Stored form: "enc:v1:<base64 iv|tag|ciphertext>". Values without the prefix are legacy
 * plaintext and are still readable, so turning encryption on never locks anyone out.
 */
const PREFIX = 'enc:v1:';

function key(): Buffer | null {
  const raw = process.env.DATA_ENCRYPTION_KEY;
  return raw && raw.length >= 32 ? createHash('sha256').update(raw).digest() : null;
}

export function isSealed(value: string): boolean {
  return value.startsWith(PREFIX);
}

export function sealSecret(plain: string | null): string | null {
  if (plain === null || isSealed(plain)) return plain;
  const k = key();
  if (!k) return plain; // local development without a key: unchanged behaviour
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64');
}

export function openSecret(stored: string | null): string | null {
  if (stored === null || !isSealed(stored)) return stored;
  const k = key();
  if (!k) throw new Error('DATA_ENCRYPTION_KEY is required to read encrypted secrets');
  const buf = Buffer.from(stored.slice(PREFIX.length), 'base64');
  const decipher = createDecipheriv('aes-256-gcm', k, buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
}
