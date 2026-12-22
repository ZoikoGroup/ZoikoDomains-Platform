import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  allocateDiscountAcrossItems,
  calculateCouponDiscount,
  calculateStackedCouponsDiscount,
} from '../src/domain/coupons.js';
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
import { PricingService } from '../src/services/pricing-service.js';

class MockStripeGateway implements StripeGateway {
  captured: Array<{ id: string; amount?: number }> = [];
  intents = new Map<string, StripeIntentSnapshot>();
  private seq = 1;

  async createCustomer(): Promise<string> {
    return `cus_cpn_${this.seq++}`;
  }
  async createPaymentIntent(input: {
    amountMinor: number;
    currency: string;
    customerId: string;
    savePaymentMethod: boolean;
    metadata: Record<string, string>;
  }): Promise<{ id: string; clientSecret: string }> {
    const id = `pi_cpn_${this.seq++}`;
    this.intents.set(id, {
      id,
      status: 'requires_capture',
      amount: input.amountMinor,
      currency: input.currency.toLowerCase(),
      paymentMethodId: `pm_cpn_${this.seq}`,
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

describe('Coupon Code System (Admin + Checkout)', () => {
  it('allocates proportional discounts across multi-item checkouts without losing cents', () => {
    const discounts = allocateDiscountAcrossItems([1299, 1299], 500);
    expect(discounts).toEqual([250, 250]);
    const uneven = allocateDiscountAcrossItems([1000, 1000, 1000], 100);
    expect(uneven.reduce((s, n) => s + n, 0)).toBe(100);
  });

  it('caps percentage discounts at maxDiscountMinor when configured', () => {
    const capped = calculateCouponDiscount(
      {
        couponId: 'cpn-cap',
        code: 'CAP100',
        discountType: 'PERCENT',
        discountValue: 20,
        currency: null,
        minOrderMinor: 0,
        maxDiscountMinor: 10000, // $100 cap
        maxRedemptions: null,
        redemptionCount: 0,
        expiresAt: null,
        active: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      100000, // $1,000 order -> 20% = $200, capped at $100
      'USD',
    );
    expect(capped.discountMinor).toBe(10000);
    expect(capped.finalTotalMinor).toBe(90000);
  });

  it('stacks multiple coupons sequentially and rejects duplicate codes', () => {
    const now = new Date().toISOString();
    const c1 = {
      couponId: 'c1',
      code: 'PCT20',
      discountType: 'PERCENT' as const,
      discountValue: 20,
      currency: null,
      minOrderMinor: 0,
      maxDiscountMinor: null,
      maxRedemptions: null,
      redemptionCount: 0,
      expiresAt: null,
      active: true,
      createdAt: now,
      updatedAt: now,
    };
    const c2 = {
      couponId: 'c2',
      code: 'FIXED200',
      discountType: 'FIXED' as const,
      discountValue: 200,
      currency: 'USD',
      minOrderMinor: 0,
      maxDiscountMinor: null,
      maxRedemptions: null,
      redemptionCount: 0,
      expiresAt: null,
      active: true,
      createdAt: now,
      updatedAt: now,
    };
    // $10.00 -> 20% off ($2.00 -> $8.00) -> $2.00 fixed off ($6.00)
    const stacked = calculateStackedCouponsDiscount([c1, c2], 1000, 'USD');
    expect(stacked.codes).toEqual(['PCT20', 'FIXED200']);
    expect(stacked.discountMinor).toBe(400);
    expect(stacked.finalTotalMinor).toBe(600);
    expect(() => calculateStackedCouponsDiscount([c1, c1], 1000, 'USD')).toThrow(/already applied/i);
  });

  it('allows admin to create/toggle coupons and customers to apply them at single & batch checkout', async () => {
    const store = new MemoryStore();
    await store.ensureAccount({
      accountId: 'fake-a',
      providerId: 'fake',
      sponsorId: 'fake-sponsor-a',
      mode: 'SYNTHETIC',
      environment: 'TEST',
    });
    // Wholesale $5.00 with a 100% markup gives a $10.00 retail price, leaving room for a
    // 20% coupon above the margin floor ((500 + 170 + 30) / 0.971 = $7.21).
    const registrar = new FakeRegistrarAdapter({ priceMinor: 500 });
    await store.upsertPricingRule({ tld: '*', commissionBps: 10_000, minMarginMinor: 0, roundingMode: 'EXACT', active: true, updatedBy: 'test' });
    const stripe = new MockStripeGateway();
    const payments = new PaymentService(store, stripe);
    const domains = new DomainService(store, registrar, payments, new PricingService(store));
    const auth = new AuthService(store, { exposeDevPreviewOtp: true });
    const app = buildApp(domains, auth, { store, registrar, paymentService: payments });

    const admin = await createVerifiedUser(app, 'admin-cpn@zoikodomains.com', true);
    await store.updateUser(admin.userId, { role: 'admin', twoFactorEnabled: true, twoFactorMethod: 'authenticator', totpSecret: 'JBSWY3DPEHPK3PXP' });
    const customer = await createVerifiedUser(app, 'buyer-cpn@example.com', false);

    // Non-admin cannot create coupons
    const forbidden = await app.inject({
      method: 'POST',
      url: '/v1/admin/coupons',
      headers: { cookie: customer.cookie },
      payload: { code: 'HACK20', discountType: 'PERCENT', discountValue: 20 },
    });
    expect(forbidden.statusCode).toBe(403);

    // Admin creates SAVE20 (20% off, max 2 uses)
    const createRes = await app.inject({
      method: 'POST',
      url: '/v1/admin/coupons',
      headers: { cookie: admin.cookie },
      payload: {
        code: 'save20',
        discountType: 'PERCENT',
        discountValue: 20,
        maxRedemptions: 2,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdCoupon = createRes.json().coupon as { couponId: string; code: string };
    expect(createdCoupon.code).toBe('SAVE20');

    // Customer creates a quote ($10.00 = 1000 minor) and validates SAVE20
    const q1Res = await app.inject({
      method: 'POST',
      url: '/v1/quotes',
      headers: { cookie: customer.cookie },
      payload: { domainName: 'coupon-one.com', operation: 'REGISTER', years: 1 },
    });
    expect(q1Res.statusCode).toBe(201);
    const q1 = (q1Res.json() as { quote: { quoteId: string; totalMinor: number } }).quote;
    expect(q1.totalMinor).toBe(1000);

    const valRes = await app.inject({
      method: 'POST',
      url: '/v1/coupons/validate',
      headers: { cookie: customer.cookie },
      payload: { code: 'SAVE20', quoteIds: [q1.quoteId] },
    });
    expect(valRes.statusCode).toBe(200);
    expect(valRes.json().coupon).toMatchObject({
      valid: true,
      code: 'SAVE20',
      originalTotalMinor: 1000,
      discountMinor: 200,
      finalTotalMinor: 800,
    });

    // PaymentIntent is created for the discounted total (800)
    const piRes = await app.inject({
      method: 'POST',
      url: '/v1/payments/intent',
      headers: { cookie: customer.cookie },
      payload: { quoteIds: [q1.quoteId], couponCode: 'SAVE20' },
    });
    expect(piRes.statusCode).toBe(201);
    const pi = piRes.json() as { paymentIntentId: string; amountMinor: number };
    expect(pi.amountMinor).toBe(800);

    // Single order checkout with coupon
    const ordRes = await app.inject({
      method: 'POST',
      url: '/v1/orders',
      headers: { cookie: customer.cookie, 'idempotency-key': 'cpn-ord-1' },
      payload: {
        quoteId: q1.quoteId,
        acceptedTerms: true,
        autoRenew: false,
        paymentIntentId: pi.paymentIntentId,
        couponCode: 'SAVE20',
      },
    });
    expect(ordRes.statusCode).toBe(201);
    const order = ordRes.json().order as { totalMinor: number; couponCode: string; discountMinor: number };
    expect(order.totalMinor).toBe(800);
    expect(order.couponCode).toBe('SAVE20');
    expect(order.discountMinor).toBe(200);
    expect(stripe.captured[0]).toEqual({ id: pi.paymentIntentId, amount: 800 });

    // Batch checkout with 2 quotes
    const q2 = (
      (
        await app.inject({
          method: 'POST',
          url: '/v1/quotes',
          headers: { cookie: customer.cookie },
          payload: { domainName: 'coupon-two.com', operation: 'REGISTER', years: 1 },
        })
      ).json() as { quote: { quoteId: string } }
    ).quote;
    const q3 = (
      (
        await app.inject({
          method: 'POST',
          url: '/v1/quotes',
          headers: { cookie: customer.cookie },
          payload: { domainName: 'coupon-three.com', operation: 'REGISTER', years: 1 },
        })
      ).json() as { quote: { quoteId: string } }
    ).quote;

    const batchPi = (
      await app.inject({
        method: 'POST',
        url: '/v1/payments/intent',
        headers: { cookie: customer.cookie },
        payload: { quoteIds: [q2.quoteId, q3.quoteId], couponCode: 'SAVE20' },
      })
    ).json() as { paymentIntentId: string; amountMinor: number };
    expect(batchPi.amountMinor).toBe(1600);

    const batchRes = await app.inject({
      method: 'POST',
      url: '/v1/orders/checkout',
      headers: { cookie: customer.cookie, 'idempotency-key': 'cpn-batch-1' },
      payload: {
        items: [
          { quoteId: q2.quoteId, autoRenew: false },
          { quoteId: q3.quoteId, autoRenew: false },
        ],
        acceptedTerms: true,
        paymentIntentId: batchPi.paymentIntentId,
        couponCode: 'SAVE20',
      },
    });
    expect(batchRes.statusCode).toBe(201);
    const batchOrders = batchRes.json().orders as Array<{ totalMinor: number; discountMinor: number }>;
    expect(batchOrders.map((o) => o.totalMinor)).toEqual([800, 800]);
    expect(stripe.captured[1]).toEqual({ id: batchPi.paymentIntentId, amount: 1600 });

    // Redemption limit (2) is now exhausted
    const exhaustedCoupon = await store.getCouponByCode('SAVE20');
    expect(() => calculateCouponDiscount(exhaustedCoupon, 1000, 'USD')).toThrow(/redemption limit/i);

    // Admin can deactivate a coupon
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/v1/admin/coupons/${createdCoupon.couponId}`,
      headers: { cookie: admin.cookie },
      payload: { active: false },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().coupon.active).toBe(false);

    await app.close();
  });

  it('enforces the redemption cap under concurrent checkouts (no over-redemption race)', async () => {
    const store = new MemoryStore();
    await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
    const registrar = new FakeRegistrarAdapter({ priceMinor: 500 });
    await store.upsertPricingRule({ tld: '*', commissionBps: 10_000, minMarginMinor: 0, roundingMode: 'EXACT', active: true, updatedBy: 'test' });
    const stripe = new MockStripeGateway();
    const payments = new PaymentService(store, stripe);
    const domains = new DomainService(store, registrar, payments, new PricingService(store));
    const auth = new AuthService(store, { exposeDevPreviewOtp: true });
    const app = buildApp(domains, auth, { store, registrar, paymentService: payments });

    const admin = await createVerifiedUser(app, 'admin-race@zoikodomains.com', true);
    await store.updateUser(admin.userId, { role: 'admin', twoFactorEnabled: true, twoFactorMethod: 'authenticator', totpSecret: 'JBSWY3DPEHPK3PXP' });
    const customer = await createVerifiedUser(app, 'buyer-race@example.com', false);

    // A single-use coupon: only ONE checkout may ever redeem it.
    const createRes = await app.inject({
      method: 'POST',
      url: '/v1/admin/coupons',
      headers: { cookie: admin.cookie },
      payload: { code: 'once1', discountType: 'PERCENT', discountValue: 20, maxRedemptions: 1 },
    });
    expect(createRes.statusCode).toBe(201);

    // Three separate quotes + intents, each priced with the same single-use coupon.
    const N = 3;
    const checkouts = await Promise.all(
      Array.from({ length: N }, async (_, i) => {
        const quote = (
          (
            await app.inject({
              method: 'POST',
              url: '/v1/quotes',
              headers: { cookie: customer.cookie },
              payload: { domainName: `race-${i}.com`, operation: 'REGISTER', years: 1 },
            })
          ).json() as { quote: { quoteId: string } }
        ).quote;
        const pi = (
          await app.inject({
            method: 'POST',
            url: '/v1/payments/intent',
            headers: { cookie: customer.cookie },
            payload: { quoteIds: [quote.quoteId], couponCode: 'ONCE1' },
          })
        ).json() as { paymentIntentId: string };
        return { quoteId: quote.quoteId, paymentIntentId: pi.paymentIntentId, key: `race-ord-${i}` };
      }),
    );

    // Fire all three checkouts at once, all using the same single-use coupon.
    const results = await Promise.all(
      checkouts.map((c) =>
        app.inject({
          method: 'POST',
          url: '/v1/orders',
          headers: { cookie: customer.cookie, 'idempotency-key': c.key },
          payload: {
            quoteId: c.quoteId,
            acceptedTerms: true,
            autoRenew: false,
            paymentIntentId: c.paymentIntentId,
            couponCode: 'ONCE1',
          },
        }),
      ),
    );

    const statuses = results.map((r) => r.statusCode);
    const succeeded = statuses.filter((s) => s === 201).length;
    // Losers are refused either at the read-time cap (422 COUPON_EXHAUSTED) or, if they slip past it
    // into the race window, by the atomic claim (409 COUPON_UNAVAILABLE). Both prevent over-redemption.
    const refused = results.filter(
      (r) =>
        (r.statusCode === 409 && r.json().title === 'COUPON_UNAVAILABLE') ||
        (r.statusCode === 422 && r.json().title === 'COUPON_EXHAUSTED'),
    ).length;

    // Exactly one checkout may redeem the single-use coupon; the rest are refused, not silently discounted.
    expect(succeeded).toBe(1);
    expect(refused).toBe(N - 1);
    // The stored redemption count never exceeds the cap, no matter the interleaving.
    expect((await store.getCouponByCode('ONCE1'))!.redemptionCount).toBe(1);

    await app.close();
  });
});
