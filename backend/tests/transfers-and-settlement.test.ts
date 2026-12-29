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
import { InvoiceService } from '../src/services/invoice-service.js';
import { EmailService, type EmailSendPayload } from '../src/services/email-service.js';

/** Fresh email-OTP step-up, required before transfer actions (auth-code, internal-transfer). */
async function stepUp(app: ReturnType<typeof buildApp>, cookie: string): Promise<string> {
  const { devPreviewCode } = (
    await app.inject({ method: 'POST', url: '/v1/auth/step-up/request-otp', headers: { cookie } })
  ).json();
  const verify = await app.inject({
    method: 'POST',
    url: '/v1/auth/step-up/verify',
    headers: { cookie },
    payload: { method: 'email_otp', code: devPreviewCode },
  });
  if (verify.statusCode !== 200) throw new Error(`step-up ${verify.statusCode} ${verify.body}`);
  const raw = verify.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : [String(raw)];
  return `${cookie}; ${list.find((c) => c.startsWith('zoiko_stepup='))!.split(';')[0]}`;
}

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

async function harness(registrarOpts?: ConstructorParameters<typeof FakeRegistrarAdapter>[0], extra: Record<string, unknown> = {}) {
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
  const app = buildApp(domains, auth, { paymentService, pricingService, domainDnsService, store, registrar, ...extra });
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

  it('falls back to the renewal price when the registry does not quote a transfer fee (e.g. .pl)', async () => {
    const h = await harness();
    h.registrar.transferPriceMinor = 0; // NASK .pl returns 0 for transfer
    h.registrar.renewalPriceMinor = 1099; // accurate yearly wholesale
    const u = await signUp(h, 'plmover@zoiko.test');
    const res = await quote(h, u.cookie, { domainName: 'move-me.com', operation: 'TRANSFER' });
    expect(res.statusCode).toBe(201);
    // Priced from the renewal wholesale, not £0 — no more "Contact support".
    expect(res.json().quote).toMatchObject({ operation: 'TRANSFER', years: 1, totalMinor: TRANSFER_RETAIL });
  });

  it('uses the admin-set transfer price override when configured, never below our cost', async () => {
    const h = await harness();
    // Admin sets a fixed .com transfer price above the registrar wholesale (1099).
    await h.store.upsertPricingRule({
      tld: '.com', commissionBps: 3000, minMarginMinor: 0, transferPriceMinor: 2500,
      roundingMode: 'EXACT', active: true, updatedBy: 'admin',
    });
    const u = await signUp(h, 'override@zoiko.test');
    const res = await quote(h, u.cookie, { domainName: 'move-me.com', operation: 'TRANSFER' });
    expect(res.statusCode).toBe(201);
    expect(res.json().quote).toMatchObject({ operation: 'TRANSFER', totalMinor: 2500 });

    // An override below our wholesale cost is floored to the wholesale (never sell at a loss).
    await h.store.upsertPricingRule({
      tld: '.com', commissionBps: 3000, minMarginMinor: 0, transferPriceMinor: 500,
      roundingMode: 'EXACT', active: true, updatedBy: 'admin',
    });
    const u2 = await signUp(h, 'override2@zoiko.test');
    const res2 = await quote(h, u2.cookie, { domainName: 'move-me.com', operation: 'TRANSFER' });
    expect(res2.statusCode).toBe(201);
    expect(res2.json().quote).toMatchObject({ operation: 'TRANSFER', totalMinor: 1099 });
  });

  it('prices a free-transfer TLD from the admin override even when wholesale is 0', async () => {
    const h = await harness();
    h.registrar.transferPriceMinor = 0; // .pl-style free transfer
    h.registrar.renewalPriceMinor = 0;
    h.registrar.createPriceMinor = 0;
    await h.store.upsertPricingRule({
      tld: '.com', commissionBps: 3000, minMarginMinor: 0, transferPriceMinor: 1800,
      roundingMode: 'EXACT', active: true, updatedBy: 'admin',
    });
    const u = await signUp(h, 'plfixed@zoiko.test');
    const res = await quote(h, u.cookie, { domainName: 'move-me.com', operation: 'TRANSFER' });
    expect(res.statusCode).toBe(201);
    expect(res.json().quote).toMatchObject({ operation: 'TRANSFER', totalMinor: 1800 });
  });

  it('fails closed when neither transfer nor renewal nor create price is available', async () => {
    const h = await harness();
    h.registrar.transferPriceMinor = 0;
    h.registrar.renewalPriceMinor = null;
    h.registrar.createPriceMinor = null;
    const u = await signUp(h, 'noprice@zoiko.test');
    const res = await quote(h, u.cookie, { domainName: 'move-me.com', operation: 'TRANSFER' });
    expect(res.statusCode).toBe(422);
    expect(res.json().title).toBe('PRICE_UNAVAILABLE');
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

    // Proof of consent was stored once, even though the first attempt (no auth code) was rejected.
    const consent = await h.store.listTermsAcceptances(placed.order.orderId);
    expect(consent).toHaveLength(1);
    expect(consent[0]).toMatchObject({ userEmail: 'mover@zoiko.test', userId: u.userId });
    expect(consent[0]!.ipAddress).toBeTruthy();

    // The delivered domain is locked against transfer-out for 60 days: no auth code is released.
    const [moved] = await h.store.listDomains(tenantId);
    const lockDays = (new Date(moved!.transferLockUntil!).getTime() - Date.now()) / 86_400_000;
    expect(lockDays).toBeGreaterThan(59);
    expect(moved!.registrarLock).toBe(true);
    // Transferring out requires a fresh identity check first: without step-up the auth code is refused.
    const noStepUp = await h.app.inject({ method: 'GET', url: `/v1/domains/${moved!.domainId}/auth-code`, headers: { cookie: u.cookie } });
    expect(noStepUp.statusCode).toBe(403);
    expect(noStepUp.json().title).toBe('STEP_UP_REQUIRED');
    const code = await h.app.inject({ method: 'GET', url: `/v1/domains/${moved!.domainId}/auth-code`, headers: { cookie: await stepUp(h.app, u.cookie) } });
    expect(code.statusCode).toBe(409);
    expect(code.json().title).toBe('ICANN_60_DAY_TRANSFER_LOCK');
    const unlock = await h.app.inject({
      method: 'PATCH',
      url: `/v1/domains/${moved!.domainId}/settings`,
      headers: { cookie: u.cookie },
      payload: { registrarLock: false },
    });
    expect(unlock.statusCode).toBe(409);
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
    expect(h.stripe.refunds).toEqual([{ id: pi.paymentIntentId, amount: TRANSFER_RETAIL }]);
    expect(await h.store.getOrder(tenantId, placed.order.orderId)).toMatchObject({ paymentState: 'REFUNDED', fulfillmentState: 'FAILED' });
    const notes = await h.store.listNotifications(tenantId);
    expect(notes.some((n) => n.title.startsWith('Transfer failed') && n.detail.includes('refunded'))).toBe(true);
  });

  it('emails the customer when a failed transfer is refunded', async () => {
    const h = await harness();
    const sent: Array<{ domainName: string; totalFormatted: string }> = [];
    (h.domains as unknown as { emailService: unknown }).emailService = {
      sendRefundIssuedEmail: async (m: { domainName: string; totalFormatted: string }) => void sent.push(m),
    };
    const u = await signUp(h, 'fail-mail@zoiko.test');
    const q = (await quote(h, u.cookie, { domainName: 'fails-later.com', operation: 'TRANSFER' })).json().quote;
    const pi = await authorize(h, u.cookie, [q.quoteId]);
    const placed = (await order(h, u.cookie, 'tr-fm', { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId, authCode: 'EPP-999999' })).json();
    const tenantId = await tenantOf(h, u.userId);
    h.registrar.setStatus('fails-later.com', 'FAILED');
    await h.domains.reconcile(tenantId, placed.operation.id);
    expect(sent).toEqual([expect.objectContaining({ domainName: 'fails-later.com' })]);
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

  it('needs an auth code for every transfer in a multi-domain checkout', async () => {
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
    expect(res.json().title).toBe('AUTH_CODE_REQUIRED');
    expect(h.stripe.captured).toHaveLength(0);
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

  it('an event that fails mid-processing is applied when Stripe retries it, and only once', async () => {
    const h = await harness();
    const u = await signUp(h, 'retry-wh@zoiko.test');
    const q = (await quote(h, u.cookie, { domainName: 'retry-wh.com' })).json().quote;
    const pi = await authorize(h, u.cookie, [q.quoteId]);
    const placed = (await order(h, u.cookie, 'wh-2', { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId })).json();
    const tenantId = await tenantOf(h, u.userId);
    h.stripe.nextEvent = { id: 'evt_retry_1', type: 'charge.refunded', paymentIntentId: pi.paymentIntentId, refundedFully: true };
    const send = () => h.app.inject({
      method: 'POST', url: '/v1/webhooks/stripe',
      headers: { 'stripe-signature': 'valid_sig', 'content-type': 'application/json' },
      payload: JSON.stringify({ id: 'evt_retry_1' }),
    });

    const realUpdate = h.store.updateOrder.bind(h.store);
    h.store.updateOrder = async () => { throw new Error('db blip'); };
    expect((await send()).statusCode).toBe(500);
    h.store.updateOrder = realUpdate;
    expect((await h.store.getOrder(tenantId, placed.order.orderId))!.paymentState).toBe('CAPTURED');

    expect((await send()).statusCode).toBe(200);
    expect((await h.store.getOrder(tenantId, placed.order.orderId))!.paymentState).toBe('REFUNDED');
    expect((await send()).json()).toMatchObject({ duplicate: true });
    const notes = (await h.store.listNotifications(tenantId)).filter((n) => n.title.startsWith('Payment refunded'));
    expect(notes).toHaveLength(1);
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
  await h.store.updateUser(a.userId, { role: 'admin', twoFactorEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXPJBSWY3DP' } as never);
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
    // The domain was delivered: a refund needs a deliberate override.
    expect(res.statusCode).toBe(409);
    expect(res.json().title ?? res.json().code ?? JSON.stringify(res.json())).toMatch(/REFUND_FOR_DELIVERED_DOMAIN|delivered/);
    expect(h.stripe.refunds).toEqual([]);

    const ok = await h.app.inject({
      method: 'POST', url: `/v1/admin/orders/${placed.order.orderId}/refund`, headers: { cookie: admin }, payload: { reason: 'Customer typo', override: true },
    });
    expect(ok.statusCode).toBe(200);
    expect(h.stripe.refunds).toEqual([{ id: expect.any(String), amount: placed.order.totalMinor }]);
    const tenantId = await tenantOf(h, u.userId);
    expect((await h.store.getOrder(tenantId, placed.order.orderId))!.paymentState).toBe('REFUNDED');
    expect((await h.store.listNotifications(tenantId)).some((n) => n.title.startsWith('Refund issued'))).toBe(true);

    const again = await h.app.inject({
      method: 'POST', url: `/v1/admin/orders/${placed.order.orderId}/refund`, headers: { cookie: admin }, payload: { reason: 'twice', override: true },
    });
    expect(again.statusCode).toBe(409);
  });

  it('two simultaneous refunds of one order refund the card only once', async () => {
    const h = await harness();
    const u = await signUp(h, 'race-refund@zoiko.test');
    const placed = await buyDomain(h, u.cookie, 'race-refund.com', 'rr-1');
    const admin = await adminCookie(h);
    const send = () => h.app.inject({
      method: 'POST', url: `/v1/admin/orders/${placed.order.orderId}/refund`, headers: { cookie: admin }, payload: { reason: 'double click', override: true },
    });
    const codes = (await Promise.all([send(), send(), send()])).map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 409, 409]);
    expect(h.stripe.refunds).toHaveLength(1);
  });

  it('a failed Stripe refund leaves the order refundable', async () => {
    const h = await harness();
    const u = await signUp(h, 'fail-refund@zoiko.test');
    const placed = await buyDomain(h, u.cookie, 'fail-refund.com', 'fr-1');
    const admin = await adminCookie(h);
    const original = h.stripe.refundPaymentIntent.bind(h.stripe);
    h.stripe.refundPaymentIntent = async () => { throw new Error('stripe down'); };
    const failed = await h.app.inject({
      method: 'POST', url: `/v1/admin/orders/${placed.order.orderId}/refund`, headers: { cookie: admin }, payload: { reason: 'try', override: true },
    });
    expect(failed.statusCode).toBe(500);
    const tenantId = await tenantOf(h, u.userId);
    expect((await h.store.getOrder(tenantId, placed.order.orderId))!.paymentState).toBe('CAPTURED');
    h.stripe.refundPaymentIntent = original;
    const retry = await h.app.inject({
      method: 'POST', url: `/v1/admin/orders/${placed.order.orderId}/refund`, headers: { cookie: admin }, payload: { reason: 'retry', override: true },
    });
    expect(retry.statusCode).toBe(200);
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

// ------------------------------------------------------------------ bulk tools

const bulk = (h: H, cookie: string, url: string, payload: Record<string, unknown>) =>
  h.app.inject({ method: 'POST', url, headers: { cookie }, payload });

type Job = {
  jobId: string; kind: string; status: string; total: number; succeeded: number; failed: number; skipped: number; pending: number;
  items: Array<{ seq: number; subject: string; status: string; detail: string; quoteId: string | null; orderId: string | null; amountMinor: number | null }>;
};

const getJob = async (h: H, cookie: string, jobId: string) =>
  (await h.app.inject({ method: 'GET', url: `/v1/bulk/jobs/${jobId}`, headers: { cookie } })).json().job as Job;

describe('bulk search', () => {
  it('checks every line, records duplicates and bad lines, and keeps the job', async () => {
    const h = await harness();
    const u = await signUp(h, 'bulk-search@zoiko.test');
    const res = await bulk(h, u.cookie, '/v1/bulk/search', {
      names: ['Fresh-One.com, google.com', 'https://www.fresh-two.net/path', 'fresh-one.com', 'nodot', '-bad-.com'],
    });
    expect(res.statusCode).toBe(201);
    const job = res.json().job as Job;
    const by = (s: string) => job.items.find((i) => i.subject === s)!;
    expect(job.kind).toBe('SEARCH');
    expect(job.total).toBe(6);
    expect(by('fresh-one.com')).toMatchObject({ status: 'SUCCEEDED', detail: 'Available', amountMinor: DOMAIN_RETAIL });
    expect(by('google.com')).toMatchObject({ status: 'SUCCEEDED', detail: 'Taken' });
    expect(by('fresh-two.net').status).toBe('SUCCEEDED');
    expect(job.items.filter((i) => i.status === 'SKIPPED')).toHaveLength(1);
    expect(by('nodot')).toMatchObject({ status: 'FAILED', detail: expect.stringContaining('nodot.com') });
    expect(by('-bad-.com').status).toBe('FAILED');
    expect(job.status).toBe('PARTIAL');

    const list = (await h.app.inject({ method: 'GET', url: '/v1/bulk/jobs', headers: { cookie: u.cookie } })).json();
    expect(list.jobs.map((j: Job) => j.jobId)).toEqual([job.jobId]);
    const other = await signUp(h, 'bulk-other@zoiko.test');
    const foreign = await h.app.inject({ method: 'GET', url: `/v1/bulk/jobs/${job.jobId}`, headers: { cookie: other.cookie } });
    expect(foreign.statusCode).toBe(404);
  });

  it('rejects more than 500 names', async () => {
    const h = await harness();
    const u = await signUp(h, 'bulk-max@zoiko.test');
    const res = await bulk(h, u.cookie, '/v1/bulk/search', { names: Array.from({ length: 501 }, (_, i) => `n${i}.com`) });
    expect(res.statusCode).toBe(422);
  });

  it('counts names after splitting, so comma-packed lines cannot exceed the limit', async () => {
    const h = await harness();
    const u = await signUp(h, 'bulk-packed@zoiko.test');
    const packed = Array.from({ length: 30 }, (_, l) => Array.from({ length: 24 }, (_, i) => `p${l}x${i}.io`).join(","));
    const res = await bulk(h, u.cookie, '/v1/bulk/search', { names: packed });
    expect(res.statusCode).toBe(422);
    expect(res.json().title).toBe('TOO_MANY_DOMAINS');
    const ok = await bulk(h, u.cookie, '/v1/bulk/search', { names: ['a1.io, a2.io; a3.io'] });
    expect(ok.statusCode).toBe(201);
  });
});

describe('bulk registration and transfer', () => {
  it('registers many domains with ONE charge and records each outcome on the job', async () => {
    const h = await harness();
    const u = await signUp(h, 'bulk-reg@zoiko.test');
    const job = (await bulk(h, u.cookie, '/v1/bulk/quotes', {
      operation: 'REGISTER', years: 1, domainNames: ['bulk-a.com', 'bulk-b.com', 'google.com', 'bulk-a.com'],
    })).json().job as Job;
    expect(job.items.map((i) => i.status)).toEqual(['PENDING', 'PENDING', 'FAILED', 'SKIPPED']);
    const quoteIds = job.items.filter((i) => i.quoteId).map((i) => i.quoteId!);
    const pi = await authorize(h, u.cookie, quoteIds);
    expect(pi.amountMinor).toBe(DOMAIN_RETAIL * 2);

    const res = await h.app.inject({
      method: 'POST', url: '/v1/orders/checkout', headers: { cookie: u.cookie, 'idempotency-key': 'bulk-reg-0001' },
      payload: { acceptedTerms: true, paymentIntentId: pi.paymentIntentId, bulkJobId: job.jobId, items: quoteIds.map((quoteId) => ({ quoteId })) },
    });
    expect(res.statusCode).toBe(201);
    expect(h.stripe.captured).toEqual([{ id: pi.paymentIntentId, amount: DOMAIN_RETAIL * 2 }]);

    const after = await getJob(h, u.cookie, job.jobId);
    expect(after.items.slice(0, 2)).toEqual([
      expect.objectContaining({ status: 'SUCCEEDED', detail: 'Registered', orderId: expect.any(String) }),
      expect.objectContaining({ status: 'SUCCEEDED', detail: 'Registered', orderId: expect.any(String) }),
    ]);
    expect(after).toMatchObject({ status: 'PARTIAL', succeeded: 2, failed: 1, skipped: 1, pending: 0 });

    const csv = await h.app.inject({ method: 'GET', url: `/v1/bulk/jobs/${job.jobId}/export`, headers: { cookie: u.cookie } });
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.split('\r\n')).toHaveLength(5);
    expect(csv.body).toContain('"bulk-a.com","SUCCEEDED","Registered"');
  });

  it('resolves a priced-but-unpurchased transfer line whose domain is already in the account', async () => {
    const h = await harness();
    const u = await signUp(h, 'bulk-stale@zoiko.test');
    const tenantId = await tenantOf(h, u.userId);
    const job = (await bulk(h, u.cookie, '/v1/bulk/quotes', {
      operation: 'TRANSFER', domainNames: ['move-me.com'],
    })).json().job as Job;
    expect(job.items[0]).toMatchObject({ status: 'PENDING', detail: 'Priced - awaiting checkout' });

    // The domain ends up in the account by another path (e.g. a single transfer), but this bulk job
    // was never checked out. The stale "awaiting checkout" line must not sit in progress forever.
    h.store.domains.set('dom-move-me', {
      domainId: 'dom-move-me', tenantId, nameALabel: 'move-me.com', nameULabel: 'move-me.com',
      lifecycleState: 'ACTIVE', expiresAt: new Date(Date.now() + 400 * 864e5).toISOString(),
      sponsorId: null, accountId: null, epoch: null, autoRenew: true, registrarLock: true,
      dnssecEnabled: false, privacyEnabled: false,
    });

    const after = await getJob(h, u.cookie, job.jobId);
    expect(after.items[0]).toMatchObject({ status: 'SKIPPED', detail: 'Already in your account' });
    expect(after).toMatchObject({ status: 'COMPLETED', pending: 0, skipped: 1 });
  });

  it('transfers many domains on one payment: refused ones are not charged, a later failure refunds only that domain', async () => {
    const h = await harness();
    h.registrar.refuseTransfers.add('bad-code.com');
    const u = await signUp(h, 'bulk-tr@zoiko.test');
    const job = (await bulk(h, u.cookie, '/v1/bulk/quotes', {
      operation: 'TRANSFER', domainNames: ['move-me.com', 'fails-later.com', 'bad-code.com', 'not-registered-anywhere.com'],
    })).json().job as Job;
    expect(job.kind).toBe('TRANSFER');
    expect(job.items[3]).toMatchObject({ status: 'FAILED' }); // available names cannot be transferred
    const priced = job.items.filter((i) => i.quoteId);
    expect(priced).toHaveLength(3);
    const pi = await authorize(h, u.cookie, priced.map((i) => i.quoteId!));

    const res = await h.app.inject({
      method: 'POST', url: '/v1/orders/checkout', headers: { cookie: u.cookie, 'idempotency-key': 'bulk-tr-00001' },
      payload: {
        acceptedTerms: true, paymentIntentId: pi.paymentIntentId, bulkJobId: job.jobId,
        items: priced.map((i) => ({ quoteId: i.quoteId!, authCode: `EPP-${i.seq}-XYZ` })),
      },
    });
    expect(res.statusCode).toBe(200);
    // Two accepted transfers charged together, the refused one not at all.
    expect(h.stripe.captured).toEqual([{ id: pi.paymentIntentId, amount: TRANSFER_RETAIL * 2 }]);
    expect(h.stripe.canceled).toEqual([]);

    const tenantId = await tenantOf(h, u.userId);
    let rec = await getJob(h, u.cookie, job.jobId);
    const line = (s: string) => rec.items.find((i) => i.subject === s)!;
    expect(line('move-me.com')).toMatchObject({ status: 'PENDING', detail: expect.stringContaining('waiting') });
    expect(line('bad-code.com')).toMatchObject({ status: 'FAILED', detail: 'Transfer refused - not charged' });

    // Later: one completes, one fails. Only the failed one is refunded, for its own amount.
    h.registrar.setStatus('move-me.com', 'ACTIVE', new Date(Date.now() + 400 * 86_400_000).toISOString());
    h.registrar.setStatus('fails-later.com', 'FAILED');
    for (const o of (await h.store.listOrders(tenantId)).filter((o) => o.operationId && o.fulfillmentState === 'PENDING')) {
      await h.domains.reconcile(tenantId, o.operationId!);
    }
    expect(h.stripe.refunds).toEqual([{ id: pi.paymentIntentId, amount: TRANSFER_RETAIL }]);

    rec = await getJob(h, u.cookie, job.jobId);
    expect(line('move-me.com')).toMatchObject({ status: 'SUCCEEDED', detail: 'Transferred in' });
    expect(line('fails-later.com')).toMatchObject({ status: 'FAILED', detail: 'Transfer failed - refunded' });
    expect(rec).toMatchObject({ status: 'PARTIAL', succeeded: 1, pending: 0 });
  });
});

describe('bulk DNS', () => {
  async function twoDomains(h: H, cookie: string) {
    const job = (await bulk(h, cookie, '/v1/bulk/quotes', { operation: 'REGISTER', years: 1, domainNames: ['dns-a.com', 'dns-b.com'] })).json().job as Job;
    const ids = job.items.map((i) => i.quoteId!);
    const pi = await authorize(h, cookie, ids);
    const res = await h.app.inject({
      method: 'POST', url: '/v1/orders/checkout', headers: { cookie, 'idempotency-key': 'dns-setup-0001' },
      payload: { acceptedTerms: true, paymentIntentId: pi.paymentIntentId, items: ids.map((quoteId) => ({ quoteId })) },
    });
    return (res.json().orders as Array<{ domainId: string }>).map((o) => o.domainId);
  }

  it('adds records everywhere, skips ones already present, removes by match, and logs history per domain', async () => {
    const h = await harness();
    const u = await signUp(h, 'bulk-dns@zoiko.test');
    const [a, b] = await twoDomains(h, u.cookie);
    const tenantId = await tenantOf(h, u.userId);
    const txt = { type: 'TXT', name: '@', value: 'v=spf1 include:_spf.zoiko.test ~all', ttl: 3600 };

    const first = (await bulk(h, u.cookie, '/v1/bulk/dns', { action: 'ADD_RECORDS', domainIds: [a, b], records: [txt] })).json().job as Job;
    expect(first.items.map((i) => i.status)).toEqual(['SUCCEEDED', 'SUCCEEDED']);
    const again = (await bulk(h, u.cookie, '/v1/bulk/dns', { action: 'ADD_RECORDS', domainIds: [a, b], records: [txt] })).json().job as Job;
    expect(again.items.map((i) => i.status)).toEqual(['SKIPPED', 'SKIPPED']);
    expect((await h.store.listDnsRecords(tenantId, a!)).filter((r) => r.type === 'TXT')).toHaveLength(1);

    const removed = (await bulk(h, u.cookie, '/v1/bulk/dns', {
      action: 'REMOVE_RECORDS', domainIds: [a, b], matches: [{ type: 'TXT', name: '@', value: txt.value }],
    })).json().job as Job;
    expect(removed.items.map((i) => i.detail)).toEqual(['Removed 1', 'Removed 1']);
    const logs = await h.store.listDomainActivityLogs(tenantId, a!);
    expect(logs.filter((l) => l.action === 'DNS_RECORD_CREATED' || l.action === 'DNS_RECORD_DELETED')).toHaveLength(2);
  });

  it('validates before touching any domain and refuses domains that are not yours', async () => {
    const h = await harness();
    const u = await signUp(h, 'bulk-dns2@zoiko.test');
    const [a] = await twoDomains(h, u.cookie);
    const bad = await bulk(h, u.cookie, '/v1/bulk/dns', {
      action: 'ADD_RECORDS', domainIds: [a], records: [{ type: 'A', name: 'bad host!', value: '1.2.3.4' }],
    });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().title).toBe('INVALID_DNS_RECORD');
    const jobs = (await h.app.inject({ method: 'GET', url: '/v1/bulk/jobs', headers: { cookie: u.cookie } })).json().jobs as Job[];
    expect(jobs.filter((j) => j.kind === 'DNS')).toHaveLength(0);

    const other = await signUp(h, 'bulk-dns3@zoiko.test');
    const foreign = (await bulk(h, other.cookie, '/v1/bulk/dns', {
      action: 'SET_NAMESERVERS', domainIds: [a], mode: 'CUSTOM', nameservers: ['ns1.example.net', 'ns2.example.net'],
    })).json().job as Job;
    expect(foreign.items[0]).toMatchObject({ status: 'FAILED', detail: 'Domain not found in your account' });
  });
});

describe('transfer methods per domain ending', () => {
  it('UK domains transfer without an auth code (IPS tag) and never forward a code to the registrar', async () => {
    const h = await harness({ taken: ['move-uk.co.uk'] });
    const sent: Array<{ domainName: string; authCode: string }> = [];
    const original = h.registrar.transferDomain.bind(h.registrar);
    h.registrar.transferDomain = async (input) => {
      sent.push({ domainName: input.domainName, authCode: input.authCode });
      return original(input);
    };
    const u = await signUp(h, 'uk-mover@zoiko.test');
    const q = (await quote(h, u.cookie, { domainName: 'move-uk.co.uk', operation: 'TRANSFER' })).json().quote;
    const pi = await authorize(h, u.cookie, [q.quoteId]);

    // A code typed by mistake is ignored for IPS-tag endings.
    const res = await order(h, u.cookie, 'uk-1', { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId, authCode: 'TYPED-BY-MISTAKE' });
    expect(res.statusCode).toBe(200);
    expect(res.json().operation.state).toBe('PENDING_EXTERNAL');
    expect(sent).toEqual([{ domainName: 'move-uk.co.uk', authCode: '' }]);

    const tenantId = await tenantOf(h, u.userId);
    const note = (await h.store.listNotifications(tenantId)).find((n) => n.title.includes('IPS tag'));
    expect(note?.detail).toContain('REGISTRAR-EU');
    expect(note?.actionRequired).toBe(true);
  });

  it('a UK transfer order with no code at all is accepted', async () => {
    const h = await harness({ taken: ['nocode.uk'] });
    const u = await signUp(h, 'uk-nocode@zoiko.test');
    const q = (await quote(h, u.cookie, { domainName: 'nocode.uk', operation: 'TRANSFER' })).json().quote;
    const pi = await authorize(h, u.cookie, [q.quoteId]);
    const res = await order(h, u.cookie, 'uk-2', { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId });
    expect(res.statusCode).toBe(200);
    expect(res.json().order.paymentState).toBe('CAPTURED');
  });

  it('a pending UK transfer is only flagged for review after its 45-day window, not after 10 days', async () => {
    const h = await harness({ taken: ['slow.co.uk', 'move-me.com'] });
    const u = await signUp(h, 'uk-slow@zoiko.test');
    const tenantId = await tenantOf(h, u.userId);
    const place = async (name: string, key: string, authCode?: string) => {
      const q = (await quote(h, u.cookie, { domainName: name, operation: 'TRANSFER' })).json().quote;
      const pi = await authorize(h, u.cookie, [q.quoteId]);
      return (await order(h, u.cookie, key, { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId, ...(authCode ? { authCode } : {}) })).json();
    };
    const uk = await place('slow.co.uk', 'uk-3');
    const com = await place('move-me.com', 'com-3', 'EPP-123456');

    const realNow = Date.now;
    try {
      Date.now = () => realNow() + 20 * 86_400_000;
      expect((await h.domains.reconcile(tenantId, uk.operation.id)).state).toBe('PENDING_EXTERNAL');
      expect((await h.domains.reconcile(tenantId, com.operation.id)).state).toBe('REVIEW_REQUIRED');
      Date.now = () => realNow() + 47 * 86_400_000;
      expect((await h.domains.reconcile(tenantId, uk.operation.id)).state).toBe('REVIEW_REQUIRED');
    } finally {
      Date.now = realNow;
    }
  });

  it('admins see every transfer with its method and can re-check one; customers cannot', async () => {
    const h = await harness({ taken: ['admin-uk.co.uk'] });
    const u = await signUp(h, 'uk-admin@zoiko.test');
    const q = (await quote(h, u.cookie, { domainName: 'admin-uk.co.uk', operation: 'TRANSFER' })).json().quote;
    const pi = await authorize(h, u.cookie, [q.quoteId]);
    const placed = (await order(h, u.cookie, 'uk-4', { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId })).json();
    const admin = await adminCookie(h);

    expect((await h.app.inject({ method: 'GET', url: '/v1/admin/transfers', headers: { cookie: u.cookie } })).statusCode).toBe(403);
    const list = await h.app.inject({ method: 'GET', url: '/v1/admin/transfers', headers: { cookie: admin } });
    expect(list.statusCode).toBe(200);
    expect(list.json().transfers).toEqual([
      expect.objectContaining({
        domainName: 'admin-uk.co.uk', method: 'IPS_TAG', ipsTag: 'REGISTRAR-EU', operationState: 'PENDING_EXTERNAL',
        customerEmail: 'uk-admin@zoiko.test',
      }),
    ]);

    h.registrar.setStatus('admin-uk.co.uk', 'ACTIVE', new Date(Date.now() + 200 * 86_400_000).toISOString());
    const re = await h.app.inject({ method: 'POST', url: `/v1/admin/transfers/${placed.order.orderId}/recheck`, headers: { cookie: admin } });
    expect(re.statusCode).toBe(200);
    expect(re.json().operationState).toBe('CONFIRMED');
    const tenantId = await tenantOf(h, u.userId);
    expect((await h.store.listDomains(tenantId)).map((d) => d.nameALabel)).toEqual(['admin-uk.co.uk']);
  });
});

describe('proactive protections', () => {
  it('blocks a workspace after 3 refused transfers in 24 hours', async () => {
    const h = await harness();
    h.registrar.refuseTransfers.add('bad-code.com');
    const u = await signUp(h, 'guesser@zoiko.test');
    for (let i = 0; i < 3; i++) {
      const q = (await quote(h, u.cookie, { domainName: 'bad-code.com', operation: 'TRANSFER' })).json().quote;
      const pi = await authorize(h, u.cookie, [q.quoteId]);
      const res = await order(h, u.cookie, `guess-${i}`, { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId, authCode: `WRONG-${i}` });
      expect(res.json().title).toBe('TRANSFER_REJECTED');
    }
    const blocked = await quote(h, u.cookie, { domainName: 'bad-code.com', operation: 'TRANSFER' });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().title).toBe('TOO_MANY_FAILED_TRANSFERS');
    // Registrations are not affected.
    expect((await quote(h, u.cookie, { domainName: 'still-free.com' })).statusCode).toBe(201);
  });

  it('locks the domain for 180 days when a chargeback is opened', async () => {
    const h = await harness();
    const u = await signUp(h, 'disputer@zoiko.test');
    const placed = await buyDomain(h, u.cookie, 'disputed.com', 'dsp-1');
    const tenantId = await tenantOf(h, u.userId);
    const [d] = await h.store.listDomains(tenantId);
    await h.store.updateDomainSettings(tenantId, d!.domainId, { transferLockUntil: null, registrarLock: false });
    const pi = (await h.store.getOrder(tenantId, placed.order.orderId))!.stripePaymentIntentId!;
    h.stripe.nextEvent = { id: 'evt_dispute_1', type: 'charge.dispute.created', paymentIntentId: pi } as never;
    const res = await h.app.inject({
      method: 'POST', url: '/v1/webhooks/stripe',
      headers: { 'stripe-signature': 'valid_sig', 'content-type': 'application/json' },
      payload: JSON.stringify({ id: 'evt_dispute_1' }),
    });
    expect(res.statusCode).toBe(200);
    const after = (await h.store.getDomain(tenantId, d!.domainId))!;
    expect(after.registrarLock).toBe(true);
    expect((new Date(after.transferLockUntil!).getTime() - Date.now()) / 86_400_000).toBeGreaterThan(179);
    const code = await h.app.inject({ method: 'GET', url: `/v1/domains/${d!.domainId}/auth-code`, headers: { cookie: await stepUp(h.app, u.cookie) } });
    expect(code.statusCode).toBe(409);
  });

  it('exports a dispute evidence pack with consent and audit trail (admins only)', async () => {
    const h = await harness();
    const u = await signUp(h, 'evidence@zoiko.test');
    const placed = await buyDomain(h, u.cookie, 'evidence.com', 'ev-1');
    const url = `/v1/admin/orders/${placed.order.orderId}/evidence`;
    expect((await h.app.inject({ method: 'GET', url, headers: { cookie: u.cookie } })).statusCode).toBe(403);
    const admin = await adminCookie(h);
    const res = await h.app.inject({ method: 'GET', url, headers: { cookie: admin } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toContain('evidence-evidence.com');
    const pack = res.json();
    expect(pack.customer.email).toBe('evidence@zoiko.test');
    expect(pack.termsAccepted).toHaveLength(1);
    expect(pack.domainNow.name).toBe('evidence.com');
    expect(pack.auditTrail.map((a: { action: string }) => a.action)).toContain('EVIDENCE_EXPORTED');
  });

  it('needs a second admin to approve refunding a delivered domain when the team has 2+ admins', async () => {
    const h = await harness();
    const u = await signUp(h, 'four-eyes@zoiko.test');
    const placed = await buyDomain(h, u.cookie, 'four-eyes.com', 'fe-1');
    const first = await adminCookie(h);
    const b = await signUp(h, 'second-admin@zoiko.test');
    await h.store.updateUser(b.userId, { role: 'admin', twoFactorEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXPJBSWY3DP' } as never);
    const refund = (cookie: string) => h.app.inject({
      method: 'POST', url: `/v1/admin/orders/${placed.order.orderId}/refund`, headers: { cookie },
      payload: { reason: 'Goodwill', override: true },
    });
    const requested = await refund(first);
    expect(requested.statusCode).toBe(409);
    expect(requested.json().title).toBe('SECOND_ADMIN_APPROVAL_REQUIRED');
    expect((await refund(first)).json().title).toBe('SECOND_ADMIN_APPROVAL_REQUIRED'); // same admin cannot self-approve
    expect(h.stripe.refunds).toHaveLength(0);
    const approved = await refund(b.cookie);
    expect(approved.statusCode).toBe(200);
    expect(h.stripe.refunds).toHaveLength(1);
  });

  it('flags a payment that is still only on hold after 5 days', async () => {
    const h = await harness();
    const u = await signUp(h, 'hold@zoiko.test');
    const placed = await buyDomain(h, u.cookie, 'on-hold.com', 'hold-1');
    const tenantId = await tenantOf(h, u.userId);
    const o = (await h.store.getOrder(tenantId, placed.order.orderId))!;
    await h.store.updateOrder(tenantId, o.orderId, { paymentState: 'AUTHORIZED', fulfillmentState: 'PENDING' } as never);
    const stored = (h.store as unknown as { orders: Map<string, { createdAt: string }> }).orders.get(o.orderId);
    if (stored) stored.createdAt = new Date(Date.now() - 6 * 86_400_000).toISOString();
    const admin = await adminCookie(h);
    const rec = (await h.app.inject({ method: 'GET', url: '/v1/admin/reconciliation', headers: { cookie: admin } })).json();
    expect(rec.issues.map((i: { kind: string }) => i.kind)).toContain('AUTH_HOLD_EXPIRING');
  });
});

describe('admin billing controls', () => {
  const refund = (h: H, cookie: string, orderId: string, payload: Record<string, unknown>) =>
    h.app.inject({ method: 'POST', url: `/v1/admin/orders/${orderId}/refund`, headers: { cookie }, payload });

  it('refunds part of an order, tracks the rest, and refuses more than is left', async () => {
    const h = await harness();
    const u = await signUp(h, 'partial@zoiko.test');
    const placed = await buyDomain(h, u.cookie, 'partial-refund.com', 'pr-1');
    const admin = await adminCookie(h);
    const tenantId = await tenantOf(h, u.userId);
    const total = (await h.store.getOrder(tenantId, placed.order.orderId))!.totalMinor;

    const first = await refund(h, admin, placed.order.orderId, { reason: 'Goodwill', override: true, amountMinor: 300 });
    expect(first.statusCode).toBe(200);
    expect(h.stripe.refunds).toEqual([{ id: expect.any(String), amount: 300 }]);
    let o = (await h.store.getOrder(tenantId, placed.order.orderId))!;
    expect(o.paymentState).toBe('CAPTURED');
    expect(o.refundedMinor).toBe(300);

    const tooMuch = await refund(h, admin, placed.order.orderId, { reason: 'Too much', override: true, amountMinor: total });
    expect(tooMuch.statusCode).toBe(422);
    expect(h.stripe.refunds).toHaveLength(1);

    const rest = await refund(h, admin, placed.order.orderId, { reason: 'Rest', override: true });
    expect(rest.statusCode).toBe(200);
    expect(h.stripe.refunds[1]).toEqual({ id: expect.any(String), amount: total - 300 });
    o = (await h.store.getOrder(tenantId, placed.order.orderId))!;
    expect(o.paymentState).toBe('REFUNDED');
    expect(o.refundedMinor).toBe(total);

    const again = await refund(h, admin, placed.order.orderId, { reason: 'Again', override: true, amountMinor: 1 });
    expect(again.statusCode).toBe(409);
  });

  it('a failed partial refund restores the amount that can still be refunded', async () => {
    const h = await harness();
    const u = await signUp(h, 'partial-fail@zoiko.test');
    const placed = await buyDomain(h, u.cookie, 'partial-fail.com', 'pf-1');
    const admin = await adminCookie(h);
    const tenantId = await tenantOf(h, u.userId);
    h.stripe.refundPaymentIntent = async () => { throw new Error('stripe down'); };
    const failed = await refund(h, admin, placed.order.orderId, { reason: 'try', override: true, amountMinor: 200 });
    expect(failed.statusCode).toBe(500);
    const o = (await h.store.getOrder(tenantId, placed.order.orderId))!;
    expect(o.paymentState).toBe('CAPTURED');
    expect(o.refundedMinor ?? 0).toBe(0);
  });

  it('lists chargebacks that Stripe reports', async () => {
    const h = await harness();
    const u = await signUp(h, 'dispute@zoiko.test');
    const q = (await quote(h, u.cookie, { domainName: 'disputed.com' })).json().quote;
    const pi = await authorize(h, u.cookie, [q.quoteId]);
    await order(h, u.cookie, 'dp-1', { quoteId: q.quoteId, paymentIntentId: pi.paymentIntentId });
    const admin = await adminCookie(h);
    h.stripe.nextEvent = {
      id: 'evt_dp_1', type: 'charge.dispute.created', paymentIntentId: pi.paymentIntentId,
      dispute: { id: 'dp_1', amountMinor: 1500, currency: 'usd', reason: 'fraudulent', status: 'needs_response', evidenceDueBy: '2027-01-10T00:00:00.000Z' },
    };
    const hook = await h.app.inject({
      method: 'POST', url: '/v1/webhooks/stripe', headers: { 'stripe-signature': 'valid_sig', 'content-type': 'application/json' },
      payload: JSON.stringify({ id: 'evt_dp_1' }),
    });
    expect(hook.statusCode).toBe(200);
    const list = await h.app.inject({ method: 'GET', url: '/v1/admin/disputes', headers: { cookie: admin } });
    expect(list.statusCode).toBe(200);
    expect(list.json().disputes).toEqual([
      expect.objectContaining({ disputeId: 'dp_1', status: 'needs_response', domainName: 'disputed.com', amountMinor: 1500 }),
    ]);
    expect((await h.app.inject({ method: 'GET', url: '/v1/admin/disputes', headers: { cookie: u.cookie } })).statusCode).toBe(403);
  });

  it('keeps an account credit ledger that cannot go below zero', async () => {
    const h = await harness();
    const u = await signUp(h, 'credit@zoiko.test');
    const admin = await adminCookie(h);
    const url = `/v1/admin/customers/${u.userId}/credits`;
    const post = (payload: Record<string, unknown>, cookie = admin) => h.app.inject({ method: 'POST', url, headers: { cookie }, payload });

    expect((await post({ direction: 'add', amountMinor: 1000, currency: 'usd', reason: 'Service outage' }, u.cookie)).statusCode).toBe(403);
    expect((await post({ direction: 'add', amountMinor: 1000, currency: 'usd', reason: 'Service outage' })).statusCode).toBe(200);
    expect((await post({ direction: 'remove', amountMinor: 400, currency: 'USD', reason: 'Used on renewal' })).statusCode).toBe(200);
    const over = await post({ direction: 'remove', amountMinor: 700, currency: 'USD', reason: 'Too much taken' });
    expect(over.statusCode).toBe(422);

    const detail = (await h.app.inject({ method: 'GET', url: `/v1/admin/customers/${u.userId}`, headers: { cookie: admin } })).json();
    expect(detail.credits.balances).toEqual([{ currency: 'USD', balanceMinor: 600 }]);
    expect(detail.credits.entries).toHaveLength(2);

    // The customer sees their own balance and changes, but never the internal reason or the admin's email.
    const mine = await h.app.inject({ method: 'GET', url: '/v1/billing/credits', headers: { cookie: u.cookie } });
    expect(mine.statusCode).toBe(200);
    expect(mine.json().balances).toEqual([{ currency: 'USD', balanceMinor: 600 }]);
    expect(mine.json().entries).toHaveLength(2);
    expect(JSON.stringify(mine.json())).not.toMatch(/Service outage|Used on renewal|ops-admin/);
    const notes = await h.store.listNotifications(await tenantOf(h, u.userId));
    expect(notes.some((n) => n.title === 'Account credit added' && n.detail.includes('$10.00'))).toBe(true);
    expect((await h.app.inject({ method: 'GET', url: '/v1/billing/credits' })).statusCode).toBe(401);
  });

  it('only exempts a business customer from tax when a tax ID is on file, and ending the ID ends the exemption', async () => {
    const h = await harness();
    const u = await signUp(h, 'exempt@zoiko.test');
    const admin = await adminCookie(h);
    const exempt = (exemptFlag: boolean, cookie = admin) =>
      h.app.inject({ method: 'POST', url: `/v1/admin/customers/${u.userId}/tax-exempt`, headers: { cookie }, payload: { exempt: exemptFlag, reason: 'Resale certificate on file' } });
    const taxId = (value: string | null) =>
      h.app.inject({ method: 'POST', url: `/v1/admin/customers/${u.userId}/tax-id`, headers: { cookie: admin }, payload: { taxId: value, reason: 'Checked with the customer' } });

    expect((await exempt(true)).statusCode).toBe(409);
    expect((await exempt(true, u.cookie)).statusCode).toBe(403);
    expect((await taxId('12-3456789')).statusCode).toBe(200);
    expect((await exempt(true)).json()).toMatchObject({ taxExempt: true });
    const stored = (await h.store.findUserById(u.userId))!;
    expect(stored).toMatchObject({ taxId: '123456789', taxExempt: true, taxExemptReason: 'Resale certificate on file' });

    // The customer never sees the exemption details on their own profile.
    const me = (await h.app.inject({ method: 'GET', url: '/v1/auth/me', headers: { cookie: u.cookie } })).json();
    expect(JSON.stringify(me)).not.toContain('Resale certificate');

    expect((await taxId(null)).json()).toMatchObject({ taxId: null, taxExempt: false });
    expect((await h.store.findUserById(u.userId))!.taxExempt).toBe(false);
  });

  it('emails a copy of the invoice with the PDF attached', async () => {
    const sent: EmailSendPayload[] = [];
    const h = await harness();
    // Rebuild the app with an invoice service and an email service that share this harness's store.
    const invoiceService = new InvoiceService(h.store, { legalName: 'Zoiko Tech Inc.', address: null, taxIds: [] });
    const emails = new EmailService(h.store, {
      from: 'Zoiko <no-reply@zoiko.test>', replyTo: 'support@zoiko.test', appUrl: 'https://app.zoiko.test',
      transport: { send: async (p) => { sent.push(p); return { id: 'e1' }; } },
    });
    const h2 = { ...h, app: buildApp(h.domains, new AuthService(h.store, { exposeDevPreviewOtp: true }), {
      paymentService: new PaymentService(h.store, h.stripe, { publishableKey: 'pk_test', webhookSecret: 'whsec' }),
      pricingService: new PricingService(h.store), store: h.store, registrar: h.registrar, invoiceService, emailService: emails,
    }) };
    const u = await signUp(h2, 'invoice-copy@zoiko.test');
    const placed = await buyDomain(h2, u.cookie, 'invoice-copy.com', 'ic-1');
    const admin = await adminCookie(h2);
    const url = `/v1/admin/orders/${placed.order.orderId}/resend-invoice`;
    expect((await h2.app.inject({ method: 'POST', url, headers: { cookie: u.cookie }, payload: {} })).statusCode).toBe(403);
    const res = await h2.app.inject({ method: 'POST', url, headers: { cookie: admin }, payload: { kind: 'INVOICE' } });
    expect(res.statusCode).toBe(200);
    const mail = sent.find((m) => m.subject.includes('Invoice'));
    expect(mail?.to).toBe('invoice-copy@zoiko.test');
    expect(mail?.attachments?.[0]?.filename).toMatch(/\.pdf$/);
    expect(mail?.attachments?.[0]?.content.subarray(0, 4).toString()).toBe('%PDF');
  });
});

describe('held orders and the card authorization', () => {
  async function heldWithCard(h: H, email: string) {
    const u = await signUp(h, email);
    const quoteIds: string[] = [];
    for (const name of ['hold-a.com', 'hold-b.com', 'hold-c.com', 'hold-d.com']) {
      quoteIds.push((await quote(h, u.cookie, { domainName: name })).json().quote.quoteId);
    }
    const pi = await authorize(h, u.cookie, quoteIds);
    const res = await h.app.inject({
      method: 'POST', url: '/v1/orders/checkout', headers: { cookie: u.cookie, 'idempotency-key': `hold-card-${email}` },
      payload: { items: quoteIds.map((quoteId) => ({ quoteId, autoRenew: false })), acceptedTerms: true, paymentIntentId: pi.paymentIntentId },
    });
    expect(res.statusCode).toBe(200);
    const admin = await adminCookie(h);
    const review = (await h.store.listFraudReviews('PENDING'))[0]!;
    return { u, pi, admin, review };
  }

  it('does not charge or release the card while an order is held', async () => {
    const h = await harness();
    const { pi, review } = await heldWithCard(h, 'hold-wait@zoiko.test');
    expect(h.stripe.captured).toEqual([]);
    expect(h.stripe.canceled).toEqual([]);
    expect(review.paymentIntentId).toBe(pi.paymentIntentId);
    // A background settlement pass must leave a fresh hold alone.
    expect(await h.domains.settleStaleAuthorizations(Date.now())).toBe(0);
    expect(h.stripe.canceled).toEqual([]);
  });

  it('charges once for everything delivered when the hold is approved', async () => {
    const h = await harness();
    const { pi, admin, review } = await heldWithCard(h, 'hold-approve@zoiko.test');
    const res = await h.app.inject({ method: 'POST', url: `/v1/admin/fraud/reviews/${review.reviewId}/approve`, headers: { cookie: admin }, payload: { reason: 'Checked' } });
    expect(res.statusCode).toBe(200);
    expect(h.stripe.captured).toHaveLength(1);
    expect(h.stripe.captured[0]!.id).toBe(pi.paymentIntentId);
    expect(h.stripe.canceled).toEqual([]);
    for (const id of review.orderIds) {
      expect(await h.store.getOrder(review.tenantId, id)).toMatchObject({ paymentState: 'CAPTURED', fulfillmentState: 'CONFIRMED', fraudHold: false });
    }
  });

  it('releases the card hold, charging nothing, when the hold is rejected', async () => {
    const h = await harness();
    const { pi, admin, review } = await heldWithCard(h, 'hold-reject@zoiko.test');
    const res = await h.app.inject({ method: 'POST', url: `/v1/admin/fraud/reviews/${review.reviewId}/reject`, headers: { cookie: admin }, payload: { reason: 'Looks stolen' } });
    expect(res.statusCode).toBe(200);
    expect(h.stripe.captured).toEqual([]);
    expect(h.stripe.canceled).toEqual([pi.paymentIntentId]);
    for (const id of review.orderIds) {
      expect(await h.store.getOrder(review.tenantId, id)).toMatchObject({ paymentState: 'VOIDED', fulfillmentState: 'FAILED' });
    }
  });
});

describe('held checkout: expired authorization re-check', () => {
  it('does not register held domains when the live Stripe authorization has lapsed; voids them instead', async () => {
    const h = await harness();
    const u = await signUp(h, 'held-exp@zoiko.test');
    const tenantId = await tenantOf(h, u.userId);
    const q = await quote(h, u.cookie, { domainName: 'held-exp.com', operation: 'REGISTER', years: 1 });
    const quoteId = (q.json().quote as { quoteId: string }).quoteId;
    const total = (q.json().quote as { totalMinor: number }).totalMinor;
    const auth = await authorize(h, u.cookie, [quoteId]);

    // The order was placed on hold for review; its local state says AUTHORIZED.
    const { order } = await h.store.createOrder({
      tenantId, userId: u.userId, quoteId, idempotencyKey: 'held-exp-order',
      domainName: 'held-exp.com', years: 1, totalMinor: total, currency: 'USD', autoRenew: false,
      paymentState: 'AUTHORIZED', fulfillmentState: 'PENDING', consentVersion: 'v1',
      stripePaymentIntentId: auth.paymentIntentId,
    });
    await h.store.updateOrder(tenantId, order.orderId, { fraudHold: true });

    // Meanwhile the Stripe authorization lapsed (expired / canceled).
    h.stripe.intents.get(auth.paymentIntentId)!.status = 'canceled';

    await expect(
      h.domains.releaseHeldCheckout({ tenantId, userId: u.userId, paymentIntentId: auth.paymentIntentId, orderIds: [order.orderId] }),
    ).rejects.toMatchObject({ status: 409 });

    // Nothing was registered at the registrar, and the order is voided (never charged).
    expect((await h.store.listAllDomains()).length).toBe(0);
    expect((await h.store.getOrder(tenantId, order.orderId))!.paymentState).toBe('VOIDED');
    await h.app.close();
  });
});
