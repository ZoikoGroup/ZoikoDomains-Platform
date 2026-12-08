import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainDnsService } from '../src/services/domain-dns-service.js';
import { AUTHORIZATION_SETTLE_AFTER_MS, DomainService } from '../src/services/domain-service.js';
import {
  PaymentService,
  type StripeGateway,
  type StripeIntentSnapshot,
  type StripeWebhookEvent,
} from '../src/services/payment-service.js';
import { calculateRetailMinor, PricingService } from '../src/services/pricing-service.js';
import { MemoryStore } from '../src/store/memory.js';
import { LifecycleJobs } from '../src/services/lifecycle-jobs.js';

const DOMAIN_RETAIL = calculateRetailMinor(1299, { commissionBps: 3000, minMarginMinor: 0, roundingMode: 'EXACT' });
// Fake registrar transfer wholesale 1099 + default 30% commission.
const TRANSFER_RETAIL = calculateRetailMinor(1099, { commissionBps: 3000, minMarginMinor: 0, roundingMode: 'EXACT' });

class MockStripe implements StripeGateway {
  intents = new Map<string, StripeIntentSnapshot>();
  captured: Array<{ id: string; amount?: number }> = [];
  canceled: string[] = [];
  refunds: Array<{ id: string; amount?: number }> = [];
  nextEvent: StripeWebhookEvent | null = null;
  private seq = 1;
  async createCustomer(): Promise<string> {
    return `cus_${this.seq++}`;
  }
  async createPaymentIntent(input: { amountMinor: number; currency: string; metadata: Record<string, string> }) {
    const id = `pi_${this.seq++}`;
    this.intents.set(id, {
      id, status: 'requires_capture', amount: input.amountMinor, currency: input.currency.toLowerCase(),
      paymentMethodId: 'pm_1', metadata: input.metadata,
    });
    return { id, clientSecret: `${id}_secret` };
  }
  async retrievePaymentIntent(id: string): Promise<StripeIntentSnapshot> {
    return { ...this.intents.get(id)! };
  }
  async capturePaymentIntent(id: string, amount?: number): Promise<StripeIntentSnapshot> {
    const pi = this.intents.get(id)!;
    if (pi.status !== 'requires_capture') throw new Error(`PaymentIntent ${id} cannot be captured twice`);
    pi.status = 'succeeded';
    this.captured.push({ id, amount });
    return { ...pi };
  }
  async cancelPaymentIntent(id: string): Promise<StripeIntentSnapshot> {
    const pi = this.intents.get(id)!;
    pi.status = 'canceled';
    this.canceled.push(id);
    return { ...pi };
  }
  async refundPaymentIntent(id: string, amount?: number): Promise<void> {
    this.refunds.push({ id, amount });
  }
  constructWebhookEvent(_raw: Buffer, signature: string): StripeWebhookEvent {
    if (signature !== 'valid_sig' || !this.nextEvent) throw new Error('Invalid signature');
    return this.nextEvent;
  }
}

async function harness(registrarOpts?: ConstructorParameters<typeof FakeRegistrarAdapter>[0]) {
  const store = new MemoryStore();
  await store.ensureAccount({
    accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST',
  });
  const registrar = new FakeRegistrarAdapter({ taken: ['google.com', 'example.com', 'move-me.com', 'fails-later.com', 'bad-code.com'], ...registrarOpts });
  const stripe = new MockStripe();
  const paymentService = new PaymentService(store, stripe, { publishableKey: 'pk_test', webhookSecret: 'whsec' });
  const pricingService = new PricingService(store);
  const domainDnsService = new DomainDnsService(store, registrar);
  const domains = new DomainService(store, registrar, paymentService, pricingService);
  const auth = new AuthService(store, { exposeDevPreviewOtp: true });
  const app = buildApp(domains, auth, { paymentService, pricingService, domainDnsService, store, registrar });
  return { app, store, registrar, stripe, domains };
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
  const user = (verify.json() as { user: { userId: string; tenantId: string } }).user;
  await h.app.inject({ method: 'POST', url: '/v1/auth/signup/complete', headers: { cookie }, payload: { twoFactorEnabled: false } });
  return { cookie, userId: user.userId };
}

const quote = (h: H, cookie: string, payload: Record<string, unknown>) =>
  h.app.inject({ method: 'POST', url: '/v1/quotes', headers: { cookie }, payload });

async function authorize(h: H, cookie: string, quoteIds: string[]) {
  const res = await h.app.inject({
    method: 'POST', url: '/v1/payments/intent', headers: { cookie }, payload: { quoteIds, savePaymentMethod: false },
  });
  expect(res.statusCode).toBe(201);
  return res.json() as { paymentIntentId: string; amountMinor: number };
}

const order = (h: H, cookie: string, key: string, body: Record<string, unknown>) =>
  h.app.inject({
    method: 'POST', url: '/v1/orders', headers: { cookie, 'idempotency-key': `order-key-${key}` },
    payload: { acceptedTerms: true, autoRenew: false, ...body },
  });

async function tenantOf(h: H, userId: string) {
  return (await h.store.findUserById(userId))!.tenantId;
}

describe('paid inbound transfers', () => {
  it('prices a transfer from the registrar transfer price plus commission', async () => {
    const h = await harness();
    const u = await signUp(h, 'price@zoiko.test');
    const res = await quote(h, u.cookie, { domainName: 'move-me.com', operation: 'TRANSFER' });
    expect(res.statusCode).toBe(201);
    expect(res.json().quote).toMatchObject({ operation: 'TRANSFER', years: 1, totalMinor: TRANSFER_RETAIL, addons: [] });

    const unregistered = await quote(h, u.cookie, { domainName: 'nobody-owns-this.com', operation: 'TRANSFER' });
    expect(unregistered.statusCode).toBe(422);
    expect(unregistered.json().title).toBe('DOMAIN_NOT_REGISTERED');

    const withAddons = await quote(h, u.cookie, { domainName: 'move-me.com', operation: 'TRANSFER', selectedAddons: ['whois_privacy'] });
    expect(withAddons.statusCode).toBe(422);

    const legacy = await h.app.inject({
      method: 'POST', url: '/v1/domains/transfers', headers: { cookie: u.cookie },
      payload: { domainName: 'move-me.com', authCode: 'EPP-123456', years: 1, autoRenew: true },
    });
    expect(legacy.statusCode).toBe(402);
  });

  it('requires the auth code, charges once the registrar accepts, and confirms on completion', async () => {
    const h = await harness();
    const u = await signUp(h, 'mover@zoiko.test');
    const q = (await quote(h, u.cookie, { domainName: 'move-me.com', operation: 'TRANSFER' })).json().quote;
    const pi = await authorize(h, u.cookie, [q.quoteId]);
    expect(pi.amountMinor).toBe(TRANSFER_RETAIL);

    const missing = await order(h, u.cookie, 'tr-0', { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId });
    expect(missing.statusCode).toBe(422);
    expect(missing.json().title).toBe('AUTH_CODE_REQUIRED');
    expect(h.stripe.captured).toHaveLength(0);

    const res = await order(h, u.cookie, 'tr-1', { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId, authCode: 'EPP-123456' });
    expect(res.statusCode).toBe(200);
    const placed = res.json() as { order: { orderId: string; paymentState: string; fulfillmentState: string; orderType: string }; operation: { id: string; state: string } };
    expect(placed.order).toMatchObject({ paymentState: 'CAPTURED', fulfillmentState: 'PENDING', orderType: 'TRANSFER' });
    expect(placed.operation.state).toBe('PENDING_EXTERNAL');
    expect(h.stripe.captured).toEqual([{ id: pi.paymentIntentId, amount: TRANSFER_RETAIL }]);
    const tenantId = await tenantOf(h, u.userId);
    expect(await h.store.listDomains(tenantId)).toHaveLength(0);

    h.registrar.setStatus('move-me.com', 'ACTIVE', new Date(Date.now() + 400 * 86_400_000).toISOString());
    await h.domains.reconcile(tenantId, placed.operation.id);
    const after = (await h.store.getOrder(tenantId, placed.order.orderId))!;
    expect(after).toMatchObject({ paymentState: 'CAPTURED', fulfillmentState: 'CONFIRMED' });
    expect(after.domainId).toBeTruthy();
    expect((await h.store.listDomains(tenantId)).map((d) => d.nameALabel)).toEqual(['move-me.com']);
    expect(h.stripe.captured).toHaveLength(1);
  });

  it('refunds automatically when an accepted transfer later fails', async () => {
    const h = await harness();
    const u = await signUp(h, 'fail@zoiko.test');
    const q = (await quote(h, u.cookie, { domainName: 'fails-later.com', operation: 'TRANSFER' })).json().quote;
    const pi = await authorize(h, u.cookie, [q.quoteId]);
    const placed = (await order(h, u.cookie, 'tr-f', { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId, authCode: 'EPP-999999' })).json();
    const tenantId = await tenantOf(h, u.userId);

    h.registrar.setStatus('fails-later.com', 'FAILED');
    await h.domains.reconcile(tenantId, placed.operation.id);
    expect(h.stripe.refunds).toEqual([{ id: pi.paymentIntentId, amount: undefined }]);
    expect(await h.store.getOrder(tenantId, placed.order.orderId)).toMatchObject({ paymentState: 'REFUNDED', fulfillmentState: 'FAILED' });
    const notes = await h.store.listNotifications(tenantId);
    expect(notes.some((n) => n.title.startsWith('Transfer failed') && n.detail.includes('refunded'))).toBe(true);
  });

  it('releases the hold and reports the reason when the registrar refuses immediately', async () => {
    const h = await harness();
    h.registrar.refuseTransfers.add('bad-code.com');
    const u = await signUp(h, 'refused@zoiko.test');
    const q = (await quote(h, u.cookie, { domainName: 'bad-code.com', operation: 'TRANSFER' })).json().quote;
    const pi = await authorize(h, u.cookie, [q.quoteId]);
    const res = await order(h, u.cookie, 'tr-r', { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId, authCode: 'WRONG-1' });
    expect(res.statusCode).toBe(422);
    expect(res.json().title).toBe('TRANSFER_REJECTED');
    expect(h.stripe.captured).toHaveLength(0);
    expect(h.stripe.canceled).toEqual([pi.paymentIntentId]);
  });

  it('keeps transfers out of multi-domain checkout', async () => {
    const h = await harness();
    const u = await signUp(h, 'mixed@zoiko.test');
    const t = (await quote(h, u.cookie, { domainName: 'move-me.com', operation: 'TRANSFER' })).json().quote;
    const r = (await quote(h, u.cookie, { domainName: 'fresh-name.com' })).json().quote;
    const pi = await authorize(h, u.cookie, [t.quoteId, r.quoteId]);
    const res = await h.app.inject({
      method: 'POST', url: '/v1/orders/checkout', headers: { cookie: u.cookie, 'idempotency-key': 'batch-mixed-0001' },
      payload: { acceptedTerms: true, paymentIntentId: pi.paymentIntentId, items: [{ quoteId: t.quoteId }, { quoteId: r.quoteId }] },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().title).toBe('TRANSFER_CHECKOUT_SEPARATELY');
  });
});

describe('shared authorization settlement (multi-domain checkout)', () => {
  async function batchWithPending(h: H) {
    const u = await signUp(h, 'batch@zoiko.test');
    const a = (await quote(h, u.cookie, { domainName: 'batch-ok.com' })).json().quote;
    const b = (await quote(h, u.cookie, { domainName: 'batch-slow.com' })).json().quote;
    const pi = await authorize(h, u.cookie, [a.quoteId, b.quoteId]);
    const res = await h.app.inject({
      method: 'POST', url: '/v1/orders/checkout', headers: { cookie: u.cookie, 'idempotency-key': 'batch-pending-01' },
      payload: { acceptedTerms: true, paymentIntentId: pi.paymentIntentId, items: [{ quoteId: a.quoteId }, { quoteId: b.quoteId }] },
    });
    expect(res.statusCode).toBe(201);
    return { u, pi, tenantId: await tenantOf(h, u.userId), body: res.json() as { orders: Array<{ orderId: string; domainName: string; operationId: string; paymentState: string }> } };
  }

  it('captures every delivered domain in ONE capture once the pending one is confirmed', async () => {
    const h = await harness({ failAfterCommit: (n) => n === 'batch-slow.com' });
    const { pi, tenantId, body } = await batchWithPending(h);
    // One domain is still being confirmed: nothing captured yet, both orders stay authorized.
    expect(h.stripe.captured).toHaveLength(0);
    expect(body.orders.map((o) => o.paymentState)).toEqual(['AUTHORIZED', 'AUTHORIZED']);

    const slow = body.orders.find((o) => o.domainName === 'batch-slow.com')!;
    await h.domains.reconcile(tenantId, slow.operationId);
    // Before the fix only the slow domain was captured and the other was never charged.
    expect(h.stripe.captured).toEqual([{ id: pi.paymentIntentId, amount: 2 * DOMAIN_RETAIL }]);
    for (const o of body.orders) {
      expect((await h.store.getOrder(tenantId, o.orderId))!.paymentState).toBe('CAPTURED');
    }
  });

  it('settles what is known before the authorization would expire', async () => {
    let stuck = true;
    const h = await harness({ failAfterCommit: (n) => n === 'batch-slow.com' && stuck });
    const { pi, tenantId, body } = await batchWithPending(h);
    stuck = false;
    // The slow item never resolves (e.g. waiting on review); after 6 days the delivered one is charged.
    expect(await h.domains.settleStaleAuthorizations(Date.now() + 1000)).toBe(0);
    expect(await h.domains.settleStaleAuthorizations(Date.now() + AUTHORIZATION_SETTLE_AFTER_MS + 60_000)).toBe(1);
    expect(h.stripe.captured).toEqual([{ id: pi.paymentIntentId, amount: DOMAIN_RETAIL }]);
    const ok = body.orders.find((o) => o.domainName === 'batch-ok.com')!;
    const slow = body.orders.find((o) => o.domainName === 'batch-slow.com')!;
    expect((await h.store.getOrder(tenantId, ok.orderId))!.paymentState).toBe('CAPTURED');
    expect((await h.store.getOrder(tenantId, slow.orderId))!.paymentState).toBe('VOIDED');
  });
});

describe('Stripe webhook refunds', () => {
  it('marks an order refunded when Stripe reports a full refund', async () => {
    const h = await harness();
    const u = await signUp(h, 'refund@zoiko.test');
    const q = (await quote(h, u.cookie, { domainName: 'refund-me.com' })).json().quote;
    const pi = await authorize(h, u.cookie, [q.quoteId]);
    const placed = (await order(h, u.cookie, 'wh-1', { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId })).json();
    const tenantId = await tenantOf(h, u.userId);
    expect(placed.order.paymentState).toBe('CAPTURED');

    h.stripe.nextEvent = { id: 'evt_refund_1', type: 'charge.refunded', paymentIntentId: pi.paymentIntentId, refundedFully: true };
    const res = await h.app.inject({
      method: 'POST', url: '/v1/webhooks/stripe',
      headers: { 'stripe-signature': 'valid_sig', 'content-type': 'application/json' },
      payload: JSON.stringify({ id: 'evt_refund_1' }),
    });
    expect(res.statusCode).toBe(200);
    expect((await h.store.getOrder(tenantId, placed.order.orderId))!.paymentState).toBe('REFUNDED');
  });
});

describe('new domain defaults', () => {
  it('registers new domains with DNSSEC and privacy off until the customer turns them on', async () => {
    const h = await harness();
    const u = await signUp(h, 'defaults@zoiko.test');
    const q = (await quote(h, u.cookie, { domainName: 'plain-defaults.com' })).json().quote;
    const pi = await authorize(h, u.cookie, [q.quoteId]);
    await order(h, u.cookie, 'def-1', { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId });
    const [d] = await h.store.listDomains(await tenantOf(h, u.userId));
    expect(d).toMatchObject({ dnssecEnabled: false, privacyEnabled: false });
  });
});

async function buyDomain(h: H, cookie: string, name: string, key: string) {
  const q = (await quote(h, cookie, { domainName: name })).json().quote;
  const pi = await authorize(h, cookie, [q.quoteId]);
  return (await order(h, cookie, key, { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId })).json() as {
    order: { orderId: string; totalMinor: number; paymentState: string };
  };
}

async function adminCookie(h: H) {
  const a = await signUp(h, 'ops-admin@zoiko.test');
  await h.store.updateUser(a.userId, { role: 'admin', twoFactorEnabled: true } as never);
  return a.cookie;
}

describe('admin refunds and reconciliation', () => {
  it('refunds only the order amount, marks it refunded, notifies the customer, and refuses a second refund', async () => {
    const h = await harness();
    const u = await signUp(h, 'refund-admin@zoiko.test');
    const placed = await buyDomain(h, u.cookie, 'admin-refund.com', 'ar-1');
    const admin = await adminCookie(h);

    const denied = await h.app.inject({
      method: 'POST', url: `/v1/admin/orders/${placed.order.orderId}/refund`, headers: { cookie: u.cookie }, payload: { reason: 'nope' },
    });
    expect(denied.statusCode).toBe(403);

    const res = await h.app.inject({
      method: 'POST', url: `/v1/admin/orders/${placed.order.orderId}/refund`, headers: { cookie: admin }, payload: { reason: 'Customer typo' },
    });
    expect(res.statusCode).toBe(200);
    expect(h.stripe.refunds).toEqual([{ id: expect.any(String), amount: placed.order.totalMinor }]);
    const tenantId = await tenantOf(h, u.userId);
    expect((await h.store.getOrder(tenantId, placed.order.orderId))!.paymentState).toBe('REFUNDED');
    expect((await h.store.listNotifications(tenantId)).some((n) => n.title.startsWith('Refund issued'))).toBe(true);

    const again = await h.app.inject({
      method: 'POST', url: `/v1/admin/orders/${placed.order.orderId}/refund`, headers: { cookie: admin }, payload: { reason: 'twice' },
    });
    expect(again.statusCode).toBe(409);
  });

  it('flags domains active in the app but missing at the registrar, and survives a registrar outage', async () => {
    const h = await harness();
    const u = await signUp(h, 'recon@zoiko.test');
    await buyDomain(h, u.cookie, 'recon-ok.com', 'rc-1');
    const admin = await adminCookie(h);

    const clean = (await h.app.inject({ method: 'GET', url: '/v1/admin/reconciliation', headers: { cookie: admin } })).json();
    expect(clean.registrarChecked).toBe(true);
    expect(clean.issues.filter((i: { subject: string }) => i.subject === 'recon-ok.com')).toEqual([]);

    const original = h.registrar.listDomains.bind(h.registrar);
    h.registrar.listDomains = async () => (await original()).filter((d) => d.domainName !== 'recon-ok.com');
    const missing = (await h.app.inject({ method: 'GET', url: '/v1/admin/reconciliation', headers: { cookie: admin } })).json();
    expect(missing.issues).toContainEqual(expect.objectContaining({ kind: 'IN_APP_NOT_AT_REGISTRAR', subject: 'recon-ok.com' }));

    h.registrar.listDomains = async () => { throw new Error('down'); };
    const down = (await h.app.inject({ method: 'GET', url: '/v1/admin/reconciliation', headers: { cookie: admin } })).json();
    expect(down).toMatchObject({ registrarChecked: false, registrarError: 'down' });
  });
});

describe('ICANN registrant verification reminders', () => {
  it('reminds once per stage and again close to the deadline', async () => {
    const h = await harness();
    const u = await signUp(h, 'verify@zoiko.test');
    await buyDomain(h, u.cookie, 'verify-me.com', 'vf-1');
    const tenantId = await tenantOf(h, u.userId);
    let clock = new Date();
    const jobs = new LifecycleJobs(h.store, h.registrar, h.domains, undefined, undefined, {},
      { info() {}, warn() {}, error() {} }, () => clock);
    const deadline = new Date(clock.getTime() + 12 * 86_400_000).toISOString();
    h.registrar.unverified.set('verify-me.com', { status: 'PENDING', deadline });

    const count = async () => (await h.store.listNotifications(tenantId)).filter((n) => n.title.includes('contact email')).length;
    expect((await jobs.runOnce()).verificationReminders).toBe(1);
    expect((await jobs.runOnce()).verificationReminders).toBe(0);
    expect(await count()).toBe(1);

    clock = new Date(clock.getTime() + 10 * 86_400_000); // 2 days left
    expect((await jobs.runOnce()).verificationReminders).toBe(1);

    h.registrar.unverified.delete('verify-me.com'); // verified
    clock = new Date(clock.getTime() + 86_400_000);
    expect((await jobs.runOnce()).verificationReminders).toBe(0);
    expect(await count()).toBe(2);
  });
});
