import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Store } from '../store/types.js';
import type { EmailService } from './email-service.js';
import type { ForwardingService } from './forwarding-service.js';

/** Where the form on a published page sends its message: the same website's own address. */
export const CONTACT_FORM_PATH = '/_zoiko/contact';
/** The renderer writes this into the page; the public server swaps in a fresh signed token on every request. */
export const CONTACT_FORM_TOKEN_PLACEHOLDER = '__ZD_CONTACT_TOKEN__';

export const CONTACT_LIMITS = {
  nameMax: 80,
  emailMax: 254,
  messageMin: 10,
  messageMax: 2000,
  /** A message with more links than this is refused (the usual mark of spam). */
  maxLinks: 2,
  /** A form sent faster than this after the page was served was filled in by a program. */
  minSecondsToFill: 3,
  /** A form older than this must be reloaded. */
  maxAgeHours: 24,
  perVisitorPerSite: { max: 3, windowMs: 10 * 60_000 },
  perVisitorAllSites: { max: 10, windowMs: 60 * 60_000 },
  perSitePerDay: { max: 30, windowMs: 24 * 60 * 60_000 },
} as const;

export type ContactFormFailure = 'NOT_AVAILABLE' | 'INVALID_FORM' | 'TOO_FAST' | 'EXPIRED' | 'INVALID_FIELD' | 'TOO_MANY' | 'SEND_FAILED';

export type ContactFormResult =
  | { ok: true }
  | { ok: false; reason: ContactFormFailure; message: string; status: number };

export interface ContactFormFields {
  name?: string;
  email?: string;
  message?: string;
  /** The hidden trap field. People never see it, so any value means a program filled the form in. */
  website?: string;
  /** The signed token the public server put into the page. */
  t?: string;
}

const MESSAGES: Record<ContactFormFailure, string> = {
  NOT_AVAILABLE: 'This website cannot receive messages right now.',
  INVALID_FORM: 'Please go back, reload the page and try again.',
  TOO_FAST: 'That was very quick. Please go back, check your message and send it again.',
  EXPIRED: 'This form has expired. Please go back, reload the page and try again.',
  INVALID_FIELD: 'Please check your name, email address and message and try again.',
  TOO_MANY: 'Too many messages were sent. Please try again later.',
  SEND_FAILED: 'Your message could not be sent. Please try again later.',
};

const fail = (reason: ContactFormFailure, status: number): ContactFormResult => ({ ok: false, reason, message: MESSAGES[reason], status });

/** Lower case, no port, no leading www. */
export function contactHostKey(host: string): string {
  return host.trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '').replace(/^www\./, '');
}

/** Control characters (including line breaks) are removed so nothing typed can add an email header or a line. */
const stripControl = (s: string): string => s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const cleanMessage = (s: string): string =>
  s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
const EMAIL_RE = /^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[^\s@<>"',;:\\()[\]]{2,}$/;
const countLinks = (s: string): number => (s.match(/https?:\/\/|www\./gi) ?? []).length;

/**
 * Messages sent through the contact form of a published website.
 *
 * - The message goes to the verified email of the account that owns the domain. It is never sent to an
 *   address typed into the page or the form, so a form cannot be used to send mail to a stranger.
 * - Spam protection with no outside service: a hidden trap field, a signed timer, limits per visitor and
 *   per website, and a cap on links.
 * - Only a website that is live and allowed to be served can receive messages: a suspended site, a
 *   domain on hold, or an owner on the fraud list all refuse.
 * - The message is not stored by us; it is emailed. (If sending fails the email system keeps it briefly
 *   to retry.)
 */
export class SiteContactService {
  private readonly key: Buffer;
  private readonly now: () => number;
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly store: Store,
    private readonly forwarding: ForwardingService,
    private readonly email: EmailService | null,
    private readonly opts: { secret?: string; reportUrl?: string; now?: () => number; log?: (msg: string) => void } = {},
  ) {
    // With no secret a random key is used, so forms only work until the server restarts.
    this.key = opts.secret
      ? createHmac('sha256', 'zoiko-contact-form').update(opts.secret).digest()
      : randomBytes(32);
    this.now = opts.now ?? Date.now;
  }

  /** A signed time stamp for one website, put into the form when the page is served. */
  issueToken(host: string): string {
    const ts = Math.floor(this.now() / 1000).toString(36);
    return `${ts}.${this.mac(contactHostKey(host), ts)}`;
  }

  private mac(hostKey: string, ts: string): string {
    return createHmac('sha256', this.key).update(`${hostKey}|${ts}`).digest('base64url').slice(0, 32);
  }

  /** Age of the token in seconds, or null when it is not a genuine token for this website. */
  private tokenAgeSeconds(host: string, token: string | undefined): number | null {
    if (!token) return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [ts, mac] = parts as [string, string];
    const expected = Buffer.from(this.mac(contactHostKey(host), ts));
    const given = Buffer.from(mac);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const issued = parseInt(ts, 36);
    if (!Number.isFinite(issued)) return null;
    return Math.floor(this.now() / 1000) - issued;
  }

  /** True while under the limit (and counts this attempt). */
  private allow(key: string, limit: { max: number; windowMs: number }): boolean {
    const now = this.now();
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < limit.windowMs);
    if (recent.length >= limit.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 20_000) {
      for (const [k, v] of this.hits) if (v.every((t) => now - t >= 24 * 60 * 60_000)) this.hits.delete(k);
    }
    return true;
  }

  async submit(host: string, fields: ContactFormFields, visitorIp: string): Promise<ContactFormResult> {
    const hostKey = contactHostKey(host);

    // Only a site that is live and allowed to be served takes messages (holds, suspension and the fraud
    // list are decided by the same lookup visitors get).
    const decision = await this.forwarding.resolve(host, '/').catch(() => null);
    if (!decision || decision.kind !== 'site') return fail('NOT_AVAILABLE', 404);
    const domain = await this.store.findDomainByName(hostKey);
    if (!domain || domain.lifecycleState !== 'ACTIVE') return fail('NOT_AVAILABLE', 404);
    const page = await this.store.getStarterPage(domain.tenantId, domain.domainId);
    if (!page?.published || page.suspendedAt || page.published.contactForm !== true) return fail('NOT_AVAILABLE', 404);

    // A genuine form from this website, filled in by a person (not instantly, not long ago).
    const age = this.tokenAgeSeconds(host, fields.t);
    if (age === null) return fail('INVALID_FORM', 400);
    if (age < CONTACT_LIMITS.minSecondsToFill) return fail('TOO_FAST', 400);
    if (age > CONTACT_LIMITS.maxAgeHours * 3600) return fail('EXPIRED', 400);

    // Limits are counted before anything is sent, whatever the outcome below.
    const ip = visitorIp || 'unknown';
    if (
      !this.allow(`ip-site:${ip}|${hostKey}`, CONTACT_LIMITS.perVisitorPerSite) ||
      !this.allow(`ip:${ip}`, CONTACT_LIMITS.perVisitorAllSites) ||
      !this.allow(`site:${hostKey}`, CONTACT_LIMITS.perSitePerDay)
    ) {
      return fail('TOO_MANY', 429);
    }

    // The trap field: a program fills it, a person never sees it. Answer as if it worked, send nothing.
    if ((fields.website ?? '').trim() !== '') return { ok: true };

    const name = stripControl(fields.name ?? '');
    const visitorEmail = stripControl(fields.email ?? '');
    const message = cleanMessage(fields.message ?? '');
    if (
      name.length < 1 || name.length > CONTACT_LIMITS.nameMax ||
      visitorEmail.length > CONTACT_LIMITS.emailMax || !EMAIL_RE.test(visitorEmail) ||
      message.length < CONTACT_LIMITS.messageMin || message.length > CONTACT_LIMITS.messageMax ||
      countLinks(message) > CONTACT_LIMITS.maxLinks
    ) {
      return fail('INVALID_FIELD', 422);
    }

    const owner = await this.store.findOwnerEmailByTenant(domain.tenantId);
    if (!owner || !this.email) return fail('NOT_AVAILABLE', 503);

    try {
      await this.email.sendWebsiteContactMessageEmail({
        userId: owner.userId,
        to: owner.email,
        domainName: domain.nameULabel,
        visitorName: name,
        visitorEmail,
        message,
        ...(this.opts.reportUrl ? { reportUrl: this.opts.reportUrl } : {}),
      });
    } catch (err) {
      this.opts.log?.(`contact form email failed for ${hostKey}: ${err instanceof Error ? err.message : String(err)}`);
      return fail('SEND_FAILED', 502);
    }
    return { ok: true };
  }
}
