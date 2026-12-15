// Webmail API (/v1/webmail/*): the Zoiko-branded inbox at mail.zoikodomains.com.
// Sign-in is with the mailbox address + mailbox password (not the Zoiko account), checked
// against the reseller's IMAP server. Only mailboxes Zoiko sold, and that are active, may sign in.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { mailPasswordSchema, MAILBOX_SUSPENDED_MESSAGE } from '@zoiko/shared';
import { ProblemError } from '../services/errors.js';
import type { MailStore } from '../mail/store.js';
import type { MailHostAdapter } from '../mail/host.js';
import type { MailboxVault, WebmailTickets } from '../mail/vault.js';
import { sanitizeEmailHtml } from './sanitize.js';
import type { WebmailLoginChallenges, WebmailTwoFactor } from './two-factor.js';
import type { WebmailPasswordReset } from './password-reset.js';
import { WEBMAIL_COOKIE, type WebmailSessions } from './sessions.js';
import {
  WebmailAuthError,
  WebmailUnavailableError,
  type WebmailConnector,
  type MessageFilter,
  type WebmailCredentials,
} from './connector.js';
import { CalendarNotFoundError, CalendarUnsupportedError, type CalendarConnector } from './calendar.js';

export interface WebmailRouteDeps {
  connector: WebmailConnector;
  sessions: WebmailSessions;
  mailStore: MailStore;
  isProd: boolean;
  /** Only Zoiko-sold, active mailboxes may sign in (default true; tests may relax it). */
  requireKnownMailbox?: boolean;
  /** Forgot password from the sign-in page (off when not configured). */
  passwordReset?: WebmailPasswordReset;
  /** Calendar over CalDAV on the same mail server (off when not configured). */
  calendar?: CalendarConnector;
  /** One-click sign-in from Zoiko Domains + saving passwords set through webmail. */
  vault?: MailboxVault;
  tickets?: WebmailTickets;
  /** For "Change password" inside webmail. */
  mailHost?: MailHostAdapter;
  /** Optional two-factor for direct sign-in (one-click from Zoiko Domains skips it). */
  twoFactor?: WebmailTwoFactor;
  loginChallenges?: WebmailLoginChallenges;
}

const MAX_ATTACHMENTS_BYTES = 15 * 1024 * 1024;
const MAX_INLINE_IMAGE_BYTES = 2 * 1024 * 1024;

const folderSchema = z.string().trim().min(1).max(300);
const uidListSchema = z.array(z.number().int().positive()).min(1).max(500);
const emailListSchema = z
  .array(z.string().trim().toLowerCase().email().max(254))
  .max(100);

function readCookie(req: FastifyRequest, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i !== -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

/** Every mailbox signed in on this browser (session ids joined by "."); the active one is WEBMAIL_COOKIE. */
const ACCOUNTS_COOKIE = 'zoiko_webmail_accounts';
const MAX_ACCOUNTS = 5;

function cookie(name: string, value: string, maxAgeSec: number, isProd: boolean): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSec}`];
  if (isProd) parts.push('Secure');
  return parts.join('; ');
}

/** Map connector failures to API problems, and end the session if the password stopped working. */
async function call<T>(deps: WebmailRouteDeps, req: FastifyRequest, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof WebmailAuthError) {
      deps.sessions.destroy(readCookie(req, WEBMAIL_COOKIE));
      throw new ProblemError(401, 'WEBMAIL_SIGNED_OUT', 'Your session ended. Sign in again.');
    }
    if (err instanceof WebmailUnavailableError) throw new ProblemError(503, 'MAIL_SERVER_UNAVAILABLE', err.message);
    if (err instanceof CalendarNotFoundError) throw new ProblemError(404, 'CALENDAR_NOT_FOUND', err.message);
    if (err instanceof CalendarUnsupportedError) throw new ProblemError(422, 'CALENDAR_UNSUPPORTED', err.message);
    throw err;
  }
}

export function registerWebmailRoutes(app: FastifyInstance, deps: WebmailRouteDeps): void {
  const requireKnown = deps.requireKnownMailbox ?? true;

  /** Live sessions listed in the accounts cookie (the active one included), dead ones dropped. */
  function liveAccounts(req: FastifyRequest): Array<{ id: string; address: string; displayName: string }> {
    const ids = new Set((readCookie(req, ACCOUNTS_COOKIE) ?? '').split('.').filter(Boolean).slice(0, MAX_ACCOUNTS + 1));
    const active = readCookie(req, WEBMAIL_COOKIE);
    if (active) ids.add(active);
    const out: Array<{ id: string; address: string; displayName: string }> = [];
    for (const id of ids) {
      const who = deps.sessions.peek(id);
      if (who && !out.some((o) => o.address === who.address)) out.push({ id, ...who });
    }
    return out;
  }

  function setCookies(reply: FastifyReply, active: string, all: string[]) {
    const maxAge = active || all.length ? 12 * 60 * 60 : 0;
    reply.header('Set-Cookie', [
      cookie(WEBMAIL_COOKIE, active, active ? maxAge : 0, deps.isProd),
      cookie(ACCOUNTS_COOKIE, all.join('.'), all.length ? maxAge : 0, deps.isProd),
    ]);
  }

  async function remember(address: string, password: string) {
    await deps.vault?.save(address, password).catch((err: unknown) => console.warn('[webmail] could not save mailbox password', err));
  }

  /** Starts a session for verified credentials, replacing an older one for the same mailbox. */
  function startSession(req: FastifyRequest, reply: FastifyReply, address: string, password: string, displayName: string) {
    const others = liveAccounts(req).filter((a) => {
      if (a.address !== address) return true;
      deps.sessions.destroy(a.id);
      return false;
    });
    if (others.length >= MAX_ACCOUNTS) {
      throw new ProblemError(409, 'TOO_MANY_ACCOUNTS', `You can be signed in to at most ${MAX_ACCOUNTS} mailboxes at once.`);
    }
    const id = deps.sessions.create({ address, password }, displayName);
    setCookies(reply, id, [id, ...others.map((a) => a.id)]);
  }

  function session(req: FastifyRequest): WebmailCredentials & { displayName: string } {
    const s = deps.sessions.get(readCookie(req, WEBMAIL_COOKIE));
    if (!s) throw new ProblemError(401, 'WEBMAIL_SIGNED_OUT', 'Sign in to your mailbox.');
    return s;
  }

  // Nothing from webmail may be cached by browsers or proxies.
  app.addHook('onSend', async (req, reply) => {
    if (req.url.startsWith('/v1/webmail/')) reply.header('Cache-Control', 'no-store');
  });

  const addressSchema = z.string().trim().toLowerCase().email().max(254);

  /** Step 1: send a code to the mailbox's recovery email. Same answer whether or not it exists. */
  app.post('/v1/webmail/password/forgot', async (req) => {
    const body = z.object({ address: addressSchema }).parse(req.body);
    const box = await deps.mailStore.findMailboxByAddress(body.address);
    if (box && (box.status !== 'ACTIVE' || box.suspendedByBilling)) {
      throw new ProblemError(403, 'MAILBOX_SUSPENDED', MAILBOX_SUSPENDED_MESSAGE);
    }
    const reset = deps.passwordReset;
    if (!reset) throw new ProblemError(503, 'RESET_UNAVAILABLE', 'Password reset is not available. Ask your account owner.');
    const code = await reset.request(body.address);
    // Local development has no outgoing email: hand the code back so the flow can be tested.
    return { ok: true, ...(!deps.isProd && code ? { devCode: code } : {}) };
  });

  /** Step 2: code + new password. Signs the mailbox out everywhere on success. */
  app.post('/v1/webmail/password/reset', async (req) => {
    const reset = deps.passwordReset;
    if (!reset) throw new ProblemError(503, 'RESET_UNAVAILABLE', 'Password reset is not available. Ask your account owner.');
    const body = z
      .object({ address: addressSchema, code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'), password: mailPasswordSchema })
      .parse(req.body);
    const result = await call(deps, req, () => reset.confirm(body.address, body.code, body.password));
    if (result === 'EXPIRED') throw new ProblemError(410, 'RESET_CODE_EXPIRED', 'This code has expired. Request a new one.');
    if (result === 'LOCKED') throw new ProblemError(429, 'RESET_CODE_LOCKED', 'Too many wrong codes. Request a new one.');
    if (result !== 'OK') throw new ProblemError(400, 'RESET_CODE_INVALID', 'That code is not correct.');
    await remember(body.address, body.password);
    deps.sessions.destroyForAddress(body.address);
    return { ok: true };
  });

  app.post('/v1/webmail/login', async (req, reply) => {
    const body = z
      .object({ address: z.string().trim().toLowerCase().email().max(254), password: z.string().min(1).max(256) })
      .parse(req.body);
    const generic = new ProblemError(401, 'WEBMAIL_LOGIN_FAILED', 'Incorrect email address or password.');
    const mailbox = await deps.mailStore.findMailboxByAddress(body.address);
    if (requireKnown && !mailbox) throw generic;
    if (mailbox && (mailbox.status !== 'ACTIVE' || mailbox.suspendedByBilling)) {
      throw new ProblemError(403, 'MAILBOX_SUSPENDED', MAILBOX_SUSPENDED_MESSAGE);
    }
    try {
      await deps.connector.verify({ address: body.address, password: body.password });
    } catch (err) {
      if (err instanceof WebmailAuthError) throw generic;
      if (err instanceof WebmailUnavailableError) throw new ProblemError(503, 'MAIL_SERVER_UNAVAILABLE', err.message);
      throw err;
    }
    const displayName = mailbox?.displayName ?? '';
    // Two-factor turned on: the password was right, now the code (session starts in /login/2fa).
    if (deps.twoFactor && deps.loginChallenges && (await deps.twoFactor.isEnabled(body.address))) {
      const challenge = deps.loginChallenges.create({ address: body.address, password: body.password, displayName });
      return { requiresTwoFactor: true, challenge };
    }
    if (mailbox) await remember(body.address, body.password);
    // Signing in again to an account already in this browser replaces its old session.
    startSession(req, reply, body.address, body.password, displayName);
    return { address: body.address, displayName };
  });

  /** Second step of a direct sign-in: authenticator code or a backup code. */
  app.post('/v1/webmail/login/2fa', async (req, reply) => {
    const body = z.object({ challenge: z.string().trim().min(10).max(100), code: z.string().trim().min(6).max(20) }).parse(req.body);
    if (!deps.twoFactor || !deps.loginChallenges) throw new ProblemError(404, 'NOT_FOUND', 'Not found');
    const pending = deps.loginChallenges.take(body.challenge);
    if (!pending) {
      throw new ProblemError(401, 'TWO_FACTOR_EXPIRED', 'This sign-in has expired. Enter your email and password again.');
    }
    if (!(await deps.twoFactor.verify(pending.address, body.code))) {
      throw new ProblemError(401, 'INVALID_TWO_FACTOR_CODE', 'That code is not correct. Try the current code from your authenticator app.');
    }
    deps.loginChallenges.finish(body.challenge);
    const mailbox = await deps.mailStore.findMailboxByAddress(pending.address);
    if (mailbox && (mailbox.status !== 'ACTIVE' || mailbox.suspendedByBilling)) {
      throw new ProblemError(403, 'MAILBOX_SUSPENDED', MAILBOX_SUSPENDED_MESSAGE);
    }
    if (mailbox) await remember(pending.address, pending.password);
    startSession(req, reply, pending.address, pending.password, pending.displayName);
    return { address: pending.address, displayName: pending.displayName };
  });

  // ---- Two-factor settings (inside webmail, for the signed-in mailbox) ----
  const requireTwoFactor = () => {
    if (!deps.twoFactor) throw new ProblemError(503, 'TWO_FACTOR_UNAVAILABLE', 'Two-factor authentication is not available.');
    return deps.twoFactor;
  };
  const codeSchema = z.string().trim().min(6).max(20);

  app.get('/v1/webmail/2fa', async (req) => {
    const s = session(req);
    return requireTwoFactor().status(s.address);
  });

  app.post('/v1/webmail/2fa/setup', async (req) => {
    const s = session(req);
    const tf = requireTwoFactor();
    if (await tf.isEnabled(s.address)) throw new ProblemError(409, 'TWO_FACTOR_ALREADY_ON', 'Two-factor authentication is already on.');
    return tf.setup(s.address);
  });

  app.post('/v1/webmail/2fa/enable', async (req) => {
    const s = session(req);
    const body = z.object({ secret: z.string().trim().min(16).max(64), code: z.string().trim().length(6) }).parse(req.body);
    const tf = requireTwoFactor();
    if (await tf.isEnabled(s.address)) throw new ProblemError(409, 'TWO_FACTOR_ALREADY_ON', 'Two-factor authentication is already on.');
    const backupCodes = await tf.enable(s.address, body.secret, body.code);
    if (!backupCodes) {
      throw new ProblemError(400, 'INVALID_TWO_FACTOR_CODE', 'The code did not match. Check the time on your phone and try the newest code.');
    }
    await twoFactorEvent(s.address, 'MAILBOX_2FA_ENABLED');
    return { enabled: true, backupCodes };
  });

  app.post('/v1/webmail/2fa/disable', async (req) => {
    const s = session(req);
    const body = z.object({ password: z.string().min(1).max(256), code: codeSchema }).parse(req.body);
    const tf = requireTwoFactor();
    try {
      await deps.connector.verify({ address: s.address, password: body.password });
    } catch (err) {
      if (err instanceof WebmailAuthError) throw new ProblemError(400, 'CURRENT_PASSWORD_WRONG', 'Your password is not correct.');
      if (err instanceof WebmailUnavailableError) throw new ProblemError(503, 'MAIL_SERVER_UNAVAILABLE', err.message);
      throw err;
    }
    if (!(await tf.verify(s.address, body.code))) {
      throw new ProblemError(400, 'INVALID_TWO_FACTOR_CODE', 'That code is not correct.');
    }
    await tf.disable(s.address);
    await twoFactorEvent(s.address, 'MAILBOX_2FA_DISABLED');
    return { enabled: false };
  });

  app.post('/v1/webmail/2fa/backup-codes', async (req) => {
    const s = session(req);
    const body = z.object({ code: codeSchema }).parse(req.body);
    const tf = requireTwoFactor();
    if (!(await tf.verify(s.address, body.code))) throw new ProblemError(400, 'INVALID_TWO_FACTOR_CODE', 'That code is not correct.');
    const backupCodes = await tf.regenerateBackupCodes(s.address);
    if (!backupCodes) throw new ProblemError(409, 'TWO_FACTOR_OFF', 'Two-factor authentication is not on.');
    return { backupCodes };
  });

  async function twoFactorEvent(address: string, action: string) {
    const box = await deps.mailStore.findMailboxByAddress(address);
    if (!box) return;
    await deps.mailStore
      .recordEvent({ tenantId: box.tenantId, actorUserId: null, action, target: address, detail: { via: 'webmail' } })
      .catch(() => undefined);
  }

  /** One-click sign-in: a ticket from "Open webmail" in Zoiko Domains, no mailbox password typed. */
  app.post('/v1/webmail/sso', async (req, reply) => {
    const { ticket } = z.object({ ticket: z.string().trim().min(10).max(100) }).parse(req.body);
    const address = deps.tickets?.redeem(ticket) ?? null;
    if (!address || !deps.vault) {
      throw new ProblemError(401, 'SSO_TICKET_INVALID', 'This sign-in link has expired. Open webmail again from Zoiko Domains.');
    }
    const mailbox = await deps.mailStore.findMailboxByAddress(address);
    if (!mailbox || mailbox.status !== 'ACTIVE' || mailbox.suspendedByBilling) {
      throw new ProblemError(403, 'MAILBOX_SUSPENDED', MAILBOX_SUSPENDED_MESSAGE);
    }
    const needPassword = new ProblemError(409, 'WEBMAIL_PASSWORD_NEEDED', `Enter the password for ${address} once; next time it opens directly.`);
    const password = await deps.vault.load(address);
    if (!password) throw needPassword;
    try {
      await deps.connector.verify({ address, password });
    } catch (err) {
      if (err instanceof WebmailAuthError) {
        await deps.vault.forget(address).catch(() => undefined);
        throw needPassword;
      }
      if (err instanceof WebmailUnavailableError) throw new ProblemError(503, 'MAIL_SERVER_UNAVAILABLE', err.message);
      throw err;
    }
    startSession(req, reply, address, password, mailbox.displayName ?? '');
    return { address, displayName: mailbox.displayName ?? '' };
  });

  /** Change password while signed in (needs the current password). */
  app.post('/v1/webmail/password/change', async (req, reply) => {
    const s = session(req);
    const body = z.object({ current: z.string().min(1).max(256), password: mailPasswordSchema }).parse(req.body);
    if (!deps.mailHost) throw new ProblemError(503, 'PASSWORD_CHANGE_UNAVAILABLE', 'Changing the password is not available right now.');
    if (body.current === body.password) {
      throw new ProblemError(422, 'PASSWORD_UNCHANGED', 'The new password must be different from the current one.');
    }
    const mailbox = await deps.mailStore.findMailboxByAddress(s.address);
    if (!mailbox?.providerRef || mailbox.status !== 'ACTIVE' || mailbox.suspendedByBilling) {
      throw new ProblemError(403, 'MAILBOX_SUSPENDED', MAILBOX_SUSPENDED_MESSAGE);
    }
    try {
      await deps.connector.verify({ address: s.address, password: body.current });
    } catch (err) {
      if (err instanceof WebmailAuthError) throw new ProblemError(400, 'CURRENT_PASSWORD_WRONG', 'Your current password is not correct.');
      if (err instanceof WebmailUnavailableError) throw new ProblemError(503, 'MAIL_SERVER_UNAVAILABLE', err.message);
      throw err;
    }
    try {
      await deps.mailHost.setPassword(mailbox.providerRef, body.password);
    } catch {
      throw new ProblemError(502, 'MAIL_PROVIDER_ERROR', 'The password could not be changed. Try again shortly.');
    }
    await remember(s.address, body.password);
    // Other devices signed in with the old password are signed out; this browser stays signed in.
    deps.sessions.destroyForAddress(s.address);
    startSession(req, reply, s.address, body.password, s.displayName);
    await deps.mailStore.recordEvent({
      tenantId: mailbox.tenantId,
      actorUserId: null,
      action: 'MAILBOX_PASSWORD_CHANGED',
      target: s.address,
      detail: { via: 'webmail' },
    });
    return { ok: true };
  });

  /** Sign out of the current mailbox; switches to another signed-in mailbox if there is one. */
  app.post('/v1/webmail/logout', async (req, reply) => {
    const active = readCookie(req, WEBMAIL_COOKIE);
    deps.sessions.destroy(active);
    const rest = liveAccounts(req).filter((a) => a.id !== active);
    setCookies(reply, rest[0]?.id ?? '', rest.map((a) => a.id));
    const next = rest[0] ? deps.sessions.peek(rest[0].id) : null;
    return { ok: true, next: next ? { address: next.address, displayName: next.displayName } : null };
  });

  app.post('/v1/webmail/logout-all', async (req, reply) => {
    deps.sessions.destroy(readCookie(req, WEBMAIL_COOKIE));
    for (const a of liveAccounts(req)) deps.sessions.destroy(a.id);
    setCookies(reply, '', []);
    return { ok: true };
  });

  /** Mailboxes signed in on this browser (addresses only; session ids never leave the cookies). */
  app.get('/v1/webmail/accounts', async (req) => {
    const active = readCookie(req, WEBMAIL_COOKIE);
    return {
      accounts: liveAccounts(req).map((a) => ({ address: a.address, displayName: a.displayName, active: a.id === active })),
    };
  });

  app.post('/v1/webmail/accounts/switch', async (req, reply) => {
    const body = z.object({ address: z.string().trim().toLowerCase().email().max(254) }).parse(req.body);
    const all = liveAccounts(req);
    const target = all.find((a) => a.address === body.address);
    if (!target) throw new ProblemError(404, 'ACCOUNT_NOT_SIGNED_IN', 'That mailbox is no longer signed in. Add it again.');
    deps.sessions.get(target.id); // counts as activity
    setCookies(reply, target.id, all.map((a) => a.id));
    return { address: target.address, displayName: target.displayName };
  });

  app.get('/v1/webmail/session', async (req) => {
    const s = session(req);
    return { address: s.address, displayName: s.displayName };
  });

  // ---- Calendar (CalDAV) ----
  function calendar() {
    if (!deps.calendar) throw new ProblemError(404, 'CALENDAR_UNAVAILABLE', 'Calendar is not available for this mailbox.');
    return deps.calendar;
  }
  const eventSchema = z
    .object({
      title: z.string().trim().min(1).max(300),
      start: z.string().trim().min(10).max(40),
      end: z.string().trim().min(10).max(40),
      allDay: z.boolean().default(false),
      location: z.string().trim().max(500).nullish(),
      description: z.string().max(5000).nullish(),
    })
    .refine((e) => !Number.isNaN(Date.parse(e.start)) && !Number.isNaN(Date.parse(e.end)), 'Invalid date.')
    .refine((e) => Date.parse(e.end) >= Date.parse(e.start), 'The end must be after the start.');
  const hrefSchema = z.string().trim().min(1).max(1000);

  app.get('/v1/webmail/calendars', async (req) => {
    const s = session(req);
    const cal = calendar();
    return { calendars: await call(deps, req, () => cal.listCalendars(s)) };
  });

  app.get('/v1/webmail/calendar/events', async (req) => {
    const s = session(req);
    const cal = calendar();
    const q = z
      .object({ calendar: hrefSchema, from: z.coerce.date(), to: z.coerce.date() })
      .refine((v) => v.to > v.from && v.to.getTime() - v.from.getTime() <= 100 * 86_400_000, 'Invalid range.')
      .parse(req.query);
    return { events: await call(deps, req, () => cal.listEvents(s, q.calendar, q.from, q.to)) };
  });

  app.post('/v1/webmail/calendar/events', async (req, reply) => {
    const s = session(req);
    const cal = calendar();
    const b = z.object({ calendar: hrefSchema, event: eventSchema }).parse(req.body);
    const event = await call(deps, req, () => cal.createEvent(s, b.calendar, b.event));
    return reply.code(201).send({ event });
  });

  app.put('/v1/webmail/calendar/events', async (req) => {
    const s = session(req);
    const cal = calendar();
    const b = z.object({ id: hrefSchema, event: eventSchema }).parse(req.body);
    return { event: await call(deps, req, () => cal.updateEvent(s, b.id, b.event)) };
  });

  app.delete('/v1/webmail/calendar/events', async (req, reply) => {
    const s = session(req);
    const cal = calendar();
    const q = z.object({ id: hrefSchema }).parse(req.query);
    await call(deps, req, () => cal.deleteEvent(s, q.id));
    return reply.code(204).send();
  });

  app.get('/v1/webmail/folders', async (req) => {
    const s = session(req);
    return { folders: await call(deps, req, () => deps.connector.listFolders(s)) };
  });

  app.get('/v1/webmail/messages', async (req) => {
    const s = session(req);
    const q = z
      .object({
        folder: folderSchema.default('INBOX'),
        page: z.coerce.number().int().min(1).max(10_000).default(1),
        pageSize: z.coerce.number().int().min(5).max(100).default(50),
        q: z.string().trim().max(200).optional(),
        // Advanced search (all optional, combined with AND).
        from: z.string().trim().max(200).optional(),
        to: z.string().trim().max(200).optional(),
        contact: z.string().trim().max(200).optional(),
        subject: z.string().trim().max(200).optional(),
        words: z.string().trim().max(200).optional(),
        larger: z.coerce.number().int().min(1).max(2_000_000_000).optional(),
        smaller: z.coerce.number().int().min(1).max(2_000_000_000).optional(),
        withinDays: z.coerce.number().int().min(1).max(3650).optional(),
        unread: z.enum(['1']).optional(),
        starred: z.enum(['1']).optional(),
        attachment: z.enum(['1']).optional(),
      })
      .parse(req.query);
    const filter: MessageFilter = {
      from: q.from || undefined,
      to: q.to || undefined,
      contact: q.contact || undefined,
      subject: q.subject || undefined,
      words: q.words || undefined,
      largerThan: q.larger,
      smallerThan: q.smaller,
      since: q.withinDays ? new Date(Date.now() - q.withinDays * 86_400_000) : undefined,
      unread: q.unread === '1',
      starred: q.starred === '1',
      hasAttachment: q.attachment === '1',
    };
    const res = await call(deps, req, () =>
      deps.connector.listMessages(s, q.folder, { page: q.page, pageSize: q.pageSize, query: q.q, filter }),
    );
    return { ...res, page: q.page, pageSize: q.pageSize };
  });

  app.post('/v1/webmail/folders', async (req) => {
    const s = session(req);
    const body = z
      .object({ name: z.string().trim().min(1).max(100).regex(/^[^/\\*%"]+$/, 'Folder names cannot contain / \\ * % or "') })
      .parse(req.body);
    return call(deps, req, () => deps.connector.createFolder(s, body.name));
  });

  app.post('/v1/webmail/folders/delete', async (req) => {
    const s = session(req);
    const body = z.object({ path: folderSchema }).parse(req.body);
    try {
      await call(deps, req, () => deps.connector.deleteFolder(s, body.path));
    } catch (err) {
      if (err instanceof Error && err.message === 'SPECIAL_FOLDER') {
        throw new ProblemError(409, 'SPECIAL_FOLDER', 'Built-in folders cannot be deleted.');
      }
      throw err;
    }
    return { ok: true };
  });

  app.get<{ Params: { uid: string } }>('/v1/webmail/messages/:uid', async (req) => {
    const s = session(req);
    const uid = z.coerce.number().int().positive().parse(req.params.uid);
    const q = z
      .object({ folder: folderSchema.default('INBOX'), images: z.enum(['0', '1']).default('0') })
      .parse(req.query);
    const m = await call(deps, req, () => deps.connector.getMessage(s, q.folder, uid, true));
    if (!m) throw new ProblemError(404, 'MESSAGE_NOT_FOUND', 'This message no longer exists.');
    const inline = new Map<string, string>();
    for (const img of m.inline) {
      if (img.content.length <= MAX_INLINE_IMAGE_BYTES && /^image\/(png|jpe?g|gif|webp)$/i.test(img.contentType)) {
        inline.set(img.contentId, `data:${img.contentType};base64,${img.content.toString('base64')}`);
      }
    }
    const clean = m.html ? sanitizeEmailHtml(m.html, { allowRemoteImages: q.images === '1', inline }) : null;
    const { inline: _inline, html: _html, ...rest } = m;
    return { message: { ...rest, html: clean?.html ?? null, blockedImages: clean?.blockedImages ?? 0 } };
  });

  app.get<{ Params: { uid: string; index: string } }>('/v1/webmail/messages/:uid/attachments/:index', async (req, reply) => {
    const s = session(req);
    const uid = z.coerce.number().int().positive().parse(req.params.uid);
    const index = z.coerce.number().int().min(0).max(1000).parse(req.params.index);
    const { folder } = z.object({ folder: folderSchema.default('INBOX') }).parse(req.query);
    const a = await call(deps, req, () => deps.connector.getAttachment(s, folder, uid, index));
    if (!a) throw new ProblemError(404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found.');
    const safeName = a.filename.replace(/[\r\n"\\]/g, '_').slice(0, 200);
    // Always a download, never rendered by the browser (an HTML attachment must not run on our origin).
    return reply
      .header('Content-Type', 'application/octet-stream')
      .header('Content-Disposition', `attachment; filename="${safeName.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(safeName)}`)
      .header('X-Content-Type-Options', 'nosniff')
      .send(a.content);
  });

  app.post('/v1/webmail/messages/flags', async (req) => {
    const s = session(req);
    const body = z
      .object({ folder: folderSchema, uids: uidListSchema, seen: z.boolean().optional(), flagged: z.boolean().optional() })
      .parse(req.body);
    await call(deps, req, () => deps.connector.setFlags(s, body.folder, body.uids, { seen: body.seen, flagged: body.flagged }));
    return { ok: true };
  });

  app.post('/v1/webmail/messages/move', async (req) => {
    const s = session(req);
    const body = z.object({ folder: folderSchema, uids: uidListSchema, to: folderSchema }).parse(req.body);
    await call(deps, req, () => deps.connector.move(s, body.folder, body.uids, body.to));
    return { ok: true };
  });

  app.post('/v1/webmail/messages/delete', async (req) => {
    const s = session(req);
    const body = z.object({ folder: folderSchema, uids: uidListSchema }).parse(req.body);
    await call(deps, req, () => deps.connector.remove(s, body.folder, body.uids));
    return { ok: true };
  });

  /** Validate and clean a message from the editor (shared by send and save-draft). */
  function outgoing(raw: unknown) {
    const body = z
      .object({
        to: emailListSchema.default([]),
        cc: emailListSchema.default([]),
        bcc: emailListSchema.default([]),
        subject: z.string().max(998).default(''),
        text: z.string().max(2_000_000).default(''),
        /** Formatted body from the editor; cleaned here, and `text` is sent alongside as the plain version. */
        html: z.string().max(4_000_000).optional(),
        inReplyTo: z.string().max(998).optional(),
        references: z.array(z.string().max(998)).max(100).optional(),
        /** The draft this message was written from (removed once sent / replaced when saved again). */
        draftUid: z.number().int().positive().optional(),
        /** Attachments of the draft (by position) to keep; read from the mail server, not re-uploaded. */
        keepAttachments: z.array(z.number().int().min(0).max(99)).max(20).default([]),
        attachments: z
          .array(
            z.object({
              filename: z.string().trim().min(1).max(200),
              contentType: z.string().trim().max(200).default('application/octet-stream'),
              contentBase64: z.string().max(21 * 1024 * 1024),
            }),
          )
          .max(20)
          .default([]),
      })
      .parse(raw);
    if (body.to.length + body.cc.length + body.bcc.length > 100) {
      throw new ProblemError(422, 'TOO_MANY_RECIPIENTS', 'Send to at most 100 recipients at a time.');
    }
    const attachments = body.attachments.map((a) => ({
      filename: a.filename.replace(/[\r\n]/g, ' '),
      contentType: /^[\w.+-]+\/[\w.+-]+$/.test(a.contentType) ? a.contentType : 'application/octet-stream',
      content: Buffer.from(a.contentBase64, 'base64'),
    }));
    if (attachments.reduce((n, a) => n + a.content.length, 0) > MAX_ATTACHMENTS_BYTES) {
      throw new ProblemError(413, 'ATTACHMENTS_TOO_LARGE', 'Attachments can be at most 15 MB in total.');
    }
    // Header injection guard: no line breaks in single-line headers.
    const oneLine = (v: string | undefined) => v?.replace(/[\r\n]+/g, ' ');
    return {
      draftUid: body.draftUid,
      keepAttachments: body.draftUid ? body.keepAttachments : [],
      message: {
        to: body.to,
        cc: body.cc,
        bcc: body.bcc,
        subject: oneLine(body.subject) ?? '',
        text: body.text,
        html: body.html ? sanitizeEmailHtml(body.html, { allowRemoteImages: true, inline: new Map() }).html : undefined,
        inReplyTo: oneLine(body.inReplyTo),
        references: body.references?.map((r) => oneLine(r)!),
        attachments,
      },
    };
  }

  /** Add the draft's kept attachments (fetched server-to-server from the mailbox) and re-check the size limit. */
  async function withKept(
    s: WebmailCredentials,
    req: FastifyRequest,
    o: ReturnType<typeof outgoing>,
  ): Promise<ReturnType<typeof outgoing>['message']> {
    if (!o.draftUid || o.keepAttachments.length === 0) return o.message;
    const kept = await call(deps, req, () => deps.connector.draftAttachments(s, o.draftUid!, o.keepAttachments));
    if (!kept) throw new ProblemError(409, 'DRAFT_CHANGED', 'This draft was changed or deleted elsewhere. Attach the files again.');
    const attachments = [...kept, ...o.message.attachments];
    if (attachments.reduce((n, a) => n + a.content.length, 0) > MAX_ATTACHMENTS_BYTES) {
      throw new ProblemError(413, 'ATTACHMENTS_TOO_LARGE', 'Attachments can be at most 15 MB in total.');
    }
    return { ...o.message, attachments: attachments as typeof o.message.attachments };
  }

  app.post('/v1/webmail/send', { bodyLimit: 22 * 1024 * 1024 }, async (req) => {
    const s = session(req);
    const o = outgoing(req.body);
    const { draftUid } = o;
    if (o.message.to.length === 0) throw new ProblemError(422, 'NO_RECIPIENTS', 'Add at least one recipient.');
    const message = await withKept(s, req, o);
    const res = await call(deps, req, () => deps.connector.send(s, { name: s.displayName, address: s.address }, message));
    // The draft it came from is no longer needed (best effort: the message has gone out).
    if (draftUid) await deps.connector.deleteDrafts(s, [draftUid]).catch(() => undefined);
    return { ok: true, messageId: res.messageId };
  });

  app.post('/v1/webmail/drafts', { bodyLimit: 22 * 1024 * 1024 }, async (req) => {
    const s = session(req);
    const o = outgoing(req.body);
    const { draftUid } = o;
    const message = await withKept(s, req, o);
    const res = await call(deps, req, () => deps.connector.saveDraft(s, { name: s.displayName, address: s.address }, message, draftUid));
    return { ok: true, ...res };
  });

  app.post('/v1/webmail/drafts/delete', async (req) => {
    const s = session(req);
    const body = z.object({ uids: uidListSchema }).parse(req.body);
    await call(deps, req, () => deps.connector.deleteDrafts(s, body.uids));
    return { ok: true };
  });
}
