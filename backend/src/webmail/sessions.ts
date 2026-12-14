// Webmail sign-in sessions. The mailbox password is needed for every IMAP/SMTP call, so it is
// kept server-side only, encrypted (AES-256-GCM) with a key that never leaves the server.
// The browser holds only a random session id in an HttpOnly cookie.
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { WebmailCredentials } from './connector.js';

export const WEBMAIL_COOKIE = 'zoiko_webmail';
const IDLE_MS = 30 * 60 * 1000;
const ABSOLUTE_MS = 12 * 60 * 60 * 1000;
const MAX_SESSIONS = 20_000;

interface Entry {
  address: string;
  displayName: string;
  iv: Buffer;
  tag: Buffer;
  secret: Buffer;
  createdAt: number;
  lastUsedAt: number;
}

export class WebmailSessions {
  private readonly key: Buffer;
  private readonly sessions = new Map<string, Entry>();

  /** `secret`: WEBMAIL_SESSION_KEY. Without it a random key is used (sessions end on restart). */
  constructor(secret: string | undefined, private readonly now: () => number = Date.now) {
    this.key = secret && secret.length >= 32 ? createHash('sha256').update(secret).digest() : randomBytes(32);
  }

  private hashId(id: string): string {
    return createHash('sha256').update(id).digest('hex');
  }

  create(creds: WebmailCredentials, displayName: string): string {
    this.sweep();
    const id = randomBytes(32).toString('base64url');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const secret = Buffer.concat([cipher.update(creds.password, 'utf8'), cipher.final()]);
    const t = this.now();
    this.sessions.set(this.hashId(id), {
      address: creds.address,
      displayName,
      iv,
      tag: cipher.getAuthTag(),
      secret,
      createdAt: t,
      lastUsedAt: t,
    });
    return id;
  }

  /** Credentials for a live session (refreshes the idle timer), or null. */
  get(id: string | undefined): (WebmailCredentials & { displayName: string }) | null {
    if (!id || id.length > 200) return null;
    const key = this.hashId(id);
    const e = this.sessions.get(key);
    if (!e) return null;
    const t = this.now();
    if (t - e.lastUsedAt > IDLE_MS || t - e.createdAt > ABSOLUTE_MS) {
      this.sessions.delete(key);
      return null;
    }
    e.lastUsedAt = t;
    const decipher = createDecipheriv('aes-256-gcm', this.key, e.iv);
    decipher.setAuthTag(e.tag);
    const password = Buffer.concat([decipher.update(e.secret), decipher.final()]).toString('utf8');
    return { address: e.address, password, displayName: e.displayName };
  }

  /** Who a live session belongs to, without refreshing its idle timer (for the account switcher). */
  peek(id: string | undefined): { address: string; displayName: string } | null {
    if (!id || id.length > 200) return null;
    const key = this.hashId(id);
    const e = this.sessions.get(key);
    if (!e) return null;
    const t = this.now();
    if (t - e.lastUsedAt > IDLE_MS || t - e.createdAt > ABSOLUTE_MS) {
      this.sessions.delete(key);
      return null;
    }
    return { address: e.address, displayName: e.displayName };
  }

  destroy(id: string | undefined): void {
    if (id) this.sessions.delete(this.hashId(id));
  }

  /** End every session of one mailbox (password changed, mailbox suspended or deleted). */
  destroyForAddress(address: string): void {
    const a = Buffer.from(address.toLowerCase());
    for (const [k, e] of this.sessions) {
      const b = Buffer.from(e.address.toLowerCase());
      if (a.length === b.length && timingSafeEqual(a, b)) this.sessions.delete(k);
    }
  }

  private sweep(): void {
    const t = this.now();
    for (const [k, e] of this.sessions) {
      if (t - e.lastUsedAt > IDLE_MS || t - e.createdAt > ABSOLUTE_MS) this.sessions.delete(k);
    }
    while (this.sessions.size >= MAX_SESSIONS) {
      const oldest = this.sessions.keys().next().value;
      if (oldest === undefined) break;
      this.sessions.delete(oldest);
    }
  }
}
