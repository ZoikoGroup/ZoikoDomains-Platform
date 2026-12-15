// Mailbox passwords for one-click webmail sign-in ("Open webmail" in Zoiko Domains).
// Saved whenever a password is set or used through Zoiko; encrypted with AES-256-GCM under
// MAILBOX_VAULT_KEY (separate from the webmail session key). Each record is bound to its address
// (as associated data), so a record copied to another mailbox will not decrypt.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { MailStore } from './store.js';

export class MailboxVault {
  private readonly key: Buffer;

  constructor(
    private readonly store: Pick<MailStore, 'saveMailboxSecret' | 'getMailboxSecret' | 'deleteMailboxSecret'>,
    secret: string,
  ) {
    if (!secret || secret.length < 32) throw new Error('MAILBOX_VAULT_KEY must be at least 32 characters.');
    this.key = createHash('sha256').update(`mailbox-vault:${secret}`).digest();
  }

  async save(address: string, password: string): Promise<void> {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(address.toLowerCase()));
    const data = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
    const blob = ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join('.');
    await this.store.saveMailboxSecret(address.toLowerCase(), blob);
  }

  async load(address: string): Promise<string | null> {
    const blob = await this.store.getMailboxSecret(address.toLowerCase());
    if (!blob) return null;
    const [v, iv, tag, data] = blob.split('.');
    if (v !== 'v1' || !iv || !tag || !data) return null;
    try {
      const d = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64'));
      d.setAAD(Buffer.from(address.toLowerCase()));
      d.setAuthTag(Buffer.from(tag, 'base64'));
      return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
    } catch {
      return null; // key rotated or record tampered with: the user signs in once and it is saved again
    }
  }

  async forget(address: string): Promise<void> {
    await this.store.deleteMailboxSecret(address.toLowerCase());
  }
}

/** Short-lived, single-use tickets that hand a signed-in Zoiko user over to webmail (any host). */
export class WebmailTickets {
  private readonly tickets = new Map<string, { address: string; expires: number }>();
  constructor(private readonly ttlMs = 60_000, private readonly now: () => number = Date.now) {}

  private hash(t: string) {
    return createHash('sha256').update(t).digest('hex');
  }

  issue(address: string): string {
    const t = this.now();
    for (const [k, v] of this.tickets) if (v.expires < t) this.tickets.delete(k);
    const ticket = randomBytes(32).toString('base64url');
    this.tickets.set(this.hash(ticket), { address, expires: t + this.ttlMs });
    return ticket;
  }

  /** The address the ticket was issued for, once; null if unknown, used or expired. */
  redeem(ticket: string): string | null {
    if (!ticket || ticket.length > 100) return null;
    const k = this.hash(ticket);
    const e = this.tickets.get(k);
    this.tickets.delete(k);
    return e && e.expires >= this.now() ? e.address : null;
  }
}
