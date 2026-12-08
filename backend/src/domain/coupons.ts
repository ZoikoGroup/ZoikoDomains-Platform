import type { AppliedCouponLineDto, CouponDto, CouponValidationResultDto } from '@zoiko/shared';
import { ProblemError } from '../services/errors.js';

export function normalizeCouponCode(code: string): string {
  return code.trim().toUpperCase();
}

/** Deduplicates and normalizes a list of single/multiple coupon inputs. */
export function normalizeCouponList(code?: string, codes?: string[]): string[] {
  const raw = [...(codes ?? []), ...(code ? [code] : [])];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const norm = normalizeCouponCode(item);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

/**
 * Validates a single coupon against an order subtotal/currency and calculates the discount in minor units.
 */
export function calculateCouponDiscount(
  coupon: CouponDto | null,
  originalTotalMinor: number,
  currency: string,
  now: Date = new Date(),
): CouponValidationResultDto {
  return calculateStackedCouponsDiscount([coupon], originalTotalMinor, currency, now);
}

/**
 * Validates one or more coupons sequentially against the remaining order total,
 * capping the combined discount at `originalTotalMinor`.
 */
export function calculateStackedCouponsDiscount(
  coupons: Array<CouponDto | null>,
  originalTotalMinor: number,
  currency: string,
  now: Date = new Date(),
): CouponValidationResultDto {
  if (coupons.length === 0) {
    throw new ProblemError(400, 'COUPON_REQUIRED', 'Enter at least one coupon code');
  }
  const normalizedCurrency = currency.toUpperCase();
  const seenCodes = new Set<string>();
  const applied: AppliedCouponLineDto[] = [];
  let remainingTotalMinor = originalTotalMinor;

  for (const coupon of coupons) {
    if (!coupon) {
      throw new ProblemError(404, 'COUPON_NOT_FOUND', 'Coupon code not found');
    }
    if (seenCodes.has(coupon.code)) {
      throw new ProblemError(422, 'DUPLICATE_COUPON', `Coupon ${coupon.code} is already applied`);
    }
    seenCodes.add(coupon.code);

    if (!coupon.active) {
      throw new ProblemError(422, 'COUPON_INACTIVE', `Coupon ${coupon.code} is inactive`);
    }
    if (coupon.expiresAt && new Date(coupon.expiresAt).getTime() <= now.getTime()) {
      throw new ProblemError(422, 'COUPON_EXPIRED', `Coupon ${coupon.code} has expired`);
    }
    if (coupon.maxRedemptions !== null && coupon.redemptionCount >= coupon.maxRedemptions) {
      throw new ProblemError(422, 'COUPON_EXHAUSTED', `Coupon ${coupon.code} has reached its redemption limit`);
    }
    if (originalTotalMinor < coupon.minOrderMinor) {
      throw new ProblemError(
        422,
        'COUPON_MIN_ORDER_NOT_MET',
        `Minimum order amount for ${coupon.code} is ${(coupon.minOrderMinor / 100).toFixed(2)} ${normalizedCurrency}`,
      );
    }
    if (coupon.discountType === 'FIXED') {
      const couponCurrency = (coupon.currency ?? 'USD').toUpperCase();
      if (couponCurrency !== normalizedCurrency) {
        throw new ProblemError(
          422,
          'COUPON_CURRENCY_MISMATCH',
          `Coupon ${coupon.code} is only valid for ${couponCurrency} checkouts`,
        );
      }
    }

    const uncapped =
      coupon.discountType === 'PERCENT'
        ? Math.round((remainingTotalMinor * coupon.discountValue) / 100)
        : coupon.discountValue;

    const capped =
      coupon.discountType === 'PERCENT' && coupon.maxDiscountMinor !== null
        ? Math.min(uncapped, coupon.maxDiscountMinor)
        : uncapped;

    const itemDiscount = Math.max(0, Math.min(remainingTotalMinor, capped));
    remainingTotalMinor = Math.max(0, remainingTotalMinor - itemDiscount);

    applied.push({
      code: coupon.code,
      discountType: coupon.discountType,
      discountValue: coupon.discountValue,
      discountMinor: itemDiscount,
    });
  }

  const totalDiscountMinor = Math.max(0, originalTotalMinor - remainingTotalMinor);
  const first = coupons[0]!;

  return {
    valid: true,
    code: applied.map((a) => a.code).join(','),
    codes: applied.map((a) => a.code),
    applied,
    discountType: first.discountType,
    discountValue: first.discountValue,
    originalTotalMinor,
    discountMinor: totalDiscountMinor,
    finalTotalMinor: remainingTotalMinor,
    currency: normalizedCurrency,
  };
}

/**
 * Allocates a total discount across one or more line items proportionally so that the sum
 * of per-item discounts equals `totalDiscountMinor`.
 */
export function allocateDiscountAcrossItems(
  itemTotalsMinor: number[],
  totalDiscountMinor: number,
): number[] {
  if (itemTotalsMinor.length === 0 || totalDiscountMinor <= 0) {
    return itemTotalsMinor.map(() => 0);
  }
  const grandTotal = itemTotalsMinor.reduce((s, n) => s + n, 0);
  if (grandTotal <= 0) return itemTotalsMinor.map(() => 0);

  let remaining = Math.min(totalDiscountMinor, grandTotal);
  const discounts = itemTotalsMinor.map((amount, idx) => {
    if (idx === itemTotalsMinor.length - 1) {
      return Math.min(amount, remaining);
    }
    const share = Math.min(amount, Math.floor((amount * totalDiscountMinor) / grandTotal));
    remaining -= share;
    return share;
  });
  return discounts;
}
