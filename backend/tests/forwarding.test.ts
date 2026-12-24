import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { buildForwardingApp } from '../src/forwarding-app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { buildLocation, ForwardingService } from '../src/services/forwarding-service.js';
import { MemoryStore } from '../src/store/memory.js';

const IP = '203.0.113.10';

async function harness(ipOrNone: string | null = IP) {
  const ip = ipOrNone ?? undefined;
  const store = new MemoryStore();
  await store.ensureAccount({
    accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST',
  });
  const registrar = new FakeRegistrarAdapter();
  const dns = new DomainDnsService(store, registrar, undefined, { forwardingIpv4: ip });
  const domains = new DomainService(store, registrar);
  const forwarding = new ForwardingService(store, dns, { forwardingIpv4: ip, appUrl: 'https://app.zoiko.test' });
  const auth = new AuthService(store, { exposeDevPreviewOtp: true });
  const app = buildApp(domains, auth, { domainDnsService: dns, store, registrar, forwardingService: forwarding });
  const web = buildForwardingApp(forwarding);
  return { app, web, store, forwarding };
}
type H = Awaited<ReturnType<typeof harness>>;

async function signUp(h: H, email: string) {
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
  return { cookie, tenantId: (await h.store.findUserById(userId))!.tenantId };
}

async function register(h: H, cookie: string, name: string) {
  const q = (await h.app.inject({ method: 'POST', url: '/v1/quotes', headers: { cookie }, payload: { domainName: name } })).json().quote;
  const res = await h.app.inject({
    method: 'POST', url: '/v1/orders', headers: { cookie, 'idempotency-key': `reg-${name}` },
    payload: { quoteId: q.quoteId, acceptedTerms: true, autoRenew: false },
  });
  return res.json().order.domainId as string;
}

const saveRedirect = (h: H, cookie: string, domainId: string, payload: Record<string, unknown>) =>
  h.app.inject({ method: 'POST', url: `/v1/domains/${domainId}/redirects`, headers: { cookie }, payload });

const visit = (h: H, host: string, url = '/') => h.web.inject({ method: 'GET', url, headers: { host } });

describe('URL forwarding', () => {
  it('points the host at the forwarding server and redirects visitors, keeping path and query', async () => {
    const h = await harness();
    const u = await signUp(h, 'fwd@zoiko.test');
    const id = await register(h, u.cookie, 'fwd-me.com');

    const res = await saveRedirect(h, u.cookie, id, {
      sourceHost: '@', targetUrl: 'https://new-site.example/landing', redirectType: 302, forwardPath: true,
    });
    expect(res.statusCode).toBe(201);
    const a = (await h.store.listDnsRecords(u.tenantId, id)).filter((r) => r.name === '@' && r.type === 'A');
    expect(a.map((r) => r.value)).toEqual([IP]);

    const hit = await visit(h, 'fwd-me.com:443', '/pricing?ref=ad');
    expect(hit.statusCode).toBe(302);
    expect(hit.headers.location).toBe('https://new-site.example/landing/pricing?ref=ad');
    expect(hit.headers['cache-control']).toBe('no-store');

    const status = (await h.app.inject({ method: 'GET', url: `/v1/domains/${id}/forwarding`, headers: { cookie: u.cookie } })).json().forwarding;
    expect(status).toMatchObject({ configured: true, managedDns: true, hosts: [{ host: '@', mode: 'REDIRECT', dnsReady: true }] });
  });

  it('refuses redirect targets with user@host tricks or private network addresses', async () => {
    const h = await harness();
    const u = await signUp(h, 'fwd-targets@zoiko.test');
    const id = await register(h, u.cookie, 'targets-check.com');
    for (const targetUrl of [
      'https://bank.example@evil.example/login', 'http://127.0.0.1/admin', 'http://10.0.0.5', 'http://192.168.1.1',
      'http://169.254.169.254/latest/meta-data', 'http://[::1]/', 'http://localhost:3000', 'javascript:alert(1)',
    ]) {
      const res = await saveRedirect(h, u.cookie, id, { sourceHost: '@', targetUrl, redirectType: 302, forwardPath: false });
      expect(res.statusCode, targetUrl).toBe(422);
    }
    const ok = await saveRedirect(h, u.cookie, id, { sourceHost: '@', targetUrl: 'https://www.example.com/path?a=1', redirectType: 302, forwardPath: false });
    expect(ok.statusCode).toBe(201);
  });

  it('decides only by the real Host header; X-Forwarded-Host cannot pick another domain', async () => {
    const h = await harness();
    const u = await signUp(h, 'fwd-xfh@zoiko.test');
    const id = await register(h, u.cookie, 'victim-site.com');
    await saveRedirect(h, u.cookie, id, { sourceHost: '@', targetUrl: 'https://victim-new.example', redirectType: 301, forwardPath: false });
    const res = await h.web.inject({ method: 'GET', url: '/', headers: { host: 'unknown-host.com', 'x-forwarded-host': 'victim-site.com' } });
    expect(res.statusCode).toBe(404);
    const real = await h.web.inject({ method: 'GET', url: '/', headers: { host: 'victim-site.com' } });
    expect(real.statusCode).toBe(301);
    expect(real.headers.vary).toContain('Host');
  });

  it('never silently replaces an existing website record, and replaces it only when confirmed', async () => {
    const h = await harness();
    const u = await signUp(h, 'fwd-conf@zoiko.test');
    const id = await register(h, u.cookie, 'has-site.com');
    await h.app.inject({
      method: 'POST', url: `/v1/domains/${id}/dns/records`, headers: { cookie: u.cookie },
      payload: { type: 'A', name: 'shop', value: '198.51.100.7', ttl: 3600 },
    });
    const body = { sourceHost: 'shop', targetUrl: 'https://store.example', redirectType: 301, forwardPath: false };

    const blocked = await saveRedirect(h, u.cookie, id, body);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().title).toBe('DNS_CONFLICT');
    expect((await h.store.listRedirects(u.tenantId, id))).toHaveLength(0);

    const ok = await saveRedirect(h, u.cookie, id, { ...body, replaceExisting: true });
    expect(ok.statusCode).toBe(201);
    expect((await h.store.listDnsRecords(u.tenantId, id)).filter((r) => r.name === 'shop').map((r) => `${r.type} ${r.value}`)).toEqual([`A ${IP}`]);
    const hit = await visit(h, 'shop.has-site.com', '/anything');
    expect(hit.statusCode).toBe(301);
    expect(hit.headers.location).toBe('https://store.example');
  });

  it('rejects a redirect to itself and cleans up its DNS record when the rule is deleted', async () => {
    const h = await harness();
    const u = await signUp(h, 'fwd-loop@zoiko.test');
    const id = await register(h, u.cookie, 'loop-me.com');
    const loop = await saveRedirect(h, u.cookie, id, { sourceHost: 'www', targetUrl: 'https://www.loop-me.com/x', redirectType: 301, forwardPath: false });
    expect(loop.statusCode).toBe(422);
    expect(loop.json().title).toBe('REDIRECT_LOOP');

    const saved = (await saveRedirect(h, u.cookie, id, { sourceHost: 'go', targetUrl: 'https://elsewhere.example', redirectType: 301, forwardPath: false })).json().redirect;
    expect((await h.store.listDnsRecords(u.tenantId, id)).some((r) => r.name === 'go')).toBe(true);
    await h.app.inject({ method: 'DELETE', url: `/v1/domains/${id}/redirects/${saved.redirectId}`, headers: { cookie: u.cookie } });
    expect((await h.store.listDnsRecords(u.tenantId, id)).some((r) => r.name === 'go')).toBe(false);
    expect((await visit(h, 'go.loop-me.com')).statusCode).toBe(404);
  });

  it('only gives instructions for domains on other nameservers', async () => {
    const h = await harness();
    const u = await signUp(h, 'fwd-ns@zoiko.test');
    const id = await register(h, u.cookie, 'elsewhere-ns.com');
    await h.store.updateDomainSettings(u.tenantId, id, { nameservers: ['ns1.cloudflare.com', 'ns2.cloudflare.com'] });
    await saveRedirect(h, u.cookie, id, { sourceHost: '@', targetUrl: 'https://x.example', redirectType: 301, forwardPath: false });
    expect(await h.store.listDnsRecords(u.tenantId, id)).toHaveLength(0);
    const status = (await h.app.inject({ method: 'GET', url: `/v1/domains/${id}/forwarding`, headers: { cookie: u.cookie } })).json().forwarding;
    expect(status.managedDns).toBe(false);
    expect(status.setupHint).toContain(IP);
    expect((await visit(h, 'elsewhere-ns.com')).statusCode).toBe(301); // works once they point DNS here
  });
});

describe('parked pages', () => {
  it('serves an escaped parked page on @ and www, approves TLS only for served hosts, and turns off cleanly', async () => {
    const h = await harness();
    const u = await signUp(h, 'park@zoiko.test');
    const id = await register(h, u.cookie, 'park-me.com');
    const on = await h.app.inject({ method: 'PUT', url: `/v1/domains/${id}/parking`, headers: { cookie: u.cookie }, payload: { enabled: true } });
    expect(on.statusCode).toBe(200);
    expect(on.json().forwarding.hosts.map((x: { host: string; dnsReady: boolean }) => `${x.host}:${x.dnsReady}`)).toEqual(['@:true', 'www:true']);

    const page = await visit(h, 'www.park-me.com');
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('park-me.com');
    expect(page.headers['x-robots-tag']).toBe('noindex');
    expect(page.body).not.toContain('<script');
    // The page's own font and logo load from the same host, under a policy that allows nothing else.
    expect(page.headers['content-security-policy']).toContain("img-src 'self'; font-src 'self'");
    const font = await visit(h, 'park-me.com', '/_zoiko/parked/manrope.woff2');
    expect(font.statusCode).toBe(200);
    expect(font.headers['content-type']).toContain('font/woff2');
    expect((await visit(h, 'park-me.com', '/_zoiko/parked/logo.png')).statusCode).toBe(200);
    expect((await visit(h, 'park-me.com', '/_zoiko/parked/secrets.txt')).statusCode).toBe(404);

    expect((await h.web.inject({ method: 'GET', url: '/_zoiko/tls-check?domain=park-me.com' })).statusCode).toBe(200);
    expect((await h.web.inject({ method: 'GET', url: '/_zoiko/tls-check?domain=random.example' })).statusCode).toBe(404);
    expect((await visit(h, 'not-ours.example')).statusCode).toBe(404);

    await h.app.inject({ method: 'PUT', url: `/v1/domains/${id}/parking`, headers: { cookie: u.cookie }, payload: { enabled: false } });
    expect((await h.store.listDnsRecords(u.tenantId, id)).filter((r) => r.value === IP)).toHaveLength(0);
    h.forwarding['cache'].clear();
    expect((await visit(h, 'park-me.com')).statusCode).toBe(404);
  });

  it('auto-parks unused domains once, leaves domains with a website alone, and respects an owner turning it off', async () => {
    const h = await harness();
    const u = await signUp(h, 'autopark@zoiko.test');
    const unused = await register(h, u.cookie, 'unused-one.com');
    const used = await register(h, u.cookie, 'has-website.com');
    await h.app.inject({
      method: 'POST', url: `/v1/domains/${used}/dns/records`, headers: { cookie: u.cookie },
      payload: { type: 'A', name: '@', value: '198.51.100.9', ttl: 3600 },
    });

    expect(await h.forwarding.autoParkUnusedDomains()).toBe(1);
    expect(await h.store.getParking(u.tenantId, unused)).toBe(true);
    expect(await h.store.getParking(u.tenantId, used)).toBe(false);
    expect((await h.store.listDnsRecords(u.tenantId, used)).map((r) => r.value)).toEqual(['198.51.100.9']);

    await h.app.inject({ method: 'PUT', url: `/v1/domains/${unused}/parking`, headers: { cookie: u.cookie }, payload: { enabled: false } });
    expect(await h.forwarding.autoParkUnusedDomains()).toBe(0);
    expect(await h.store.getParking(u.tenantId, unused)).toBe(false);
  });

  it('does nothing automatically until the forwarding server is configured', async () => {
    const h = await harness(null);
    const u = await signUp(h, 'noip@zoiko.test');
    await register(h, u.cookie, 'waiting.com');
    expect(await h.forwarding.autoParkUnusedDomains()).toBe(0);
  });
});

describe('default DNS template', () => {
  it('resets to our parked page (own IP), never a third-party address', async () => {
    const h = await harness();
    const u = await signUp(h, 'reset@zoiko.test');
    const id = await register(h, u.cookie, 'reset-me.com');
    const res = await h.app.inject({ method: 'POST', url: `/v1/domains/${id}/dns/reset`, headers: { cookie: u.cookie } });
    const recs = res.json().records as Array<{ type: string; name: string; value: string }>;
    expect(recs.find((r) => r.type === 'A' && r.name === '@')?.value).toBe(IP);
    expect(recs.some((r) => r.value === '76.76.21.21')).toBe(false);
  });
});

describe('buildLocation', () => {
  it('joins paths and merges query strings without double slashes', () => {
    const rule = { targetUrl: 'https://t.example/base/?src=zoiko', forwardPath: true };
    expect(buildLocation(rule, '/a/b?x=1')).toBe('https://t.example/base/a/b?src=zoiko&x=1');
    expect(buildLocation({ ...rule, forwardPath: false }, '/a')).toBe('https://t.example/base/?src=zoiko');
    expect(buildLocation({ targetUrl: 'https://t.example', forwardPath: true }, '/')).toBe('https://t.example/');
  });
});
