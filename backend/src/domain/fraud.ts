import { ProblemError } from '../services/errors.js';

export interface FraudLimitsPolicy {
  newAccountWindowDays: number;
  newAccountMaxPerCheckout: number;
  newAccountMaxTotalDomains: number;
  newAccountMaxOrderMinor: number;
  hourlyMaxDomainOrders: number;
}

export const DEFAULT_FRAUD_LIMITS_POLICY: FraudLimitsPolicy = {
  newAccountWindowDays: 7,
  newAccountMaxPerCheckout: 3,
  newAccountMaxTotalDomains: 5,
  newAccountMaxOrderMinor: 50_000, // $500.00
  hourlyMaxDomainOrders: 6,
};

export interface FraudCheckInput {
  accountCreatedAt: string | null;
  isAdmin?: boolean;
  existingActiveDomainsCount: number;
  recentOneHourOrdersCount: number;
  checkoutNewDomainsCount: number;
  checkoutTotalMinor: number;
  currency: string;
  now?: Date;
  policy?: FraudLimitsPolicy;
}

/**
 * Evaluates velocity and new-account fraud caps before authorizing/capturing or provisioning
 * domain registrations and transfers.
 */
export function evaluateFraudLimits(input: FraudCheckInput): void {
  if (input.isAdmin || input.checkoutNewDomainsCount <= 0) return;

  const policy = input.policy ?? DEFAULT_FRAUD_LIMITS_POLICY;
  const nowMs = (input.now ?? new Date()).getTime();
  const createdMs = input.accountCreatedAt ? new Date(input.accountCreatedAt).getTime() : nowMs;
  const ageMs = Math.max(0, nowMs - createdMs);
  const isNewAccount = ageMs < policy.newAccountWindowDays * 24 * 60 * 60 * 1000;

  if (input.recentOneHourOrdersCount + input.checkoutNewDomainsCount > policy.hourlyMaxDomainOrders) {
    throw new ProblemError(
      429,
      'FRAUD_LIMIT_EXCEEDED',
      `Hourly domain order limit (${policy.hourlyMaxDomainOrders} per hour) exceeded. Please wait before placing another order.`,
    );
  }

  if (isNewAccount) {
    if (input.checkoutNewDomainsCount > policy.newAccountMaxPerCheckout) {
      throw new ProblemError(
        429,
        'FRAUD_LIMIT_EXCEEDED',
        `New accounts (under ${policy.newAccountWindowDays} days old) can purchase at most ${policy.newAccountMaxPerCheckout} domains per checkout.`,
      );
    }
    if (input.existingActiveDomainsCount + input.checkoutNewDomainsCount > policy.newAccountMaxTotalDomains) {
      throw new ProblemError(
        429,
        'FRAUD_LIMIT_EXCEEDED',
        `New accounts (under ${policy.newAccountWindowDays} days old) are limited to ${policy.newAccountMaxTotalDomains} domains total. Contact support to request a higher limit.`,
      );
    }
    if (input.checkoutTotalMinor > policy.newAccountMaxOrderMinor) {
      throw new ProblemError(
        429,
        'FRAUD_LIMIT_EXCEEDED',
        `New accounts are limited to ${(policy.newAccountMaxOrderMinor / 100).toFixed(2)} ${input.currency.toUpperCase()} per checkout.`,
      );
    }
  }
}
