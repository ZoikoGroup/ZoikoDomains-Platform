import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { evaluateFraudLimits } from '../src/domain/fraud.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { MemoryStore } from '../src/store/memory.js';

async function createCustomer(app: ReturnType<typeof buildApp>, email: string) {
  const signup = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'F', lastName: 'U', email, password: 'StrongPassword1!' },
      profile: {
        accountType: 'personal',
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
  const { devPreviewCode } = signup.json() as { devPreviewCode: string };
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

describe('Fraud Limits (New Account & Velocity Caps)', () => {
  it('blocks new accounts from exceeding per-checkout, total-domain, spend, and hourly velocity caps', () => {
    const now = new Date('2026-12-08T12:00:00.000Z');
    const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();

    // New account buying 4 domains at once -> blocked (max 3)
    expect(() =>
      evaluateFraudLimits({
        accountCreatedAt: twoDaysAgo,
        existingActiveDomainsCount: 0,
        recentOneHourOrdersCount: 0,
        checkoutNewDomainsCount: 4,
        checkoutTotalMinor: 4000,
        currency: 'USD',
        now,
      }),
    ).toThrow(/at most 3 domains per checkout/i);

    // New account already owning 4 domains trying to buy 2 more -> blocked (max 5 total)
    expect(() =>
      evaluateFraudLimits({
        accountCreatedAt: twoDaysAgo,
        existingActiveDomainsCount: 4,
        recentOneHourOrdersCount: 0,
        checkoutNewDomainsCount: 2,
        checkoutTotalMinor: 2000,
        currency: 'USD',
        now,
      }),
    ).toThrow(/limited to 5 domains total/i);

    // New account high-spend order ($600 > $500 cap) -> blocked
    expect(() =>
      evaluateFraudLimits({
        accountCreatedAt: twoDaysAgo,
        existingActiveDomainsCount: 0,
        recentOneHourOrdersCount: 0,
        checkoutNewDomainsCount: 1,
        checkoutTotalMinor: 60_000,
        currency: 'USD',
        now,
      }),
    ).toThrow(/500\.00 USD/i);

    // Established account (30 days old) buying 4 domains -> allowed
    expect(() =>
      evaluateFraudLimits({
        accountCreatedAt: thirtyDaysAgo,
        existingActiveDomainsCount: 10,
        recentOneHourOrdersCount: 0,
        checkoutNewDomainsCount: 4,
        checkoutTotalMinor: 4000,
        currency: 'USD',
        now,
      }),
    ).not.toThrow();

    // Hourly velocity limit (> 6 per hour) -> blocked even for established accounts
    expect(() =>
      evaluateFraudLimits({
        accountCreatedAt: thirtyDaysAgo,
        existingActiveDomainsCount: 10,
        recentOneHourOrdersCount: 6,
        checkoutNewDomainsCount: 1,
        checkoutTotalMinor: 1000,
        currency: 'USD',
        now,
      }),
    ).toThrow(/Hourly domain order limit/i);
  });

  it('holds a 4-domain batch checkout from a brand-new customer for review instead of rejecting it', async () => {
    const h = await reviewHarness();
    const cookie = await createCustomer(h.app, 'new-fraud-test@example.com');
    const quoteIds = await quotesFor(h, cookie, ['f1.com', 'f2.com', 'f3.com', 'f4.com']);

    const res = await checkout(h, cookie, quoteIds, 'fraud-batch-001');
    expect(res.statusCode).toBe(200);
    const { orders } = res.json() as { orders: Array<{ paymentState: string; fulfillmentState: string; fraudHold?: boolean; operationId: string | null }> };
    expect(orders).toHaveLength(4);
    for (const o of orders) {
      expect(o).toMatchObject({ paymentState: 'AUTHORIZED', fulfillmentState: 'PENDING', fraudHold: true, operationId: null });
    }
    // Nothing was registered, and one review covers the whole basket.
    expect((await h.store.listAllDomains()).length).toBe(0);
    const reviews = await h.store.listFraudReviews('PENDING');
    expect(reviews).toHaveLength(1);
    expect(reviews[0]!.orderIds).toHaveLength(4);
    expect(reviews[0]!.reasons.join(' ')).toMatch(/at most 3 domains per checkout/i);
    await h.app.close();
  });
});

async function reviewHarness(priceMinor = 1000) {
  const store = new MemoryStore();
  await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  const registrar = new FakeRegistrarAdapter({ priceMinor });
  const domains = new DomainService(store, registrar);
  const auth = new AuthService(store, { exposeDevPreviewOtp: true });
  const app = buildApp(domains, auth, { store, registrar });
  return { app, store, registrar };
}
type RH = Awaited<ReturnType<typeof reviewHarness>>;

async function quotesFor(h: RH, cookie: string, names: string[]) {
  const ids: string[] = [];
  for (const name of names) {
    const q = await h.app.inject({ method: 'POST', url: '/v1/quotes', headers: { cookie }, payload: { domainName: name, operation: 'REGISTER', years: 1 } });
    ids.push((q.json().quote as { quoteId: string }).quoteId);
  }
  return ids;
}

const checkout = (h: RH, cookie: string, quoteIds: string[], key: string, extra: Record<string, unknown> = {}) =>
  h.app.inject({
    method: 'POST', url: '/v1/orders/checkout', headers: { cookie, 'idempotency-key': key }, ...extra,
    payload: { items: quoteIds.map((quoteId) => ({ quoteId, autoRenew: false })), acceptedTerms: true },
  });

async function makeAdmin(h: RH, email = 'risk-admin@example.com') {
  const cookie = await createCustomer(h.app, email);
  const user = (await h.store.findUserByEmail(email))!;
  await h.store.updateUser(user.userId, { role: 'admin', twoFactorEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXPJBSWY3DP' } as never);
  return cookie;
}

describe('Fraud & risk queue', () => {
  async function heldBasket() {
    const h = await reviewHarness();
    const customer = await createCustomer(h.app, 'held@example.com');
    const quoteIds = await quotesFor(h, customer, ['h1.com', 'h2.com', 'h3.com', 'h4.com']);
    const res = await checkout(h, customer, quoteIds, 'held-basket-1');
    expect(res.statusCode).toBe(200);
    const admin = await makeAdmin(h);
    const review = (await h.store.listFraudReviews('PENDING'))[0]!;
    return { h, customer, admin, review, tenantId: review.tenantId };
  }

  it('lists held checkouts for admins only, with the reasons and the customer', async () => {
    const { h, customer, admin } = await heldBasket();
    expect((await h.app.inject({ method: 'GET', url: '/v1/admin/fraud/reviews', headers: { cookie: customer } })).statusCode).toBe(403);
    const list = await h.app.inject({ method: 'GET', url: '/v1/admin/fraud/reviews?status=PENDING', headers: { cookie: admin } });
    expect(list.statusCode).toBe(200);
    expect(list.json().reviews).toEqual([
      expect.objectContaining({ status: 'PENDING', customerEmail: 'held@example.com', orders: expect.any(Array), accountAgeDays: 0 }),
    ]);
    expect(list.json().reviews[0].orders).toHaveLength(4);
    await h.app.close();
  });

  it('approving a held checkout registers the domains and charges as normal; a second decision is refused', async () => {
    const { h, admin, review, tenantId } = await heldBasket();
    const url = `/v1/admin/fraud/reviews/${review.reviewId}/approve`;
    expect((await h.app.inject({ method: 'POST', url, headers: { cookie: admin }, payload: {} })).statusCode).toBe(422);
    const ok = await h.app.inject({ method: 'POST', url, headers: { cookie: admin }, payload: { reason: 'Verified with the customer' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().review.status).toBe('APPROVED');
    for (const id of review.orderIds) {
      const o = (await h.store.getOrder(tenantId, id))!;
      expect(o).toMatchObject({ paymentState: 'CAPTURED', fulfillmentState: 'CONFIRMED', fraudHold: false });
    }
    expect((await h.store.listAllDomains()).length).toBe(4);
    expect((await h.app.inject({ method: 'POST', url, headers: { cookie: admin }, payload: { reason: 'again' } })).statusCode).toBe(409);
    const audit = (await h.store.listAuditLogs(50)).map((l) => l.action);
    expect(audit).toContain('FRAUD_REVIEW_APPROVED');
    await h.app.close();
  });

  it('rejecting a held checkout releases the orders without registering anything, and tells the customer neutrally', async () => {
    const { h, admin, review, tenantId } = await heldBasket();
    const res = await h.app.inject({ method: 'POST', url: `/v1/admin/fraud/reviews/${review.reviewId}/reject`, headers: { cookie: admin }, payload: { reason: 'Stolen card pattern' } });
    expect(res.statusCode).toBe(200);
    for (const id of review.orderIds) {
      expect(await h.store.getOrder(tenantId, id)).toMatchObject({ paymentState: 'VOIDED', fulfillmentState: 'FAILED', fraudHold: false });
    }
    expect((await h.store.listAllDomains()).length).toBe(0);
    const notes = await h.store.listNotifications(tenantId);
    const rejected = notes.filter((n) => n.title.startsWith('Order not completed'));
    expect(rejected).toHaveLength(4);
    expect(JSON.stringify(rejected)).not.toMatch(/fraud|stolen/i);
    await h.app.close();
  });

  it('holds a single high-value order, and a repeated request returns the same held order', async () => {
    const h = await reviewHarness(60_000); // above the $500 new-account cap
    const cookie = await createCustomer(h.app, 'big@example.com');
    const [quoteId] = await quotesFor(h, cookie, ['expensive.com']);
    const send = () =>
      h.app.inject({ method: 'POST', url: '/v1/orders', headers: { cookie, 'idempotency-key': 'big-order-1' }, payload: { quoteId, acceptedTerms: true, autoRenew: false } });
    const first = await send();
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ held: true, operation: null, order: { fraudHold: true, paymentState: 'AUTHORIZED' } });
    const again = await send();
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ held: true, replayed: true });
    expect(await h.store.listFraudReviews('PENDING')).toHaveLength(1);
    await h.app.close();
  });

  it('marks a review expired when its card authorization is gone, and refuses to approve it', async () => {
    const { h, admin, review, tenantId } = await heldBasket();
    for (const id of review.orderIds) await h.store.updateOrder(tenantId, id, { paymentState: 'VOIDED', fulfillmentState: 'FAILED' });
    const res = await h.app.inject({ method: 'POST', url: `/v1/admin/fraud/reviews/${review.reviewId}/approve`, headers: { cookie: admin }, payload: { reason: 'too late' } });
    expect(res.statusCode).toBe(409);
    const list = await h.app.inject({ method: 'GET', url: '/v1/admin/fraud/reviews', headers: { cookie: admin } });
    expect(list.json().reviews[0].status).toBe('EXPIRED');
    await h.app.close();
  });
});

describe('Blocklist', () => {
  const add = (h: RH, cookie: string, payload: Record<string, unknown>) =>
    h.app.inject({ method: 'POST', url: '/v1/admin/fraud/blocklist', headers: { cookie }, payload });
  const signupPayload = (email: string) => ({
    account: { firstName: 'T', lastName: 'U', email, password: 'StrongPassword1!' },
    profile: { accountType: 'personal', country: 'US', phoneCountryCode: 'US', phoneDialCode: '+1', phoneNumber: '4155551234', addressLine1: '100 Market St', city: 'San Francisco', stateRegion: 'CA', postalCode: '94105', acceptedTerms: true },
  });

  it('is managed by admins only and rejects values that do not fit the type', async () => {
    const h = await reviewHarness();
    const customer = await createCustomer(h.app, 'plain@example.com');
    const admin = await makeAdmin(h);
    expect((await add(h, customer, { kind: 'ip', value: '203.0.113.9', reason: 'abuse' })).statusCode).toBe(403);
    expect((await add(h, admin, { kind: 'ip', value: 'not an ip', reason: 'abuse' })).statusCode).toBe(422);
    expect((await add(h, admin, { kind: 'email', value: 'nope', reason: 'abuse' })).statusCode).toBe(422);
    const ok = await add(h, admin, { kind: 'email_domain', value: '@Blocked.Example', reason: 'Disposable mail' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().entry).toMatchObject({ kind: 'email_domain', value: 'blocked.example' });
    const list = await h.app.inject({ method: 'GET', url: '/v1/admin/fraud/blocklist', headers: { cookie: admin } });
    expect(list.json().entries).toHaveLength(1);
    const del = await h.app.inject({ method: 'DELETE', url: `/v1/admin/fraud/blocklist/${ok.json().entry.entryId}`, headers: { cookie: admin } });
    expect(del.statusCode).toBe(200);
    expect((await h.app.inject({ method: 'GET', url: '/v1/admin/fraud/blocklist', headers: { cookie: admin } })).json().entries).toHaveLength(0);
    await h.app.close();
  });

  it('blocks sign-up from a blocked email, email domain or IP, with a neutral message', async () => {
    const h = await reviewHarness();
    const admin = await makeAdmin(h);
    await add(h, admin, { kind: 'email_domain', value: 'blocked.example', reason: 'Disposable mail' });
    await add(h, admin, { kind: 'email', value: 'bad.actor@example.com', reason: 'Fraud' });
    await add(h, admin, { kind: 'ip', value: '203.0.113.9', reason: 'Abuse' });
    const signup = (email: string, ip?: string) =>
      h.app.inject({ method: 'POST', url: '/v1/auth/signup', payload: signupPayload(email), ...(ip ? { remoteAddress: ip } : {}) });
    for (const res of [await signup('x@blocked.example'), await signup('bad.actor@example.com'), await signup('fine@example.com', '203.0.113.9')]) {
      expect(res.statusCode).toBe(403);
      expect(res.json().title).toBe('SIGNUP_BLOCKED');
      expect(JSON.stringify(res.json())).not.toMatch(/block ?list/i);
    }
    expect((await signup('fine@example.com', '198.51.100.7')).statusCode).toBe(201);
    await h.app.close();
  });

  it('blocks checkout for a blocked IP or a blocked domain name pattern, and allows it again once removed', async () => {
    const h = await reviewHarness();
    const customer = await createCustomer(h.app, 'shopper@example.com');
    const admin = await makeAdmin(h);
    const pattern = await add(h, admin, { kind: 'domain', value: '*paypal*', reason: 'Phishing' });
    const ip = await add(h, admin, { kind: 'ip', value: '203.0.113.9', reason: 'Abuse' });

    const [phish] = await quotesFor(h, customer, ['my-paypal-login.com']);
    const order = (quoteId: string, key: string, remoteAddress?: string) =>
      h.app.inject({ method: 'POST', url: '/v1/orders', headers: { cookie: customer, 'idempotency-key': key }, ...(remoteAddress ? { remoteAddress } : {}), payload: { quoteId, acceptedTerms: true, autoRenew: false } });
    const byPattern = await order(phish!, 'blocked-key-1');
    expect(byPattern.statusCode).toBe(403);
    expect(byPattern.json().title).toBe('ORDER_BLOCKED');

    const [ok] = await quotesFor(h, customer, ['harmless.com']);
    expect((await order(ok!, 'blocked-key-2', '203.0.113.9')).statusCode).toBe(403);
    expect((await order(ok!, 'blocked-key-3', '198.51.100.7')).statusCode).toBe(201);

    await h.app.inject({ method: 'DELETE', url: `/v1/admin/fraud/blocklist/${pattern.json().entry.entryId}`, headers: { cookie: admin } });
    await h.app.inject({ method: 'DELETE', url: `/v1/admin/fraud/blocklist/${ip.json().entry.entryId}`, headers: { cookie: admin } });
    const [again] = await quotesFor(h, customer, ['my-paypal-login.com']);
    expect((await order(again!, 'blocked-key-4')).statusCode).toBe(201);
    await h.app.close();
  });
});
