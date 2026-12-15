import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import QRCode from 'qrcode';
import type { MailStore } from '../mail/store.js';
import { openSecret, sealSecret } from '../services/secret-box.js';
import { buildOtpAuthUri, generateTotpCode, generateTotpSecret } from '../services/totp.js';

/**
 * Optional two-factor for direct webmail sign-in (authenticator app + backup codes).
 * One-click "Open webmail" from Zoiko Domains does not ask for it: that path already needs the
 * Zoiko account sign-in. Mail apps (IMAP/SMTP) are not covered: they talk to the provider directly.
 */

const STEP_MS = 30_000;
const BACKUP_CODES = 10;

const hashCode = (code: string) => createHash('sha256').update(normalizeBackup(code)).digest('hex');
const normalizeBackup = (code: string) => code.trim().toLowerCase().replace(/[^a-z0-9]/g, '');

function newBackupCodes(): { codes: string[]; hashes: string[] } {
  const codes = Array.from({ length: BACKUP_CODES }, () => {
    const hex = randomBytes(4).toString('hex');
    return `${hex.slice(0, 4)}-${hex.slice(4)}`;
  });
  return { codes, hashes: codes.map(hashCode) };
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The 30-second step a 6-digit code matches (clock drift of one step allowed), or null. */
function matchingStep(secret: string, code: string, nowMs: number): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(nowMs / STEP_MS);
  for (const step of [current, current - 1, current + 1]) {
    if (sameText(generateTotpCode(secret, step * STEP_MS), code)) return step;
  }
  return null;
}

export class WebmailTwoFactor {
  constructor(
    private readonly store: MailStore,
    private readonly now: () => number = Date.now,
  ) {}

  async status(address: string): Promise<{ enabled: boolean; backupCodesLeft: number }> {
    const rec = await this.store.getMailboxTwoFactor(address);
    return { enabled: Boolean(rec), backupCodesLeft: rec?.backupCodeHashes.length ?? 0 };
  }

  async isEnabled(address: string): Promise<boolean> {
    return Boolean(await this.store.getMailboxTwoFactor(address));
  }

  /** A fresh secret to scan; nothing is saved until a code from it is entered (enable). */
  async setup(address: string): Promise<{ secret: string; otpauthUrl: string; qrDataUrl: string }> {
    const secret = generateTotpSecret();
    const otpauthUrl = buildOtpAuthUri({ issuer: 'Zoiko Mail', email: address, secret });
    const qrDataUrl = await QRCode.toDataURL(otpauthUrl, { width: 220, margin: 2 });
    return { secret, otpauthUrl, qrDataUrl };
  }

  /** Turns it on when the code matches the scanned secret. Returns the backup codes (shown once). */
  async enable(address: string, secret: string, code: string): Promise<string[] | null> {
    const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
    if (clean.length < 16) return null;
    const step = matchingStep(clean, code.trim(), this.now());
    if (step === null) return null;
    const { codes, hashes } = newBackupCodes();
    await this.store.saveMailboxTwoFactor({
      address,
      secret: sealSecret(clean)!,
      backupCodeHashes: hashes,
      lastStep: step,
      enabledAt: new Date(this.now()).toISOString(),
    });
    return codes;
  }

  /**
   * Checks an authenticator code (each code works once) or a backup code (used up).
   * True when two-factor is off, so callers can use it unconditionally.
   */
  async verify(address: string, code: string): Promise<boolean> {
    const rec = await this.store.getMailboxTwoFactor(address);
    if (!rec) return true;
    const input = code.trim();
    if (/^\d{6}$/.test(input)) {
      const secret = openSecret(rec.secret);
      const step = secret ? matchingStep(secret, input, this.now()) : null;
      if (step === null || step <= rec.lastStep) return false;
      await this.store.saveMailboxTwoFactor({ ...rec, lastStep: step });
      return true;
    }
    const hash = hashCode(input);
    if (!normalizeBackup(input) || !rec.backupCodeHashes.some((h) => sameText(h, hash))) return false;
    await this.store.saveMailboxTwoFactor({ ...rec, backupCodeHashes: rec.backupCodeHashes.filter((h) => h !== hash) });
    return true;
  }

  async regenerateBackupCodes(address: string): Promise<string[] | null> {
    const rec = await this.store.getMailboxTwoFactor(address);
    if (!rec) return null;
    const { codes, hashes } = newBackupCodes();
    await this.store.saveMailboxTwoFactor({ ...rec, backupCodeHashes: hashes });
    return codes;
  }

  async disable(address: string): Promise<void> {
    await this.store.deleteMailboxTwoFactor(address);
  }
}

interface Pending {
  address: string;
  displayName: string;
  iv: Buffer;
  tag: Buffer;
  secret: Buffer;
  expiresAt: number;
  attempts: number;
}

/**
 * Between "password correct" and "code correct": the verified password is held in memory,
 * encrypted, for a few minutes, so the session can start once the code is entered.
 */
export class WebmailLoginChallenges {
  private readonly key = randomBytes(32);
  private readonly pending = new Map<string, Pending>();

  constructor(
    private readonly ttlMs = 5 * 60_000,
    private readonly maxAttempts = 5,
    private readonly now: () => number = Date.now,
  ) {}

  private hashId(id: string) {
    return createHash('sha256').update(id).digest('hex');
  }

  create(input: { address: string; password: string; displayName: string }): string {
    const t = this.now();
    for (const [k, p] of this.pending) if (p.expiresAt <= t) this.pending.delete(k);
    const id = randomBytes(32).toString('base64url');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const secret = Buffer.concat([cipher.update(input.password, 'utf8'), cipher.final()]);
    this.pending.set(this.hashId(id), {
      address: input.address,
      displayName: input.displayName,
      iv,
      tag: cipher.getAuthTag(),
      secret,
      expiresAt: t + this.ttlMs,
      attempts: 0,
    });
    return id;
  }

  /** The waiting sign-in, counting this attempt; null when unknown, expired or out of attempts. */
  take(id: string): { address: string; password: string; displayName: string } | null {
    const key = this.hashId(id);
    const p = this.pending.get(key);
    if (!p) return null;
    if (p.expiresAt <= this.now() || p.attempts >= this.maxAttempts) {
      this.pending.delete(key);
      return null;
    }
    p.attempts += 1;
    const decipher = createDecipheriv('aes-256-gcm', this.key, p.iv);
    decipher.setAuthTag(p.tag);
    const password = Buffer.concat([decipher.update(p.secret), decipher.final()]).toString('utf8');
    return { address: p.address, password, displayName: p.displayName };
  }

  finish(id: string): void {
    this.pending.delete(this.hashId(id));
  }
}
