import type { AuthUser, StarterPageContent } from '@zoiko/shared';
import { STARTER_RULES_VERSION } from '@zoiko/shared';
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
const content = (headline: string) => ({ category: 'business', siteTitle: 'Fresh Bakes', headline, ctaLabel: 'Book now' });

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
  const email = 'rules@example.com';
  const signup = await app.inject({
    method: 'POST', url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'R', lastName: 'U', email, password: 'StrongPassword1!' },
      profile: {
        accountType: 'personal', country: 'US', phoneCountryCode: 'US', phoneDialCode: '+1', phoneNumber: '4155551234',
        addressLine1: '100 Market St', city: 'San Francisco', stateRegion: 'CA', postalCode: '94105', acceptedTerms: true,
      },
    },
  });
  const { devPreviewCode } = signup.json() as { devPreviewCode: string };
  const verify = await app.inject({ method: 'POST', url: '/v1/auth/signup/verify-otp', payload: { email, code: devPreviewCode } });
  const raw = verify.headers['set-cookie'];
  const cookie = (Array.isArray(raw) ? raw[0]! : String(raw)).split(';')[0]!;
  await app.inject({ method: 'POST', url: '/v1/auth/signup/complete', headers: { cookie }, payload: { twoFactorEnabled: false } });
  const user = (await store.findUserByEmail(email))!;
  const actor = { userId: user.userId, tenantId: user.tenantId, email, displayName: 'R U' } as AuthUser;
  const { operation } = await domains.register({
    tenantId: user.tenantId, idempotencyKey: 'seed:rules-me.com', domainName: 'rules-me.com', years: 1, expectedPriceMinor: 1299, currency: 'USD',
  });
  const domainId = operation.domainId!;
  const visit = () => web.inject({ method: 'GET', url: '/', headers: { host: 'rules-me.com' } });
  const post = (path: string, payload?: unknown) =>
    app.inject({ method: 'POST', url: `/v1/domains/${domainId}/starter-page/${path}`, headers: { cookie }, payload: (payload ?? {}) as never });
  return { store, pages, actor, domainId, visit, post, cookie, app };
}


const box = (title: string, children?: unknown[]) => ({ kind: 'container', title, body: '', ...(children ? { children } : {}) });
const nest = (levels: number): unknown => { let inner: unknown = box('leaf'); for (let i = 0; i < levels; i++) inner = box('b' + i, [inner]); return inner; };
const put = (h: Awaited<ReturnType<typeof harness>>, payload: unknown, version?: number) =>
  h.app.inject({
    method: 'PUT', url: `/v1/domains/${h.domainId}/starter-page`,
    headers: { cookie: h.cookie, ...(version === undefined ? {} : { 'if-match': String(version) }) },
    payload: payload as never,
  });

describe('two tabs editing the same website', () => {
  it('refuses a save from an out-of-date tab and keeps the newer edits', async () => {
    const h = await harness();
    const first = await h.pages.saveDraft(h.actor, h.domainId, content('Start'));
    const tabA = first.draftVersion;
    const tabB = first.draftVersion; // the second tab loaded the same version

    const a = await put(h, content('Edited in tab A'), tabA);
    expect(a.statusCode).toBe(200);
    expect(a.json().page.draftVersion).toBe(tabA + 1);

    const b = await put(h, content('Edited in tab B'), tabB);
    expect(b.statusCode).toBe(409);
    expect(b.json().title).toBe('DRAFT_CHANGED');
    expect((await h.pages.get(h.actor.tenantId, h.domainId))!.draft.headline).toBe('Edited in tab A');

    // After reloading, tab B has the new version and can save.
    const reloaded = (await h.pages.get(h.actor.tenantId, h.domainId))!.draftVersion;
    expect((await put(h, content('Tab B, after reload'), reloaded)).statusCode).toBe(200);
  });

  it('lets only one of two saves made at the same moment through', async () => {
    const h = await harness();
    const v = (await h.pages.saveDraft(h.actor, h.domainId, content('Start'))).draftVersion;
    const results = await Promise.all([put(h, content('One'), v), put(h, content('Two'), v), put(h, content('Three'), v)]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409, 409]);
  });

  it('goes up on every change, including resetting to the live version', async () => {
    const h = await harness();
    const v1 = (await h.pages.saveDraft(h.actor, h.domainId, content('One'))).draftVersion;
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    expect((await h.pages.get(h.actor.tenantId, h.domainId))!.draftVersion).toBe(v1); // publishing does not change the draft
    const v2 = (await h.pages.saveDraft(h.actor, h.domainId, content('Two'))).draftVersion;
    expect(v2).toBe(v1 + 1);
    const v3 = (await h.pages.discardChanges(h.actor, h.domainId)).draftVersion;
    expect(v3).toBe(v2 + 1);
    expect((await put(h, content('Late'), v2)).statusCode).toBe(409); // a tab that missed the reset
  });

  it('still saves when no version is sent, and for the very first save', async () => {
    const h = await harness();
    expect((await put(h, content('First save'))).statusCode).toBe(200);
    expect((await put(h, content('Second save'))).statusCode).toBe(200);
    expect((await put(h, content('Odd header'), undefined)).statusCode).toBe(200);
  });
});

describe('how deep boxes can be nested', () => {
  it('accepts boxes inside boxes up to 3 levels', async () => {
    const h = await harness();
    const res = await put(h, { ...content('Nested'), sections: [nest(2)] }); // top box + 2 levels + leaf = 3 below the top
    expect(res.statusCode).toBe(200);
  });

  it('refuses deeper nesting with a plain message', async () => {
    const h = await harness();
    const res = await put(h, { ...content('Too deep'), sections: [nest(4)] });
    expect(res.statusCode).toBe(422);
    expect(JSON.stringify(res.json())).toContain('3 levels deep');
  });

  it('answers 422, not a crash, for a draft nested thousands of levels deep', async () => {
    const h = await harness();
    // Built as text: an object this deep cannot even be turned into JSON by the test client.
    const levels = 4000;
    const raw = '{"kind":"container","title":"b","body":"","children":['.repeat(levels) + '{"title":"leaf","body":""}' + ']}'.repeat(levels);
    const text = JSON.stringify({ ...content('Very deep'), sections: ['__DEEP__'] }).replace('"__DEEP__"', raw);
    const res = await h.app.inject({
      method: 'PUT', url: `/v1/domains/${h.domainId}/starter-page`,
      headers: { cookie: h.cookie, 'content-type': 'application/json' }, payload: text,
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().title).not.toBe('INTERNAL_ERROR');
  });

  it('refuses a page with too many blocks', async () => {
    const h = await harness();
    const wide = Array.from({ length: 12 }, (_, i) => box('row' + i, Array.from({ length: 7 }, (_, j) => box('c' + i + '-' + j)))); // 12 + 84 = 96 blocks
    const res = await put(h, { ...content('Huge'), sections: wide });
    expect(res.statusCode).toBe(422);
    expect(JSON.stringify(res.json())).toContain('80 blocks');
  });
});
