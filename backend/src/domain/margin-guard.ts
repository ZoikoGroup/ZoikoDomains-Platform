import type { QuoteDto } from '@zoiko/shared';

/**
 * Margin guard (Global TLD Price Book V2.0): an order may never be charged less than its
 * cost plus the operating reserve and the card fee.
 *
 *   charge - (2.9% x charge + $0.30) - $1.70 x years >= cost
 *   => charge >= (cost + $1.70 x years + $0.30) / 0.971
 *
 * Every discount (coupons, intro offers) is checked against this floor.
 */
export const RESERVE_PER_YEAR_MINOR = 170;
const CARD_FIXED_FEE_MINOR = 30;
const CARD_RATE_COMPLEMENT_PER_MILLE = 971; // 1 - 2.9%

export function minimumChargeMinor(costMinor: number, years: number): number {
  const needed = costMinor + RESERVE_PER_YEAR_MINOR * Math.max(1, years) + CARD_FIXED_FEE_MINOR;
  return Math.ceil((needed * 1000) / CARD_RATE_COMPLEMENT_PER_MILLE);
}

/** Supplier cost of everything in the quote: domain years plus add-ons. Null when unknown. */
export function quoteCostMinor(quote: Pick<QuoteDto, 'wholesaleUnitMinor' | 'years' | 'addons' | 'operation'>): number | null {
  if (quote.wholesaleUnitMinor === null || quote.wholesaleUnitMinor === undefined) return null;
  const domainYears = quote.operation === 'ADDON' ? 0 : quote.years;
  const addons = (quote.addons ?? []).reduce((s, a) => s + a.wholesaleMinor, 0);
  return quote.wholesaleUnitMinor * domainYears + addons;
}

/**
 * Lowest total this quote may be charged after discounts. When the cost is unknown (no
 * pricing data) no discount is allowed below the quoted total, so nothing is sold blind.
 */
export function quoteFloorMinor(
  quote: Pick<QuoteDto, 'wholesaleUnitMinor' | 'years' | 'addons' | 'operation' | 'totalMinor'>,
): number {
  const cost = quoteCostMinor(quote);
  if (cost === null) return quote.totalMinor;
  return Math.min(quote.totalMinor, minimumChargeMinor(cost, Math.max(1, quote.years)));
}

/** Largest discount the quotes can take together without any of them dropping below its floor. */
export function maxDiscountMinor(quotes: Array<Pick<QuoteDto, 'wholesaleUnitMinor' | 'years' | 'addons' | 'operation' | 'totalMinor'>>): number {
  return quotes.reduce((s, q) => s + Math.max(0, q.totalMinor - quoteFloorMinor(q)), 0);
}

export const MAX_TERM_YEARS = 10;

/**
 * Smart intro offer ("$1 first year when you register for N years"). The customer pays the
 * whole term up front, so the offer is safe when the full upfront charge still clears the
 * floor for the whole term's supplier cost:
 *
 *   intro + retail x (n - 1) >= minimumChargeMinor(wholesale x n, n)
 *
 * Returns the smallest term n >= minYears that clears the floor, or null when no term up to
 * 10 years does (then the offer must not be shown at all). Renewals are at the normal price.
 */
export function introRequiredYears(input: {
  introFirstYearMinor: number;
  retailUnitMinor: number;
  wholesaleUnitMinor: number;
  minYears: number;
  maxYears?: number;
}): number | null {
  const max = Math.min(input.maxYears ?? MAX_TERM_YEARS, MAX_TERM_YEARS);
  for (let n = Math.max(1, input.minYears); n <= max; n++) {
    const charge = input.introFirstYearMinor + input.retailUnitMinor * (n - 1);
    if (charge >= minimumChargeMinor(input.wholesaleUnitMinor * n, n)) return n;
  }
  return null;
}
