import type { AuthUser, StarterPageContent } from '@zoiko/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { buildForwardingApp } from '../src/forwarding-app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { ForwardingService } from '../src/services/forwarding-service.js';
import { makePublishedSiteProvider, StarterPageService } from '../src/services/starter-page-service.js';
import { MemoryStore } from '../src/store/memory.js';

const IP = '203.0.113.10';
const render = (c: StarterPageContent, name: string) => `<!doctype html><title>${name}</title><h1>${c.headline}</h1>`;
const content = (headline: string) => ({ category: 'business', siteTitle: 'Fresh Bakes', headline, ctaLabel: 'Book now' });

async function createCustomer(app: ReturnType<typeof buildApp>, email: string) {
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

async function harness() {
  const store = new MemoryStore();
  await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  const registrar = new FakeRegistrarAdapter();
  const dns = new DomainDnsService(store, registrar, undefined, { forwardingIpv4: IP });
  const domains = new DomainService(store, registrar);
  const forwarding = new ForwardingService(store, dns, {
    forwardingIpv4: IP, appUrl: 'https://app.zoiko.test', publishedSite: makePublishedSiteProvider(store, render),
  });
  const pages = new StarterPageService(store, forwarding);
  const auth = new AuthService(store, { exposeDevPreviewOtp: true });
  const app = buildApp(domains, auth, { domainDnsService: dns, store, registrar, forwardingService: forwarding, starterPageService: pages });
  const web = buildForwardingApp(forwarding);
  await createCustomer(app, 'owner@example.com');
  const owner = (await store.findUserByEmail('owner@example.com'))!;
  const actor = { userId: owner.userId, tenantId: owner.tenantId, email: owner.email, displayName: 'Owner' } as AuthUser;
  const adminCookie = await createCustomer(app, 'admin@example.com');
  const admin = (await store.findUserByEmail('admin@example.com'))!;
  await store.updateUser(admin.userId, { role: 'admin', twoFactorEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXPJBSWY3DP' } as never);
  const { operation } = await domains.register({
    tenantId: owner.tenantId, idempotencyKey: 'seed:cache-me.com', domainName: 'cache-me.com', years: 1, expectedPriceMinor: 1299, currency: 'USD',
  });
  const domainId = operation.domainId!;
  const visit = (host = 'cache-me.com') => web.inject({ method: 'GET', url: '/', headers: { host } });
  const adminPost = (url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: { cookie: adminCookie }, payload: payload as never });
  return { store, pages, forwarding, actor, owner, domainId, visit, adminPost };
}

afterEach(() => vi.useRealTimers());

describe('how quickly changes reach visitors', () => {
  it('reuses the 30 second host cache: a change made behind its back shows after 30 seconds, not before', async () => {
    const h = await harness();
    await h.pages.saveDraft(h.actor, h.domainId, content('First'));
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    expect((await h.visit()).body).toContain('First');

    // Change the stored page without going through the service, so nothing clears the cache.
    await h.store.saveStarterDraft(h.actor.tenantId, h.domainId, { ...content('Second'), tagline: '', description: '', contactEmail: null, ctaUrl: null, themePreset: 'teal', accentColor: '#0a7c78', sections: [] } as StarterPageContent);
    await h.store.publishStarterPage(h.actor.tenantId, h.domainId);
    expect((await h.visit()).body).toContain('First'); // still the cached answer

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 29_000);
    expect((await h.visit()).body).toContain('First');
    vi.setSystemTime(Date.now() + 2_000); // 31 seconds in total
    expect((await h.visit()).body).toContain('Second');
  });

  it('shows publish, unpublish, suspend, restore and delete at once, with no waiting', async () => {
    const h = await harness();
    await h.pages.saveDraft(h.actor, h.domainId, content('One'));
    expect((await h.visit()).statusCode).toBe(404); // cached as "nothing here"

    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    expect((await h.visit()).body).toContain('One');

    // An edit changes only the draft, so the cached live page is correct and is left alone.
    await h.pages.saveDraft(h.actor, h.domainId, content('Two'));
    expect((await h.visit()).body).toContain('One');
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    expect((await h.visit()).body).toContain('Two');

    await h.pages.suspend('admin@example.com', h.domainId, 'Report 1');
    expect((await h.visit()).statusCode).toBe(403);
    await h.pages.restore('admin@example.com', h.domainId);
    expect((await h.visit()).body).toContain('Two');

    await h.pages.unpublish(h.actor, h.domainId);
    expect((await h.visit()).statusCode).toBe(404);
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    expect((await h.visit()).body).toContain('Two');
    await h.pages.remove(h.actor, h.domainId);
    expect((await h.visit()).statusCode).toBe(404);
  });

  it('shows an admin hold, a blocklist entry and an account suspension at once', async () => {
    const h = await harness();
    await h.pages.saveDraft(h.actor, h.domainId, content('Live'));
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    expect((await h.visit()).body).toContain('Live');

    expect((await h.adminPost(`/v1/admin/icann/domains/${h.domainId}/hold`, { holdType: 'CLIENT_HOLD', reason: 'Court order 12' })).statusCode).toBe(200);
    expect((await h.visit()).statusCode).toBe(403);
    expect((await h.adminPost(`/v1/admin/icann/domains/${h.domainId}/hold`, { holdType: null, reason: 'Order withdrawn' })).statusCode).toBe(200);
    expect((await h.visit()).body).toContain('Live');

    const add = await h.adminPost('/v1/admin/fraud/blocklist', { kind: 'domain', value: '*cache*', reason: 'brand abuse' });
    expect(add.statusCode).toBe(200);
    expect((await h.visit()).statusCode).toBe(403);

    const suspendRes = await h.adminPost(`/v1/admin/customers/${h.owner.userId}/suspend`, { reason: 'Chargebacks' });
    expect(suspendRes.statusCode).toBe(200);
    expect((await h.visit()).statusCode).toBe(403);
  });

  it('tells browsers to keep a live site for 1 minute, and never keeps the neutral page', async () => {
    const h = await harness();
    await h.pages.saveDraft(h.actor, h.domainId, content('Live'));
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    const live = await h.visit();
    expect(live.headers['cache-control']).toBe('public, max-age=60');
    expect(live.headers.vary).toBe('Host');

    await h.pages.suspend('admin@example.com', h.domainId, 'Report 2');
    expect((await h.visit()).headers['cache-control']).toBe('no-store');
  });
});

describe('closing an account', () => {
  it('deletes the website drafts, live pages and AI counts, and the site goes offline at once', async () => {
    const h = await harness();
    await h.pages.saveDraft(h.actor, h.domainId, content('Gone soon'));
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    expect((await h.visit()).body).toContain('Gone soon');
    await h.store.reserveWebsiteAiGeneration(h.actor.tenantId, '2026-12-18', 10);
    h.store.websiteAiUsage.set('someone-else|2026-12-18', { generations: 3, costMicros: 5 });

    const result = await h.pages.eraseForTenant(h.actor.tenantId);

    expect(result).toEqual({ pagesRemoved: 1, usageRowsRemoved: 1 });
    expect(await h.store.getStarterPage(h.actor.tenantId, h.domainId)).toBeNull();
    expect(await h.store.getWebsiteAiUsed(h.actor.tenantId, '2026-12-18')).toBe(0);
    expect((await h.visit()).statusCode).toBe(404); // no waiting for the 30 second cache
    expect(h.store.websiteAiUsage.get('someone-else|2026-12-18')?.generations).toBe(3); // other customers untouched
    expect(await h.pages.eraseForTenant(h.actor.tenantId)).toEqual({ pagesRemoved: 0, usageRowsRemoved: 0 });
  });
});
