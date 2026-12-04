/**
 * Money is always stored as integer minor units (cents) plus a currency code.
 * Never store or compare money as floating point (ARCH DATA-01).
 */
export interface Money {
  amountMinor: number;
  currency: string;
}

/** Convert a decimal amount from a supplier API (e.g. 21.99) to minor units (2199). */
export function toMinorUnits(amount: number, exponent = 2): number {
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error(`Invalid money amount: ${amount}`);
  }
  // Use string formatting to avoid binary float drift (e.g. 1.005 * 100).
  const [whole, frac = ''] = amount.toFixed(exponent).split('.');
  return Number(whole) * 10 ** exponent + Number(frac.padEnd(exponent, '0'));
}

/** Convert minor units back to a decimal number for supplier APIs that require it. */
export function fromMinorUnits(amountMinor: number, exponent = 2): number {
  if (!Number.isInteger(amountMinor) || amountMinor < 0) {
    throw new Error(`Invalid minor amount: ${amountMinor}`);
  }
  return Number((amountMinor / 10 ** exponent).toFixed(exponent));
}
