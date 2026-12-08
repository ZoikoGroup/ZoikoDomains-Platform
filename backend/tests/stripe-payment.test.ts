import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainService } from '../src/services/domain-service.js';
import {
  PaymentService,
  type StripeGateway,
  type StripeIntentSnapshot,
  type StripeWebhookEvent,
} from '../src/services/payment-service.js';
import { MemoryStore } from '../src/store/memory.js';

class MockStripeGateway implements StripeGateway {
  customers: Array<{ id: string; email: string; name: string; tenantId: string }> = [];
  intents = new Map<string, StripeIntentSnapshot>();
  captured: Array<{ id: string; amount?: number }> = [];
  canceled: string[] = [];
  private seq = 1;
  private nextEvent: StripeWebhookEvent | null = null;

  async createCustomer(input: { email: string; name: string; tenantId: string }): Promise<string> {
    const id = `cus_test_${this.seq++}`;
    this.customers.push({ id, ...input });
    return id;
  }

  async createPaymentIntent(input: {
    amountMinor: number;
    currency: string;
    customerId: string;
    savePaymentMethod: boolean;
    metadata: Record<string, string>;
  }): Promise<{ id: string; clientSecret: string }> {
    const id = `pi_test_${this.seq++}`;
    this.intents.set(id, {
      id,
      status: 'requires_capture',
      amount: input.amountMinor,
      currency: input.currency.toLowerCase(),
      paymentMethodId: `pm_test_${this.seq}`,
      metadata: input.metadata,
    });
    return { id, clientSecret: `${id}_secret` };
  }

  async retrievePaymentIntent(id: string): Promise<StripeIntentSnapshot> {
    const pi = this.intents.get(id);
    if (!pi) throw new Error(`Unknown PaymentIntent ${id}`);
    return { ...pi };
  }

  async capturePaymentIntent(id: string, amountToCaptureMinor?: number): Promise<StripeIntentSnapshot> {
    const pi = this.intents.get(id);
    if (!pi) throw new Error(`Unknown PaymentIntent ${id}`);
    pi.status = 'succeeded';
    this.captured.push({ id, amount: amountToCaptureMinor });
    return { ...pi };
  }

  async cancelPaymentIntent(id: string): Promise<StripeIntentSnapshot> {
    const pi = this.intents.get(id);
    if (!pi) throw new Error(`Unknown PaymentIntent ${id}`);
    pi.status = 'canceled';
    this.canceled.push(id);
    return { ...pi };
  }

  setNextWebhookEvent(ev: StripeWebhookEvent | null) {
    this.nextEvent = ev;
  }

  refunds: Array<{ id: string; amount?: number }> = [];
  async refundPaymentIntent(id: string, amount?: number): Promise<void> {
    this.refunds.push({ id, amount });
  }
  constructWebhookEvent(_rawBody: Buffer, signature: string, _secret: string): StripeWebhookEvent {
    if (signature !== 'valid_sig' || !this.nextEvent) {
      throw new Error('Invalid signature');
    }
    return this.nextEvent;
  }
}

async function setupStripeTestApp(registrarOpts?: ConstructorParameters<typeof FakeRegistrarAdapter>[0]) {
  const store = new MemoryStore();
  await store.ensureAccount({
    accountId: 'fake-a',
    providerId: 'fake',
    sponsorId: 'fake-sponsor-a',
    mode: 'SYNTHETIC',
    environment: 'TEST',
  });
  const registrar = new FakeRegistrarAdapter(registrarOpts);
  const stripe = new MockStripeGateway();
  const paymentService = new PaymentService(store, stripe, {
    publishableKey: 'pk_test_123',
    webhookSecret: 'whsec_test_123',
  });
  const auth = new AuthService(store, { exposeDevPreviewOtp: true });
  const domains = new DomainService(store, registrar, paymentService);
  const app = buildApp(domains, auth, { paymentService });

  const signup = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'Vignesh', lastName: 'Zoiko', email: 'v@zoiko.test', password: 'StrongPassword1!' },
      profile: {
        accountType: 'business',
        companyName: 'Zoiko',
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
    payload: { email: 'v@zoiko.test', code: devPreviewCode },
  });
  const rawCookie = verify.headers['set-cookie'];
  const cookie = (Array.isArray(rawCookie) ? rawCookie[0]! : String(rawCookie)).split(';')[0]!;
  await app.inject({
    method: 'POST',
    url: '/v1/auth/signup/complete',
    headers: { cookie },
    payload: { twoFactorEnabled: false },
  });

  return { app, store, registrar, stripe, cookie };
}

describe('Stripe Authorize -> Register -> Capture/Void flow', () => {
  it('captures authorized payment after multi-domain registration succeeds', async () => {
    const { app, stripe, cookie } = await setupStripeTestApp();

    const q1 = (
      await app.inject({ method: 'POST', url: '/v1/quotes', headers: { cookie }, payload: { domainName: 'alpha.com', years: 1 } })
    ).json().quote;
    const q2 = (
      await app.inject({ method: 'POST', url: '/v1/quotes', headers: { cookie }, payload: { domainName: 'beta.com', years: 1 } })
    ).json().quote;

    const intentRes = await app.inject({
      method: 'POST',
      url: '/v1/payments/intent',
      headers: { cookie },
      payload: { quoteIds: [q1.quoteId, q2.quoteId], savePaymentMethod: true },
    });
    expect(intentRes.statusCode).toBe(201);
    const { paymentIntentId, amountMinor } = intentRes.json() as { paymentIntentId: string; amountMinor: number };
    expect(amountMinor).toBe(2598);

    const checkoutRes = await app.inject({
      method: 'POST',
      url: '/v1/orders/checkout',
      headers: { cookie, 'idempotency-key': 'chk-key-0001' },
      payload: {
        items: [
          { quoteId: q1.quoteId, autoRenew: true },
          { quoteId: q2.quoteId, autoRenew: false },
        ],
        acceptedTerms: true,
        paymentIntentId,
      },
    });
    expect(checkoutRes.statusCode).toBe(201);
    const { orders } = checkoutRes.json() as { orders: Array<{ paymentState: string; fulfillmentState: string }> };
    expect(orders).toHaveLength(2);
    expect(orders.every((o) => o.paymentState === 'CAPTURED' && o.fulfillmentState === 'CONFIRMED')).toBe(true);
    expect(stripe.captured).toEqual([{ id: paymentIntentId, amount: 2598 }]);
    expect(stripe.canceled).toHaveLength(0);
  });

  it('captures only confirmed domain amount when another domain in batch fails', async () => {
    const { app, stripe, registrar, cookie } = await setupStripeTestApp();

    const q1 = (
      await app.inject({ method: 'POST', url: '/v1/quotes', headers: { cookie }, payload: { domainName: 'first-ok.com', years: 1 } })
    ).json().quote;
    const q2 = (
      await app.inject({ method: 'POST', url: '/v1/quotes', headers: { cookie }, payload: { domainName: 'snapped-up.com', years: 1 } })
    ).json().quote;

    const { paymentIntentId } = (
      await app.inject({
        method: 'POST',
        url: '/v1/payments/intent',
        headers: { cookie },
        payload: { quoteIds: [q1.quoteId, q2.quoteId] },
      })
    ).json() as { paymentIntentId: string };

    // Simulate second domain getting taken right before checkout register()
    await registrar.register({ domainName: 'snapped-up.com', years: 1, expectedPrice: { amountMinor: 1299, currency: 'USD' } });

    const res = await app.inject({
      method: 'POST',
      url: '/v1/orders/checkout',
      headers: { cookie, 'idempotency-key': 'chk-key-0002' },
      payload: {
        items: [
          { quoteId: q1.quoteId, autoRenew: false },
          { quoteId: q2.quoteId, autoRenew: false },
        ],
        acceptedTerms: true,
        paymentIntentId,
      },
    });
    expect(res.statusCode).toBe(201);
    const { orders } = res.json() as { orders: Array<{ domainName: string; paymentState: string; fulfillmentState: string }> };
    expect(orders[0]).toMatchObject({ domainName: 'first-ok.com', paymentState: 'CAPTURED', fulfillmentState: 'CONFIRMED' });
    expect(orders[1]).toMatchObject({ domainName: 'snapped-up.com', paymentState: 'VOIDED', fulfillmentState: 'FAILED' });
    expect(stripe.captured).toEqual([{ id: paymentIntentId, amount: 1299 }]);
  });

  it('releases payment hold when registration times out and settles only on reconcile', async () => {
    const { app, stripe, cookie } = await setupStripeTestApp({ failAfterCommit: () => true });

    const q = (
      await app.inject({ method: 'POST', url: '/v1/quotes', headers: { cookie }, payload: { domainName: 'timeout-pay.com', years: 1 } })
    ).json().quote;
    const { paymentIntentId } = (
      await app.inject({
        method: 'POST',
        url: '/v1/payments/intent',
        headers: { cookie },
        payload: { quoteIds: [q.quoteId] },
      })
    ).json() as { paymentIntentId: string };

    const orderRes = await app.inject({
      method: 'POST',
      url: '/v1/orders',
      headers: { cookie, 'idempotency-key': 'ord-key-0003' },
      payload: { quoteId: q.quoteId, acceptedTerms: true, paymentIntentId },
    });
    expect(orderRes.statusCode).toBe(200);
    const { order, operation } = orderRes.json() as {
      order: { paymentState: string; fulfillmentState: string };
      operation: { id: string };
    };
    expect(order.paymentState).toBe('AUTHORIZED');
    expect(order.fulfillmentState).toBe('UNKNOWN');
    expect(stripe.captured).toHaveLength(0);
    expect(stripe.canceled).toHaveLength(0);

    const rec = await app.inject({
      method: 'POST',
      url: `/v1/operations/${operation.id}/reconcile`,
      headers: { cookie },
    });
    expect(rec.statusCode).toBe(200);
    expect(stripe.captured).toEqual([{ id: paymentIntentId, amount: 1299 }]);
  });

  it('verifies webhook signature and deduplicates webhook events', async () => {
    const { app, stripe } = await setupStripeTestApp();

    const bad = await app.inject({
      method: 'POST',
      url: '/v1/webhooks/stripe',
      headers: { 'stripe-signature': 'bad_sig', 'content-type': 'application/json' },
      payload: JSON.stringify({ id: 'evt_1' }),
    });
    expect(bad.statusCode).toBe(400);

    stripe.setNextWebhookEvent({ id: 'evt_1', type: 'payment_intent.succeeded', paymentIntentId: 'pi_none' });
    const ok1 = await app.inject({
      method: 'POST',
      url: '/v1/webhooks/stripe',
      headers: { 'stripe-signature': 'valid_sig', 'content-type': 'application/json' },
      payload: JSON.stringify({ id: 'evt_1' }),
    });
    expect(ok1.statusCode).toBe(200);
    expect(ok1.json()).toEqual({ received: true });

    const ok2 = await app.inject({
      method: 'POST',
      url: '/v1/webhooks/stripe',
      headers: { 'stripe-signature': 'valid_sig', 'content-type': 'application/json' },
      payload: JSON.stringify({ id: 'evt_1' }),
    });
    expect(ok2.statusCode).toBe(200);
    expect(ok2.json()).toEqual({ received: true, duplicate: true });
  });
});
