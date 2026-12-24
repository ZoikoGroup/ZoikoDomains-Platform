// Shapes of the Zalfie API answers, as the screens use them. Mirrors backend/src/zalfie. No imports, so the
// logic in features/zalfie/status.ts can be tested outside the browser.

export type ZalfieSku = 'preview' | 'site' | 'business' | 'commerce' | 'agency' | 'app';
export type ZalfieTerm = 'none' | 'monthly' | 'annual';
export type ZalfieBillingTerm = 'monthly' | 'annual';

export type ZalfieAccessState = 'none' | 'trial' | 'trial_expired' | 'paid' | 'grace' | 'lapsed' | 'legacy_free';

export interface ZalfiePlanDto {
  planId: string;
  sku: ZalfieSku;
  version: number;
  term: ZalfieTerm;
  currency: string;
  priceMinor: number;
  monthlyEquivalentMinor: number;
  unitsPerMonth: number;
  setupGenerations: number;
  siteLimit: number;
  features: string[];
  annualSavingsPercent: number | null;
  purchasable: boolean;
  comingSoon: boolean;
}

export interface ZalfieCatalogDto {
  market: string;
  currency: string;
  paidEnabled: boolean;
  plans: ZalfiePlanDto[];
}

export interface ZalfieEntitlementView {
  domainId: string;
  state: ZalfieAccessState;
  access: { canStartTrial: boolean; canGenerate: boolean; canPublish: boolean; canUseCustomDomain: boolean; siteLive: boolean };
  plan: { sku: ZalfieSku; version: number; term: ZalfieTerm } | null;
  endsAt: string | null;
  nextCreditRefreshAt: string | null;
  cancelAtPeriodEnd: boolean;
  exportUntil: string | null;
  canExport: boolean;
  trial: { trialId: string; startedAt: string; expiresAt: string; refinementsUsed: number } | null;
  periodEnd: string | null;
  pendingChange: { sku: ZalfieSku; term: ZalfieTerm } | null;
}

export interface ZalfieCreditBalance {
  trial: number;
  plan: number;
  pack: number;
  total: number;
  nextExpiryAt: string | null;
}

export interface ZalfieCreditQuote {
  /** False when this customer is not charged credits (credits off, or a site that was free before charging). */
  metered: boolean;
  state: ZalfieAccessState | null;
  action: 'standard_edit' | 'full_generation';
  maxUnits: number;
  startsTrial?: boolean;
  balance: ZalfieCreditBalance | null;
  canGenerate: boolean;
  /** New free previews are paused, so a site with no preview cannot start one right now. */
  trialsPaused?: boolean;
}

export type ZalfieQuoteKind = 'PURCHASE' | 'RENEWAL' | 'CHANGE' | 'SCHEDULED_CHANGE';

export interface ZalfieBillingQuote {
  kind: ZalfieQuoteKind;
  plan: { sku: ZalfieSku; version: number; term: ZalfieTerm; priceMinor: number; unitsPerMonth: number; setupGenerations: number };
  term: ZalfieBillingTerm;
  subtotalMinor: number;
  listPriceMinor: number;
  prorationCreditMinor: number;
  currency: string;
  periodStart: string;
  periodEnd: string;
  renewalPriceMinor: number;
  includedSetupGenerations: number;
  effectiveAt: string | null;
  domainIncluded: false;
}

export type ZalfieChargeStatus = 'PENDING' | 'PAID' | 'FAILED' | 'UNKNOWN' | 'VOID' | 'REFUNDED' | 'CHARGEBACK';

export interface ZalfieChargeDto {
  chargeId: string;
  kind: 'PURCHASE' | 'RENEWAL' | 'CHANGE';
  planSku: ZalfieSku;
  term: ZalfieBillingTerm;
  periodStart: string;
  periodEnd: string;
  subtotalMinor: number;
  taxMinor: number;
  prorationCreditMinor: number;
  currency: string;
  status: ZalfieChargeStatus;
  createdAt: string;
  paidAt: string | null;
  refundedAt: string | null;
  invoiceNumber: string | null;
}

export interface ZalfieBillingView {
  entitlement: ZalfieEntitlementView;
  charges: ZalfieChargeDto[];
  nextRenewal: { at: string; plan: { sku: ZalfieSku; term: ZalfieBillingTerm }; priceMinor: number; currency: string } | null;
}

export interface AdminZalfieChargeDto extends ZalfieChargeDto {
  tenantId: string;
  domainId: string;
  domainName: string | null;
  customerEmail: string | null;
  failureReason: string | null;
}

// ---- Admin controls (free-preview switch, abuse flags, approvals, credit costs, chargebacks, reports) ----

export interface ZalfieTrialControlState {
  paused: boolean;
  /** Paused by the system because the day's spend passed the limit. */
  auto: boolean;
  reason: string | null;
  pausedBy: string | null;
  pausedAt: string | null;
  dailyLimitMicros: number;
  spentTodayMicros: number;
}

export type ZalfieFlagStatus = 'open' | 'reviewed' | 'dismissed';
export interface ZalfieFlag {
  flagId: string;
  kind: 'trial_ip_rate' | 'trial_budget' | 'job_cost' | 'trial_spend' | 'blocked_attempt' | 'dispute';
  subject: string;
  detail: Record<string, unknown>;
  status: ZalfieFlagStatus;
  createdAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
}

export interface ZalfieBlock {
  blockId: string;
  kind: 'ip_hash' | 'domain';
  value: string;
  reason: string;
  createdBy: string;
  createdAt: string;
}

export interface ZalfieCreditCost {
  action: string;
  units: number;
  description: string;
  status: 'draft' | 'approved' | 'retired';
  updatedBy: string | null;
  updatedAt: string;
}

export interface ZalfieChangeRequest {
  requestId: string;
  kind: 'plan' | 'credit_cost';
  summary: string;
  requestedBy: string;
  requestedAt: string;
  status: 'pending' | 'approved' | 'rejected';
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}

export interface ZalfieDispute {
  disputeId: string;
  chargeId: string;
  amountMinor: number;
  currency: string;
  reason: string | null;
  status: string;
  evidenceDueBy: string | null;
  outcome: 'won' | 'lost' | null;
  openedAt: string;
}

export interface ZalfieReport {
  generatedAt: string;
  currencies: string[];
  months: Array<{ month: string; revenueMinor: number; refundedMinor: number; netMinor: number; payments: number; aiSpendMicros: number }>;
  byPlan: Array<{ planSku: string; term: string; revenueMinor: number; refundedMinor: number; payments: number }>;
  sites: { active: number; grace: number; offline: number; trialsRunning: number };
  refunds: { count: number; amountMinor: number; chargebacks: number };
  conversion: { trialsStarted: number; converted: number; rate: number | null };
  totals: { revenueMinor: number; refundedMinor: number; netMinor: number; aiSpendMicros: number; aiSpendPercentOfRevenue: number | null };
}
