import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { MemoryStore } from '../src/store/memory.js';
import { MemoryZalfieEntitlementStore, type ZalfieEntitlementInput } from '../src/zalfie/entitlement-store.js';
import { ACCESS_BY_STATE, ZalfieEntitlementService } from '../src/zalfie/entitlements.js';

const DAY = 24 * 60 * 60 * 1000;

async function harness(startAt = '2026-12-23T10:00:00Z') {
  let now = new Date(startAt);
  const store = new MemoryStore();
  await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  const registrar = new FakeRegistrarAdapter();
  const domains = new DomainService(store, registrar);
  const ents = new MemoryZalfieEntitlementStore();
  const service = new ZalfieEntitlementService(ents, store, { now: () => now });
  let n = 0;
  const addDomain = async (tenantId: string, name = `site-${++n}.com`) => {
    const { operation } = await domains.register({
      tenantId, idempotencyKey: `seed:${tenantId}:${name}`, domainName: name, years: 1, expectedPriceMinor: 1299, currency: 'USD',
    });
    return { domainId: operation.domainId!, name };
  };
  const paid = (tenantId: string, domainId: string, over: Partial<ZalfieEntitlementInput> = {}): ZalfieEntitlementInput => ({
    tenantId, domainId, planSku: 'site', planVersion: 1, term: 'annual', status: 'active', source: 'purchase', bundleSku: null,
    periodStart: now.toISOString(), periodEnd: new Date(now.getTime() + 365 * DAY).toISOString(), graceUntil: null,
    nextCreditRefreshAt: null, cancelAtPeriodEnd: false, exportUntil: null, ...over,
  });
  return { store, service, ents, addDomain, paid, advance: (ms: number) => { now = new Date(now.getTime() + ms); }, setNow: (d: Date) => { now = d; } };
}

describe('Zalfie access: a new domain', () => {
  it('may start the free preview, but not publish or use a custom domain', async () => {
    const h = await harness();
    const { domainId } = await h.addDomain('tenant-a');
    const e = await h.service.getEffective('tenant-a', domainId);
    expect(e.state).toBe('none');
    expect(e.access).toMatchObject({ canStartTrial: true, canGenerate: true, canPublish: false, canUseCustomDomain: false, siteLive: false });
    expect(e.plan).toBeNull();
  });
});

describe('Zalfie access: one trial per domain', () => {
  it('starts a 30-day trial, and a second start changes nothing', async () => {
    const h = await harness();
    const { domainId } = await h.addDomain('tenant-a');
    const first = await h.service.startTrial('tenant-a', domainId);
    expect(first.created).toBe(true);
    expect(first.effective.state).toBe('trial');
    expect(first.effective.endsAt).toBe(new Date(new Date('2026-12-23T10:00:00Z').getTime() + 30 * DAY).toISOString());
    expect(first.effective.access).toMatchObject({ canGenerate: true, canPublish: false, canUseCustomDomain: false });
    h.advance(5 * DAY);
    const second = await h.service.startTrial('tenant-a', domainId);
    expect(second.created).toBe(false);
    expect(second.effective.trial!.startedAt).toBe(first.effective.trial!.startedAt);
  });

  it('gives each domain its own trial', async () => {
    const h = await harness();
    const a = await h.addDomain('tenant-a');
    const b = await h.addDomain('tenant-a');
    expect((await h.service.startTrial('tenant-a', a.domainId)).created).toBe(true);
    expect((await h.service.startTrial('tenant-a', b.domainId)).created).toBe(true);
  });

  it('does not let the same domain name restart a trial after it is released and registered again', async () => {
    const h = await harness();
    const first = await h.addDomain('tenant-a', 'same-name.com');
    await h.service.startTrial('tenant-a', first.domainId);
    h.advance(40 * DAY);
    // Domain released, then registered again by someone else: it gets a new domain id.
    const second = await h.addDomain('tenant-b', 'same-name.com').catch(() => null);
    if (second) {
      const r = await h.service.startTrial('tenant-b', second.domainId);
      expect(r.created).toBe(false);
      expect(r.effective.state).toBe('trial_expired');
    }
    // Same guarantee at the storage level, which does not depend on how the domain changed hands.
    const again = await h.ents.startTrial({ domainName: 'SAME-NAME.com', domainId: 'x', tenantId: 'tenant-b', startedAt: new Date().toISOString(), expiresAt: new Date().toISOString() });
    expect(again.created).toBe(false);
    expect(again.trial.tenantId).toBe('tenant-a');
  });

  it('settles a burst of simultaneous starts on exactly one trial', async () => {
    const h = await harness();
    const { domainId } = await h.addDomain('tenant-a');
    const results = await Promise.all(Array.from({ length: 12 }, () => h.service.startTrial('tenant-a', domainId)));
    expect(results.filter((r) => r.created)).toHaveLength(1);
  });
});

describe('Zalfie access: trial expiry', () => {
  it('blocks generating after 30 days and does not allow a restart', async () => {
    const h = await harness();
    const { domainId } = await h.addDomain('tenant-a');
    await h.service.startTrial('tenant-a', domainId);
    h.advance(29 * DAY);
    expect((await h.service.getEffective('tenant-a', domainId)).state).toBe('trial');
    h.advance(2 * DAY);
    const e = await h.service.getEffective('tenant-a', domainId);
    expect(e.state).toBe('trial_expired');
    expect(e.access).toMatchObject({ canStartTrial: false, canGenerate: false, canPublish: false });
    expect((await h.service.startTrial('tenant-a', domainId)).created).toBe(false);
  });
});

describe('Zalfie access: paid plans', () => {
  it('lets a paid customer generate, publish and use a custom domain', async () => {
    const h = await harness();
    const { domainId } = await h.addDomain('tenant-a');
    await h.ents.upsertEntitlement(h.paid('tenant-a', domainId));
    const e = await h.service.getEffective('tenant-a', domainId);
    expect(e.state).toBe('paid');
    expect(e.plan).toEqual({ sku: 'site', version: 1, term: 'annual' });
    expect(e.access).toEqual(ACCESS_BY_STATE.paid);
    expect(await h.service.canPublish('tenant-a', domainId)).toBe(true);
    expect(await h.service.canUseCustomDomain('tenant-a', domainId)).toBe(true);
  });

  it('paid beats a finished trial', async () => {
    const h = await harness();
    const { domainId } = await h.addDomain('tenant-a');
    await h.service.startTrial('tenant-a', domainId);
    h.advance(40 * DAY);
    await h.ents.upsertEntitlement(h.paid('tenant-a', domainId));
    expect((await h.service.getEffective('tenant-a', domainId)).state).toBe('paid');
  });

  it('keeps service in the grace period, then stops', async () => {
    const h = await harness();
    const { domainId } = await h.addDomain('tenant-a');
    const grace = new Date(new Date('2026-12-23T10:00:00Z').getTime() + 5 * DAY).toISOString();
    await h.ents.upsertEntitlement(h.paid('tenant-a', domainId, { status: 'grace', graceUntil: grace, periodEnd: '2026-12-23T00:00:00Z' }));
    expect((await h.service.getEffective('tenant-a', domainId)).state).toBe('grace');
    h.advance(6 * DAY);
    const e = await h.service.getEffective('tenant-a', domainId);
    expect(e.state).toBe('lapsed');
    expect(e.access).toMatchObject({ canGenerate: false, canPublish: false, siteLive: false });
  });

  it('treats an active plan whose period ended more than the grace period ago as lapsed, even if billing has not run yet', async () => {
    const h = await harness();
    const { domainId } = await h.addDomain('tenant-a');
    await h.ents.upsertEntitlement(h.paid('tenant-a', domainId, { periodEnd: '2026-12-10T00:00:00Z' }));
    expect((await h.service.getEffective('tenant-a', domainId)).state).toBe('lapsed');
  });

  it('keeps an active plan whose period just ended in grace, with no gap while billing catches up', async () => {
    const h = await harness();
    const { domainId } = await h.addDomain('tenant-a');
    await h.ents.upsertEntitlement(h.paid('tenant-a', domainId, { periodEnd: '2026-12-22T00:00:00Z' }));
    const e = await h.service.getEffective('tenant-a', domainId);
    expect(e.state).toBe('grace');
    expect(e.access.siteLive).toBe(true);
    expect(e.endsAt).toBe('2026-12-29T00:00:00.000Z');
    h.advance(7 * DAY);
    expect((await h.service.getEffective('tenant-a', domainId)).state).toBe('lapsed');
  });

  it('a cancelled plan stops at the end of the paid period with no grace', async () => {
    const h = await harness();
    const { domainId } = await h.addDomain('tenant-a');
    await h.ents.upsertEntitlement(h.paid('tenant-a', domainId, { periodEnd: '2026-12-22T00:00:00Z', cancelAtPeriodEnd: true }));
    expect((await h.service.getEffective('tenant-a', domainId)).state).toBe('lapsed');
  });

  it('keeps a cancelled plan working until the paid-through date and shows the export deadline once lapsed', async () => {
    const h = await harness();
    const { domainId } = await h.addDomain('tenant-a');
    const end = new Date(new Date('2026-12-23T10:00:00Z').getTime() + 10 * DAY).toISOString();
    const exportUntil = new Date(new Date(end).getTime() + 90 * DAY).toISOString();
    await h.ents.upsertEntitlement(h.paid('tenant-a', domainId, { status: 'cancelled', periodEnd: end, exportUntil, cancelAtPeriodEnd: true }));
    expect((await h.service.getEffective('tenant-a', domainId)).state).toBe('paid');
    h.advance(11 * DAY);
    const e = await h.service.getEffective('tenant-a', domainId);
    expect(e.state).toBe('lapsed');
    expect(e.exportUntil).toBe(exportUntil);
  });
});

describe('Zalfie access: sites that were free before charging', () => {
  it('stay live with no end date', async () => {
    const h = await harness();
    const { domainId } = await h.addDomain('tenant-a');
    await h.ents.upsertEntitlement(h.paid('tenant-a', domainId, { source: 'legacy_free', term: 'none', periodStart: null, periodEnd: null }));
    h.advance(3 * 365 * DAY);
    const e = await h.service.getEffective('tenant-a', domainId);
    expect(e.state).toBe('legacy_free');
    expect(e.access).toMatchObject({ canPublish: true, canGenerate: true, siteLive: true });
  });
});

describe('Zalfie access: privacy between customers', () => {
  it('answers "not found" for another customer\'s domain, and for one that does not exist', async () => {
    const h = await harness();
    const { domainId } = await h.addDomain('tenant-a');
    await expect(h.service.getEffective('tenant-b', domainId)).rejects.toMatchObject({ status: 404 });
    await expect(h.service.startTrial('tenant-b', domainId)).rejects.toMatchObject({ status: 404 });
    await expect(h.service.getEffective('tenant-a', '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ status: 404 });
  });

  it('refuses to change an entitlement that belongs to another account', async () => {
    const h = await harness();
    const { domainId } = await h.addDomain('tenant-a');
    await h.ents.upsertEntitlement(h.paid('tenant-a', domainId));
    await expect(h.ents.upsertEntitlement(h.paid('tenant-b', domainId))).rejects.toThrow(/another account/);
    expect(await h.ents.getEntitlementByDomain('tenant-b', domainId)).toBeNull();
  });
});

describe('Zalfie access rules table', () => {
  it('only lets a domain publish when it is paid, in grace, or grandfathered', () => {
    const canPublish = Object.entries(ACCESS_BY_STATE).filter(([, a]) => a.canPublish).map(([s]) => s).sort();
    expect(canPublish).toEqual(['grace', 'legacy_free', 'paid']);
  });
  it('never lets the free preview publish or use a custom domain', () => {
    for (const s of ['none', 'trial', 'trial_expired'] as const) {
      expect(ACCESS_BY_STATE[s]).toMatchObject({ canPublish: false, canUseCustomDomain: false, siteLive: false });
    }
  });
});

describe('GET /v1/zalfie/account', () => {
  async function signUp(app: ReturnType<typeof buildApp>, email: string) {
    const signup = await app.inject({
      method: 'POST', url: '/v1/auth/signup',
      payload: {
        account: { firstName: 'F', lastName: 'U', email, password: 'StrongPassword1!' },
        profile: {
          accountType: 'personal', country: 'US', phoneCountryCode: 'US', phoneDialCode: '+1', phoneNumber: '4155551234',
          addressLine1: '100 Market St', city: 'San Francisco', stateRegion: 'CA', postalCode: '94105', acceptedTerms: true,
        },
      },
    });
    const { devPreviewCode } = signup.json() as { devPreviewCode: string };
    const verify = await app.inject({ method: 'POST', url: '/v1/auth/signup/verify-otp', payload: { email, code: devPreviewCode } });
    const setCookie = verify.headers['set-cookie'];
    const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;
    await app.inject({ method: 'POST', url: '/v1/auth/signup/complete', headers: { cookie }, payload: { twoFactorEnabled: false } });
    return cookie;
  }

  async function appHarness() {
    const store = new MemoryStore();
    await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
    const registrar = new FakeRegistrarAdapter();
    const domains = new DomainService(store, registrar);
    const ents = new MemoryZalfieEntitlementStore();
    const service = new ZalfieEntitlementService(ents, store);
    const { ZalfieCatalogService } = await import('../src/zalfie/catalog.js');
    const { MemoryZalfieCatalogStore } = await import('../src/zalfie/store.js');
    const app = buildApp(domains, new AuthService(store, { exposeDevPreviewOtp: true }), {
      store, registrar,
      zalfieCatalog: new ZalfieCatalogService(new MemoryZalfieCatalogStore()),
      zalfieEntitlements: service,
    });
    const owner = async (email: string, name: string) => {
      const cookie = await signUp(app, email);
      const u = (await store.findUserByEmail(email))!;
      const { operation } = await domains.register({ tenantId: u.tenantId, idempotencyKey: `seed:${name}`, domainName: name, years: 1, expectedPriceMinor: 1299, currency: 'USD' });
      return { cookie, domainId: operation.domainId!, tenantId: u.tenantId };
    };
    return { app, service, owner };
  }

  it('needs a sign-in', async () => {
    const { app } = await appHarness();
    const res = await app.inject({ method: 'GET', url: '/v1/zalfie/account?domainId=00000000-0000-4000-8000-000000000000' });
    expect(res.statusCode).toBe(401);
    await app.close();
  });

  it('shows the customer\'s own domain, never cached', async () => {
    const { app, service, owner } = await appHarness();
    const a = await owner('a@example.com', 'acme-one.com');
    await service.startTrial(a.tenantId, a.domainId);
    const res = await app.inject({ method: 'GET', url: `/v1/zalfie/account?domainId=${a.domainId}`, headers: { cookie: a.cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect((res.json() as { entitlement: { state: string } }).entitlement.state).toBe('trial');
    await app.close();
  });

  it('answers 404 for someone else\'s domain and 422 for a bad id', async () => {
    const { app, owner } = await appHarness();
    const a = await owner('a@example.com', 'acme-one.com');
    const b = await owner('b@example.com', 'acme-two.com');
    const other = await app.inject({ method: 'GET', url: `/v1/zalfie/account?domainId=${a.domainId}`, headers: { cookie: b.cookie } });
    expect(other.statusCode).toBe(404);
    const bad = await app.inject({ method: 'GET', url: '/v1/zalfie/account?domainId=nope', headers: { cookie: a.cookie } });
    expect(bad.statusCode).toBe(422);
    await app.close();
  });
});
