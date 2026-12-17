import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import type { RegistrarCallLog } from '../src/registrar/types.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { RegistrarDiagnostics } from '../src/services/registrar-diagnostics.js';
import { MemoryStore } from '../src/store/memory.js';

async function createCustomer(app: ReturnType<typeof buildApp>, email: string) {
  const signup = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'F', lastName: 'U', email, password: 'StrongPassword1!' },
      profile: {
        accountType: 'personal',
        country: 'US',
        phoneCountryCode: 'US',
        phoneDialCode: '+1',
        phoneNumber: '4155551234',
        addressLine1: '100 Market St',
        city: 'San Francisco',
        stateRegion: 'CA',
        postalCode: '94105',
        acceptedTerms: true,
      },
    },
  });
  const { devPreviewCode } = signup.json() as { devPreviewCode: string };
  const verify = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup/verify-otp',
    payload: { email, code: devPreviewCode },
  });
  const setCookie = verify.headers['set-cookie'];
  const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;
  await app.inject({
    method: 'POST',
    url: '/v1/auth/signup/complete',
    headers: { cookie },
    payload: { twoFactorEnabled: false },
  });
  return cookie;
}

const DAY = 24 * 60 * 60 * 1000;

/** A registrar that reports its API calls and a balance we control. */
class ObservedRegistrar extends FakeRegistrarAdapter {
  emit?: (e: RegistrarCallLog) => void;
  balance: { amount: number; currency: string } | null = { amount: 500, currency: 'EUR' };
  setCallObserver(fn: (e: RegistrarCallLog) => void) {
    this.emit = fn;
  }
  async getAccountBalance() {
    return this.balance;
  }
  call(over: Partial<RegistrarCallLog> = {}) {
    this.emit?.({ at: new Date().toISOString(), accountId: 'fake-a', method: 'GET', operation: 'GET /domains', status: 200, ok: true, durationMs: 120, error: null, ...over });
  }
}

async function harness() {
  const store = new MemoryStore();
  await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  const registrar = new ObservedRegistrar();
  const domains = new DomainService(store, registrar);
  const sent: Array<{ to: string; subject: string; detail: string }> = [];
  const email = { sendSystemAlert: async (m: { to: string; subject: string; detail: string }) => void sent.push(m) } as never;
  const diag = new RegistrarDiagnostics(store, registrar, email, 'ops@example.com', { info: () => undefined, warn: () => undefined, error: () => undefined });
  diag.observe();
  const app = buildApp(domains, new AuthService(store, { exposeDevPreviewOtp: true }), { store, registrar, registrarDiagnostics: diag });
  const ownerCookie = await createCustomer(app, 'reg-owner@example.com');
  const owner = (await store.findUserByEmail('reg-owner@example.com'))!;
  const adminCookie = await createCustomer(app, 'reg-admin@example.com');
  const admin = (await store.findUserByEmail('reg-admin@example.com'))!;
  await store.updateUser(admin.userId, { role: 'admin', twoFactorEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXPJBSWY3DP' } as never);
  const supportCookie = await createCustomer(app, 'reg-support@example.com');
  const support = (await store.findUserByEmail('reg-support@example.com'))!;
  await store.updateUser(support.userId, { role: 'admin', twoFactorEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXPJBSWY3DP' } as never);
  await store.setAdminRole(support.userId, 'support');
  const { operation } = await domains.register({ tenantId: owner.tenantId, idempotencyKey: 'seed:sync.com', domainName: 'sync.com', years: 1, expectedPriceMinor: 1299, currency: 'USD' });
  return { app, store, registrar, diag, sent, ownerCookie, adminCookie, supportCookie, owner, domainId: operation.domainId! };
}

describe('Registrar diagnostics', () => {
  it('records API calls and reports failures, slow calls and timing', async () => {
    const h = await harness();
    h.registrar.call({ durationMs: 80 });
    h.registrar.call({ durationMs: 4200, operation: 'POST /domains' });
    h.registrar.call({ ok: false, status: 400, error: 'Domain not available', operation: 'POST /domains', durationMs: 300 });
    const get = (q = '') => h.app.inject({ method: 'GET', url: `/v1/admin/registrar/calls${q}`, headers: { cookie: h.supportCookie } });
    expect((await get()).json().calls).toHaveLength(3);
    expect((await get('?failed=1')).json().calls).toEqual([expect.objectContaining({ ok: false, error: 'Domain not available' })]);
    expect((await get('?slowMs=1000')).json().calls).toEqual([expect.objectContaining({ durationMs: 4200 })]);
    const ov = (await h.app.inject({ method: 'GET', url: '/v1/admin/registrar', headers: { cookie: h.supportCookie } })).json();
    expect(ov.stats).toMatchObject({ total: 3, failed: 1, maxMs: 4200 });
    expect(ov.stats.byOperation[0]).toMatchObject({ operation: 'POST /domains', failed: 1 });
    expect(ov.balance).toMatchObject({ available: true, amount: 500, currency: 'EUR' });
    expect(ov.canManage).toBe(false);
    expect((await h.app.inject({ method: 'GET', url: '/v1/admin/registrar', headers: { cookie: h.ownerCookie } })).statusCode).toBe(403);
    await h.app.close();
  });

  it('only a super admin can set alert limits, which are validated', async () => {
    const h = await harness();
    const put = (cookie: string, payload: unknown) => h.app.inject({ method: 'PUT', url: '/v1/admin/registrar/thresholds', headers: { cookie }, payload: payload as object });
    expect((await put(h.supportCookie, { warnBelow: 100, criticalBelow: 20 })).statusCode).toBe(403);
    expect((await put(h.adminCookie, { warnBelow: 10, criticalBelow: 50 })).statusCode).toBe(422);
    expect((await put(h.adminCookie, { warnBelow: -1, criticalBelow: null })).statusCode).toBe(422);
    const ok = await put(h.adminCookie, { warnBelow: 100, criticalBelow: 20 });
    expect(ok.statusCode).toBe(200);
    expect((await h.app.inject({ method: 'GET', url: '/v1/admin/registrar', headers: { cookie: h.adminCookie } })).json().thresholds).toEqual({ warnBelow: 100, criticalBelow: 20 });
    await h.app.close();
  });

  it('emails a low-balance alert once, again only when it gets worse, and stays quiet when topped up', async () => {
    const h = await harness();
    await h.diag.saveThresholds({ warnBelow: 100, criticalBelow: 20 }, 'a');
    expect(await h.diag.checkAlerts()).toEqual([]); // 500: fine
    h.registrar.balance = { amount: 80, currency: 'EUR' };
    expect(await h.diag.checkAlerts()).toEqual(['Zoiko Domains: registrar balance low']);
    expect(await h.diag.checkAlerts()).toEqual([]); // same level, same day
    h.registrar.balance = { amount: 10, currency: 'EUR' };
    expect(await h.diag.checkAlerts()).toEqual(['Zoiko Domains: registrar balance critically low']);
    expect(h.sent.map((m) => m.to)).toEqual(['ops@example.com', 'ops@example.com']);
    h.registrar.balance = { amount: 900, currency: 'EUR' };
    await h.diag.checkAlerts();
    h.registrar.balance = { amount: 50, currency: 'EUR' };
    expect(await h.diag.checkAlerts()).toHaveLength(1); // resets once topped up
    await h.app.close();
  });

  it('shows the balance as unavailable instead of failing', async () => {
    const h = await harness();
    h.registrar.balance = null;
    const ov = (await h.app.inject({ method: 'GET', url: '/v1/admin/registrar?refreshBalance=1', headers: { cookie: h.supportCookie } })).json();
    expect(ov.balance.available).toBe(false);
    await h.app.close();
  });

  it('alerts when most recent calls fail', async () => {
    const h = await harness();
    for (let i = 0; i < 10; i++) h.registrar.call({ ok: i < 3, status: i < 3 ? 200 : 500, error: i < 3 ? null : 'boom' });
    expect(await h.diag.checkAlerts()).toEqual(['Zoiko Domains: registrar calls are failing']);
    expect(await h.diag.checkAlerts()).toEqual([]);
    await h.app.close();
  });

  it('force-sync previews the differences, then applies them with a reason and an audit entry', async () => {
    const h = await harness();
    const farExpiry = new Date(Date.now() + 400 * DAY).toISOString();
    h.registrar.setStatus('sync.com', 'ACTIVE', farExpiry);
    const post = (cookie: string, payload: unknown) => h.app.inject({ method: 'POST', url: '/v1/admin/registrar/sync', headers: { cookie }, payload: payload as object });
    expect((await post(h.supportCookie, { domainName: 'sync.com' })).statusCode).toBe(403);
    expect((await post(h.adminCookie, { domainName: 'nobody.com' })).statusCode).toBe(404);
    const preview = (await post(h.adminCookie, { domainName: 'sync.com' })).json();
    expect(preview.applied).toBe(false);
    expect(preview.changes).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'expiresAt', registrar: farExpiry })]));
    expect((await h.store.getDomain(h.owner.tenantId, h.domainId))!.expiresAt).not.toBe(farExpiry);
    expect((await post(h.adminCookie, { domainName: 'sync.com', apply: true })).statusCode).toBe(422);
    const done = (await post(h.adminCookie, { domainName: 'sync.com', apply: true, reason: 'Registrar shows a renewal we missed' })).json();
    expect(done.applied).toBe(true);
    expect(new Date((await h.store.getDomain(h.owner.tenantId, h.domainId))!.expiresAt!).getTime()).toBe(new Date(farExpiry).getTime());
    const audit = await h.store.listAuditLogs?.(20);
    if (audit) expect(audit.some((a: { action: string }) => a.action === 'DOMAIN_FORCE_SYNCED')).toBe(true);
    const again = (await post(h.adminCookie, { domainName: 'sync.com' })).json();
    expect(again.changes.find((c: { field: string }) => c.field === 'expiresAt')).toBeUndefined();
    await h.app.close();
  });
});

import { OpenproviderAdapter } from '../src/registrar/openprovider.js';

describe('Openprovider call log', () => {
  it('records each call with timing, hides domain names and ids, and never stores credentials', async () => {
    const calls: RegistrarCallLog[] = [];
    const fetchFn = (async (url: string, init?: { body?: string }) => {
      if (url.endsWith('/auth/login')) return new Response(JSON.stringify({ code: 0, data: { token: 'secret-token' } }), { status: 200 });
      if (url.includes('/domains/123/renew')) return new Response(JSON.stringify({ code: 0, desc: 'Nope', data: {} }), { status: 200 });
      if (url.includes('/domains?')) return new Response(JSON.stringify({ code: 0, data: { results: [] } }), { status: 200 });
      return new Response(JSON.stringify({ code: 500, desc: 'Broken' }), { status: 500 });
    }) as unknown as typeof fetch;
    const op = new OpenproviderAdapter({ baseUrl: 'https://api.example.test/v1beta', username: 'user', password: 'super-secret-pw', fetchFn });
    op.setCallObserver((e) => calls.push(e));
    await op.getDomain('private-customer.com');
    expect(calls.map((c) => c.operation)).toEqual(['POST /auth/login', 'GET /domains']);
    await expect(op.getAccountBalance()).rejects.toBeTruthy();
    const failed = calls.at(-1)!;
    expect(failed).toMatchObject({ ok: false, operation: 'GET /resellers' });
    expect(failed.error).toBeTruthy();
    expect(JSON.stringify(calls)).not.toMatch(/private-customer|super-secret-pw|secret-token/);
    for (const c of calls) expect(c.durationMs).toBeGreaterThanOrEqual(0);
  });
});
