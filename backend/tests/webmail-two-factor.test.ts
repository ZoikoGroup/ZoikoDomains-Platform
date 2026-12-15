import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { MemoryMailStore } from '../src/mail/store.js';
import { MailboxVault, WebmailTickets } from '../src/mail/vault.js';
import { ProblemError } from '../src/services/errors.js';
import { generateTotpCode } from '../src/services/totp.js';
import { WebmailAuthError, type WebmailConnector } from '../src/webmail/connector.js';
import { registerWebmailRoutes } from '../src/webmail/routes.js';
import { WebmailSessions } from '../src/webmail/sessions.js';
import { WebmailLoginChallenges, WebmailTwoFactor } from '../src/webmail/two-factor.js';

const ADDRESS = 'ada@example.com';
const PASSWORD = 'Old-pass-123';

async function setup() {
  let now = Date.UTC(2026, 11, 15, 10, 0, 0);
  const clock = () => now;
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
  const connector = {
    verify: async (c: { password: string }) => {
      if (c.password !== PASSWORD) throw new WebmailAuthError();
    },
  } as unknown as WebmailConnector;
  const vault = new MailboxVault(mailStore, 'v'.repeat(40));
  const tickets = new WebmailTickets();
  const twoFactor = new WebmailTwoFactor(mailStore, clock);
  const loginChallenges = new WebmailLoginChallenges(undefined, undefined, clock);
  const app = Fastify();
  app.setErrorHandler((error, _req, reply) => {
    const err = error as Error;
    if (err instanceof ProblemError) return reply.status(err.status).send({ title: err.code, detail: err.message });
    return reply.status(err.name === 'ZodError' ? 422 : 500).send({ title: err.name, detail: err.message });
  });
  registerWebmailRoutes(app, {
    connector,
    sessions: new WebmailSessions(undefined),
    mailStore,
    isProd: false,
    vault,
    tickets,
    twoFactor,
    loginChallenges,
  });
  await app.ready();
  const cookieOf = (res: { headers: Record<string, unknown> }) =>
    ([] as string[])
      .concat(res.headers['set-cookie'] as string[])
      .filter(Boolean)
      .map((c) => c.split(';')[0])
      .join('; ');
  const login = () => app.inject({ method: 'POST', url: '/v1/webmail/login', payload: { address: ADDRESS, password: PASSWORD } });

  /** Signs in (2FA off) and turns two-factor on; returns the secret and backup codes. */
  async function turnOn() {
    const cookie = cookieOf(await login());
    const s = (await app.inject({ method: 'POST', url: '/v1/webmail/2fa/setup', headers: { cookie }, payload: {} })).json();
    expect(s.qrDataUrl).toMatch(/^data:image\/png/);
    const bad = await app.inject({ method: 'POST', url: '/v1/webmail/2fa/enable', headers: { cookie }, payload: { secret: s.secret, code: '000000' } });
    expect(bad.statusCode).toBe(400);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webmail/2fa/enable',
      headers: { cookie },
      payload: { secret: s.secret, code: generateTotpCode(s.secret, now) },
    });
    expect(res.statusCode).toBe(200);
    const backupCodes = res.json().backupCodes as string[];
    expect(backupCodes).toHaveLength(10);
    return { cookie, secret: s.secret as string, backupCodes };
  }

  return { app, mailStore, tickets, vault, cookieOf, login, turnOn, tick: (ms: number) => (now += ms), now: () => now };
}

describe('webmail two-step verification', () => {
  it('direct sign-in asks for a code once turned on; each code works once', async () => {
    const t = await setup();
    const { secret } = await t.turnOn();
    t.tick(60_000);

    const first = await t.login();
    expect(first.statusCode).toBe(200);
    const { requiresTwoFactor, challenge } = first.json();
    expect(requiresTwoFactor).toBe(true);
    expect(t.cookieOf(first)).toBe(''); // no session before the code

    let res = await t.app.inject({ method: 'POST', url: '/v1/webmail/login/2fa', payload: { challenge, code: '123456' } });
    expect(res.json().title).toBe('INVALID_TWO_FACTOR_CODE');

    const code = generateTotpCode(secret, t.now());
    res = await t.app.inject({ method: 'POST', url: '/v1/webmail/login/2fa', payload: { challenge, code } });
    expect(res.statusCode).toBe(200);
    const session = await t.app.inject({ method: 'GET', url: '/v1/webmail/session', headers: { cookie: t.cookieOf(res) } });
    expect(session.json().address).toBe(ADDRESS);

    // The challenge is finished, and the same code cannot be replayed on a new sign-in.
    res = await t.app.inject({ method: 'POST', url: '/v1/webmail/login/2fa', payload: { challenge, code } });
    expect(res.json().title).toBe('TWO_FACTOR_EXPIRED');
    const again = (await t.login()).json().challenge;
    res = await t.app.inject({ method: 'POST', url: '/v1/webmail/login/2fa', payload: { challenge: again, code } });
    expect(res.json().title).toBe('INVALID_TWO_FACTOR_CODE');
  });

  it('a backup code works once', async () => {
    const t = await setup();
    const { backupCodes } = await t.turnOn();
    const c1 = (await t.login()).json().challenge;
    let res = await t.app.inject({ method: 'POST', url: '/v1/webmail/login/2fa', payload: { challenge: c1, code: backupCodes[0] } });
    expect(res.statusCode).toBe(200);
    const cookie1 = t.cookieOf(res);
    const c2 = (await t.login()).json().challenge;
    res = await t.app.inject({ method: 'POST', url: '/v1/webmail/login/2fa', payload: { challenge: c2, code: backupCodes[0] } });
    expect(res.statusCode).toBe(401);
    const status = await t.app.inject({ method: 'GET', url: '/v1/webmail/2fa', headers: { cookie: cookie1 } });
    expect(status.json()).toEqual({ enabled: true, backupCodesLeft: 9 });
  });

  it('a challenge stops after 5 wrong tries and expires after 5 minutes', async () => {
    const t = await setup();
    const { secret } = await t.turnOn();
    t.tick(60_000);
    const c = (await t.login()).json().challenge;
    for (let i = 0; i < 5; i++) {
      await t.app.inject({ method: 'POST', url: '/v1/webmail/login/2fa', payload: { challenge: c, code: '000000' } });
    }
    let res = await t.app.inject({ method: 'POST', url: '/v1/webmail/login/2fa', payload: { challenge: c, code: generateTotpCode(secret, t.now()) } });
    expect(res.json().title).toBe('TWO_FACTOR_EXPIRED');

    const late = (await t.login()).json().challenge;
    t.tick(6 * 60_000);
    res = await t.app.inject({ method: 'POST', url: '/v1/webmail/login/2fa', payload: { challenge: late, code: generateTotpCode(secret, t.now()) } });
    expect(res.json().title).toBe('TWO_FACTOR_EXPIRED');
  });

  it('"Open webmail" (SSO) skips the code', async () => {
    const t = await setup();
    await t.turnOn(); // the first sign-in saved the password in the vault
    const res = await t.app.inject({ method: 'POST', url: '/v1/webmail/sso', payload: { ticket: t.tickets.issue(ADDRESS) } });
    expect(res.statusCode).toBe(200);
    expect(res.json().address).toBe(ADDRESS);
  });

  it('turning off needs the password and a code; then sign-in is one step again', async () => {
    const t = await setup();
    const { cookie, secret } = await t.turnOn();
    t.tick(60_000);
    let res = await t.app.inject({
      method: 'POST',
      url: '/v1/webmail/2fa/disable',
      headers: { cookie },
      payload: { password: 'wrong', code: generateTotpCode(secret, t.now()) },
    });
    expect(res.json().title).toBe('CURRENT_PASSWORD_WRONG');
    res = await t.app.inject({
      method: 'POST',
      url: '/v1/webmail/2fa/disable',
      headers: { cookie },
      payload: { password: PASSWORD, code: generateTotpCode(secret, t.now()) },
    });
    expect(res.statusCode).toBe(200);
    expect((await t.login()).json().requiresTwoFactor).toBeUndefined();
  });
});
