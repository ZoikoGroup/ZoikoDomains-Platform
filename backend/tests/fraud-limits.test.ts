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

  it('rejects a 4-domain batch checkout for a brand-new customer with 429 FRAUD_LIMIT_EXCEEDED', async () => {
    const store = new MemoryStore();
    await store.ensureAccount({
      accountId: 'fake-a',
      providerId: 'fake',
      sponsorId: 'fake-sponsor-a',
      mode: 'SYNTHETIC',
      environment: 'TEST',
    });
    const registrar = new FakeRegistrarAdapter({ priceMinor: 1000 });
    const domains = new DomainService(store, registrar);
    const auth = new AuthService(store, { exposeDevPreviewOtp: true });
    const app = buildApp(domains, auth, { store, registrar });

    const cookie = await createCustomer(app, 'new-fraud-test@example.com');
    const quoteIds: string[] = [];
    for (const name of ['f1.com', 'f2.com', 'f3.com', 'f4.com']) {
      const qRes = await app.inject({
        method: 'POST',
        url: '/v1/quotes',
        headers: { cookie },
        payload: { domainName: name, operation: 'REGISTER', years: 1 },
      });
      quoteIds.push((qRes.json().quote as { quoteId: string }).quoteId);
    }

    const res = await app.inject({
      method: 'POST',
      url: '/v1/orders/checkout',
      headers: { cookie, 'idempotency-key': 'fraud-batch-1' },
      payload: {
        items: quoteIds.map((quoteId) => ({ quoteId, autoRenew: false })),
        acceptedTerms: true,
      },
    });
    expect(res.statusCode).toBe(429);
    expect(res.json().title).toBe('FRAUD_LIMIT_EXCEEDED');

    await app.close();
  });
});
