import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { MailHostAdapter } from '../src/mail/host.js';
import { MemoryMailStore } from '../src/mail/store.js';
import { MailboxVault, WebmailTickets } from '../src/mail/vault.js';
import { ProblemError } from '../src/services/errors.js';
import { WebmailAuthError, type WebmailConnector } from '../src/webmail/connector.js';
import { registerWebmailRoutes } from '../src/webmail/routes.js';
import { WebmailSessions } from '../src/webmail/sessions.js';

const ADDRESS = 'ada@example.com';
const KEY = 'v'.repeat(40);

describe('MailboxVault', () => {
  it('stores passwords encrypted and bound to the address', async () => {
    const store = new MemoryMailStore();
    const vault = new MailboxVault(store, KEY);
    await vault.save(ADDRESS, 'S3cret-pass!');
    const raw = await store.getMailboxSecret(ADDRESS);
    expect(raw).not.toContain('S3cret');
    expect(await vault.load(ADDRESS)).toBe('S3cret-pass!');
    // Copied to another mailbox it does not decrypt; another key cannot read it.
    await store.saveMailboxSecret('eve@example.com', raw!);
    expect(await vault.load('eve@example.com')).toBeNull();
    expect(await new MailboxVault(store, 'x'.repeat(40)).load(ADDRESS)).toBeNull();
    await vault.forget(ADDRESS);
    expect(await vault.load(ADDRESS)).toBeNull();
  });

  it('refuses a short key', () => {
    expect(() => new MailboxVault(new MemoryMailStore(), 'short')).toThrow();
  });
});

describe('WebmailTickets', () => {
  it('are single-use and expire', () => {
    let t = 1_000;
    const tickets = new WebmailTickets(60_000, () => t);
    const a = tickets.issue(ADDRESS);
    expect(tickets.redeem(a)).toBe(ADDRESS);
    expect(tickets.redeem(a)).toBeNull();
    const b = tickets.issue(ADDRESS);
    t += 61_000;
    expect(tickets.redeem(b)).toBeNull();
  });
});

async function setup() {
  const mailStore = new MemoryMailStore();
  await mailStore.createMailbox({
    tenantId: 't1',
    mailDomainId: 'd1',
    localPart: 'ada',
    address: ADDRESS,
    displayName: 'Ada',
    status: 'ACTIVE',
    extraStorageGb: 0,
    usedMb: 0,
    suspendedByBilling: false,
    providerRef: 'ref-1',
    recoveryEmail: null,
  });
  let serverPassword = 'Old-pass-123';
  const connector = {
    verify: async (c: { password: string }) => {
      if (c.password !== serverPassword) throw new WebmailAuthError();
    },
  } as unknown as WebmailConnector;
  const host = {
    setPassword: async (_ref: string, pw: string) => {
      serverPassword = pw;
    },
  } as unknown as MailHostAdapter;
  const vault = new MailboxVault(mailStore, KEY);
  const tickets = new WebmailTickets();
  const sessions = new WebmailSessions(undefined);
  const app = Fastify();
  app.setErrorHandler((error, _req, reply) => {
    const err = error as Error;
    if (err instanceof ProblemError) return reply.status(err.status).send({ title: err.code, detail: err.message });
    return reply.status(err.name === 'ZodError' ? 422 : 500).send({ title: err.name, detail: err.message });
  });
  registerWebmailRoutes(app, { connector, sessions, mailStore, isProd: false, vault, tickets, mailHost: host });
  await app.ready();
  const cookieOf = (res: { headers: Record<string, unknown> }) => {
    const set = ([] as string[]).concat(res.headers['set-cookie'] as string[]);
    return set.map((c) => c.split(';')[0]).join('; ');
  };
  return { app, vault, tickets, sessions, mailStore, cookieOf, serverPassword: () => serverPassword };
}

describe('one-click webmail and change password', () => {
  it('saves the password at sign-in, then opens webmail from a ticket without it', async () => {
    const t = await setup();
    // No saved password yet: asks for it once.
    let res = await t.app.inject({ method: 'POST', url: '/v1/webmail/sso', payload: { ticket: t.tickets.issue(ADDRESS) } });
    expect(res.statusCode).toBe(409);
    expect(res.json().title).toBe('WEBMAIL_PASSWORD_NEEDED');

    res = await t.app.inject({ method: 'POST', url: '/v1/webmail/login', payload: { address: ADDRESS, password: 'Old-pass-123' } });
    expect(res.statusCode).toBe(200);
    expect(await t.vault.load(ADDRESS)).toBe('Old-pass-123');

    const ticket = t.tickets.issue(ADDRESS);
    res = await t.app.inject({ method: 'POST', url: '/v1/webmail/sso', payload: { ticket } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ address: ADDRESS, displayName: 'Ada' });
    const session = await t.app.inject({ method: 'GET', url: '/v1/webmail/session', headers: { cookie: t.cookieOf(res) } });
    expect(session.json().address).toBe(ADDRESS);

    // Tickets are single-use.
    res = await t.app.inject({ method: 'POST', url: '/v1/webmail/sso', payload: { ticket } });
    expect(res.statusCode).toBe(401);
  });

  it('changes the password inside webmail, keeps this browser signed in and updates the saved one', async () => {
    const t = await setup();
    const login = await t.app.inject({ method: 'POST', url: '/v1/webmail/login', payload: { address: ADDRESS, password: 'Old-pass-123' } });
    const cookie = t.cookieOf(login);

    let res = await t.app.inject({
      method: 'POST',
      url: '/v1/webmail/password/change',
      headers: { cookie },
      payload: { current: 'wrong', password: 'NewPass!4567' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().title).toBe('CURRENT_PASSWORD_WRONG');

    res = await t.app.inject({
      method: 'POST',
      url: '/v1/webmail/password/change',
      headers: { cookie },
      payload: { current: 'Old-pass-123', password: 'NewPass!4567' },
    });
    expect(res.statusCode).toBe(200);
    expect(t.serverPassword()).toBe('NewPass!4567');
    expect(await t.vault.load(ADDRESS)).toBe('NewPass!4567');
    // Old session is gone, the new cookie works.
    expect((await t.app.inject({ method: 'GET', url: '/v1/webmail/session', headers: { cookie } })).statusCode).toBe(401);
    expect((await t.app.inject({ method: 'GET', url: '/v1/webmail/session', headers: { cookie: t.cookieOf(res) } })).statusCode).toBe(200);

    // One-click still works with the new password.
    res = await t.app.inject({ method: 'POST', url: '/v1/webmail/sso', payload: { ticket: t.tickets.issue(ADDRESS) } });
    expect(res.statusCode).toBe(200);
  });
});

describe('suspended mailboxes', () => {
  it('tell the user to contact their domain admin on sign-in, one-click and forgotten password', async () => {
    const t = await setup();
    await t.app.inject({ method: 'POST', url: '/v1/webmail/login', payload: { address: ADDRESS, password: 'Old-pass-123' } });
    const [box] = await t.mailStore.listMailboxes('t1');
    await t.mailStore.updateMailbox('t1', box!.mailboxId, { status: 'SUSPENDED' });

    const expectSuspended = (res: { statusCode: number; json: () => { title: string; detail: string } }) => {
      expect(res.statusCode).toBe(403);
      expect(res.json().title).toBe('MAILBOX_SUSPENDED');
      expect(res.json().detail).toMatch(/Contact your domain admin/);
    };
    expectSuspended(await t.app.inject({ method: 'POST', url: '/v1/webmail/login', payload: { address: ADDRESS, password: 'Old-pass-123' } }));
    expectSuspended(await t.app.inject({ method: 'POST', url: '/v1/webmail/sso', payload: { ticket: t.tickets.issue(ADDRESS) } }));
    expectSuspended(await t.app.inject({ method: 'POST', url: '/v1/webmail/password/forgot', payload: { address: ADDRESS } }));
  });
});
