import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { MailHostAdapter } from '../mail/host.js';
import type { MailStore } from '../mail/store.js';

/** Sends the 6-digit code to the mailbox's recovery email. */
export type ResetCodeSender = (input: { to: string; address: string; code: string }) => Promise<void>;

export type ResetConfirmResult = 'OK' | 'INVALID' | 'EXPIRED' | 'LOCKED';

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

/**
 * Forgotten mailbox password, started from the webmail sign-in page.
 * A code goes to the recovery email the account owner set for the mailbox; only its hash is stored.
 * Requests never reveal whether a mailbox exists or has a recovery email.
 */
export class WebmailPasswordReset {
  constructor(
    private readonly mail: MailStore,
    private readonly host: MailHostAdapter,
    private readonly sendCode: ResetCodeSender,
    private readonly secret: string,
    private readonly now: () => number = Date.now,
  ) {}

  private hash(address: string, code: string): string {
    return createHmac('sha256', this.secret).update(`${address}:${code}`).digest('hex');
  }

  /** Sends a code when possible; returns the code only so tests and local dev can read it. */
  async request(address: string): Promise<string | null> {
    const box = await this.mail.findMailboxByAddress(address);
    if (!box || !box.recoveryEmail || box.status !== 'ACTIVE' || box.suspendedByBilling || !box.providerRef) return null;
    const prior = await this.mail.getResetCode(address);
    if (prior && this.now() - Date.parse(prior.createdAt) < RESEND_COOLDOWN_MS) return null;
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.mail.saveResetCode({
      address,
      codeHash: this.hash(address, code),
      expiresAt: new Date(this.now() + CODE_TTL_MS).toISOString(),
    });
    await this.sendCode({ to: box.recoveryEmail, address, code });
    return code;
  }

  async confirm(address: string, code: string, newPassword: string): Promise<ResetConfirmResult> {
    const pending = await this.mail.getResetCode(address);
    if (!pending) return 'INVALID';
    if (pending.attempts >= MAX_ATTEMPTS) return 'LOCKED';
    if (Date.parse(pending.expiresAt) < this.now()) {
      await this.mail.deleteResetCode(address);
      return 'EXPIRED';
    }
    const given = Buffer.from(this.hash(address, code.trim()), 'hex');
    const want = Buffer.from(pending.codeHash, 'hex');
    if (given.length !== want.length || !timingSafeEqual(given, want)) {
      await this.mail.bumpResetAttempts(address);
      return pending.attempts + 1 >= MAX_ATTEMPTS ? 'LOCKED' : 'INVALID';
    }
    const box = await this.mail.findMailboxByAddress(address);
    if (!box || !box.providerRef || box.status !== 'ACTIVE' || box.suspendedByBilling) {
      await this.mail.deleteResetCode(address);
      return 'INVALID';
    }
    await this.host.setPassword(box.providerRef, newPassword);
    await this.mail.deleteResetCode(address);
    await this.mail.recordEvent({
      tenantId: box.tenantId,
      actorUserId: null,
      action: 'MAILBOX_PASSWORD_RESET',
      target: address,
      detail: { via: 'recovery_email' },
    });
    return 'OK';
  }
}
