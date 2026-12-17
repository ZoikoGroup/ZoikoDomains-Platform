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

export type FraudAssessment =
  | { decision: 'ALLOW' }
  /** Hourly flood: reject outright. */
  | { decision: 'REJECT'; reasons: string[]; message: string }
  /** New-account limits: hold the checkout for an admin's decision. */
  | { decision: 'REVIEW'; reasons: string[]; message: string };

/**
 * Looks at velocity and new-account limits before a domain registration or transfer is authorized.
 * An hourly flood is rejected; a new account breaking its limits is held for review (the caller
 * decides whether a hold is possible for what is being bought).
 */
export function assessFraudRisk(input: FraudCheckInput): FraudAssessment {
  if (input.isAdmin || input.checkoutNewDomainsCount <= 0) return { decision: 'ALLOW' };

  const policy = input.policy ?? DEFAULT_FRAUD_LIMITS_POLICY;
  const nowMs = (input.now ?? new Date()).getTime();
  const createdMs = input.accountCreatedAt ? new Date(input.accountCreatedAt).getTime() : nowMs;
  const ageMs = Math.max(0, nowMs - createdMs);
  const isNewAccount = ageMs < policy.newAccountWindowDays * 24 * 60 * 60 * 1000;

  if (input.recentOneHourOrdersCount + input.checkoutNewDomainsCount > policy.hourlyMaxDomainOrders) {
    const message = `Hourly domain order limit (${policy.hourlyMaxDomainOrders} per hour) exceeded. Please wait before placing another order.`;
    return { decision: 'REJECT', reasons: [message], message };
  }

  const reasons: string[] = [];
  if (isNewAccount) {
    if (input.checkoutNewDomainsCount > policy.newAccountMaxPerCheckout) {
      reasons.push(`New accounts (under ${policy.newAccountWindowDays} days old) can purchase at most ${policy.newAccountMaxPerCheckout} domains per checkout.`);
    }
    if (input.existingActiveDomainsCount + input.checkoutNewDomainsCount > policy.newAccountMaxTotalDomains) {
      reasons.push(`New accounts (under ${policy.newAccountWindowDays} days old) are limited to ${policy.newAccountMaxTotalDomains} domains total. Contact support to request a higher limit.`);
    }
    if (input.checkoutTotalMinor > policy.newAccountMaxOrderMinor) {
      reasons.push(`New accounts are limited to ${(policy.newAccountMaxOrderMinor / 100).toFixed(2)} ${input.currency.toUpperCase()} per checkout.`);
    }
  }
  return reasons.length > 0 ? { decision: 'REVIEW', reasons, message: reasons[0]! } : { decision: 'ALLOW' };
}

/**
 * Throwing form: rejects both outcomes with FRAUD_LIMIT_EXCEEDED. Used where an order cannot be held
 * (transfers, renewals, add-ons).
 */
export function evaluateFraudLimits(input: FraudCheckInput): void {
  const a = assessFraudRisk(input);
  if (a.decision !== 'ALLOW') throw new ProblemError(429, 'FRAUD_LIMIT_EXCEEDED', a.message);
}

// ------------------------------------------------------------------------------------------ blocklist

export type BlocklistKind = 'email' | 'email_domain' | 'ip' | 'domain';

export interface BlocklistRule {
  kind: BlocklistKind;
  value: string;
}

/** Normalizes what an admin typed so it can be compared with real data. Returns null when it is not valid for the kind. */
export function normalizeBlocklistValue(kind: BlocklistKind, raw: string): string | null {
  const v = raw.trim().toLowerCase();
  if (!v) return null;
  switch (kind) {
    case 'email':
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
    case 'email_domain': {
      const d = v.replace(/^@/, '');
      return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d) ? d : null;
    }
    case 'ip':
      return /^[0-9a-f.:]{3,45}$/.test(v) && (v.includes('.') || v.includes(':')) ? v : null;
    case 'domain':
      // A domain name or a pattern: letters, digits, dots, dashes and * as a wildcard.
      return /^[a-z0-9*.-]{2,253}$/.test(v) && /[a-z0-9]/.test(v) ? v : null;
  }
}

function wildcardMatches(pattern: string, text: string): boolean {
  const re = new RegExp('^' + pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
  return re.test(text);
}

export interface BlocklistProbe {
  email?: string | null;
  ip?: string | null;
  /** Domain names being bought (as typed or normalized). */
  domains?: string[];
}

/** The first blocklist rule that matches, or null. */
export function matchBlocklist(rules: BlocklistRule[], probe: BlocklistProbe): (BlocklistRule & { matched: string }) | null {
  const email = probe.email?.trim().toLowerCase() || null;
  const emailDomain = email?.includes('@') ? email.split('@').pop()! : null;
  const ip = probe.ip?.trim().toLowerCase().replace(/^::ffff:/, '') || null;
  const domains = (probe.domains ?? []).map((d) => d.trim().toLowerCase()).filter(Boolean);
  for (const rule of rules) {
    if (rule.kind === 'email' && email && email === rule.value) return { ...rule, matched: email };
    if (rule.kind === 'email_domain' && emailDomain && (emailDomain === rule.value || emailDomain.endsWith('.' + rule.value))) {
      return { ...rule, matched: emailDomain };
    }
    if (rule.kind === 'ip' && ip && ip === rule.value) return { ...rule, matched: ip };
    if (rule.kind === 'domain') {
      const hit = domains.find((d) => wildcardMatches(rule.value, d));
      if (hit) return { ...rule, matched: hit };
    }
  }
  return null;
}
