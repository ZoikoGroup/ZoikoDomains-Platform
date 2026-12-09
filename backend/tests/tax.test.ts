import { describe, expect, it } from 'vitest';
import { normalizeTaxId, validateTaxId } from '@zoiko/shared';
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
import { PricingService } from '../src/services/pricing-service.js';
import { splitTaxByAmount, taxForPartialMinor, TaxService, type TaxGateway } from '../src/services/tax-service.js';
import { MemoryStore } from '../src/store/memory.js';

class MockStripeGateway implements StripeGateway {
  captured: Array<{ id: string; amount?: number }> = [];
  intents = new Map<string, StripeIntentSnapshot>();
  private seq = 1;

  async createCustomer(): Promise<string> {
    return `cus_tax_${this.seq++}`;
  }
  async createPaymentIntent(input: {
    amountMinor: number;
    currency: string;
    customerId: string;
    savePaymentMethod: boolean;
    metadata: Record<string, string>;
  }): Promise<{ id: string; clientSecret: string }> {
    const id = `pi_tax_${this.seq++}`;
    this.intents.set(id, {
      id,
      status: 'requires_capture',
      amount: input.amountMinor,
      currency: input.currency.toLowerCase(),
      paymentMethodId: `pm_tax_${this.seq}`,
      metadata: input.metadata,
    });
    return { id, clientSecret: `${id}_secret` };
  }
  async retrievePaymentIntent(id: string): Promise<StripeIntentSnapshot> {
    return { ...this.intents.get(id)! };
  }
  async capturePaymentIntent(id: string, amount?: number): Promise<StripeIntentSnapshot> {
    const pi = this.intents.get(id)!;
    pi.status = 'succeeded';
    this.captured.push({ id, amount });
    return { ...pi };
  }
  async cancelPaymentIntent(id: string): Promise<StripeIntentSnapshot> {
    const pi = this.intents.get(id)!;
    pi.status = 'canceled';
    return { ...pi };
  }
  async refundPaymentIntent(): Promise<void> {}
  constructWebhookEvent(): StripeWebhookEvent {
    throw new Error('Not used');
  }
}

async function createVerifiedUser(
  app: ReturnType<typeof buildApp>,
  email: string,
  enable2fa: boolean,
): Promise<{ cookie: string; userId: string }> {
  const signup = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'Test', lastName: 'User', email, password: 'StrongPassword1!' },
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
    payload: { email, code: devPreviewCode },
  });
  const setCookie = verify.headers['set-cookie'];
  const cookieHeader = Array.isArray(setCookie) ? setCookie[0]! : String(setCookie);
  const cookie = cookieHeader.split(';')[0]!;
  const userId = (verify.json() as { user: { userId: string } }).user.userId;

  await app.inject({
    method: 'POST',
    url: '/v1/auth/signup/complete',
    headers: { cookie },
    payload: enable2fa
      ? { twoFactorEnabled: true, twoFactorMethod: 'authenticator' }
      : { twoFactorEnabled: false },
  });
  return { cookie, userId };
}

/** Stand-in for Stripe Tax: 20% VAT, or reverse charge when a VAT number is given. */
class FakeTaxGateway implements TaxGateway {
  calls: Array<{ country: string | null; taxId: string | null | undefined; lines: number[] }> = [];
  recorded: Array<{ calc: string; ref: string }> = [];
  reversed: Array<{ tx: string; gross: number; ref: string }> = [];
  async calculate(input: Parameters<TaxGateway['calculate']>[0]) {
    this.calls.push({ country: input.customer.country, taxId: input.customer.taxId, lines: input.lines.map((l) => l.amountMinor) });
    const reverse = Boolean(input.customer.taxId);
    const perLine = Object.fromEntries(input.lines.map((l) => [l.reference, reverse ? 0 : Math.round(l.amountMinor * 0.2)]));
    const taxMinor = Object.values(perLine).reduce((a, b) => a + b, 0);
    const base = input.lines.reduce((a, l) => a + l.amountMinor, 0);
    return {
      calculationId: `taxcalc_${this.calls.length}`,
      taxMinor,
      perLine,
      reverseCharge: reverse,
      lines: [
        {
          displayName: 'VAT',
          percentage: reverse ? '0' : '20',
          country: 'GB',
          state: null,
          amountMinor: taxMinor,
          taxableAmountMinor: base,
          taxabilityReason: reverse ? 'reverse_charge' : 'standard_rated',
        },
      ],
    };
  }
  async recordTransaction(calc: string, ref: string) {
    this.recorded.push({ calc, ref });
    return `tax_tx_${this.recorded.length}`;
  }
  async reverseTransaction(tx: string, gross: number, ref: string) {
    this.reversed.push({ tx, gross, ref });
  }
}

async function setup() {
  const store = new MemoryStore();
  await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  // $5 wholesale, 100% markup: $10 retail.
  await store.upsertPricingRule({ tld: '*', commissionBps: 10_000, minMarginMinor: 0, roundingMode: 'EXACT', active: true, updatedBy: 'test' });
  const stripe = new MockStripeGateway();
  const taxGateway = new FakeTaxGateway();
  const payments = new PaymentService(store, stripe, { taxService: new TaxService(taxGateway) });
  const domains = new DomainService(store, new FakeRegistrarAdapter({ priceMinor: 500 }), payments, new PricingService(store));
  const auth = new AuthService(store, { exposeDevPreviewOtp: true });
  const app = buildApp(domains, auth, { store, paymentService: payments });
  const quote = async (cookie: string, domainName: string) =>
    (
      await app.inject({ method: 'POST', url: '/v1/quotes', headers: { cookie }, payload: { domainName, operation: 'REGISTER', years: 1 } })
    ).json().quote as { quoteId: string; totalMinor: number };
  const intent = async (cookie: string, quoteIds: string[]) =>
    (await app.inject({ method: 'POST', url: '/v1/payments/intent', headers: { cookie }, payload: { quoteIds } })).json() as {
      paymentIntentId: string;
      amountMinor: number;
      taxMinor: number;
      subtotalMinor: number;
      tax: { reverseCharge: boolean; customerTaxId: string | null };
    };
  return { store, stripe, taxGateway, payments, app, quote, intent };
}

describe('tax IDs', () => {
  it('validates VAT/GST numbers by country', () => {
    expect(validateTaxId('GB 123 4567 89', 'GB')).toBeNull();
    expect(validateTaxId('27AAPFU0939F1ZV', 'IN')).toBeNull();
    expect(validateTaxId('DE123456789', 'DE')).toBeNull();
    expect(validateTaxId('EL123456789', 'GR')).toBeNull();
    expect(validateTaxId('12345', 'IN')).toMatch(/GSTIN/);
    expect(validateTaxId('FR123456789', 'DE')).toMatch(/VAT number/);
    expect(normalizeTaxId('gb-123.456 789')).toBe('GB123456789');
  });

  it('splits and scales tax without losing cents', () => {
    const split = splitTaxByAmount(
      [
        { reference: 'a', amountMinor: 1000 },
        { reference: 'b', amountMinor: 1000 },
        { reference: 'c', amountMinor: 1000 },
      ],
      100,
    );
    expect(Object.values(split).reduce((a, b) => a + b, 0)).toBe(100);
    expect(taxForPartialMinor(1000, 200, 1000)).toBe(200);
    expect(taxForPartialMinor(1000, 200, 500)).toBe(100);
    expect(taxForPartialMinor(1000, 200, 0)).toBe(0);
  });
});

describe('checkout tax (Stripe Tax)', () => {
  it('adds tax on top of the price, records it on the order, captures and reports it', async () => {
    const { stripe, taxGateway, payments, app, quote, intent } = await setup();
    const user = await createVerifiedUser(app, 'tax-buyer@example.com', false);
    const q = await quote(user.cookie, 'tax-one.com');
    expect(q.totalMinor).toBe(1000);

    const preview = await app.inject({
      method: 'POST',
      url: '/v1/payments/tax-preview',
      headers: { cookie: user.cookie },
      payload: { quoteIds: [q.quoteId] },
    });
    expect(preview.json().tax).toMatchObject({ mode: 'stripe', subtotalMinor: 1000, taxMinor: 200, totalMinor: 1200 });

    const pi = await intent(user.cookie, [q.quoteId]);
    expect(pi).toMatchObject({ amountMinor: 1200, taxMinor: 200, subtotalMinor: 1000 });
    // The billing address from the profile is what Stripe Tax sees.
    expect(taxGateway.calls.at(-1)).toMatchObject({ country: 'US', lines: [1000] });

    const ord = await app.inject({
      method: 'POST',
      url: '/v1/orders',
      headers: { cookie: user.cookie, 'idempotency-key': 'tax-ord-1' },
      payload: { quoteId: q.quoteId, acceptedTerms: true, autoRenew: false, paymentIntentId: pi.paymentIntentId },
    });
    expect(ord.statusCode).toBe(201);
    const order = ord.json().order as { orderId: string; totalMinor: number; taxMinor: number; tax: { lines: unknown[] } };
    expect(order.totalMinor).toBe(1000);
    expect(order.taxMinor).toBe(200);
    expect(order.tax.lines).toHaveLength(1);
    expect(stripe.captured.at(-1)).toEqual({ id: pi.paymentIntentId, amount: 1200 });
    expect(taxGateway.recorded).toEqual([{ calc: 'taxcalc_2', ref: pi.paymentIntentId }]);

    // A refund returns the tax too and reverses the tax record.
    await payments.refundIntent(pi.paymentIntentId, order.totalMinor + order.taxMinor, `refund:${order.orderId}`);
    expect(taxGateway.reversed).toEqual([{ tx: 'tax_tx_1', gross: 1200, ref: `refund:${order.orderId}` }]);
  });

  it('taxes a multi-domain checkout per item and captures once', async () => {
    const { stripe, app, quote, intent } = await setup();
    const user = await createVerifiedUser(app, 'tax-batch@example.com', false);
    const a = await quote(user.cookie, 'tax-batch-a.com');
    const b = await quote(user.cookie, 'tax-batch-b.com');
    const pi = await intent(user.cookie, [a.quoteId, b.quoteId]);
    expect(pi.amountMinor).toBe(2400);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/orders/checkout',
      headers: { cookie: user.cookie, 'idempotency-key': 'tax-batch-1' },
      payload: {
        items: [
          { quoteId: a.quoteId, autoRenew: false },
          { quoteId: b.quoteId, autoRenew: false },
        ],
        acceptedTerms: true,
        paymentIntentId: pi.paymentIntentId,
      },
    });
    expect(res.statusCode).toBe(201);
    expect((res.json().orders as Array<{ taxMinor: number }>).map((o) => o.taxMinor)).toEqual([200, 200]);
    expect(stripe.captured.at(-1)).toEqual({ id: pi.paymentIntentId, amount: 2400 });
  });

  it('sends a business VAT number so Stripe can apply reverse charge', async () => {
    const { store, taxGateway, app, quote, intent } = await setup();
    const user = await createVerifiedUser(app, 'tax-biz@example.com', false);
    await store.updateUser(user.userId, { country: 'DE', taxId: 'DE123456789', accountType: 'business' });
    const q = await quote(user.cookie, 'tax-biz.com');
    const pi = await intent(user.cookie, [q.quoteId]);
    expect(taxGateway.calls.at(-1)).toMatchObject({ country: 'DE', taxId: 'DE123456789' });
    expect(pi.amountMinor).toBe(1000);
    expect(pi.tax).toMatchObject({ reverseCharge: true, customerTaxId: 'DE123456789' });
  });

  it('refuses an authorization that does not cover the tax', async () => {
    const { stripe, app, quote, intent } = await setup();
    const user = await createVerifiedUser(app, 'tax-short@example.com', false);
    const q = await quote(user.cookie, 'tax-short.com');
    const pi = await intent(user.cookie, [q.quoteId]);
    stripe.intents.get(pi.paymentIntentId)!.amount = 1000; // tax missing
    const ord = await app.inject({
      method: 'POST',
      url: '/v1/orders',
      headers: { cookie: user.cookie, 'idempotency-key': 'tax-ord-short' },
      payload: { quoteId: q.quoteId, acceptedTerms: true, autoRenew: false, paymentIntentId: pi.paymentIntentId },
    });
    expect(ord.statusCode).toBe(409);
    expect(ord.json().title).toBe('PAYMENT_AMOUNT_MISMATCH');
  });
});
