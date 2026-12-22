import type { AuthUser, StarterPageContent } from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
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
  const cookie = await createCustomer(app, 'owner@example.com');
  const owner = (await store.findUserByEmail('owner@example.com'))!;
  const actor = { userId: owner.userId, tenantId: owner.tenantId, email: owner.email, displayName: 'Owner' } as AuthUser;

  const site = async (name: string) => {
    const { operation } = await domains.register({
      tenantId: owner.tenantId, idempotencyKey: `seed:${name}`, domainName: name, years: 1, expectedPriceMinor: 1299, currency: 'USD',
    });
    const id = operation.domainId!;
    await pages.saveDraft(actor, id, { category: 'business', siteTitle: 'Fresh Bakes', headline: 'Fresh bread', ctaLabel: 'Book now' });
    await pages.publish(actor, id, { acceptRules: true });
    return id;
  };
  const visit = (host: string) => web.inject({ method: 'GET', url: '/', headers: { host } });
  const tls = (host: string) => web.inject({ method: 'GET', url: `/_zoiko/tls-check?domain=${host}` });
  const change = (domainName: string) => forwarding.invalidateHost(domainName); // skip the 30 second cache
  return { app, web, store, pages, forwarding, actor, owner, cookie, site, visit, tls, change, domains };
}

describe('serving holds, suspensions and fraud controls', () => {
  it('shows the neutral page for everything on a domain with clientHold or serverHold, and still gets a certificate', async () => {
    const h = await harness();
    const id = await h.site('held-one.com');
    expect((await h.visit('held-one.com')).body).toContain('Fresh bread');

    for (const hold of ['CLIENT_HOLD', 'SERVER_HOLD'] as const) {
      await h.store.updateDomainSettings(h.actor.tenantId, id, { holdType: hold });
      h.change('held-one.com');
      for (const host of ['held-one.com', 'www.held-one.com']) {
        const res = await h.visit(host);
        expect(res.statusCode).toBe(403);
        expect(res.body).toContain('This website is not available');
        expect(res.body).not.toContain('Fresh bread');
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.headers['x-robots-tag']).toBe('noindex');
        expect((await h.tls(host)).statusCode).toBe(200); // visitors get the page, not a certificate error
      }
    }

    await h.store.updateDomainSettings(h.actor.tenantId, id, { holdType: null });
    h.change('held-one.com');
    expect((await h.visit('held-one.com')).body).toContain('Fresh bread');
  });

  it('takes redirects and the parked page off the web too while on hold, and keeps serving under a dispute lock', async () => {
    const h = await harness();
    const id = await h.site('held-two.com');
    await h.app.inject({
      method: 'POST', url: `/v1/domains/${id}/redirects`, headers: { cookie: h.cookie },
      payload: { sourceHost: 'blog', targetUrl: 'https://example.org/', redirectType: 301, forwardPath: false },
    });
    expect((await h.visit('blog.held-two.com')).statusCode).toBe(301);

    await h.store.updateDomainSettings(h.actor.tenantId, id, { holdType: 'UDRP_LOCK' });
    h.change('held-two.com'); h.change('blog.held-two.com');
    expect((await h.visit('held-two.com')).body).toContain('Fresh bread'); // a dispute lock freezes transfers, not the website
    expect((await h.visit('blog.held-two.com')).statusCode).toBe(301);

    await h.store.updateDomainSettings(h.actor.tenantId, id, { holdType: 'CLIENT_HOLD' });
    h.forwarding['cache'].clear();
    expect((await h.visit('blog.held-two.com')).statusCode).toBe(403);
    expect((await h.visit('held-two.com')).statusCode).toBe(403);
  });

  it('shows the neutral page for a site whose owner account is suspended, but leaves redirects alone', async () => {
    const h = await harness();
    const id = await h.site('susp-owner.com');
    await h.app.inject({
      method: 'POST', url: `/v1/domains/${id}/redirects`, headers: { cookie: h.cookie },
      payload: { sourceHost: 'go', targetUrl: 'https://example.org/', redirectType: 302, forwardPath: false },
    });
    await h.store.setUserSuspension(h.owner.userId, { reason: 'abuse', by: 'admin@example.com' });
    h.forwarding['cache'].clear();
    const res = await h.visit('susp-owner.com');
    expect(res.statusCode).toBe(403);
    expect(res.body).not.toContain('Fresh bread');
    expect(res.body).not.toContain('abuse'); // no reason is shown
    expect((await h.visit('go.susp-owner.com')).statusCode).toBe(302);

    await h.store.setUserSuspension(h.owner.userId, null);
    h.forwarding['cache'].clear();
    expect((await h.visit('susp-owner.com')).body).toContain('Fresh bread');
  });

  it('shows the neutral page when the domain name or the owner email is on the fraud blocklist', async () => {
    const h = await harness();
    await h.site('blocked-bakes.com');
    await h.site('fine-site.com');
    const rule = await h.store.addBlocklistEntry({ kind: 'domain', value: '*bakes*', reason: 'brand abuse', createdBy: 'admin@example.com' });
    h.forwarding['cache'].clear();
    expect((await h.visit('blocked-bakes.com')).statusCode).toBe(403);
    expect((await h.visit('fine-site.com')).body).toContain('Fresh bread');

    await h.store.removeBlocklistEntry(rule.entryId);
    await h.store.addBlocklistEntry({ kind: 'email', value: 'owner@example.com', reason: 'chargebacks', createdBy: 'admin@example.com' });
    h.forwarding['cache'].clear();
    expect((await h.visit('fine-site.com')).statusCode).toBe(403);
    expect((await h.visit('blocked-bakes.com')).statusCode).toBe(403);
  });

  it('shows the neutral page, not "not configured", for an admin-suspended site, and nothing for a suspended draft', async () => {
    const h = await harness();
    const id = await h.site('admin-off.com');
    await h.pages.suspend('admin@example.com', id, 'Phishing report #9');
    const res = await h.visit('admin-off.com');
    expect(res.statusCode).toBe(403);
    expect(res.body).toContain('This website is not available');
    expect(res.body).not.toContain('Phishing');
    expect((await h.tls('admin-off.com')).statusCode).toBe(200);

    const draftOnly = await h.domains.register({
      tenantId: h.actor.tenantId, idempotencyKey: 'seed:draft-off.com', domainName: 'draft-off.com', years: 1, expectedPriceMinor: 1299, currency: 'USD',
    });
    await h.pages.saveDraft(h.actor, draftOnly.operation.domainId!, { category: 'business', siteTitle: 'T', headline: 'H', ctaLabel: 'Go' });
    await h.pages.suspend('admin@example.com', draftOnly.operation.domainId!, 'Brand abuse');
    expect((await h.visit('draft-off.com')).statusCode).toBe(404); // nothing was ever live
  });

  it('shows one identical page whatever the reason, and a domain on hold cannot be published', async () => {
    const h = await harness();
    const a = await h.site('same-a.com');
    const b = await h.site('same-b.com');
    await h.store.updateDomainSettings(h.actor.tenantId, a, { holdType: 'SERVER_HOLD' });
    await h.pages.suspend('admin@example.com', b, 'Phishing');
    h.forwarding['cache'].clear();
    const pageA = await h.visit('same-a.com');
    const pageB = await h.visit('same-b.com');
    expect(pageA.body).toBe(pageB.body);

    await h.pages.saveDraft(h.actor, a, { category: 'business', siteTitle: 'T', headline: 'New', ctaLabel: 'Go' });
    await expect(h.pages.publish(h.actor, a, { acceptRules: true })).rejects.toMatchObject({ status: 409, code: 'DOMAIN_ON_HOLD' });
  });
});
