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

async function harness() {
  const store = new MemoryStore();
  await store.ensureAccount({
    accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST',
  });
  const registrar = new FakeRegistrarAdapter();
  const dns = new DomainDnsService(store, registrar, undefined, { forwardingIpv4: IP });
  const domains = new DomainService(store, registrar);
  const forwarding = new ForwardingService(store, dns, {
    forwardingIpv4: IP, appUrl: 'https://app.zoiko.test', publishedSite: makePublishedSiteProvider(store, render),
  });
  const pages = new StarterPageService(store, forwarding);
  const auth = new AuthService(store, { exposeDevPreviewOtp: true });
  const app = buildApp(domains, auth, { domainDnsService: dns, store, registrar, forwardingService: forwarding });
  const web = buildForwardingApp(forwarding);
  return { app, web, store, forwarding, pages };
}
type H = Awaited<ReturnType<typeof harness>>;

async function owner(h: H, email: string, name: string) {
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
  return { actor, domainId: res.json().order.domainId as string, name };
}

const live = async (h: H, host: string) => h.web.inject({ method: 'GET', url: '/', headers: { host } });
const sample = (over: Record<string, unknown> = {}) => ({
  category: 'business', siteTitle: 'Fresh Bakes', headline: 'Welcome', ctaLabel: 'Book now',
  sections: [{ kind: 'stats', title: 'Our numbers', body: '15+|Years in business', icon: 'trending', sample: true }],
  ...over,
});

describe('publishing with sample content', () => {
  it('is refused until the sample blocks are replaced or confirmed, and says which', async () => {
    const h = await harness();
    const u = await owner(h, 'sample1@zoiko.test', 'sample-one.com');
    await h.pages.saveDraft(u.actor, u.domainId, sample());
    await expect(h.pages.publish(u.actor, u.domainId, { acceptRules: true })).rejects.toMatchObject({ code: 'SAMPLE_CONTENT' });
    await expect(h.pages.publish(u.actor, u.domainId, { acceptRules: true })).rejects.toThrow(/"Our numbers"/);
    expect((await live(h, u.name)).statusCode).toBe(404);
  });

  it('goes through once the customer has confirmed it', async () => {
    const h = await harness();
    const u = await owner(h, 'sample2@zoiko.test', 'sample-two.com');
    await h.pages.saveDraft(u.actor, u.domainId, sample({ sections: [{ kind: 'stats', title: 'Our numbers', body: '15+|Years in business', icon: 'trending' }] }));
    const pub = await h.pages.publish(u.actor, u.domainId, { acceptRules: true });
    expect(pub.page.status).toBe('PUBLISHED');
  });

  it('also finds a sample block inside a box, and counts them', async () => {
    const h = await harness();
    const u = await owner(h, 'sample3@zoiko.test', 'sample-three.com');
    await h.pages.saveDraft(u.actor, u.domainId, sample({
      sections: [
        { kind: 'container', title: 'Box', body: '', icon: 'star', children: [{ kind: 'reviews', title: 'Reviews', body: 'Nice|A|5', icon: 'message', sample: true }] },
        { kind: 'price_pills', title: 'Prices', body: 'Cut|$10', icon: 'tag', sample: true },
      ],
    }));
    await expect(h.pages.publish(u.actor, u.domainId, { acceptRules: true })).rejects.toThrow(/2 blocks/);
  });

  it('does not stop pages that have no sample blocks', async () => {
    const h = await harness();
    const u = await owner(h, 'sample4@zoiko.test', 'sample-four.com');
    await h.pages.saveDraft(u.actor, u.domainId, sample({ sections: [] }));
    expect((await h.pages.publish(u.actor, u.domainId, { acceptRules: true })).page.status).toBe('PUBLISHED');
  });
});
