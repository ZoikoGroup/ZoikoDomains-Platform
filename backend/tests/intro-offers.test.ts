import { describe, expect, it } from 'vitest';
import { introRequiredYears, maxDiscountMinor, minimumChargeMinor } from '../src/domain/margin-guard.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { DomainService } from '../src/services/domain-service.js';
import { PricingService } from '../src/services/pricing-service.js';
import { MemoryStore } from '../src/store/memory.js';

const BASE = { firstYearMinor: 100, currency: 'USD', minYears: 1, newCustomersOnly: true, startsAt: null, endsAt: null, active: true };

async function setup(commissionBps: number) {
  const store = new MemoryStore();
  await store.ensureAccount({ accountId: 'fake-a', providerId: 'fake', sponsorId: 'fake-sponsor-a', mode: 'SYNTHETIC', environment: 'TEST' });
  await store.upsertPricingRule({ tld: '*', commissionBps, minMarginMinor: 0, roundingMode: 'EXACT', active: true, updatedBy: 'test' });
  const domains = new DomainService(store, new FakeRegistrarAdapter({ priceMinor: 1000 }), undefined, new PricingService(store));
  const quote = (name: string, years: number, tenantId = 't1') =>
    domains.createQuote({ tenantId, userId: 'u1', domainName: name, operation: 'REGISTER', years });
  return { store, quote };
}

describe('smart intro offers', () => {
  it('finds the shortest term that keeps the whole order above cost', () => {
    // $1 first year, $20 retail, $10 wholesale: 2 years = $21 < floor $24.41; 3 years = $41 >= $36.46.
    expect(introRequiredYears({ introFirstYearMinor: 100, retailUnitMinor: 2000, wholesaleUnitMinor: 1000, minYears: 1 })).toBe(3);
    // Admin may demand a longer commitment than the math needs.
    expect(introRequiredYears({ introFirstYearMinor: 100, retailUnitMinor: 2000, wholesaleUnitMinor: 1000, minYears: 5 })).toBe(5);
    // Thin margin: no term up to 10 years recovers a $1 first year, so the offer is off.
    expect(introRequiredYears({ introFirstYearMinor: 100, retailUnitMinor: 1300, wholesaleUnitMinor: 1000, minYears: 1 })).toBeNull();
  });

  it('applies the intro only for a long enough term and never below the floor', async () => {
    const { store, quote } = await setup(10_000); // retail $20.00
    await store.upsertIntroOffer('.com', BASE, 'admin');

    const short = await quote('intro-short.com', 1);
    expect(short.totalMinor).toBe(2000);
    expect(short.intro).toMatchObject({ applied: false, requiredYears: 3, firstYearMinor: 100 });

    const long = await quote('intro-long.com', 3);
    expect(long.intro).toMatchObject({ applied: true, requiredYears: 3, savingsMinor: 1900 });
    expect(long.totalMinor).toBe(100 + 2000 * 2);
    expect(long.renewalMinor).toBe(2000);
    expect(long.totalMinor).toBeGreaterThanOrEqual(minimumChargeMinor(1000 * 3, 3));
    // A coupon on top can only take what is left above the floor.
    expect(maxDiscountMinor([long])).toBe(long.totalMinor - minimumChargeMinor(3000, 3));
  });

  it('switches the offer off when no term can stay profitable', async () => {
    const { store, quote } = await setup(3000); // retail $13.00
    await store.upsertIntroOffer('.com', BASE, 'admin');
    const q = await quote('intro-thin.com', 10);
    expect(q.intro).toBeNull();
    expect(q.totalMinor).toBe(13_000);
  });

  it('respects the window, currency and once-per-account rules', async () => {
    const { store, quote } = await setup(10_000);
    await store.upsertIntroOffer('.com', { ...BASE, endsAt: new Date(Date.now() - 1000).toISOString() }, 'admin');
    expect((await quote('intro-expired.com', 3)).intro).toBeNull();
    await store.upsertIntroOffer('.com', { ...BASE, currency: 'EUR' }, 'admin');
    expect((await quote('intro-eur.com', 3)).intro).toBeNull();

    await store.upsertIntroOffer('.com', BASE, 'admin');
    const first = await quote('intro-once.com', 3);
    expect(first.intro?.applied).toBe(true);
    await store.consumeQuote('t1', first.quoteId);
    expect((await quote('intro-twice.com', 3)).intro).toBeNull();
    // Another workspace still qualifies.
    expect((await quote('intro-other.com', 3, 't2')).intro?.applied).toBe(true);
  });
});
