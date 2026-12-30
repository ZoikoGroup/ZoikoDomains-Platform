import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { MemoryStore } from '../src/store/memory.js';

async function signup(app: ReturnType<typeof buildApp>, email: string): Promise<string> {
  const signupRes = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'Jane', lastName: 'Doe', email, password: 'StrongPassword1!' },
      profile: {
        accountType: 'business',
        companyName: email.split('@')[0],
        country: 'US',
        phoneCountryCode: 'US',
        phoneDialCode: '+1',
        phoneNumber: '4155551234',
        addressLine1: '100 Market St',
        city: 'San Francisco',
        stateRegion: 'CA',
        postalCode: '94105',
        acceptedTerms: true,
      },
    },
  });
  const { devPreviewCode } = signupRes.json() as { devPreviewCode: string };
  const verify = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup/verify-otp',
    payload: { email, code: devPreviewCode },
  });
  const setCookie = verify.headers['set-cookie'];
  const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;
  await app.inject({
    method: 'POST',
    url: '/v1/auth/signup/complete',
    headers: { cookie },
    payload: { twoFactorEnabled: false },
  });
  return cookie;
}

async function registerDomain(
  app: ReturnType<typeof buildApp>,
  cookie: string,
  domainName: string,
): Promise<string> {
  const quoteRes = await app.inject({
    method: 'POST',
    url: '/v1/quotes',
    headers: { cookie },
    payload: { domainName, operation: 'REGISTER', years: 1 },
  });
  const quoteId = quoteRes.json().quote.quoteId as string;
  const orderRes = await app.inject({
    method: 'POST',
    url: '/v1/orders',
    headers: { cookie, 'idempotency-key': `idem-${domainName}` },
    payload: { quoteId, acceptedTerms: true, autoRenew: true },
  });
  return orderRes.json().order.domainId as string;
}

async function setup() {
  const store = new MemoryStore();
  await store.ensureAccount({
    accountId: 'fake-a',
    providerId: 'fake',
    sponsorId: 'fake-sponsor-a',
    mode: 'SYNTHETIC',
    environment: 'TEST',
  });
  const registrar = new FakeRegistrarAdapter();
  const auth = new AuthService(store, { exposeDevPreviewOtp: true });
  const domainService = new DomainService(store, registrar);
  const domainDnsService = new DomainDnsService(store, registrar);
  const app = buildApp(domainService, auth, { domainDnsService, store, registrar });
  return { app, store };
}

describe('POST /v1/domains/bulk-settings', () => {
  it('applies one settings change to several of the caller’s domains and reports each result', async () => {
    const { app } = await setup();
    const cookie = await signup(app, 'owner@zoiko.test');
    const d1 = await registerDomain(app, cookie, 'alpha.com');
    const d2 = await registerDomain(app, cookie, 'beta.com');

    const res = await app.inject({
      method: 'POST',
      url: '/v1/domains/bulk-settings',
      headers: { cookie },
      payload: { domainIds: [d1, d2], patch: { autoRenew: false } },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      results: Array<{ domainId: string; status: string; error?: string }>;
      updated: Array<{ domainId: string; autoRenew: boolean }>;
    };
    expect(body.results).toHaveLength(2);
    expect(body.results.every((r) => r.status === 'UPDATED')).toBe(true);
    expect(body.updated.every((d) => d.autoRenew === false)).toBe(true);
  });

  it('does not touch another tenant’s domain: it is reported FAILED, not applied', async () => {
    const { app, store } = await setup();
    const ownerCookie = await signup(app, 'owner2@zoiko.test');
    const mine = await registerDomain(app, ownerCookie, 'mine.com');
    const attackerCookie = await signup(app, 'attacker@zoiko.test');
    const theirs = await registerDomain(app, attackerCookie, 'theirs.com');

    const res = await app.inject({
      method: 'POST',
      url: '/v1/domains/bulk-settings',
      headers: { cookie: ownerCookie },
      payload: { domainIds: [mine, theirs], patch: { autoRenew: false } },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { results: Array<{ domainId: string; status: string }> };
    expect(body.results.find((r) => r.domainId === mine)!.status).toBe('UPDATED');
    expect(body.results.find((r) => r.domainId === theirs)!.status).toBe('FAILED');

    // The attacker's domain keeps its original auto-renew (true from registration).
    const theirDomain = (await store.listAllDomains()).find((d) => d.domainId === theirs)!;
    expect(theirDomain.autoRenew).toBe(true);
  });

  it('rejects an empty patch', async () => {
    const { app } = await setup();
    const cookie = await signup(app, 'owner3@zoiko.test');
    const d1 = await registerDomain(app, cookie, 'gamma.com');
    const res = await app.inject({
      method: 'POST',
      url: '/v1/domains/bulk-settings',
      headers: { cookie },
      payload: { domainIds: [d1], patch: {} },
    });
    expect(res.statusCode).toBe(422);
  });
});
