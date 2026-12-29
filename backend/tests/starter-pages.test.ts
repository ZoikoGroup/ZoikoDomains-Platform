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

const content = (headline: string, extra: Record<string, unknown> = {}) => ({
  category: 'business', siteTitle: 'Fresh Bakes', headline, ctaLabel: 'Book now', ...extra,
});
const live = async (h: H, host: string) => (await h.web.inject({ method: 'GET', url: '/', headers: { host } }));

describe('draft and published copies', () => {
  it('edits only change the draft; the live page changes on Publish', async () => {
    const h = await harness();
    const u = await owner(h, 'draft@zoiko.test', 'fresh-bakes.com');
    expect((await live(h, u.name)).statusCode).toBe(404);

    const first = await h.pages.saveDraft(u.actor, u.domainId, content('Welcome'));
    expect(first.status).toBe('DRAFT');
    expect(first.published).toBeNull();
    expect((await live(h, u.name)).statusCode).toBe(404); // saving a draft publishes nothing

    const pub = await h.pages.publish(u.actor, u.domainId, { acceptRules: true });
    expect(pub.page.status).toBe('PUBLISHED');
    expect(pub.page.hasUnpublishedChanges).toBe(false);
    expect(pub.connection.state).toBe('CONNECTED');
    expect((await live(h, u.name)).body).toContain('<h1>Welcome</h1>');

    // A chat-style edit after publishing: draft changes, visitors still see the old page.
    const edited = await h.pages.saveDraft(u.actor, u.domainId, content('Fresh Bakes Daily'));
    expect(edited.status).toBe('PUBLISHED');
    expect(edited.hasUnpublishedChanges).toBe(true);
    expect(edited.draft.headline).toBe('Fresh Bakes Daily');
    expect(edited.published?.headline).toBe('Welcome');
    expect((await live(h, u.name)).body).toContain('<h1>Welcome</h1>');
    expect((await live(h, `www.${u.name}`)).body).toContain('<h1>Welcome</h1>');

    await h.pages.publish(u.actor, u.domainId, { acceptRules: true });
    expect((await live(h, u.name)).body).toContain('<h1>Fresh Bakes Daily</h1>');
    expect((await h.pages.get(u.actor.tenantId, u.domainId))!.hasUnpublishedChanges).toBe(false);
  });

  it('discarding goes back to the live version, and unpublishing keeps the draft', async () => {
    const h = await harness();
    const u = await owner(h, 'undo@zoiko.test', 'undo-me.com');
    await expect(h.pages.discardChanges(u.actor, u.domainId)).rejects.toMatchObject({ status: 409 }); // nothing live yet

    await h.pages.saveDraft(u.actor, u.domainId, content('Live version'));
    await h.pages.publish(u.actor, u.domainId, { acceptRules: true });
    await h.pages.saveDraft(u.actor, u.domainId, content('Half-finished edit'));
    const back = await h.pages.discardChanges(u.actor, u.domainId);
    expect(back.draft.headline).toBe('Live version');
    expect(back.hasUnpublishedChanges).toBe(false);

    await h.pages.saveDraft(u.actor, u.domainId, content('Next version'));
    const off = await h.pages.unpublish(u.actor, u.domainId);
    expect(off!.status).toBe('DRAFT');
    expect(off!.draft.headline).toBe('Next version'); // draft kept
    expect((await live(h, u.name)).statusCode).toBe(404);
    expect((await h.store.listDnsRecords(u.actor.tenantId, u.domainId)).filter((r) => r.type === 'A')).toEqual([]);

    await h.pages.publish(u.actor, u.domainId, { acceptRules: true });
    expect((await live(h, u.name)).body).toContain('Next version');
  });

  it('rejects unsafe or oversized content and keeps what was saved before', async () => {
    const h = await harness();
    const u = await owner(h, 'val@zoiko.test', 'validate-me.com');
    await h.pages.saveDraft(u.actor, u.domainId, content('Good'));
    const bad: Array<Record<string, unknown>> = [
      content('X', { ctaUrl: 'javascript:alert(1)' }),
      content('X', { ctaUrl: 'data:text/html,<script>1</script>' }),
      content('X', { accentColor: 'red' }),
      content('X', { accentColor: 'url(javascript:1)' }),
      content('X', { category: 'casino' }),
      content('X', { contactEmail: 'not-an-email' }),
      content('X', { sections: Array.from({ length: 25 }, (_, i) => ({ title: `T${i}`, body: 'b' })) }),
      content('x'.repeat(121)),
    ];
    for (const payload of bad) {
      await expect(h.pages.saveDraft(u.actor, u.domainId, payload)).rejects.toMatchObject({ status: 422, code: 'INVALID_PAGE' });
    }
    expect((await h.pages.get(u.actor.tenantId, u.domainId))!.draft.headline).toBe('Good');

    const ok = await h.pages.saveDraft(u.actor, u.domainId, content('Ok', { ctaUrl: '', contactEmail: '', sections: [{ title: 'A', body: 'b' }] }));
    expect(ok.draft.ctaUrl).toBeNull();
    expect(ok.draft.contactEmail).toBeNull();
    expect(ok.draft.accentColor).toBe('#0a7c78');
    for (const url of ['https://example.org/book', 'mailto:hi@example.org', '#contact']) {
      await h.pages.saveDraft(u.actor, u.domainId, content('Ok', { ctaUrl: url }));
    }
  });

  it('another customer cannot read, edit, publish or delete the page', async () => {
    const h = await harness();
    const a = await owner(h, 'a@zoiko.test', 'mine-only.com');
    const b = await owner(h, 'b@zoiko.test', 'someone-else.com');
    await h.pages.saveDraft(a.actor, a.domainId, content('Private draft'));
    for (const call of [
      async () => {
        // Reading shows nothing at all (the same as a project that does not exist).
        expect(await h.pages.get(b.actor.tenantId, a.domainId)).toBeNull();
        throw Object.assign(new Error('x'), { status: 404 });
      },
      () => h.pages.saveDraft(b.actor, a.domainId, content('Hijack')),
      () => h.pages.publish(b.actor, a.domainId, { acceptRules: true }),
      () => h.pages.unpublish(b.actor, a.domainId),
      () => h.pages.remove(b.actor, a.domainId),
    ]) {
      await expect(call()).rejects.toMatchObject({ status: 404 });
    }
    expect((await h.pages.get(a.actor.tenantId, a.domainId))!.draft.headline).toBe('Private draft');
    expect((await live(h, a.name)).statusCode).toBe(404);
  });

  it('a DNS conflict stops publishing before anything goes live', async () => {
    const h = await harness();
    const u = await owner(h, 'conf@zoiko.test', 'has-old-site.com');
    const dns = (h.forwarding as unknown as { dns: DomainDnsService }).dns;
    await dns.createDnsRecord(u.actor, u.domainId, { type: 'A', name: '@', value: '198.51.100.7', ttl: 3600 });
    await h.pages.saveDraft(u.actor, u.domainId, content('New site'));

    await expect(h.pages.publish(u.actor, u.domainId, { acceptRules: true })).rejects.toMatchObject({ status: 409, code: 'DNS_CONFLICT' });
    expect((await h.pages.get(u.actor.tenantId, u.domainId))!.status).toBe('DRAFT');
    expect((await live(h, u.name)).statusCode).toBe(404);

    await h.pages.publish(u.actor, u.domainId, { replaceExisting: true, acceptRules: true });
    expect((await live(h, u.name)).body).toContain('New site');
  });

  it('only an active domain with a saved page can be published', async () => {
    const h = await harness();
    const u = await owner(h, 'state@zoiko.test', 'state-check.com');
    await expect(h.pages.publish(u.actor, u.domainId, { acceptRules: true })).rejects.toMatchObject({ status: 409, code: 'NO_DRAFT' });
    await h.pages.saveDraft(u.actor, u.domainId, content('Hello'));
    await h.store.updateDomainSettings(u.actor.tenantId, u.domainId, { lifecycleState: 'EXPIRED' });
    await expect(h.pages.publish(u.actor, u.domainId, { acceptRules: true })).rejects.toMatchObject({ status: 409, code: 'DOMAIN_NOT_ACTIVE' });
  });

  it('deleting the website takes it offline and removes the draft', async () => {
    const h = await harness();
    const u = await owner(h, 'del@zoiko.test', 'delete-me.com');
    await h.pages.saveDraft(u.actor, u.domainId, content('Bye'));
    await h.pages.publish(u.actor, u.domainId, { acceptRules: true });
    expect(await h.pages.remove(u.actor, u.domainId)).toBe(true);
    expect(await h.pages.get(u.actor.tenantId, u.domainId)).toBeNull();
    expect((await live(h, u.name)).statusCode).toBe(404);
    expect(await h.pages.remove(u.actor, u.domainId)).toBe(false);
    const log = await h.store.listDomainActivityLogs(u.actor.tenantId, u.domainId, 50);
    expect(log.map((l) => l.action)).toEqual(expect.arrayContaining(['STARTER_PAGE_PUBLISHED', 'STARTER_PAGE_DELETED']));
  });
});

describe('projects: drafts first, the domain is chosen when publishing', () => {
  const projectId = () => crypto.randomUUID();

  it('keeps any number of drafts that belong to no domain', async () => {
    const h = await harness();
    const u = await owner(h, 'many@zoiko.test', 'many-drafts.com');
    const a = projectId();
    const b = projectId();
    const first = await h.pages.saveDraft(u.actor, a, content('First idea'));
    await h.pages.saveDraft(u.actor, b, content('Second idea'));
    expect(first.projectId).toBe(a);
    expect(first.domainId).toBeNull();
    const list = await h.pages.list(u.actor.tenantId);
    expect(list.map((p) => p.projectId).sort()).toEqual([a, b].sort());
    expect(list.every((p) => p.domainId === null && !p.live)).toBe(true);
    expect((await live(h, u.name)).statusCode).toBe(404);
    // Editing one draft never touches another.
    await h.pages.saveDraft(u.actor, a, content('First idea, edited'));
    expect((await h.pages.get(u.actor.tenantId, b))!.draft.headline).toBe('Second idea');
  });

  it('asks for a domain before publishing, then attaches it and goes live', async () => {
    const h = await harness();
    const u = await owner(h, 'attach@zoiko.test', 'attach-me.com');
    const p = projectId();
    await h.pages.saveDraft(u.actor, p, content('Hello world'));
    await expect(h.pages.publish(u.actor, p, { acceptRules: true })).rejects.toMatchObject({ status: 409, code: 'DOMAIN_REQUIRED' });
    const pub = await h.pages.publish(u.actor, p, { acceptRules: true, domainId: u.domainId });
    expect(pub.page.status).toBe('PUBLISHED');
    expect(pub.page.domainId).toBe(u.domainId);
    expect((await live(h, u.name)).body).toContain('<h1>Hello world</h1>');
  });

  it('refuses a domain that is not the customer\'s, or that already has a website', async () => {
    const h = await harness();
    const a = await owner(h, 'one@zoiko.test', 'first-owner.com');
    const b = await owner(h, 'two@zoiko.test', 'second-owner.com');
    const p1 = projectId();
    const p2 = projectId();
    await h.pages.saveDraft(a.actor, p1, content('Site one'));
    await h.pages.saveDraft(a.actor, p2, content('Site two'));
    await expect(h.pages.publish(a.actor, p1, { acceptRules: true, domainId: b.domainId })).rejects.toMatchObject({ status: 404 });
    await h.pages.publish(a.actor, p1, { acceptRules: true, domainId: a.domainId });
    await expect(h.pages.publish(a.actor, p2, { acceptRules: true, domainId: a.domainId })).rejects.toMatchObject({ status: 409, code: 'DOMAIN_IN_USE' });
    expect((await h.pages.get(a.actor.tenantId, p2))!.domainId).toBeNull();
    expect((await live(h, a.name)).body).toContain('<h1>Site one</h1>');
  });

  it('leaves the draft without a domain when publishing fails', async () => {
    const h = await harness();
    const u = await owner(h, 'fail@zoiko.test', 'fail-publish.com');
    const dns = (h.forwarding as unknown as { dns: DomainDnsService }).dns;
    await dns.createDnsRecord(u.actor, u.domainId, { type: 'A', name: '@', value: '198.51.100.7', ttl: 3600 });
    const p = projectId();
    await h.pages.saveDraft(u.actor, p, content('Will not publish'));
    await expect(h.pages.publish(u.actor, p, { acceptRules: true, domainId: u.domainId })).rejects.toMatchObject({ status: 409, code: 'DNS_CONFLICT' });
    expect((await h.pages.get(u.actor.tenantId, p))!.domainId).toBeNull();
  });

  it('keeps another customer\'s drafts out of reach', async () => {
    const h = await harness();
    const a = await owner(h, 'own@zoiko.test', 'draft-owner.com');
    const b = await owner(h, 'other@zoiko.test', 'draft-other.com');
    const p = projectId();
    await h.pages.saveDraft(a.actor, p, content('Mine'));
    expect(await h.pages.get(b.actor.tenantId, p)).toBeNull();
    await expect(h.pages.saveDraft(b.actor, p, content('Hijack'))).rejects.toMatchObject({ status: 404 });
    await expect(h.pages.remove(b.actor, p)).rejects.toMatchObject({ status: 404 });
    expect(await h.pages.list(b.actor.tenantId)).toEqual([]);
    expect(await h.pages.remove(a.actor, p)).toBe(true);
  });
});
