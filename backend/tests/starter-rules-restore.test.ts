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

describe('accepting the website rules before publishing', () => {
  it('refuses to publish until the rules are accepted, even by a direct request', async () => {
    const h = await harness();
    await h.pages.saveDraft(h.actor, h.domainId, content('Hello'));
    const res = await h.post('publish', {});
    expect(res.statusCode).toBe(422);
    expect(res.json().title).toBe('RULES_NOT_ACCEPTED');
    expect((await h.visit()).statusCode).toBe(404);
    expect((await h.pages.get(h.actor.tenantId, h.domainId))!.rulesAccepted).toBe(false);

    expect((await h.post('publish', { acceptRules: false })).statusCode).toBe(422);
    expect((await h.post('publish', { acceptRules: true })).statusCode).toBe(200);
    expect((await h.visit()).body).toContain('Hello');
  });

  it('records the acceptance with its version, and does not ask again for the same rules', async () => {
    const h = await harness();
    await h.pages.saveDraft(h.actor, h.domainId, content('One'));
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    const rec = (await h.store.getStarterPage(h.actor.tenantId, h.domainId))!;
    expect(rec.rulesVersion).toBe(STARTER_RULES_VERSION);
    expect(rec.rulesAcceptedAt).not.toBeNull();
    expect((await h.pages.get(h.actor.tenantId, h.domainId))!.rulesAccepted).toBe(true);

    await h.pages.saveDraft(h.actor, h.domainId, content('Two'));
    await h.pages.publish(h.actor, h.domainId); // no tick needed again
    expect((await h.visit()).body).toContain('Two');
  });

  it('asks again when the rules change', async () => {
    const h = await harness();
    await h.pages.saveDraft(h.actor, h.domainId, content('One'));
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    const rec = (await h.store.getStarterPage(h.actor.tenantId, h.domainId))!;
    h.store.starterPages.set(h.domainId, { ...rec, rulesVersion: '2020-01-01' }); // accepted under older rules
    await h.pages.saveDraft(h.actor, h.domainId, content('Three'));
    await expect(h.pages.publish(h.actor, h.domainId)).rejects.toMatchObject({ status: 422, code: 'RULES_NOT_ACCEPTED' });
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    expect((await h.visit()).body).toContain('Three');
  });

  it('a refused publish does not record an acceptance', async () => {
    const h = await harness();
    await h.pages.saveDraft(h.actor, h.domainId, content('Fine'));
    await h.store.updateDomainSettings(h.actor.tenantId, h.domainId, { lifecycleState: 'EXPIRED' });
    await expect(h.pages.publish(h.actor, h.domainId, { acceptRules: true })).rejects.toMatchObject({ code: 'DOMAIN_NOT_ACTIVE' });
    expect((await h.store.getStarterPage(h.actor.tenantId, h.domainId))!.rulesAcceptedAt).toBeNull();
  });
});

describe('going back to the previous live version', () => {
  it('keeps the replaced version and restores it at once, and restoring again undoes it', async () => {
    const h = await harness();
    await h.pages.saveDraft(h.actor, h.domainId, content('Version A'));
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    expect((await h.pages.get(h.actor.tenantId, h.domainId))!.hasPreviousVersion).toBe(false);
    expect((await h.post('restore-previous')).statusCode).toBe(409);

    await h.pages.saveDraft(h.actor, h.domainId, content('Version B'));
    await h.pages.publish(h.actor, h.domainId);
    expect((await h.visit()).body).toContain('Version B');
    expect((await h.pages.get(h.actor.tenantId, h.domainId))!.hasPreviousVersion).toBe(true);

    const res = await h.post('restore-previous');
    expect(res.statusCode).toBe(200);
    expect((await h.visit()).body).toContain('Version A'); // no waiting for the cache
    const dto = (await h.pages.get(h.actor.tenantId, h.domainId))!;
    expect(dto.draft.headline).toBe('Version B'); // the draft is not touched
    expect(dto.hasUnpublishedChanges).toBe(true);

    await h.post('restore-previous');
    expect((await h.visit()).body).toContain('Version B');
  });

  it('does not keep a copy when the new version is identical', async () => {
    const h = await harness();
    await h.pages.saveDraft(h.actor, h.domainId, content('Same'));
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    await h.pages.publish(h.actor, h.domainId);
    expect((await h.pages.get(h.actor.tenantId, h.domainId))!.hasPreviousVersion).toBe(false);
  });

  it('brings back the last live version after unpublishing', async () => {
    const h = await harness();
    await h.pages.saveDraft(h.actor, h.domainId, content('Live once'));
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    await h.pages.unpublish(h.actor, h.domainId);
    expect((await h.visit()).statusCode).toBe(404);
    await h.pages.restorePrevious(h.actor, h.domainId);
    expect((await h.visit()).body).toContain('Live once');
  });

  it('is refused for a suspended site, a domain on hold and old content that breaks the rules now', async () => {
    const h = await harness();
    await h.pages.saveDraft(h.actor, h.domainId, content('A'));
    await h.pages.publish(h.actor, h.domainId, { acceptRules: true });
    await h.pages.saveDraft(h.actor, h.domainId, content('B'));
    await h.pages.publish(h.actor, h.domainId);

    await h.store.updateDomainSettings(h.actor.tenantId, h.domainId, { holdType: 'CLIENT_HOLD' } as never);
    await expect(h.pages.restorePrevious(h.actor, h.domainId)).rejects.toMatchObject({ code: 'DOMAIN_ON_HOLD' });
    await h.store.updateDomainSettings(h.actor.tenantId, h.domainId, { holdType: null } as never);

    const rec = (await h.store.getStarterPage(h.actor.tenantId, h.domainId))!;
    h.store.starterPages.set(h.domainId, { ...rec, previousPublished: { ...rec.previousPublished!, headline: 'Buy stolen credit card numbers' } });
    await expect(h.pages.restorePrevious(h.actor, h.domainId)).rejects.toMatchObject({ status: 422, code: 'CONTENT_NOT_ALLOWED' });
    h.store.starterPages.set(h.domainId, rec);

    await h.pages.suspend('admin@example.com', h.domainId, 'Report 1');
    await expect(h.pages.restorePrevious(h.actor, h.domainId)).rejects.toMatchObject({ status: 403, code: 'SITE_SUSPENDED' });
  });

  it('only the owner can restore', async () => {
    const h = await harness();
    const res = await h.app.inject({ method: 'POST', url: `/v1/domains/${h.domainId}/starter-page/restore-previous`, payload: {} });
    expect([401, 403]).toContain(res.statusCode);
  });
});
