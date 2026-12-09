import { describe, expect, it } from 'vitest';
import { allocateDiscountByHeadroom, calculateStackedCouponsDiscount } from '../src/domain/coupons.js';
import { maxDiscountMinor, minimumChargeMinor, quoteFloorMinor } from '../src/domain/margin-guard.js';

const q = (totalMinor: number, wholesaleUnitMinor: number | null, years = 1) =>
  ({ totalMinor, wholesaleUnitMinor, years, operation: 'REGISTER', addons: [] }) as never;

describe('margin guard', () => {
  it('computes the floor from cost, reserve and card fees', () => {
    expect(minimumChargeMinor(500, 1)).toBe(721);
    expect(quoteFloorMinor(q(1000, 500))).toBe(721);
  });
  it('allows no discount when cost is unknown', () => {
    expect(maxDiscountMinor([q(1000, null)])).toBe(0);
  });
  it('caps a coupon at the floor and flags it', () => {
    const coupon = { code: 'BIG', discountType: 'PERCENT', discountValue: 90, active: true, minOrderMinor: 0, maxDiscountMinor: null, currency: null, startsAt: null, expiresAt: null, maxUses: null, usedCount: 0 } as never;
    const r = calculateStackedCouponsDiscount([coupon], 1000, 'USD', new Date(), maxDiscountMinor([q(1000, 500)]));
    expect(r.discountMinor).toBe(279);
    expect(r.finalTotalMinor).toBe(721);
    expect(r.limitedByPriceFloor).toBe(true);
  });
  it('splits batch discounts by headroom and never exceeds it', () => {
    const shares = allocateDiscountByHeadroom([300, 100], 200);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(200);
    expect(shares[1]).toBeLessThanOrEqual(100);
  });
});
