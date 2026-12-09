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
import { PricingService } from '../src/services/pricing-service.js';
import { MemoryStore } from '../src/store/memory.js';

class MockStripeGateway implements StripeGateway {
  captured: Array<{ id: string; amount?: number }> = [];
  intents = new Map<string, StripeIntentSnapshot>();
  private seq = 1;

  async createCustomer(): Promise<string> {
    return `cus_test_${this.seq++}`;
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
    this.captured.push({ id, amount: amountToCaptureMinor });
    pi.status = 'succeeded';
    return { ...pi };
  }

  async cancelPaymentIntent(id: string): Promise<StripeIntentSnapshot> {
    const pi = this.intents.get(id);
    if (!pi) throw new Error(`Unknown PaymentIntent ${id}`);
    pi.status = 'canceled';
    return { ...pi };
  }
  refunds: Array<{ id: string; amount?: number }> = [];
  async refundPaymentIntent(id: string, amount?: number): Promise<void> {
    this.refunds.push({ id, amount });
  }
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

async function setupAdminTestHarness(wholesaleMinor = 1000) {
  const store = new MemoryStore();
  await store.ensureAccount({
    accountId: 'fake-a',
    providerId: 'fake',
    sponsorId: 'fake-sponsor-a',
    mode: 'SYNTHETIC',
    environment: 'TEST',
  });
  let currentWholesale = wholesaleMinor;
  const registrar = new FakeRegistrarAdapter({ priceMinor: wholesaleMinor });
  const origCheck = registrar.checkAvailability.bind(registrar);
  registrar.checkAvailability = async (names: string[]) => {
    const res = await origCheck(names);
    return res.map((r) => ({
      ...r,
      purchasePrice: { amountMinor: currentWholesale, currency: 'USD' },
      renewalPrice: { amountMinor: currentWholesale, currency: 'USD' },
    }));
  };
  const origRegister = registrar.register.bind(registrar);
  registrar.register = async (req) => {
    if (req.expectedPrice.amountMinor !== currentWholesale) {
      throw new Error(`Expected wholesale ${currentWholesale}, got ${req.expectedPrice.amountMinor}`);
    }
    // Temporarily align FakeRegistrarAdapter's internal price check by passing a clone or calling register directly
    const temp = new FakeRegistrarAdapter({ priceMinor: currentWholesale });
    return temp.register(req);
  };

  const stripe = new MockStripeGateway();
  const paymentService = new PaymentService(store, stripe, {
    publishableKey: 'pk_test_123',
    webhookSecret: 'whsec_test_123',
  });
  const authService = new AuthService(store, { exposeDevPreviewOtp: true });
  const pricingService = new PricingService(store);
  const domainService = new DomainService(store, registrar, paymentService, pricingService);
  const app = buildApp(domainService, authService, {
    paymentService,
    pricingService,
    store,
    registrar,
  });

  return {
    app,
    store,
    registrar,
    stripe,
    setWholesale(nextMinor: number) {
      currentWholesale = nextMinor;
    },
  };
}

describe('Admin RBAC, Security & Dynamic Commission Pricing', () => {
  it('blocks non-admin and 2FA-disabled admins from /v1/admin/* and rejects SQLi/non-UUID params', async () => {
    const { app, store } = await setupAdminTestHarness();
    const customer = await createVerifiedUser(app, 'customer@zoiko.test', true);
    const adminNo2fa = await createVerifiedUser(app, 'admin-no2fa@zoiko.test', false);
    await store.updateUser(adminNo2fa.userId, { role: 'admin' });
    const admin2fa = await createVerifiedUser(app, 'admin@zoiko.test', true);
    await store.updateUser(admin2fa.userId, { role: 'admin', totpSecret: 'JBSWY3DPEHPK3PXPJBSWY3DP' });

    // Customer cannot access admin endpoints even with spoofed headers
    const custRes = await app.inject({
      method: 'GET',
      url: '/v1/admin/overview',
      headers: { cookie: customer.cookie, 'x-admin': 'true', 'x-role': 'admin' },
    });
    expect(custRes.statusCode).toBe(403);
    expect(custRes.json().title).toBe('ADMIN_REQUIRED');

    const custPatch = await app.inject({
      method: 'PATCH',
      url: '/v1/admin/pricing/.com',
      headers: { cookie: customer.cookie },
      payload: { commissionBps: 500, minMarginMinor: 0, roundingMode: 'EXACT', active: true },
    });
    expect(custPatch.statusCode).toBe(403);

    // Admin without 2FA is blocked
    const no2faRes = await app.inject({
      method: 'GET',
      url: '/v1/admin/pricing',
      headers: { cookie: adminNo2fa.cookie },
    });
    expect(no2faRes.statusCode).toBe(403);
    expect(no2faRes.json().title).toBe('ADMIN_2FA_REQUIRED');

    // SQLi / invalid TLD rejected by strict Zod regex
    const sqliRes = await app.inject({
      method: 'PATCH',
      url: `/v1/admin/pricing/${encodeURIComponent("com'; DROP TABLE users;--")}`,
      headers: { cookie: admin2fa.cookie },
      payload: { commissionBps: 2000, minMarginMinor: 0, roundingMode: 'EXACT', active: true },
    });
    expect(sqliRes.statusCode).toBe(422);

    // Non-UUID operation id rejected
    const badUuidRes = await app.inject({
      method: 'POST',
      url: '/v1/admin/operations/not-a-uuid/reconcile',
      headers: { cookie: admin2fa.cookie },
    });
    expect(badUuidRes.statusCode).toBe(422);

    // Admin login endpoint rejects normal customer accounts without setting a session cookie
    const custAdminLogin = await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login',
      payload: { email: 'customer@zoiko.test', password: 'StrongPassword1!' },
    });
    expect(custAdminLogin.statusCode).toBe(403);
    expect(custAdminLogin.json().title).toBe('ADMIN_REQUIRED');
    expect(custAdminLogin.headers['set-cookie']).toBeUndefined();

    // Customer login endpoint rejects admin accounts
    const adminCustLogin = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email: 'admin@zoiko.test', password: 'StrongPassword1!' },
    });
    expect(adminCustLogin.statusCode).toBe(403);
    expect(adminCustLogin.json().title).toBe('USE_ADMIN_SIGNIN');
    expect(adminCustLogin.headers['set-cookie']).toBeUndefined();

    // Admin with a paired authenticator: the password alone only yields a TOTP challenge, no session
    const okAdminLogin = await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login',
      payload: { email: 'admin@zoiko.test', password: 'StrongPassword1!' },
    });
    expect(okAdminLogin.statusCode).toBe(200);
    expect(okAdminLogin.json().requiresTwoFactor).toBe(true);
    expect(okAdminLogin.headers['set-cookie']).toBeUndefined();

    // An admin with only the 2FA flag (no authenticator) cannot use admin APIs
    const flagOnly = await createVerifiedUser(app, 'admin-flagonly@zoiko.test', true);
    await store.updateUser(flagOnly.userId, { role: 'admin' });
    const flagOnlyRes = await app.inject({ method: 'GET', url: '/v1/admin/overview', headers: { cookie: flagOnly.cookie } });
    expect(flagOnlyRes.statusCode).toBe(403);
    expect(flagOnlyRes.json().title).toBe('ADMIN_2FA_REQUIRED');
  });

  it('recalculates retail automatically when wholesale changes ($10 -> $11 at 30%) and splits Stripe retail vs registrar wholesale', async () => {
    const { app, store, registrar, stripe, setWholesale } = await setupAdminTestHarness(1000);
    const admin = await createVerifiedUser(app, 'admin@zoiko.test', true);
    await store.updateUser(admin.userId, { role: 'admin', totpSecret: 'JBSWY3DPEHPK3PXPJBSWY3DP' });
    const customer = await createVerifiedUser(app, 'buyer@zoiko.test', false);

    // Default 30% on $10.00 -> $13.00 (1300)
    const avail10 = await app.inject({
      method: 'GET',
      url: '/v1/domains/availability?names=dynamicprice.com',
    });
    expect(avail10.statusCode).toBe(200);
    expect(avail10.json().results[0].purchasePrice.amountMinor).toBe(1300);

    // Wholesale rises to $11.00 -> $14.30 (1430) automatically
    setWholesale(1100);
    const quoteRes = await app.inject({
      method: 'POST',
      url: '/v1/quotes',
      headers: { cookie: customer.cookie },
      payload: { domainName: 'dynamicprice.com', operation: 'REGISTER', years: 1 },
    });
    expect(quoteRes.statusCode).toBe(201);
    const quote = quoteRes.json().quote as {
      quoteId: string;
      totalMinor: number;
      wholesaleUnitMinor: number;
      commissionBps: number;
    };
    expect(quote.totalMinor).toBe(1430);
    expect(quote.wholesaleUnitMinor).toBe(1100);
    expect(quote.commissionBps).toBe(3000);

    // Capture what expectedPrice is passed to registrar.register
    let registrarExpectedMinor = 0;
    const origRegister = registrar.register.bind(registrar);
    registrar.register = async (req) => {
      registrarExpectedMinor = req.expectedPrice.amountMinor;
      return origRegister(req);
    };

    const intentRes = await app.inject({
      method: 'POST',
      url: '/v1/payments/intent',
      headers: { cookie: customer.cookie },
      payload: { quoteIds: [quote.quoteId], savePaymentMethod: true },
    });
    expect(intentRes.statusCode).toBe(201);
    const { paymentIntentId, amountMinor } = intentRes.json() as {
      paymentIntentId: string;
      amountMinor: number;
    };
    expect(amountMinor).toBe(1430);

    const orderRes = await app.inject({
      method: 'POST',
      url: '/v1/orders',
      headers: { cookie: customer.cookie, 'idempotency-key': 'idem-dynamic-001' },
      payload: {
        quoteId: quote.quoteId,
        acceptedTerms: true,
        autoRenew: true,
        paymentIntentId,
      },
    });
    expect(orderRes.statusCode).toBe(201);
    const order = orderRes.json().order as {
      totalMinor: number;
      wholesaleTotalMinor: number;
      commissionBps: number;
      paymentState: string;
    };
    expect(order.totalMinor).toBe(1430);
    expect(order.wholesaleTotalMinor).toBe(1100);
    expect(order.commissionBps).toBe(3000);
    expect(order.paymentState).toBe('CAPTURED');
    expect(stripe.captured[0]?.amount).toBe(1430);
    expect(registrarExpectedMinor).toBe(1100);

    // Admin updates .com commission to 15% (1500 bps) -> $11.00 * 1.15 = $12.65 (1265)
    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/v1/admin/pricing/.com',
      headers: { cookie: admin.cookie },
      payload: { commissionBps: 1500, minMarginMinor: 0, roundingMode: 'EXACT', active: true },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().rule.commissionBps).toBe(1500);

    const avail15 = await app.inject({
      method: 'GET',
      url: '/v1/domains/availability?names=anothername.com',
    });
    expect(avail15.json().results[0].purchasePrice.amountMinor).toBe(1265);

    // Audit log recorded the pricing rule update
    const logsRes = await app.inject({
      method: 'GET',
      url: '/v1/admin/audit-logs',
      headers: { cookie: admin.cookie },
    });
    expect(logsRes.statusCode).toBe(200);
    expect(logsRes.json().logs[0].action).toBe('PRICING_RULE_UPDATED');
    expect(logsRes.json().logs[0].target).toBe('.com');
  });
});
