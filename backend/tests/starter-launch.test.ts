import {
  STARTER_PAGE_CATEGORIES,
  STARTER_PAGE_CATEGORY_INFO,
  STARTER_PAGE_EXPIRY_NOTICE,
  STARTER_PAGE_LAUNCH_CATEGORIES,
  type AuthUser,
  type StarterPageContent,
} from '@zoiko/shared';
import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { buildForwardingApp } from '../src/forwarding-app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { ForwardingService } from '../src/services/forwarding-service.js';
import { LifecycleJobs } from '../src/services/lifecycle-jobs.js';
import { renderStarterPageHtml } from '../src/services/starter-page-renderer.js';
import { StarterPageGenerator } from '../src/services/starter-page-generator.js';
import { makePublishedSiteProvider, StarterPageService } from '../src/services/starter-page-service.js';
import { templateContent } from '../src/services/starter-page-templates.js';
import { MemoryStore } from '../src/store/memory.js';

const IP = '203.0.113.10';
const DAY = 86_400_000;
const REPORT = 'https://app.zoiko.test/abuse';
const render = (c: StarterPageContent, name: string) => renderStarterPageHtml(c, name, { reportUrl: REPORT, year: 2026 });

const base: StarterPageContent = {
  category: 'business', siteTitle: 'Fresh Bakes', headline: 'Fresh bread, baked daily', tagline: 'Small batches.',
  description: 'We bake every morning in Leeds.', contactEmail: null, ctaLabel: 'Order today', ctaUrl: '#contact',
  themePreset: 'teal', accentColor: '#0a7c78', sections: [{ title: 'Bread', body: 'Sourdough and rye.', icon: 'heart' }],
};
const decodeEntities = (s: string) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));

describe('the page we serve', () => {
  it('escapes everything the customer typed', () => {
    const html = renderStarterPageHtml(
      {
        ...base,
        siteTitle: '<script>alert(1)</script>',
        headline: '"><img src=x onerror=alert(1)>',
        tagline: "'; </style><script>x()</script>",
        description: '<b>bold</b> & more',
        ctaLabel: '<a href="javascript:alert(1)">go</a>',
        sections: [{ title: '<svg onload=alert(1)>', body: '</p><script>y()</script>', icon: 'star' }],
      },
      'x.com',
      { reportUrl: REPORT },
    );
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<svg onload');
    expect(html).not.toContain('<b>bold</b>');
    expect(html).not.toMatch(/<form|<input|<iframe|<object|<embed/i);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('checks links and colours again, even if bad values somehow reached it', () => {
    const html = renderStarterPageHtml({ ...base, ctaUrl: 'javascript:alert(1)', accentColor: 'red;}</style><script>x()</script>' }, 'x.com');
    expect(html).not.toContain('javascript:');
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain('--a:#0a7c78'); // back to the default colour
    expect(html).not.toContain('class="btn"'); // no button without a safe link
    const mail = renderStarterPageHtml({ ...base, ctaUrl: 'https://example.org/book?a=1&b=2' }, 'x.com');
    expect(mail).toContain('href="https://example.org/book?a=1&amp;b=2"');
    expect(mail).toContain('rel="noopener noreferrer nofollow"');
  });

  it('never writes the contact email into the page as text, but the link still works', () => {
    const email = 'hello@freshbakes.example';
    const html = renderStarterPageHtml({ ...base, contactEmail: email, ctaUrl: `mailto:${email}` }, 'freshbakes.example');
    expect(html).not.toContain(email);
    expect(html).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.-]+/); // nothing an address-harvesting pattern would match
    expect(html).not.toMatch(/mailto:/i); // the scheme is encoded too
    expect(html).toContain('data-u="hello"');
    expect(html).toContain('data-d="freshbakes.example"');
    const hrefs = [...html.matchAll(/href="((?:&#\d+;)+)"/g)].map((m) => decodeEntities(m[1]!));
    expect(hrefs).toEqual([`mailto:${email}`, `mailto:${email}`]); // the button and the contact link
    expect(html).toContain('content:attr(data-u) "\\40" attr(data-d)'); // the visible text comes from the style
  });

  it('has no scripts, always a way to report it, and a clear message when there is no contact email', () => {
    const html = render(base, 'freshbakes.example');
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain(`href="${REPORT}"`);
    expect(html).toContain('Report this website');
    expect(html).toContain('Contact details will be added soon.');
    expect(html).toContain('<title>Fresh Bakes | Fresh bread, baked daily</title>');
    expect(renderStarterPageHtml(base, 'x.com', { reportUrl: 'javascript:alert(1)' })).not.toContain('Report this website');
  });

  it('renders every category template', () => {
    for (const category of STARTER_PAGE_CATEGORIES) {
      const html = render(templateContent(category, { siteTitle: 'Fresh Bakes' }), 'fresh-bakes.com');
      expect(html.length, category).toBeGreaterThan(1500);
      expect(html, category).not.toMatch(/<script/i);
    }
  });
});

describe('which website types are offered', () => {
  it('starts with four types and names the store type as a landing page', () => {
    expect([...STARTER_PAGE_LAUNCH_CATEGORIES]).toEqual(['business', 'blog', 'portfolio', 'coming_soon']);
    for (const id of STARTER_PAGE_CATEGORIES) expect(STARTER_PAGE_CATEGORY_INFO[id].id).toBe(id);
    expect(STARTER_PAGE_CATEGORY_INFO.store.label).toBe('Online Store (landing page)');
    expect(STARTER_PAGE_CATEGORY_INFO.store.description).toMatch(/does not include a cart or take payments/);
    expect(templateContent('store', { siteTitle: 'Shop' }).ctaLabel).not.toMatch(/buy|checkout|cart|basket/i);
  });
});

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
  const forwarding = new ForwardingService(store, dns, { forwardingIpv4: IP, appUrl: 'https://app.zoiko.test', publishedSite: makePublishedSiteProvider(store, render) });
  const pages = new StarterPageService(store, forwarding);
  const app = buildApp(domains, new AuthService(store, { exposeDevPreviewOtp: true }), { domainDnsService: dns, store, registrar, forwardingService: forwarding, starterPageService: pages });
  const web = buildForwardingApp(forwarding);
  const cookie = await createCustomer(app, 'owner@example.com');
  const owner = (await store.findUserByEmail('owner@example.com'))!;
  const actor = { userId: owner.userId, tenantId: owner.tenantId, email: owner.email, displayName: 'Owner' } as AuthUser;
  let n = 0;
  const site = async (name = `site-${++n}.com`, publish = true) => {
    const { operation } = await domains.register({
      tenantId: owner.tenantId, idempotencyKey: `seed:${name}`, domainName: name, years: 1, expectedPriceMinor: 1299, currency: 'USD',
    });
    const id = operation.domainId!;
    await pages.saveDraft(actor, id, { category: 'business', siteTitle: 'Fresh Bakes', headline: 'Fresh bread', ctaLabel: 'Order' });
    if (publish) await pages.publish(actor, id, { acceptRules: true });
    return { id, name };
  };
  const visit = (host: string, headers: Record<string, string> = {}, url = '/') => web.inject({ method: 'GET', url, headers: { host, ...headers } });
  const tls = (host: string) => web.inject({ method: 'GET', url: `/_zoiko/tls-check?domain=${encodeURIComponent(host)}` });
  return { store, pages, forwarding, web, app, cookie, actor, owner, domains, site, visit, tls, dns };
}

describe('launch categories are enforced', () => {
  it('refuses the types that are not switched on, when saving and when generating', async () => {
    const h = await harness();
    const { id } = await h.site('cat-check.com', false);
    for (const category of ['business', 'blog', 'portfolio', 'coming_soon']) {
      await h.pages.saveDraft(h.actor, id, { category, siteTitle: 'T', headline: 'H', ctaLabel: 'Go' });
    }
    for (const category of ['store', 'agency', 'restaurant', 'healthcare', 'education']) {
      await expect(h.pages.saveDraft(h.actor, id, { category, siteTitle: 'T', headline: 'H', ctaLabel: 'Go' })).rejects.toMatchObject({
        status: 422, code: 'CATEGORY_NOT_AVAILABLE',
      });
    }
    const provider = vi.fn(async () => null);
    const gen = new StarterPageGenerator(h.store, h.pages, provider, { dailyLimit: 5, monthlyCapUsd: 10, priceInPerMtokUsd: 0.15, priceOutPerMtokUsd: 0.6 });
    await expect(gen.generate(h.actor, id, { category: 'store', siteTitle: 'Shop', description: '', colorPreference: '', instruction: '' })).rejects.toMatchObject({
      code: 'CATEGORY_NOT_AVAILABLE',
    });
    expect(provider).not.toHaveBeenCalled();
  });
});

describe('what happens when the domain expires or leaves', () => {
  const setState = (h: Awaited<ReturnType<typeof harness>>, id: string, lifecycleState: string, expiresAt?: string) =>
    h.store.updateDomainSettings(h.actor.tenantId, id, { lifecycleState, ...(expiresAt ? { expiresAt } : {}) });

  it('the notice says it plainly', () => {
    expect(STARTER_PAGE_EXPIRY_NOTICE).toContain('goes offline straight away');
    expect(STARTER_PAGE_EXPIRY_NOTICE).toContain('comes back on its own');
    expect(STARTER_PAGE_EXPIRY_NOTICE).toContain('90 days');
    expect(STARTER_PAGE_EXPIRY_NOTICE).toContain('transferred away or released');
  });

  it('takes the site offline when the domain expires, keeps it for 90 days, and brings it back on renewal', async () => {
    const h = await harness();
    const { id, name } = await h.site('expiring.com');
    expect((await h.visit(name)).statusCode).toBe(200);

    await setState(h, id, 'EXPIRED', new Date(Date.now() - 10 * DAY).toISOString());
    h.forwarding.invalidateHost(name);
    expect((await h.visit(name)).statusCode).toBe(404); // offline at once
    expect(await h.pages.purgeStale()).toBe(0);
    expect(await h.pages.get(h.actor.tenantId, id)).not.toBeNull(); // still kept

    await setState(h, id, 'ACTIVE', new Date(Date.now() + 365 * DAY).toISOString()); // renewed
    h.forwarding.invalidateHost(name);
    const back = await h.visit(name);
    expect(back.statusCode).toBe(200);
    expect(back.body).toContain('Fresh bread'); // no republishing needed
  });

  it('deletes the site 90 days after expiry, and right away when the domain leaves the account', async () => {
    const h = await harness();
    const recent = await h.site('expired-recent.com');
    const old = await h.site('expired-old.com');
    const moved = await h.site('moved-out.com');
    const fine = await h.site('still-active.com');
    await setState(h, recent.id, 'EXPIRED', new Date(Date.now() - 89 * DAY).toISOString());
    await setState(h, old.id, 'EXPIRED', new Date(Date.now() - 91 * DAY).toISOString());
    await setState(h, moved.id, 'TRANSFERRED_OUT');

    expect(await h.pages.purgeStale()).toBe(2);
    expect(await h.pages.get(h.actor.tenantId, recent.id)).not.toBeNull();
    expect(await h.pages.get(h.actor.tenantId, fine.id)).not.toBeNull();
    expect(await h.pages.get(h.actor.tenantId, old.id)).toBeNull();
    expect(await h.pages.get(h.actor.tenantId, moved.id)).toBeNull();
    expect(await h.pages.purgeStale()).toBe(0); // nothing left to do

    const log = await h.store.listDomainActivityLogs(h.actor.tenantId, old.id, 20);
    expect(log.find((l) => l.action === 'STARTER_PAGE_REMOVED')?.summary).toContain('90 days after');
  });

  it('runs as a background job step and shows in the run summary', async () => {
    const h = await harness();
    const old = await h.site('job-old.com');
    await setState(h, old.id, 'EXPIRED', new Date(Date.now() - 120 * DAY).toISOString());
    const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };
    const jobs = new LifecycleJobs(h.store, new FakeRegistrarAdapter(), h.domains, undefined, undefined, {}, silent);
    jobs.starterPages = h.pages;
    const summary = await jobs.runOnce(['website-cleanup']);
    expect(summary.websitesRemoved).toBe(1);
    expect(await h.pages.get(h.actor.tenantId, old.id)).toBeNull();
  });
});

describe('http goes to https for published sites', () => {
  it('redirects plain http (308) keeping the path, and adds HSTS on https', async () => {
    const h = await harness();
    const { name } = await h.site('secure-me.com');

    const plain = await h.visit(name, { 'x-forwarded-proto': 'http' }, '/about?x=1');
    expect(plain.statusCode).toBe(308);
    expect(plain.headers.location).toBe('https://secure-me.com/about?x=1');
    expect((await h.visit(`www.${name}:80`, { 'x-forwarded-proto': 'http' })).headers.location).toBe('https://www.secure-me.com/');

    const secure = await h.visit(name, { 'x-forwarded-proto': 'https' });
    expect(secure.statusCode).toBe(200);
    expect(secure.headers['strict-transport-security']).toBe('max-age=15552000');
    expect(secure.headers['strict-transport-security']).not.toContain('includeSubDomains');

    const direct = await h.visit(name); // no proxy in front (local development)
    expect(direct.statusCode).toBe(200);
    expect(direct.headers['strict-transport-security']).toBeUndefined();
  });

  it('cannot be pointed at another host, and leaves redirects and parked pages as they were', async () => {
    const h = await harness();
    const { name, id } = await h.site('target-site.com');
    const tricky = await h.visit(name, { 'x-forwarded-proto': 'http', 'x-forwarded-host': 'evil.example' }, '//evil.example/x');
    expect(tricky.statusCode).toBe(308);
    expect(tricky.headers.location).toBe('https://target-site.com//evil.example/x');

    await h.app.inject({
      method: 'POST', url: `/v1/domains/${id}/redirects`, headers: { cookie: h.cookie },
      payload: { sourceHost: 'go', targetUrl: 'http://example.org/', redirectType: 302, forwardPath: false },
    });
    const redirect = await h.visit('go.target-site.com', { 'x-forwarded-proto': 'http' });
    expect(redirect.statusCode).toBe(302);
    expect(redirect.headers.location).toBe('http://example.org/'); // the destination decides its own scheme

    const parked = await h.site('parked-only.com', false);
    await h.app.inject({ method: 'PUT', url: `/v1/domains/${parked.id}/parking`, headers: { cookie: h.cookie }, payload: { enabled: true } });
    expect((await h.visit(parked.name, { 'x-forwarded-proto': 'http' })).statusCode).toBe(200);
  });
});

describe('certificates are only issued for hosts we serve', () => {
  it('says yes only for a live site, its www, and the neutral page of a held site', async () => {
    const h = await harness();
    const { id, name } = await h.site('cert-site.com');
    const draft = await h.site('cert-draft.com', false);

    expect((await h.tls(name)).statusCode).toBe(200);
    expect((await h.tls(`www.${name}`)).statusCode).toBe(200);
    expect((await h.tls(name.toUpperCase())).statusCode).toBe(200);
    expect((await h.tls(`${name}.`)).statusCode).toBe(200);
    expect((await h.tls(`blog.${name}`)).statusCode).toBe(404); // other subdomains are not served
    expect((await h.tls(draft.name)).statusCode).toBe(404); // never published
    expect((await h.tls('not-ours.com')).statusCode).toBe(404);

    // The neutral page of a suspended site is still shown over https, so visitors see it and no browser warning.
    await h.pages.suspend('admin@example.com', id, 'Report 1');
    expect((await h.tls(name)).statusCode).toBe(200);
  });

  it('stops for unpublished, expired and released domains, and for hostile input', async () => {
    const h = await harness();
    const a = await h.site('cert-a.com');
    const b = await h.site('cert-b.com');
    await h.pages.unpublish(h.actor, a.id);
    expect((await h.tls(a.name)).statusCode).toBe(404);

    await h.store.updateDomainSettings(h.actor.tenantId, b.id, { lifecycleState: 'EXPIRED' });
    h.forwarding.invalidateHost(b.name);
    expect((await h.tls(b.name)).statusCode).toBe(404);

    for (const bad of ['', '203.0.113.10', 'localhost', 'a'.repeat(300) + '.com', 'x.'.repeat(20) + 'com', 'a b.com', 'a/b.com', 'a_b.com', 'evil.com\r\nHost: x', '../etc/passwd']) {
      expect((await h.tls(bad)).statusCode, JSON.stringify(bad)).toBe(404);
    }
    expect((await h.web.inject({ method: 'GET', url: '/_zoiko/tls-check' })).statusCode).toBe(404); // no domain given
  });
});
