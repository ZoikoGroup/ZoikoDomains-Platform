import type { AuthUser, StarterPageContent } from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { buildForwardingApp } from '../src/forwarding-app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { ForwardingService } from '../src/services/forwarding-service.js';
import { checkStarterContent, checkText } from '../src/services/starter-page-policy.js';
import { makePublishedSiteProvider, StarterPageService } from '../src/services/starter-page-service.js';
import { MemoryStore } from '../src/store/memory.js';

const IP = '203.0.113.10';
const render = (c: StarterPageContent, name: string) => `<!doctype html><title>${name}</title><h1>${c.headline}</h1>`;

describe('starter page screening', () => {
  const refuses = (text: string, kind: string, domain?: string) => {
    const r = checkText([text], domain);
    expect({ text, ok: r.ok, violation: r.violation }).toEqual({ text, ok: false, violation: kind });
  };
  const allows = (text: string, domain?: string) => {
    expect({ text, ok: checkText([text], domain).ok }).toEqual({ text, ok: true });
  };

  it('refuses banned content', () => {
    refuses('We sell fullz and CVV dump lists', 'BANNED_CONTENT');
    refuses('Buy stolen credit cards here', 'BANNED_CONTENT');
    refuses('DDoS for hire - booter service', 'BANNED_CONTENT');
    refuses('B u y  S T O L E N  cards', 'BANNED_CONTENT'); // spacing and case tricks
  });

  it('refuses pages that imitate a brand or offer its login or support', () => {
    refuses('Verify your PayPal account to continue', 'BRAND_IMPERSONATION');
    refuses('Sign in to your Apple ID', 'BRAND_IMPERSONATION');
    refuses('paypa1 login', 'BRAND_IMPERSONATION'); // look-alike digit
    refuses('p a y p a l login', 'BRAND_IMPERSONATION'); // spaced letters
    refuses('Official Microsoft support number', 'BRAND_IMPERSONATION');
    refuses('Amazon refund helpline', 'BRAND_IMPERSONATION');
    refuses('Your Netflix account was suspended', 'BRAND_IMPERSONATION');
    refuses('Wells Fargo online login', 'BRAND_IMPERSONATION');
  });

  it('refuses copy that asks visitors for secrets', () => {
    refuses('Please enter your password and card number below', 'CREDENTIAL_COLLECTION');
    refuses('Send us your seed phrase to claim', 'CREDENTIAL_COLLECTION');
  });

  it('refuses a domain name that pairs a brand with a lure word', () => {
    refuses('Welcome', 'BRAND_IMPERSONATION', 'paypal-login.com');
    refuses('Welcome', 'BRAND_IMPERSONATION', 'secure-chase-verify.com');
    refuses('Welcome', 'BRAND_IMPERSONATION', 'microsoft-support.net');
    refuses('Welcome', 'BRAND_IMPERSONATION', 'paypa1-secure-login.com');
  });

  it('leaves ordinary businesses alone', () => {
    allows('Apple orchard bakery - fresh pies every morning');
    allows('Amazon river tours and jungle lodges');
    allows('Google Analytics consultant for small shops');
    allows('Visa application help for students');
    allows('Chase the sunrise with morning yoga');
    allows('Limited edition stripe shirts');
    allows('Our team supports local schools');
    allows('Member login for our book club');
    allows('Welcome', 'applepie.com');
    allows('Welcome', 'cups-secure.com');
    allows('Welcome', 'fresh-bakes.co.uk');
    allows('Welcome', 'paypal.com'.replace('paypal', 'paypalfan')); // brand alone is not enough
  });

  it('checks every visible field of a page', () => {
    const base: StarterPageContent = {
      category: 'business', siteTitle: 'Fresh Bakes', headline: 'Welcome', tagline: '', description: '', contactEmail: null,
      ctaLabel: 'Book now', ctaUrl: null, themePreset: 'teal', accentColor: '#0a7c78', sections: [],
    };
    expect(checkStarterContent(base, 'fresh-bakes.com').ok).toBe(true);
    expect(checkStarterContent({ ...base, sections: [{ title: 'Pay', body: 'Verify your PayPal account', icon: 'star' }] }).ok).toBe(false);
    expect(checkStarterContent({ ...base, ctaLabel: 'Enter your password' }).ok).toBe(false);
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
  const forwarding = new ForwardingService(store, dns, {
    forwardingIpv4: IP, appUrl: 'https://app.zoiko.test', publishedSite: makePublishedSiteProvider(store, render),
  });
  const pages = new StarterPageService(store, forwarding);
  const auth = new AuthService(store, { exposeDevPreviewOtp: true });
  const app = buildApp(domains, auth, { domainDnsService: dns, store, registrar, forwardingService: forwarding, starterPageService: pages });
  const web = buildForwardingApp(forwarding);

  const ownerCookie = await createCustomer(app, 'owner@example.com');
  const owner = (await store.findUserByEmail('owner@example.com'))!;
  const actor = { userId: owner.userId, tenantId: owner.tenantId, email: owner.email, displayName: 'Owner' } as AuthUser;
  const promote = async (email: string, role: 'super_admin' | 'support' | 'finance') => {
    const cookie = await createCustomer(app, email);
    const u = (await store.findUserByEmail(email))!;
    await store.updateUser(u.userId, { role: 'admin', twoFactorEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXPJBSWY3DP' } as never);
    await store.setAdminRole(u.userId, role);
    return cookie;
  };
  const adminCookie = await promote('admin@example.com', 'super_admin');
  const supportCookie = await promote('support@example.com', 'support');
  const financeCookie = await promote('finance@example.com', 'finance');

  const register = async (name: string) => {
    const { operation } = await domains.register({
      tenantId: owner.tenantId, idempotencyKey: `seed:${name}`, domainName: name, years: 1, expectedPriceMinor: 1299, currency: 'USD',
    });
    return operation.domainId!;
  };
  return { app, web, store, pages, actor, owner, ownerCookie, adminCookie, supportCookie, financeCookie, register };
}
type H = Awaited<ReturnType<typeof harness>>;

const page = (headline: string, extra: Record<string, unknown> = {}) => ({
  category: 'business', siteTitle: 'Fresh Bakes', headline, ctaLabel: 'Book now', ...extra,
});
const live = (h: H, host: string) => h.web.inject({ method: 'GET', url: '/', headers: { host } });
const post = (h: H, cookie: string, url: string, payload: unknown) => h.app.inject({ method: 'POST', url, headers: { cookie }, payload: payload as never });

describe('refusing abusive pages before they are saved or published', () => {
  it('refuses unsafe wording, and a brand look-alike domain, with a category-only message', async () => {
    const h = await harness();
    const id = await h.register('fresh-bakes.com');
    await expect(h.pages.saveDraft(h.actor, id, page('Verify your PayPal account'))).rejects.toMatchObject({
      status: 422, code: 'CONTENT_NOT_ALLOWED', extra: { violation: 'BRAND_IMPERSONATION' },
    });
    await expect(h.pages.screenRequest(h.actor.tenantId, id, ['Make it look like the Apple ID login'])).rejects.toMatchObject({ code: 'CONTENT_NOT_ALLOWED' });
    await expect(h.pages.screenRequest(h.actor.tenantId, id, ['A bakery in Leeds'])).resolves.toBeUndefined();
    expect(await h.pages.get(h.actor.tenantId, id)).toBeNull(); // nothing was saved

    const bad = await h.register('paypal-login.com');
    await expect(h.pages.saveDraft(h.actor, bad, page('Welcome'))).rejects.toMatchObject({ code: 'CONTENT_NOT_ALLOWED' });
  });
});

describe('admin website list and suspend', () => {
  it('suspends a live site at once, blocks publishing and deleting, and restores it', async () => {
    const h = await harness();
    const id = await h.register('fresh-bakes.com');
    await h.pages.saveDraft(h.actor, id, page('Fresh bread'));
    await h.pages.publish(h.actor, id, { acceptRules: true });
    expect((await live(h, 'fresh-bakes.com')).body).toContain('Fresh bread');

    // Needs a reason, and only abuse-desk admins may do it.
    expect((await post(h, h.adminCookie, `/v1/admin/sites/${id}/suspend`, { reason: 'ab' })).statusCode).toBe(422);
    expect((await post(h, h.adminCookie, `/v1/admin/sites/${id}/suspend`, {})).statusCode).toBe(422);
    expect((await post(h, h.financeCookie, `/v1/admin/sites/${id}/suspend`, { reason: 'phishing report 123' })).statusCode).toBe(403);
    expect((await post(h, h.ownerCookie, `/v1/admin/sites/${id}/suspend`, { reason: 'phishing report 123' })).statusCode).toBe(403);
    expect((await live(h, 'fresh-bakes.com')).statusCode).toBe(200); // still live after refused attempts

    const res = await post(h, h.supportCookie, `/v1/admin/sites/${id}/suspend`, { reason: 'Phishing report #123 confirmed' });
    expect(res.statusCode).toBe(200);
    expect((await live(h, 'fresh-bakes.com')).statusCode).toBe(403);
    expect((await live(h, 'www.fresh-bakes.com')).statusCode).toBe(403);

    const dto = await h.pages.get(h.actor.tenantId, id);
    expect(dto!.suspended).toBe(true);
    expect(JSON.stringify(dto)).not.toContain('Phishing'); // the reason is never shown to the owner
    await expect(h.pages.publish(h.actor, id, { acceptRules: true })).rejects.toMatchObject({ status: 403, code: 'SITE_SUSPENDED' });
    await expect(h.pages.remove(h.actor, id)).rejects.toMatchObject({ status: 403, code: 'SITE_SUSPENDED' });
    await h.pages.saveDraft(h.actor, id, page('Fixed wording')); // the owner can still edit the draft
    expect((await post(h, h.adminCookie, `/v1/admin/sites/${id}/suspend`, { reason: 'again please' })).statusCode).toBe(409);

    const audit = await h.store.listAuditLogs(50);
    const entry = audit.find((a) => a.action === 'SITE_SUSPENDED')!;
    expect(entry).toMatchObject({ actorEmail: 'support@example.com', target: id });
    expect(entry.detail).toMatchObject({ domainName: 'fresh-bakes.com', reason: 'Phishing report #123 confirmed' });

    const timeline = await h.store.listDomainActivityLogs(h.actor.tenantId, id, 50);
    const shown = timeline.find((l) => l.action === 'STARTER_PAGE_SUSPENDED')!;
    expect(shown.actorEmail).toBe('Zoiko Domains');
    expect(JSON.stringify(shown)).not.toContain('Phishing');
    expect(JSON.stringify(shown)).not.toContain('support@example.com');

    expect((await post(h, h.adminCookie, `/v1/admin/sites/${id}/restore`, { reason: 'Cleared after review' })).statusCode).toBe(200);
    const back = await live(h, 'fresh-bakes.com');
    expect(back.statusCode).toBe(200);
    expect(back.body).toContain('Fresh bread'); // the published copy, not the edited draft
  });

  it('serves the site again after restore, and lists sites with owner, status and reason', async () => {
    const h = await harness();
    const live1 = await h.register('live-one.com');
    const draft1 = await h.register('draft-one.com');
    const bad1 = await h.register('bad-one.com');
    for (const id of [live1, bad1]) {
      await h.pages.saveDraft(h.actor, id, page('Hello'));
      await h.pages.publish(h.actor, id, { acceptRules: true });
    }
    await h.pages.saveDraft(h.actor, draft1, page('Not yet'));
    await post(h, h.adminCookie, `/v1/admin/sites/${bad1}/suspend`, { reason: 'Brand abuse report' });
    expect((await live(h, 'bad-one.com')).statusCode).toBe(403);
    expect((await live(h, 'live-one.com')).statusCode).toBe(200);

    const all = (await h.app.inject({ method: 'GET', url: '/v1/admin/sites', headers: { cookie: h.supportCookie } })).json().sites;
    expect(all.map((s: { domainName: string; status: string }) => [s.domainName, s.status]).sort()).toEqual([
      ['bad-one.com', 'SUSPENDED'], ['draft-one.com', 'DRAFT'], ['live-one.com', 'LIVE'],
    ]);
    const bad = all.find((s: { domainName: string }) => s.domainName === 'bad-one.com');
    expect(bad).toMatchObject({ ownerEmail: 'owner@example.com', suspendedReason: 'Brand abuse report', suspendedBy: 'admin@example.com' });

    const only = (await h.app.inject({ method: 'GET', url: '/v1/admin/sites?status=SUSPENDED', headers: { cookie: h.adminCookie } })).json().sites;
    expect(only.map((s: { domainName: string }) => s.domainName)).toEqual(['bad-one.com']);
    const found = (await h.app.inject({ method: 'GET', url: '/v1/admin/sites?q=draft', headers: { cookie: h.adminCookie } })).json().sites;
    expect(found.map((s: { domainName: string }) => s.domainName)).toEqual(['draft-one.com']);
    expect((await h.app.inject({ method: 'GET', url: '/v1/admin/sites', headers: { cookie: h.financeCookie } })).statusCode).toBe(403);
    expect((await h.app.inject({ method: 'GET', url: '/v1/admin/sites', headers: { cookie: h.ownerCookie } })).statusCode).toBe(403);

    expect((await post(h, h.adminCookie, `/v1/admin/sites/${bad1}/restore`, { reason: 'Report was mistaken' })).statusCode).toBe(200);
    expect((await live(h, 'bad-one.com')).body).toContain('Hello');
    expect((await post(h, h.adminCookie, `/v1/admin/sites/${bad1}/restore`, { reason: 'twice' })).statusCode).toBe(409);
    expect((await post(h, h.adminCookie, '/v1/admin/sites/not-an-id/suspend', { reason: 'abc' })).statusCode).toBe(422);
  });
});
