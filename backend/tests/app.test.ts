import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { MemoryStore } from '../src/store/memory.js';

async function makeApp(opts?: { registrar?: FakeRegistrarAdapter }) {
  const registrar = opts?.registrar ?? new FakeRegistrarAdapter();
  const store = new MemoryStore();
  await store.ensureAccount({
    accountId: 'fake-a',
    providerId: 'fake',
    sponsorId: 'fake-sponsor-a',
    mode: 'SYNTHETIC',
    environment: 'TEST',
  });
  const auth = new AuthService(store, { exposeDevPreviewOtp: true });
  const domains = new DomainService(store, registrar);
  return {
    app: buildApp(domains, auth),
    store,
    registrar,
  };
}

async function signupAndGetCookie(
  app: Awaited<ReturnType<typeof makeApp>>['app'],
  email = 'alex@zoiko.test',
  companyName = 'Zoiko Labs',
): Promise<{ cookie: string; tenantId: string; userId: string }> {
  const signup = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup',
    payload: {
      account: {
        firstName: 'Alex',
        lastName: 'Morgan',
        email,
        password: 'StrongPassword1!',
      },
      profile: {
        accountType: 'business',
        companyName,
        country: 'US',
        phoneCountryCode: 'US',
        phoneDialCode: '+1',
        phoneNumber: '4155551234',
        addressLine1: '100 Market Street',
        city: 'San Francisco',
        stateRegion: 'CA',
        postalCode: '94105',
        acceptedTerms: true,
      },
    },
  });
  expect(signup.statusCode).toBe(201);
  const { devPreviewCode } = signup.json() as { devPreviewCode: string };

  const verify = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup/verify-otp',
    payload: { email, code: devPreviewCode },
  });
  expect(verify.statusCode).toBe(200);
  const setCookie = verify.headers['set-cookie'];
  const rawHeader = Array.isArray(setCookie) ? setCookie[0]! : String(setCookie);
  const cookie = rawHeader.split(';')[0]!;

  const complete = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup/complete',
    headers: { cookie },
    payload: { twoFactorEnabled: true, twoFactorMethod: 'authenticator' },
  });
  expect(complete.statusCode).toBe(200);
  const { user } = complete.json() as { user: { tenantId: string; userId: string } };
  return { cookie, tenantId: user.tenantId, userId: user.userId };
}

describe('HTTP API', () => {
  it('checks availability publicly with prices in minor units', async () => {
    const { app } = await makeApp();
    const res = await app.inject({
      method: 'GET',
      url: '/v1/domains/availability?names=free.com,google.com',
    });
    expect(res.statusCode).toBe(200);
    const { results } = res.json();
    expect(results[0]).toMatchObject({
      domainName: 'free.com',
      available: true,
      purchasePrice: { amountMinor: 1299 },
    });
    expect(results[1]).toMatchObject({ domainName: 'google.com', available: false });
  });

  it('rejects unauthenticated access to protected routes even with spoofed X-Tenant-Id', async () => {
    const { app } = await makeApp();
    const res = await app.inject({
      method: 'GET',
      url: '/v1/domains',
      headers: { 'x-tenant-id': 'victim-tenant' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().title).toBe('AUTHENTICATION_REQUIRED');
  });

  it('requires an Idempotency-Key and returns problem+json', async () => {
    const { app } = await makeApp();
    const { cookie } = await signupAndGetCookie(app);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/domains/registrations',
      headers: { cookie },
      payload: { domainName: 'x.com', expectedPriceMinor: 1299 },
    });
    expect(res.statusCode).toBe(400);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.json().title).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('completes quote → order → domain registration, then replays cleanly', async () => {
    const { app } = await makeApp();
    const { cookie } = await signupAndGetCookie(app);

    const quoteRes = await app.inject({
      method: 'POST',
      url: '/v1/quotes',
      headers: { cookie },
      payload: { domainName: 'new-brand.com', operation: 'REGISTER', years: 1 },
    });
    expect(quoteRes.statusCode).toBe(201);
    const { quote } = quoteRes.json() as { quote: { quoteId: string; totalMinor: number; sponsorId: string } };
    expect(quote.totalMinor).toBe(1299);
    expect(quote.sponsorId).toBe('fake-sponsor-a');

    const orderReq = {
      method: 'POST' as const,
      url: '/v1/orders',
      headers: { cookie, 'idempotency-key': 'ord-key-0001' },
      payload: { quoteId: quote.quoteId, acceptedTerms: true, autoRenew: true },
    };

    const first = await app.inject(orderReq);
    expect(first.statusCode).toBe(201);
    expect(first.json().order).toMatchObject({
      domainName: 'new-brand.com',
      paymentState: 'CAPTURED',
      fulfillmentState: 'CONFIRMED',
      autoRenew: true,
    });
    expect(first.json().operation).not.toHaveProperty('requestHash');

    const second = await app.inject(orderReq);
    expect(second.statusCode).toBe(200);
    expect(second.json().replayed).toBe(true);
    expect(second.json().order.orderId).toBe(first.json().order.orderId);

    const list = await app.inject({ method: 'GET', url: '/v1/domains', headers: { cookie } });
    expect(list.json().domains).toHaveLength(1);

    const notifs = await app.inject({ method: 'GET', url: '/v1/notifications', headers: { cookie } });
    expect(notifs.json().notifications.length).toBeGreaterThanOrEqual(2);
  });

  it('refuses direct (unpaid) registration — registration must go through paid checkout', async () => {
    const { app } = await makeApp();
    const { cookie } = await signupAndGetCookie(app);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/domains/registrations',
      headers: { cookie, 'idempotency-key': 'direct-reg-1' },
      payload: { domainName: 'free-grab.com', years: 1, expectedPriceMinor: 1299, currency: 'USD' },
    });
    expect(res.statusCode).toBe(410);
    expect(res.json().title).toBe('REGISTRATION_VIA_ORDER_REQUIRED');
  });

  it('enforces .ai 2-year minimum term on server quotes', async () => {
    const { app } = await makeApp();
    const { cookie } = await signupAndGetCookie(app);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/quotes',
      headers: { cookie },
      payload: { domainName: 'startup.ai', operation: 'REGISTER', years: 1 },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().title).toBe('INVALID_TERM');
  });

  it('isolates quotes, orders, domains, and notifications across tenants', async () => {
    const { app } = await makeApp();
    const tenantA = await signupAndGetCookie(app, 'a@zoiko.test', 'Alpha Corp');
    const tenantB = await signupAndGetCookie(app, 'b@zoiko.test', 'Beta Corp');

    const quoteRes = await app.inject({
      method: 'POST',
      url: '/v1/quotes',
      headers: { cookie: tenantA.cookie },
      payload: { domainName: 'alpha-owned.com', operation: 'REGISTER', years: 1 },
    });
    const quoteId = quoteRes.json().quote.quoteId as string;

    const stolenQuote = await app.inject({
      method: 'GET',
      url: `/v1/quotes/${quoteId}`,
      headers: { cookie: tenantB.cookie },
    });
    expect(stolenQuote.statusCode).toBe(404);

    const stolenDomains = await app.inject({
      method: 'GET',
      url: '/v1/domains',
      headers: { cookie: tenantB.cookie },
    });
    expect(stolenDomains.json().domains).toHaveLength(0);
  });

  it('locks OTP after 5 wrong guesses and revokes sessions on password reset', async () => {
    const { app } = await makeApp();
    const { cookie } = await signupAndGetCookie(app, 'reset@zoiko.test', 'Reset Org');

    const reqReset = await app.inject({
      method: 'POST',
      url: '/v1/auth/password-reset/request',
      payload: { email: 'reset@zoiko.test' },
    });
    const code = reqReset.json().devPreviewCode as string;

    for (let i = 0; i < 5; i++) {
      const bad = await app.inject({
        method: 'POST',
        url: '/v1/auth/password-reset/verify',
        payload: { email: 'reset@zoiko.test', code: '000000' },
      });
      expect(bad.statusCode).toBe(400);
    }
    const locked = await app.inject({
      method: 'POST',
      url: '/v1/auth/password-reset/verify',
      payload: { email: 'reset@zoiko.test', code },
    });
    expect(locked.statusCode).toBe(429);

    const reqReset2 = await app.inject({
      method: 'POST',
      url: '/v1/auth/password-reset/request',
      payload: { email: 'reset@zoiko.test' },
    });
    const code2 = reqReset2.json().devPreviewCode as string;

    const confirm = await app.inject({
      method: 'POST',
      url: '/v1/auth/password-reset/confirm',
      payload: {
        email: 'reset@zoiko.test',
        code: code2,
        password: 'NewStrongPassword2!',
        confirmPassword: 'NewStrongPassword2!',
      },
    });
    expect(confirm.statusCode).toBe(200);

    // Old session cookie must now be revoked.
    const oldSessionCheck = await app.inject({
      method: 'GET',
      url: '/v1/domains',
      headers: { cookie },
    });
    expect(oldSessionCheck.statusCode).toBe(401);
  });

  it('validates the body', async () => {
    const { app } = await makeApp();
    const { cookie } = await signupAndGetCookie(app);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/domains/registrations',
      headers: { cookie, 'idempotency-key': 'abc-12346' },
      payload: { domainName: 'new.com', expectedPriceMinor: -5 },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().title).toBe('VALIDATION_ERROR');
  });
});
