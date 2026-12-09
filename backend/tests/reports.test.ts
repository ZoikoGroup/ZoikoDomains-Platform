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
  intents = new Map<string, StripeIntentSnapshot>();
  private seq = 1;
  async createCustomer(): Promise<string> {
    return `cus_rep_${this.seq++}`;
  }
  async createPaymentIntent(input: {
    amountMinor: number;
    currency: string;
    customerId: string;
    savePaymentMethod: boolean;
    metadata: Record<string, string>;
  }): Promise<{ id: string; clientSecret: string }> {
    const id = `pi_rep_${this.seq++}`;
    this.intents.set(id, {
      id,
      status: 'requires_capture',
      amount: input.amountMinor,
      currency: input.currency.toLowerCase(),
      paymentMethodId: `pm_rep_${this.seq}`,
      metadata: input.metadata,
    });
    return { id, clientSecret: `${id}_secret` };
  }
  async retrievePaymentIntent(id: string): Promise<StripeIntentSnapshot> {
    return { ...this.intents.get(id)! };
  }
  async capturePaymentIntent(id: string): Promise<StripeIntentSnapshot> {
    const pi = this.intents.get(id)!;
    pi.status = 'succeeded';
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

async function createUser(app: ReturnType<typeof buildApp>, email: string, enable2fa: boolean) {
  const signup = await app.inject({
    method: 'POST',
    url: '/v1/auth/signup',
    payload: {
      account: { firstName: 'T', lastName: 'U', email, password: 'StrongPassword1!' },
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
  const userId = (verify.json() as { user: { userId: string } }).user.userId;

  await app.inject({
    method: 'POST',
    url: '/v1/auth/signup/complete',
    headers: { cookie },
    payload: enable2fa ? { twoFactorEnabled: true, twoFactorMethod: 'authenticator' } : { twoFactorEnabled: false },
  });
  return { cookie, userId };
}

describe('Admin Reports (Revenue over time, Renewal rate, Top TLDs)', () => {
  it('computes revenue over time, renewal/auto-renew rate, and top TLDs and enforces admin RBAC', async () => {
    const store = new MemoryStore();
    await store.ensureAccount({
      accountId: 'fake-a',
      providerId: 'fake',
      sponsorId: 'fake-sponsor-a',
      mode: 'SYNTHETIC',
      environment: 'TEST',
    });
    const registrar = new FakeRegistrarAdapter({ priceMinor: 1000 });
    const stripe = new MockStripeGateway();
    const payments = new PaymentService(store, stripe);
    const domains = new DomainService(store, registrar, payments);
    const auth = new AuthService(store, { exposeDevPreviewOtp: true });
    const app = buildApp(domains, auth, { store, registrar, paymentService: payments });

    const admin = await createUser(app, 'rep-admin@zoikodomains.com', true);
    await store.updateUser(admin.userId, { role: 'admin', twoFactorEnabled: true, twoFactorMethod: 'authenticator', totpSecret: 'JBSWY3DPEHPK3PXP' });
    const customer = await createUser(app, 'rep-cust@example.com', false);

    // Non-admin blocked
    const forbidden = await app.inject({
      method: 'GET',
      url: '/v1/admin/reports?days=30',
      headers: { cookie: customer.cookie },
    });
    expect(forbidden.statusCode).toBe(403);

    // Create 2 captured orders (.com and .io)
    const q1Res = await app.inject({
      method: 'POST',
      url: '/v1/quotes',
      headers: { cookie: customer.cookie },
      payload: { domainName: 'report-one.com', operation: 'REGISTER', years: 1 },
    });
    expect(q1Res.statusCode, q1Res.body).toBe(201);
    const q1 = q1Res.json().quote as { quoteId: string };
    const pi1Res = await app.inject({
      method: 'POST',
      url: '/v1/payments/intent',
      headers: { cookie: customer.cookie },
      payload: { quoteIds: [q1.quoteId] },
    });
    expect(pi1Res.statusCode, pi1Res.body).toBe(201);
    const pi1 = pi1Res.json() as { paymentIntentId: string };
    const ord1Res = await app.inject({
      method: 'POST',
      url: '/v1/orders',
      headers: { cookie: customer.cookie, 'idempotency-key': 'rep-order-1' },
      payload: { quoteId: q1.quoteId, acceptedTerms: true, autoRenew: true, paymentIntentId: pi1.paymentIntentId },
    });
    expect(ord1Res.statusCode, ord1Res.body).toBe(201);

    const q2 = (
      await app.inject({
        method: 'POST',
        url: '/v1/quotes',
        headers: { cookie: customer.cookie },
        payload: { domainName: 'report-two.net', operation: 'REGISTER', years: 1 },
      })
    ).json().quote as { quoteId: string };
    const pi2 = (
      await app.inject({
        method: 'POST',
        url: '/v1/payments/intent',
        headers: { cookie: customer.cookie },
        payload: { quoteIds: [q2.quoteId] },
      })
    ).json() as { paymentIntentId: string };
    const ord2Res = await app.inject({
      method: 'POST',
      url: '/v1/orders',
      headers: { cookie: customer.cookie, 'idempotency-key': 'rep-order-2' },
      payload: { quoteId: q2.quoteId, acceptedTerms: true, autoRenew: false, paymentIntentId: pi2.paymentIntentId },
    });
    expect(ord2Res.statusCode).toBe(201);

    const repRes = await app.inject({
      method: 'GET',
      url: '/v1/admin/reports?days=30',
      headers: { cookie: admin.cookie },
    });
    expect(repRes.statusCode).toBe(200);
    const rep = repRes.json();

    expect(rep.summary.totalRevenueMinor).toBe(2000);
    expect(rep.summary.capturedOrdersCount).toBe(2);
    expect(rep.renewalStats.activeDomains).toBe(2);
    expect(rep.renewalStats.autoRenewEnabledCount).toBe(1);
    expect(rep.renewalStats.autoRenewRatePct).toBe(50);
    expect(rep.renewalStats.retainedRatePct).toBe(100);
    expect(rep.revenueOverTime).toHaveLength(1);
    expect(rep.revenueOverTime[0].revenueMinor).toBe(2000);
    expect(rep.topTlds.map((t: { tld: string }) => t.tld)).toEqual(['.com', '.net']);

    await app.close();
  });
});
