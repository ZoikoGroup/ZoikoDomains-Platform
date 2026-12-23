import type { AuthUser } from '@zoiko/shared';
import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { ForwardingService } from '../src/services/forwarding-service.js';
import { StarterPageGenerator, type WebsiteAiLimits } from '../src/services/starter-page-generator.js';
import { StarterPageService } from '../src/services/starter-page-service.js';
import type { AiTextProvider, AiTextResult } from '../src/services/website-ai-provider.js';
import { MemoryStore } from '../src/store/memory.js';
import { MemoryZalfieCreditStore } from '../src/zalfie/credit-store.js';
import { MemoryZalfieEntitlementStore, type ZalfieEntitlementInput } from '../src/zalfie/entitlement-store.js';
import { ZalfieEntitlementService } from '../src/zalfie/entitlements.js';
import { ZalfieMetering } from '../src/zalfie/metering.js';
import { seedZalfieNonProd } from '../src/zalfie/seed.js';
import { ZalfieCatalogService } from '../src/zalfie/catalog.js';
import { MemoryZalfieCatalogStore } from '../src/zalfie/store.js';

const DAY = 24 * 60 * 60 * 1000;
const good = {
  headline: 'Fresh bread, baked daily',
  tagline: 'Small batches, local flour.',
  description: 'We bake sourdough and pastries every morning in Leeds, using flour from nearby mills.',
  ctaLabel: 'Order today',
  accentColor: '#9a3412',
  sections: [
    { title: 'Our bread', body: 'Slow-fermented sourdough and seeded loaves.', icon: 'heart' },
    { title: 'Opening hours', body: 'Open every morning from 7am.', icon: 'clock' },
    { title: 'Find us', body: 'Visit the bakery on the high street.', icon: 'map' },
  ],
};
const reply = (o: Record<string, unknown> = {}): AiTextResult => ({ text: JSON.stringify({ ...good, ...o }), inputTokens: 1000, outputTokens: 2000 });
const input = { category: 'business' as const, siteTitle: 'Fresh Bakes', description: 'A bakery in Leeds', colorPreference: '' };
const LIMITS: WebsiteAiLimits = { dailyLimit: 50, monthlyCapUsd: 25, priceInPerMtokUsd: 0.15, priceOutPerMtokUsd: 0.6, maxConcurrent: 8 };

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

async function harness(opts: { enabled?: boolean; provider?: AiTextProvider | null; limits?: Partial<WebsiteAiLimits> } = {}) {
  let now = new Date('2026-12-23T10:00:00Z');
  const store = new MemoryStore();
  await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  const registrar = new FakeRegistrarAdapter();
  const dns = new DomainDnsService(store, registrar, undefined, { forwardingIpv4: '203.0.113.10' });
  const domains = new DomainService(store, registrar);
  const forwarding = new ForwardingService(store, dns, { forwardingIpv4: '203.0.113.10', appUrl: 'https://app.zoiko.test' });
  const pages = new StarterPageService(store, forwarding);
  const catalog = new MemoryZalfieCatalogStore();
  await seedZalfieNonProd(catalog, 'test');
  const ents = new MemoryZalfieEntitlementStore();
  const credits = new MemoryZalfieCreditStore();
  const entitlements = new ZalfieEntitlementService(ents, store, { now: () => now });
  const logs: string[] = [];
  const meter = new ZalfieMetering(entitlements, credits, catalog, { enabled: opts.enabled ?? true, now: () => now, log: (m) => logs.push(m), jobCostAlertMicros: 100 });
  const provider = opts.provider === undefined ? (async () => reply()) : opts.provider;
  const generator = new StarterPageGenerator(store, pages, provider, { ...LIMITS, ...opts.limits }, { now: () => now, meter });
  const app = buildApp(domains, new AuthService(store, { exposeDevPreviewOtp: true }), {
    store, registrar, forwardingService: forwarding, domainDnsService: dns, starterPageService: pages, starterPageGenerator: generator,
    zalfieCatalog: new ZalfieCatalogService(catalog), zalfieEntitlements: entitlements, zalfieMeter: meter,
  });
  let n = 0;
  const owner = async (email: string, domain = `shop-${++n}.com`) => {
    const cookie = await signUp(app, email);
    const u = (await store.findUserByEmail(email))!;
    const actor = { userId: u.userId, tenantId: u.tenantId, email, displayName: 'Owner' } as AuthUser;
    const { operation } = await domains.register({ tenantId: u.tenantId, idempotencyKey: `seed:${domain}`, domainName: domain, years: 1, expectedPriceMinor: 1299, currency: 'USD' });
    return { actor, cookie, domainId: operation.domainId!, tenantId: u.tenantId };
  };
  const paid = (o: { tenantId: string; domainId: string }, over: Partial<ZalfieEntitlementInput> = {}) =>
    ents.upsertEntitlement({
      tenantId: o.tenantId, domainId: o.domainId, planSku: 'site', planVersion: 1, term: 'annual', status: 'active', source: 'purchase', bundleSku: null,
      periodStart: now.toISOString(), periodEnd: new Date(now.getTime() + 365 * DAY).toISOString(), graceUntil: null,
      nextCreditRefreshAt: null, cancelAtPeriodEnd: false, exportUntil: null, ...over,
    });
  const give = (o: { tenantId: string; domainId: string }, units: number, kind: 'plan' | 'trial' = 'plan') =>
    credits.grant({ tenantId: o.tenantId, domainId: o.domainId, kind, units, expiresAt: null, grantKey: null });
  const balance = async (o: { tenantId: string; domainId: string }) => (await credits.getBalance(o.tenantId, o.domainId, now)).total;
  return { app, store, generator, meter, owner, paid, give, balance, ents, entitlements, credits, logs, advance: (ms: number) => { now = new Date(now.getTime() + ms); } };
}

const ok = (keyN: number, max = 43) => ({ ...input, idempotencyKey: `request-key-${keyN}`, confirmedMaxUnits: max });

describe('credits: who is charged', () => {
  it('does nothing at all when credits are switched off', async () => {
    const h = await harness({ enabled: false });
    const a = await h.owner('off@example.com');
    const r = await h.generator.generate(a.actor, a.domainId, input); // no key, no confirmation, no credits: all fine
    expect(r.source).toBe('ai');
    expect(r.credits).toBeUndefined();
  });

  it('does not charge a domain that has no plan yet, or a site that was free before charging', async () => {
    const h = await harness();
    const fresh = await h.owner('fresh@example.com');
    expect((await h.generator.generate(fresh.actor, fresh.domainId, input)).credits).toBeUndefined();
    const old = await h.owner('old@example.com');
    await h.paid(old, { source: 'legacy_free', term: 'none', periodStart: null, periodEnd: null });
    const r = await h.generator.generate(old.actor, old.domainId, input);
    expect(r.source).toBe('ai');
    expect(r.credits).toBeUndefined();
  });

  it('charges a full build 43 credits and a later AI edit 1 credit', async () => {
    let n = 0;
    const h = await harness({ provider: async () => (n++ === 0 ? reply() : reply({ headline: 'Shorter headline', reply: 'Made the headline shorter.' })) });
    const a = await h.owner('paid@example.com');
    await h.paid(a);
    await h.give(a, 50);
    const first = await h.generator.generate(a.actor, a.domainId, ok(1));
    expect(first).toMatchObject({ source: 'ai', credits: { charged: 43, remaining: 7 } });
    const second = await h.generator.generate(a.actor, a.domainId, { ...ok(2, 1), instruction: 'Make the headline shorter' });
    expect(second.credits).toEqual({ charged: 1, remaining: 6 });
    expect(await h.balance(a)).toBe(6);
  });

  it('never charges for direct edits, which need no AI', async () => {
    const provider = vi.fn(async () => reply());
    const h = await harness({ provider });
    const a = await h.owner('direct@example.com');
    await h.paid(a);
    await h.give(a, 50);
    await h.generator.generate(a.actor, a.domainId, ok(1));
    const calls = provider.mock.calls.length;
    const r = await h.generator.generate(a.actor, a.domainId, { ...ok(2, 1), instruction: 'Make the headline uppercase' });
    expect(provider.mock.calls.length).toBe(calls); // the AI was not called
    expect(r.credits).toBeUndefined();
    expect(await h.balance(a)).toBe(7);
  });
});

describe('credits: the customer pays nothing when nothing usable comes back', () => {
  async function paidSite(provider: AiTextProvider | null, limits?: Partial<WebsiteAiLimits>) {
    const h = await harness({ provider, limits });
    const a = await h.owner(`p${Math.random().toString(36).slice(2)}@example.com`);
    await h.paid(a);
    await h.give(a, 50);
    return { h, a };
  }

  it('AI is down', async () => {
    const { h, a } = await paidSite(async () => null);
    const r = await h.generator.generate(a.actor, a.domainId, ok(1));
    expect(r.source).toBe('template');
    expect(r.credits).toBeUndefined();
    expect(await h.balance(a)).toBe(50);
  });

  it('the AI throws', async () => {
    const { h, a } = await paidSite(async () => { throw new Error('boom'); });
    await h.generator.generate(a.actor, a.domainId, ok(1));
    expect(await h.balance(a)).toBe(50);
  });

  it('the reply is unusable', async () => {
    const { h, a } = await paidSite(async () => ({ text: 'not json at all', inputTokens: 10, outputTokens: 10 }));
    const r = await h.generator.generate(a.actor, a.domainId, ok(1));
    expect(r.fallbackReason).toBe('BAD_REPLY');
    expect(await h.balance(a)).toBe(50);
  });

  it('the AI changes nothing', async () => {
    const { h, a } = await paidSite(async () => reply());
    await h.generator.generate(a.actor, a.domainId, ok(1));
    const before = await h.balance(a);
    const r = await h.generator.generate(a.actor, a.domainId, { ...ok(2, 1), instruction: 'Make the headline shorter' });
    expect(r.source).toBe('unchanged');
    expect(await h.balance(a)).toBe(before);
  });

  it('the daily limit is reached, and the held credits come back', async () => {
    const { h, a } = await paidSite(async () => reply(), { dailyLimit: 1 });
    await h.generator.generate(a.actor, a.domainId, ok(1));
    await expect(h.generator.generate(a.actor, a.domainId, { ...ok(2, 1), instruction: 'Make the headline shorter' })).rejects.toMatchObject({ code: 'AI_DAILY_LIMIT' });
    expect(await h.balance(a)).toBe(7);
  });

  it('records what the AI cost us even when the customer is not charged, and flags an expensive job', async () => {
    const { h, a } = await paidSite(async () => ({ text: 'not json', inputTokens: 1_000_000, outputTokens: 1_000_000 }));
    await h.generator.generate(a.actor, a.domainId, ok(1));
    expect(h.logs.some((l) => /above the alert level/.test(l))).toBe(true);
  });
});

describe('credits: running out, and being asked first', () => {
  it('refuses with a clear message and does not call the AI or use the daily allowance', async () => {
    const provider = vi.fn(async () => reply());
    const h = await harness({ provider });
    const a = await h.owner('low@example.com');
    await h.paid(a);
    await h.give(a, 10);
    await expect(h.generator.generate(a.actor, a.domainId, ok(1))).rejects.toMatchObject({
      status: 402, code: 'INSUFFICIENT_CREDITS', extra: { requiredUnits: 43, availableUnits: 10 },
    });
    expect(provider).not.toHaveBeenCalled();
    expect(await h.store.getWebsiteAiUsed(a.tenantId, '2026-12-23')).toBe(0);
    expect(await h.balance(a)).toBe(10);
  });

  it('needs the customer to confirm the cost first, and refuses if the cost went up', async () => {
    const provider = vi.fn(async () => reply());
    const h = await harness({ provider });
    const a = await h.owner('confirm@example.com');
    await h.paid(a);
    await h.give(a, 100);
    await expect(h.generator.generate(a.actor, a.domainId, { ...input, idempotencyKey: 'request-key-1' })).rejects.toMatchObject({ status: 422, code: 'QUOTE_REQUIRED' });
    await expect(h.generator.generate(a.actor, a.domainId, ok(2, 10))).rejects.toMatchObject({ status: 409, code: 'QUOTE_CHANGED', extra: { requiredUnits: 43 } });
    expect(provider).not.toHaveBeenCalled();
    expect(await h.balance(a)).toBe(100);
  });

  it('charges a request key once, even when it is sent again', async () => {
    const h = await harness();
    const a = await h.owner('twice@example.com');
    await h.paid(a);
    await h.give(a, 100);
    await h.generator.generate(a.actor, a.domainId, ok(1));
    await expect(h.generator.generate(a.actor, a.domainId, ok(1))).rejects.toMatchObject({ status: 409, code: 'REQUEST_ALREADY_PROCESSED' });
    expect(await h.balance(a)).toBe(57);
  });

  it('refuses when the price of the action has been removed, rather than guessing', async () => {
    const h = await harness();
    const a = await h.owner('noprice@example.com');
    await h.paid(a);
    await h.give(a, 100);
    // Retire the price of a full build: the action must be blocked, not charged at a guess.
    const catalogStore = (h.meter as unknown as { costs: MemoryZalfieCatalogStore }).costs;
    await catalogStore.upsertCreditCost({ action: 'full_generation', units: 43, description: '', status: 'retired', updatedBy: 't' });
    await expect(h.generator.generate(a.actor, a.domainId, ok(1))).rejects.toMatchObject({ status: 503, code: 'ZALFIE_COST_UNAVAILABLE' });
    expect(await h.balance(a)).toBe(100);
  });
});

describe('credits: trial and lapsed plans', () => {
  it('a running trial is charged from its trial credits, which it is given automatically', async () => {
    const h = await harness();
    const a = await h.owner('trial@example.com');
    await h.entitlements.startTrial(a.tenantId, a.domainId); // started without credits; the first AI request grants them
    const r = await h.generator.generate(a.actor, a.domainId, ok(1));
    expect(r.credits).toEqual({ charged: 43, remaining: 2 });
  });

  it('an ended trial and a lapsed plan cannot use the AI, and nothing is charged', async () => {
    const provider = vi.fn(async () => reply());
    const h = await harness({ provider });
    const t = await h.owner('expired@example.com');
    await h.entitlements.startTrial(t.tenantId, t.domainId);
    await h.give(t, 45, 'trial');
    h.advance(31 * DAY);
    await expect(h.generator.generate(t.actor, t.domainId, ok(1))).rejects.toMatchObject({ status: 403, code: 'ZALFIE_ACCESS_DENIED', extra: { state: 'trial_expired' } });
    const l = await h.owner('lapsed@example.com');
    await h.paid(l, { periodEnd: new Date(Date.now() - DAY).toISOString() });
    await h.give(l, 50);
    await expect(h.generator.generate(l.actor, l.domainId, ok(2))).rejects.toMatchObject({ status: 403, code: 'ZALFIE_ACCESS_DENIED', extra: { state: 'lapsed' } });
    expect(provider).not.toHaveBeenCalled();
  });
});

describe('credits: simultaneous requests on one site', () => {
  it('lets only as many through as the balance allows', async () => {
    const h = await harness();
    const a = await h.owner('burst@example.com');
    await h.paid(a);
    await h.give(a, 100); // enough for two full builds, not three
    const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => h.generator.generate(a.actor, a.domainId, ok(100 + i))));
    const done = results.filter((r) => r.status === 'fulfilled' && r.value.source === 'ai').length;
    expect(done).toBeLessThanOrEqual(2);
    expect(await h.balance(a)).toBeGreaterThanOrEqual(0);
    expect(await h.balance(a) + done * 43).toBe(100);
  });
});

describe('credits: quote route', () => {
  it('tells the customer the most it can cost, and charges nothing', async () => {
    const h = await harness();
    const a = await h.owner('quote@example.com');
    await h.paid(a);
    await h.give(a, 50);
    const res = await h.app.inject({ method: 'POST', url: '/v1/zalfie/quote', headers: { cookie: a.cookie }, payload: { domainId: a.domainId } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect((res.json() as { quote: unknown }).quote).toMatchObject({ metered: true, action: 'full_generation', maxUnits: 43, canGenerate: true, balance: { plan: 50, total: 50 } });
    expect(await h.balance(a)).toBe(50);
    await h.generator.generate(a.actor, a.domainId, ok(1));
    const edit = await h.app.inject({ method: 'POST', url: '/v1/zalfie/quote', headers: { cookie: a.cookie }, payload: { domainId: a.domainId, instruction: 'Make the headline shorter' } });
    expect((edit.json() as { quote: { action: string; maxUnits: number } }).quote).toMatchObject({ action: 'standard_edit', maxUnits: 1 });
    await h.app.close();
  });

  it('says "not metered" for a domain with no plan, needs a sign-in, and hides other customers\' domains', async () => {
    const h = await harness();
    const a = await h.owner('q1@example.com');
    const b = await h.owner('q2@example.com');
    const free = await h.app.inject({ method: 'POST', url: '/v1/zalfie/quote', headers: { cookie: a.cookie }, payload: { domainId: a.domainId } });
    expect((free.json() as { quote: { metered: boolean } }).quote.metered).toBe(false);
    expect((await h.app.inject({ method: 'POST', url: '/v1/zalfie/quote', payload: { domainId: a.domainId } })).statusCode).toBe(401);
    expect((await h.app.inject({ method: 'POST', url: '/v1/zalfie/quote', headers: { cookie: b.cookie }, payload: { domainId: a.domainId } })).statusCode).toBe(404);
    await h.app.close();
  });
});
