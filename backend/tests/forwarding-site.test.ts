import type { AuthUser } from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { buildForwardingApp } from '../src/forwarding-app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { ForwardingService } from '../src/services/forwarding-service.js';
import { MemoryStore } from '../src/store/memory.js';

const IP = '203.0.113.10';

async function harness() {
  const store = new MemoryStore();
  await store.ensureAccount({
    accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST',
  });
  const registrar = new FakeRegistrarAdapter();
  const dns = new DomainDnsService(store, registrar, undefined, { forwardingIpv4: IP });
  const domains = new DomainService(store, registrar);
  const published = new Map<string, string>(); // domain name -> html
  const dnsAnswers = new Map<string, string[]>(); // what the public internet says for a host
  const forwarding = new ForwardingService(store, dns, {
    forwardingIpv4: IP,
    appUrl: 'https://app.zoiko.test',
    publishedSite: async (d) => (published.has(d.nameULabel) ? { html: published.get(d.nameULabel)! } : null),
    resolveA: async (host) => dnsAnswers.get(host) ?? [],
  });
  const auth = new AuthService(store, { exposeDevPreviewOtp: true });
  const app = buildApp(domains, auth, { domainDnsService: dns, store, registrar, forwardingService: forwarding });
  const web = buildForwardingApp(forwarding);
  return { app, web, store, forwarding, published, dnsAnswers };
}
type H = Awaited<ReturnType<typeof harness>>;

async function signUpAndRegister(h: H, email: string, name: string) {
  const signup = await h.app.inject({
    method: 'POST', url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'Test', lastName: 'User', email, password: 'StrongPassword1!' },
      profile: {
        accountType: 'business', companyName: 'Zoiko', country: 'US', phoneCountryCode: 'US', phoneDialCode: '+1',
        phoneNumber: '4155551234', addressLine1: '100 Market St', city: 'San Francisco', stateRegion: 'CA',
        postalCode: '94105', acceptedTerms: true,
      },
    },
  });
  const { devPreviewCode } = signup.json() as { devPreviewCode: string };
  const verify = await h.app.inject({ method: 'POST', url: '/v1/auth/signup/verify-otp', payload: { email, code: devPreviewCode } });
  const raw = verify.headers['set-cookie'];
  const cookie = (Array.isArray(raw) ? raw[0]! : String(raw)).split(';')[0]!;
  const userId = (verify.json() as { user: { userId: string } }).user.userId;
  await h.app.inject({ method: 'POST', url: '/v1/auth/signup/complete', headers: { cookie }, payload: { twoFactorEnabled: false } });
  const q = (await h.app.inject({ method: 'POST', url: '/v1/quotes', headers: { cookie }, payload: { domainName: name } })).json().quote;
  const res = await h.app.inject({
    method: 'POST', url: '/v1/orders', headers: { cookie, 'idempotency-key': `reg-${name}` },
    payload: { quoteId: q.quoteId, acceptedTerms: true, autoRenew: false },
  });
  const user = (await h.store.findUserById(userId))!;
  const actor = { userId, tenantId: user.tenantId, email, displayName: 'Test User' } as AuthUser;
  return { cookie, domainId: res.json().order.domainId as string, actor };
}

const visit = (h: H, host: string, url = '/') => h.web.inject({ method: 'GET', url, headers: { host } });
const tlsOk = (h: H, host: string) => h.web.inject({ method: 'GET', url: `/_zoiko/tls-check?domain=${host}` });

describe('published site rule', () => {
  it('serves a published page on the bare domain and www, and Caddy may issue a certificate', async () => {
    const h = await harness();
    await signUpAndRegister(h, 'site@zoiko.test', 'my-site.com');
    expect((await tlsOk(h, 'my-site.com')).statusCode).toBe(404); // nothing to serve yet
    expect((await visit(h, 'my-site.com')).statusCode).toBe(404);

    h.published.set('my-site.com', '<!doctype html><title>My site</title><h1>Hello</h1>');
    h.forwarding.invalidateHost('my-site.com');

    for (const host of ['my-site.com', 'www.my-site.com']) {
      const res = await visit(h, host);
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('<h1>Hello</h1>');
      expect(res.headers['content-security-policy']).toContain("default-src 'none'");
      expect(res.headers['x-robots-tag']).toBeUndefined();
      expect((await tlsOk(h, host)).statusCode).toBe(200);
    }
    expect((await visit(h, 'blog.my-site.com')).statusCode).toBe(404); // other subdomains are not served
  });

  it('a redirect wins over the site, and the site wins over the parked page', async () => {
    const h = await harness();
    const u = await signUpAndRegister(h, 'order@zoiko.test', 'order-me.com');
    await h.app.inject({
      method: 'PUT', url: `/v1/domains/${u.domainId}/parking`, headers: { cookie: u.cookie }, payload: { enabled: true },
    });
    h.forwarding.invalidateHost('order-me.com');
    expect((await visit(h, 'order-me.com')).body).toContain('registered with Zoiko Domains'); // parked page

    h.published.set('order-me.com', '<!doctype html><h1>Live site</h1>');
    h.forwarding.invalidateHost('order-me.com');
    expect((await visit(h, 'order-me.com')).body).toContain('Live site');

    await h.app.inject({
      method: 'POST', url: `/v1/domains/${u.domainId}/redirects`, headers: { cookie: u.cookie },
      payload: { sourceHost: '@', targetUrl: 'https://example.org/', redirectType: 301, forwardPath: false },
    });
    h.forwarding.invalidateHost('order-me.com');
    const res = await visit(h, 'order-me.com');
    expect(res.statusCode).toBe(301);
    expect(res.headers.location).toContain('example.org');
  });

  it('stops serving when the page is unpublished or the domain is no longer active', async () => {
    const h = await harness();
    await signUpAndRegister(h, 'off@zoiko.test', 'turn-off.com');
    h.published.set('turn-off.com', '<h1>On</h1>');
    h.forwarding.invalidateHost('turn-off.com');
    expect((await visit(h, 'turn-off.com')).statusCode).toBe(200);

    h.published.delete('turn-off.com');
    h.forwarding.invalidateHost('turn-off.com');
    expect((await visit(h, 'turn-off.com')).statusCode).toBe(404);
    expect((await tlsOk(h, 'turn-off.com')).statusCode).toBe(404);

    h.published.set('turn-off.com', '<h1>On</h1>');
    const domain = (await h.store.findDomainByName('turn-off.com'))!;
    await h.store.updateDomainSettings(domain.tenantId, domain.domainId, { lifecycleState: 'EXPIRED' });
    h.forwarding.invalidateHost('turn-off.com');
    expect((await visit(h, 'turn-off.com')).statusCode).toBe(404);
  });
});

describe('connecting a website to the domain', () => {
  const records = async (h: H, u: { actor: AuthUser; domainId: string }) =>
    (await h.store.listDnsRecords(u.actor.tenantId, u.domainId)).filter((r) => r.type === 'A');

  it('on our DNS it adds the @ and www records, and removes them again when nothing else needs them', async () => {
    const h = await harness();
    const u = await signUpAndRegister(h, 'dns@zoiko.test', 'wire-me.com');
    const res = await h.forwarding.connectSite(u.actor, u.domainId, false);
    expect(res.state).toBe('CONNECTED');
    expect(res.managedDns).toBe(true);
    expect(res.recordsToAdd).toEqual([]);
    expect((await records(h, u)).map((r) => [r.name, r.value]).sort()).toEqual([['@', IP], ['www', IP]]);

    await h.forwarding.disconnectSite(u.actor, u.domainId);
    expect(await records(h, u)).toEqual([]);
  });

  it('keeps the records on disconnect while the parked page still uses them', async () => {
    const h = await harness();
    const u = await signUpAndRegister(h, 'keep@zoiko.test', 'keep-me.com');
    await h.app.inject({ method: 'PUT', url: `/v1/domains/${u.domainId}/parking`, headers: { cookie: u.cookie }, payload: { enabled: true } });
    await h.forwarding.connectSite(u.actor, u.domainId, false);
    await h.forwarding.disconnectSite(u.actor, u.domainId);
    expect((await records(h, u)).length).toBe(2);
  });

  it('keeps the records while the site is still published, and never replaces other records without consent', async () => {
    const h = await harness();
    const u = await signUpAndRegister(h, 'conf@zoiko.test', 'conflict-me.com');
    await h.app.inject({
      method: 'POST', url: `/v1/domains/${u.domainId}/dns/records`, headers: { cookie: u.cookie },
      payload: { type: 'A', name: '@', value: '198.51.100.7', ttl: 3600 },
    });
    await expect(h.forwarding.connectSite(u.actor, u.domainId, false)).rejects.toMatchObject({ status: 409 });
    expect((await records(h, u)).map((r) => r.value)).toEqual(['198.51.100.7']); // untouched

    h.published.set('conflict-me.com', '<h1>Site</h1>');
    await h.forwarding.connectSite(u.actor, u.domainId, true);
    expect((await records(h, u)).map((r) => r.value).sort()).toEqual([IP, IP]);
    await h.forwarding.disconnectSite(u.actor, u.domainId); // still published, so nothing is removed
    expect((await records(h, u)).length).toBe(2);
  });

  it('on other DNS it changes nothing, lists the two records to add, and shows waiting until they resolve', async () => {
    const h = await harness();
    const u = await signUpAndRegister(h, 'ext@zoiko.test', 'elsewhere.com');
    await h.store.updateDomainSettings(u.actor.tenantId, u.domainId, { nameservers: ['ns1.other-dns.example', 'ns2.other-dns.example'] });

    const res = await h.forwarding.connectSite(u.actor, u.domainId, false);
    expect(res.managedDns).toBe(false);
    expect(res.state).toBe('WAITING_FOR_DNS');
    expect(res.recordsToAdd).toEqual([
      { type: 'A', name: '@', value: IP, ttl: 3600 },
      { type: 'A', name: 'www', value: IP, ttl: 3600 },
    ]);
    expect(res.message).toContain(IP);
    expect(await records(h, u)).toEqual([]);

    h.dnsAnswers.set('elsewhere.com', [IP]); // only the bare domain so far
    expect((await h.forwarding.siteConnection(u.actor.tenantId, u.domainId)).state).toBe('WAITING_FOR_DNS');
    h.dnsAnswers.set('www.elsewhere.com', [IP]);
    const done = await h.forwarding.siteConnection(u.actor.tenantId, u.domainId);
    expect(done.state).toBe('CONNECTED');
    expect(done.recordsToAdd).toEqual([]);

    h.dnsAnswers.set('www.elsewhere.com', [IP, '192.0.2.9']); // a second, different address is not connected
    expect((await h.forwarding.siteConnection(u.actor.tenantId, u.domainId)).state).toBe('WAITING_FOR_DNS');
  });

  it('reports unavailable when our web servers are not configured', async () => {
    const h = await harness();
    const u = await signUpAndRegister(h, 'none@zoiko.test', 'no-ip.com');
    const bare = new ForwardingService(h.store, new DomainDnsService(h.store, new FakeRegistrarAdapter(), undefined, {}), {
      appUrl: 'https://app.zoiko.test',
    });
    const res = await bare.siteConnection(u.actor.tenantId, u.domainId);
    expect(res.state).toBe('UNAVAILABLE');
    expect(res.recordsToAdd).toEqual([]);
  });
});
