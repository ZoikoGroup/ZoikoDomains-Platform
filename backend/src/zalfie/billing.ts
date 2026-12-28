// Paid Zalfie plans: buying, renewing, changing, cancelling and refunding.
// Modelled on Zoiko Mail billing. Money rules in one place:
//  - A payment is applied to the customer's plan exactly once, whoever reports it first (the browser, the
//    reconcile job or a retry): only the caller that moves the charge from PENDING/UNKNOWN to PAID goes on.
//  - The price is frozen on the charge when the customer agrees, so a later catalog change never alters it.
//  - A payment whose outcome is unclear is never guessed: it is marked UNKNOWN and checked with the provider.
import type { AuthUser } from '@zoiko/shared';
import { ProblemError } from '../services/errors.js';
import type { InvoiceService, ZalfieChargeForInvoice } from '../services/invoice-service.js';
import type { PaymentService } from '../services/payment-service.js';
import type { Store } from '../store/types.js';
import type { ZalfieChargeKind, ZalfieChargeRecord, ZalfieChargeStore, ZalfieChargeTerm } from './billing-store.js';
import type { ZalfieCatalogService, ZalfiePlanSnapshot } from './catalog.js';
import type { ZalfieCreditJobs } from './credit-jobs.js';
import { addMonthsUtc } from './credit-jobs.js';
import type { ZalfieCreditStore } from './credit-store.js';
import type { ZalfieEntitlementRecord, ZalfieEntitlementStore } from './entitlement-store.js';
import type { ZalfieEffectiveEntitlement, ZalfieEntitlementService } from './entitlements.js';
import type { ZalfieCreditCostRecord, ZalfieSku } from './store.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Card networks will not take less than this; a small upgrade charge is rounded up to it. */
const MIN_CHARGE_MINOR = 50;
/** Renewals are charged this long before the period ends, so a failure leaves time to fix the card. */
export const RENEWAL_LEAD_MS = DAY_MS;
/** A failed renewal is retried at most once a day. */
const RETRY_EVERY_MS = DAY_MS;
/** A checkout nobody finished is cancelled after this long. */
const ABANDON_AFTER_MS = DAY_MS;
/** Charges younger than this are left alone by reconcile: their checkout may still be in progress. */
const RECONCILE_AFTER_MS = 15 * 60 * 1000;

export type ZalfieQuoteKind = ZalfieChargeKind | 'SCHEDULED_CHANGE';

export interface ZalfieBillingQuote {
  kind: ZalfieQuoteKind;
  plan: ZalfiePlanSnapshot;
  term: ZalfieChargeTerm;
  /** What is charged now, before tax. Tax is worked out when the customer starts the payment. */
  subtotalMinor: number;
  /** The plan's price for the term, before any credit. */
  listPriceMinor: number;
  /** Credit for the unused part of the current plan (plan changes only). */
  prorationCreditMinor: number;
  currency: string;
  periodStart: string;
  periodEnd: string;
  /** What the next renewal will cost at today's price. The customer may see a different price later if it changes. */
  renewalPriceMinor: number;
  /** Credits (generations) included with the first build. */
  includedSetupGenerations: number;
  /** For a scheduled change: when it takes effect. */
  effectiveAt: string | null;
  /** The domain registration is a separate product. Shown on the quote so nobody assumes otherwise. */
  domainIncluded: false;
}

export interface ZalfieChargeDto {
  chargeId: string;
  kind: ZalfieChargeKind;
  planSku: ZalfieSku;
  term: ZalfieChargeTerm;
  periodStart: string;
  periodEnd: string;
  subtotalMinor: number;
  taxMinor: number;
  prorationCreditMinor: number;
  currency: string;
  status: ZalfieChargeRecord['status'];
  createdAt: string;
  paidAt: string | null;
  refundedAt: string | null;
  invoiceNumber: string | null;
}

export interface AdminZalfieChargeDto extends ZalfieChargeDto {
  tenantId: string;
  domainId: string;
  domainName: string | null;
  customerEmail: string | null;
  failureReason: string | null;
}

export interface ZalfieBillingView {
  entitlement: ZalfieEffectiveEntitlement;
  charges: ZalfieChargeDto[];
  /** Today's price for the next renewal, or null when there is no plan to renew. */
  nextRenewal: { at: string; plan: { sku: ZalfieSku; term: ZalfieChargeTerm }; priceMinor: number; currency: string } | null;
}

export interface ZalfieBillingRunSummary {
  renewed: number;
  failed: number;
  lapsed: number;
  reconciled: number;
  voided: number;
  errors: string[];
}

export interface ZalfieBillingOptions {
  now?: () => Date;
  /** Days of service after a missed renewal. Must match the entitlement service. */
  graceDays?: number;
  exportDays?: number;
  batchSize?: number;
  logger?: { error: (msg: string) => void };
}

export interface QuoteInput {
  domainId: string;
  sku: ZalfieSku;
  term: ZalfieChargeTerm;
}

export interface CheckoutInput extends QuoteInput {
  /** The price the customer was shown. If it has changed since, nothing is charged. */
  expectedPriceMinor: number;
  /** The customer ticked the agreement. */
  consent: boolean;
}

const MONTHS: Record<ZalfieChargeTerm, number> = { monthly: 1, annual: 12 };

function titleCase(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
const planName = (sku: ZalfieSku) => `Zalfie ${titleCase(sku)}`;

function dto(c: ZalfieChargeRecord, invoiceNumber: string | null): ZalfieChargeDto {
  return {
    chargeId: c.chargeId,
    kind: c.kind,
    planSku: c.planSku,
    term: c.term,
    periodStart: c.periodStart,
    periodEnd: c.periodEnd,
    subtotalMinor: c.subtotalMinor,
    taxMinor: c.taxMinor,
    prorationCreditMinor: c.prorationCreditMinor,
    currency: c.currency,
    status: c.status,
    createdAt: c.createdAt,
    paidAt: c.paidAt,
    refundedAt: c.refundedAt,
    invoiceNumber,
  };
}

export class ZalfieBillingService {
  private readonly now: () => Date;
  private readonly graceDays: number;
  private readonly exportDays: number;
  private readonly batch: number;

  constructor(
    private readonly deps: {
      catalog: ZalfieCatalogService;
      entitlementService: ZalfieEntitlementService;
      entitlements: ZalfieEntitlementStore;
      charges: ZalfieChargeStore;
      credits: ZalfieCreditStore;
      creditJobs?: ZalfieCreditJobs;
      costs: { listCreditCosts(): Promise<ZalfieCreditCostRecord[]> };
      payments: PaymentService;
      store: Store;
      invoices?: InvoiceService;
      /** Emails the account owner. Optional: without it the customer sees the notice in the app only. */
      notices?: { send(tenantId: string, heading: string, summary: string): Promise<void> };
    },
    private readonly opts: ZalfieBillingOptions = {},
  ) {
    this.now = opts.now ?? (() => new Date());
    this.graceDays = opts.graceDays ?? 7;
    this.exportDays = opts.exportDays ?? 90;
    this.batch = opts.batchSize ?? 200;
  }

  // ------------------------------------------------------------------ quote

  /** Exactly what a purchase or change would do and cost. Read-only. */
  async quote(tenantId: string, input: QuoteInput): Promise<ZalfieBillingQuote> {
    const effective = await this.deps.entitlementService.getEffective(tenantId, input.domainId);
    const plan = await this.deps.catalog.getPlanSnapshot(input.sku, input.term);
    if (plan.term === 'none') throw new ProblemError(400, 'ZALFIE_PLAN_NOT_PURCHASABLE', 'That plan is not sold on its own');
    const term = plan.term as ZalfieChargeTerm;
    const now = this.now();
    const base = {
      plan,
      term,
      listPriceMinor: plan.priceMinor,
      currency: plan.currency,
      renewalPriceMinor: plan.priceMinor,
      includedSetupGenerations: plan.setupGenerations,
      domainIncluded: false as const,
    };
    const ent = await this.deps.entitlements.getEntitlementByDomain(tenantId, input.domainId);

    if (effective.state === 'paid' && ent && ent.source === 'purchase') {
      return this.quoteChange(tenantId, input, ent, base, now);
    }
    if (effective.state === 'paid') {
      throw new ProblemError(409, 'ZALFIE_PLAN_CHANGE_UNAVAILABLE', 'This site\'s plan comes with another product. Contact support to change it.');
    }
    if (effective.state === 'grace' && ent) {
      // A late renewal paid by the customer: the same plan, continuing from where the paid period ended.
      if (ent.planSku !== input.sku || ent.term !== input.term) {
        throw new ProblemError(409, 'ZALFIE_RENEW_FIRST', 'Your last payment is overdue. Pay it to keep your site online, then change plan.');
      }
      const periodStart = ent.periodEnd ?? now.toISOString();
      return {
        ...base,
        kind: 'RENEWAL',
        subtotalMinor: plan.priceMinor,
        prorationCreditMinor: 0,
        periodStart,
        periodEnd: addMonthsUtc(new Date(periodStart), MONTHS[term]).toISOString(),
        effectiveAt: null,
        includedSetupGenerations: 0,
      };
    }
    // None, trial, trial ended, lapsed, or a site that was free before charging: a new purchase starting now.
    return {
      ...base,
      kind: 'PURCHASE',
      subtotalMinor: plan.priceMinor,
      prorationCreditMinor: 0,
      periodStart: now.toISOString(),
      periodEnd: addMonthsUtc(now, MONTHS[term]).toISOString(),
      effectiveAt: null,
    };
  }

  private async quoteChange(
    tenantId: string,
    input: QuoteInput,
    ent: ZalfieEntitlementRecord,
    base: Omit<ZalfieBillingQuote, 'kind' | 'subtotalMinor' | 'prorationCreditMinor' | 'periodStart' | 'periodEnd' | 'effectiveAt'>,
    now: Date,
  ): Promise<ZalfieBillingQuote> {
    if (ent.planSku === input.sku && ent.term === input.term) {
      throw new ProblemError(409, 'ZALFIE_NO_CHANGE', 'This site is already on that plan.');
    }
    const current = await this.currentPlanSnapshot(tenantId, ent);
    const target = base.plan;
    const immediate =
      (target.term === 'annual' && ent.term === 'monthly') || target.monthlyEquivalentMinor > (current?.monthlyEquivalentMinor ?? 0);
    const periodEnd = ent.periodEnd ?? now.toISOString();
    if (!immediate) {
      // Lower plan or shorter term: keep what was paid for, switch when the term ends. Nothing to pay now.
      return {
        ...base,
        kind: 'SCHEDULED_CHANGE',
        subtotalMinor: 0,
        prorationCreditMinor: 0,
        periodStart: periodEnd,
        periodEnd: addMonthsUtc(new Date(periodEnd), MONTHS[base.term]).toISOString(),
        effectiveAt: periodEnd,
        includedSetupGenerations: 0,
      };
    }
    const start = ent.periodStart ? new Date(ent.periodStart).getTime() : now.getTime();
    const end = new Date(periodEnd).getTime();
    const fraction = end > start ? Math.min(1, Math.max(0, (end - now.getTime()) / (end - start))) : 0;
    const credit = Math.floor((current?.priceMinor ?? 0) * fraction);
    let due = Math.max(0, target.priceMinor - credit);
    if (due > 0 && due < MIN_CHARGE_MINOR) due = MIN_CHARGE_MINOR;
    return {
      ...base,
      kind: 'CHANGE',
      subtotalMinor: due,
      prorationCreditMinor: Math.min(credit, target.priceMinor),
      periodStart: now.toISOString(),
      periodEnd: addMonthsUtc(now, MONTHS[base.term]).toISOString(),
      effectiveAt: now.toISOString(),
      includedSetupGenerations: 0,
    };
  }

  /** The plan the customer is on, as they bought it (latest paid charge for it), or today's catalog if there is none. */
  private async currentPlanSnapshot(tenantId: string, ent: ZalfieEntitlementRecord): Promise<ZalfiePlanSnapshot | null> {
    const charges = await this.deps.charges.listChargesForDomain(tenantId, ent.domainId, 50);
    const paid = charges.find((c) => c.status === 'PAID' && c.planSku === ent.planSku && c.term === ent.term && c.planVersion === ent.planVersion);
    if (paid) return paid.planSnapshot;
    try {
      return await this.deps.catalog.getPlanSnapshot(ent.planSku, ent.term);
    } catch {
      return null;
    }
  }

  // --------------------------------------------------------------- checkout

  /** Create the charge and a card authorization for the customer to confirm in the browser. */
  async startCheckout(
    user: AuthUser,
    input: CheckoutInput,
    idempotencyKey: string,
  ): Promise<{ charge: ZalfieChargeDto; clientSecret: string | null; replayed: boolean }> {
    if (!input.consent) {
      throw new ProblemError(422, 'ZALFIE_CONSENT_REQUIRED', 'Please accept the plan terms and the renewal terms to continue.');
    }
    const replay = await this.deps.charges.getChargeByKey(user.tenantId, idempotencyKey);
    if (replay) return { charge: dto(replay, null), clientSecret: null, replayed: true };

    const q = await this.quote(user.tenantId, input);
    if (q.kind === 'SCHEDULED_CHANGE') {
      throw new ProblemError(409, 'ZALFIE_NO_PAYMENT_NEEDED', 'This change takes effect at the end of your current term. Use change plan instead.');
    }
    if (q.subtotalMinor !== input.expectedPriceMinor) {
      throw new ProblemError(409, 'ZALFIE_PRICE_CHANGED', 'The price has changed since you last looked. Please review it again.', {
        currentPriceMinor: q.subtotalMinor,
      });
    }
    // One open checkout per site: starting a new one cancels any the customer left behind.
    for (const old of await this.deps.charges.listChargesForDomain(user.tenantId, input.domainId, 20)) {
      if (old.status !== 'PENDING' || old.kind === 'RENEWAL') continue;
      const voided = await this.deps.charges.transition(old.chargeId, ['PENDING'], 'VOID', { failureReason: 'Replaced by a newer checkout' });
      if (voided?.paymentIntentId) await this.deps.payments.cancelIntent(voided.paymentIntentId).catch(() => undefined);
    }
    const { charge, created } = await this.deps.charges.createCharge({
      tenantId: user.tenantId,
      domainId: input.domainId,
      kind: q.kind,
      planSku: q.plan.sku,
      planVersion: q.plan.version,
      term: q.term,
      planSnapshot: q.plan,
      periodStart: q.periodStart,
      periodEnd: q.periodEnd,
      subtotalMinor: q.subtotalMinor,
      currency: q.currency,
      prorationCreditMinor: q.prorationCreditMinor,
      status: 'PENDING',
      paymentIntentId: null,
      failureReason: null,
      idempotencyKey,
      consentAt: this.now().toISOString(),
    });
    if (!created) return { charge: dto(charge, null), clientSecret: null, replayed: true };

    if (q.subtotalMinor <= 0) {
      // Fully covered by credit: nothing to pay, apply the change now.
      const applied = await this.applyPaid(charge);
      return { charge: dto(applied.charge, null), clientSecret: null, replayed: false };
    }
    try {
      const intent = await this.deps.payments.createChargeIntent({
        user,
        reference: charge.chargeId,
        subtotalMinor: q.subtotalMinor,
        currency: q.currency,
        metadata: { source: 'zalfie', zalfieChargeKind: q.kind, planSku: q.plan.sku, term: q.term },
      });
      const updated = await this.deps.charges.updateCharge(charge.chargeId, {
        paymentIntentId: intent.paymentIntentId,
        taxMinor: intent.taxMinor,
      });
      return { charge: dto(updated!, null), clientSecret: intent.clientSecret, replayed: false };
    } catch (err) {
      await this.deps.charges.transition(charge.chargeId, ['PENDING'], 'VOID', { failureReason: 'Could not start payment' });
      throw err;
    }
  }

  /** The browser reports the card was confirmed: check it, take the money, and turn the plan on. */
  async completeCheckout(user: AuthUser, chargeId: string, paymentIntentId: string): Promise<{ charge: ZalfieChargeDto; duplicate: boolean }> {
    const charge = await this.deps.charges.getCharge(user.tenantId, chargeId);
    if (!charge) throw new ProblemError(404, 'ZALFIE_CHARGE_NOT_FOUND', 'Payment not found');
    if (charge.status === 'PAID') return { charge: dto(charge, null), duplicate: false };
    if (charge.status !== 'PENDING' && charge.status !== 'UNKNOWN') {
      throw new ProblemError(409, 'ZALFIE_CHARGE_CLOSED', 'This payment is no longer open. Please start again.');
    }
    if (!charge.paymentIntentId || charge.paymentIntentId !== paymentIntentId) {
      throw new ProblemError(403, 'PAYMENT_MISMATCH', 'Payment authorization does not match this charge.');
    }
    const total = charge.subtotalMinor + charge.taxMinor;
    const verified = await this.deps.payments.verifyChargeIntent({
      paymentIntentId,
      tenantId: user.tenantId,
      reference: charge.chargeId,
      expectedTotalMinor: total,
      currency: charge.currency,
    });
    if (verified.status === 'requires_capture') {
      try {
        await this.deps.payments.captureIntent(paymentIntentId, total);
      } catch (err) {
        // The provider may have taken the money even though we did not hear back. Ask, never guess.
        const now = await this.deps.payments.chargeIntentStatus(paymentIntentId, user.tenantId).catch(() => null);
        if (now?.status !== 'succeeded') {
          await this.deps.charges.transition(charge.chargeId, ['PENDING'], 'UNKNOWN', {
            failureReason: err instanceof Error ? err.message : 'Capture outcome unknown',
          });
          throw new ProblemError(
            502,
            'ZALFIE_PAYMENT_UNCONFIRMED',
            'We could not confirm your payment yet. You will not be charged twice. We are checking and will activate your plan as soon as it is confirmed.',
          );
        }
      }
    }
    const applied = await this.applyPaid(charge);
    return { charge: dto(applied.charge, null), duplicate: applied.duplicate };
  }

  // ------------------------------------------------------------ apply paid

  /**
   * Turn a paid charge into plan time and credits. Safe to call any number of times, from any place:
   * only the first call that finds the charge unpaid does anything.
   */
  private async applyPaid(charge: ZalfieChargeRecord): Promise<{ charge: ZalfieChargeRecord; duplicate: boolean }> {
    const won = await this.deps.charges.transition(charge.chargeId, ['PENDING', 'UNKNOWN'], 'PAID');
    if (!won) return { charge: (await this.deps.charges.getChargeById(charge.chargeId)) ?? charge, duplicate: false };
    const now = this.now();
    const { tenantId, domainId } = won;
    const snap = won.planSnapshot;
    const existing = await this.deps.entitlements.getEntitlementByDomain(tenantId, domainId);

    if (won.kind === 'PURCHASE') {
      const alreadyPaid =
        existing && existing.source !== 'legacy_free' && existing.status === 'active' && existing.periodEnd && new Date(existing.periodEnd) > now;
      if (alreadyPaid) {
        // Two checkouts were paid for the same site. Keep the first, give this one back.
        await this.refundDuplicate(won);
        return { charge: (await this.deps.charges.getChargeById(won.chargeId))!, duplicate: true };
      }
      const saved = await this.deps.entitlements.upsertEntitlement({
        tenantId,
        domainId,
        planSku: won.planSku,
        planVersion: won.planVersion,
        term: won.term,
        status: 'active',
        source: 'purchase',
        bundleSku: null,
        periodStart: won.periodStart,
        periodEnd: won.periodEnd,
        graceUntil: null,
        nextCreditRefreshAt: won.periodStart,
        cancelAtPeriodEnd: false,
        exportUntil: null,
        pendingPlanSku: null,
        pendingPlanVersion: null,
        pendingTerm: null,
        lastRenewalAttemptAt: null,
      });
      await this.grantFirstBuild(saved, snap);
      await this.deps.creditJobs?.refreshEntitlement(saved);
      await this.notify(tenantId, 'Your Zalfie plan is active', `${planName(won.planSku)} is active until ${won.periodEnd.slice(0, 10)}.`);
    } else if (won.kind === 'RENEWAL') {
      const saved = await this.deps.entitlements.upsertEntitlement({
        ...(existing ?? this.blank(won)),
        planSku: won.planSku,
        planVersion: won.planVersion,
        term: won.term,
        status: 'active',
        source: 'purchase',
        periodStart: won.periodStart,
        periodEnd: won.periodEnd,
        graceUntil: null,
        nextCreditRefreshAt: won.periodStart,
        cancelAtPeriodEnd: false,
        exportUntil: null,
        pendingPlanSku: null,
        pendingPlanVersion: null,
        pendingTerm: null,
        lastRenewalAttemptAt: null,
      });
      // This month's credits arrive when the new period starts (immediately for a late renewal).
      if (new Date(won.periodStart) <= now) await this.deps.creditJobs?.refreshEntitlement(saved);
      await this.notify(tenantId, 'Zalfie plan renewed', `${planName(won.planSku)} is renewed until ${won.periodEnd.slice(0, 10)}.`);
    } else {
      // CHANGE: an immediate upgrade. Only the extra credits are added; credits already held are kept.
      const before = existing ? await this.unitsOf(tenantId, existing) : 0;
      const monthEnd = addMonthsUtc(now, 1);
      const nextRefresh = monthEnd >= new Date(won.periodEnd) ? null : monthEnd;
      await this.deps.entitlements.upsertEntitlement({
        ...(existing ?? this.blank(won)),
        planSku: won.planSku,
        planVersion: won.planVersion,
        term: won.term,
        status: 'active',
        source: 'purchase',
        periodStart: now.toISOString(),
        periodEnd: won.periodEnd,
        graceUntil: null,
        nextCreditRefreshAt: nextRefresh ? nextRefresh.toISOString() : null,
        cancelAtPeriodEnd: false,
        exportUntil: null,
        pendingPlanSku: null,
        pendingPlanVersion: null,
        pendingTerm: null,
        lastRenewalAttemptAt: null,
      });
      const extra = Math.max(0, snap.unitsPerMonth - before);
      if (extra > 0) {
        await this.deps.credits.grant({
          tenantId,
          domainId,
          kind: 'plan',
          units: extra,
          expiresAt: (nextRefresh ?? new Date(won.periodEnd)).toISOString(),
          grantKey: `upgrade:${won.chargeId}`,
        });
      }
      await this.notify(tenantId, 'Zalfie plan changed', `You are now on ${planName(won.planSku)} (${won.term}).`);
    }
    await this.issueInvoice(won);
    return { charge: (await this.deps.charges.getChargeById(won.chargeId))!, duplicate: false };
  }

  private blank(c: ZalfieChargeRecord): Omit<ZalfieEntitlementRecord, 'entitlementId' | 'createdAt' | 'updatedAt'> {
    return {
      tenantId: c.tenantId,
      domainId: c.domainId,
      planSku: c.planSku,
      planVersion: c.planVersion,
      term: c.term,
      status: 'active',
      source: 'purchase',
      bundleSku: null,
      periodStart: c.periodStart,
      periodEnd: c.periodEnd,
      graceUntil: null,
      nextCreditRefreshAt: null,
      cancelAtPeriodEnd: false,
      exportUntil: null,
      pendingPlanSku: null,
      pendingPlanVersion: null,
      pendingTerm: null,
      lastRenewalAttemptAt: null,
    };
  }

  /** Monthly units of the plan an entitlement is on (from the price list it was bought under). */
  private async unitsOf(tenantId: string, e: ZalfieEntitlementRecord): Promise<number> {
    return (await this.currentPlanSnapshot(tenantId, e))?.unitsPerMonth ?? 0;
  }

  /** The first build is included with the plan: granted once per site, and it does not expire. */
  private async grantFirstBuild(e: ZalfieEntitlementRecord, plan: ZalfiePlanSnapshot): Promise<void> {
    if (plan.setupGenerations <= 0) return;
    const cost = (await this.deps.costs.listCreditCosts()).find((c) => c.action === 'full_generation' && c.status !== 'retired');
    if (!cost) return;
    await this.deps.credits.grant({
      tenantId: e.tenantId,
      domainId: e.domainId,
      kind: 'plan',
      units: plan.setupGenerations * cost.units,
      expiresAt: null,
      grantKey: `setup:${e.domainId}`,
    });
  }

  private async refundDuplicate(charge: ZalfieChargeRecord): Promise<void> {
    if (charge.paymentIntentId) {
      await this.deps.payments.refundIntent(charge.paymentIntentId, undefined, `zalfie-refund:${charge.chargeId}`);
    }
    await this.deps.charges.transition(charge.chargeId, ['PAID'], 'REFUNDED', { failureReason: 'Duplicate payment for a site that was already paid' });
    await this.notify(
      charge.tenantId,
      'Duplicate Zalfie payment refunded',
      'This site already had an active plan, so the second payment was refunded in full.',
    );
  }

  // ------------------------------------------------------- plan lifecycle

  /** Stop the plan at the end of the paid period. Service continues until then. */
  async cancel(tenantId: string, domainId: string): Promise<ZalfieEffectiveEntitlement> {
    const ent = await this.paidEntitlement(tenantId, domainId);
    await this.deps.entitlements.upsertEntitlement({ ...ent, cancelAtPeriodEnd: true });
    return this.deps.entitlementService.getEffective(tenantId, domainId);
  }

  /** Undo a cancellation, while the paid period is still running. */
  async resume(tenantId: string, domainId: string): Promise<ZalfieEffectiveEntitlement> {
    const ent = await this.paidEntitlement(tenantId, domainId);
    await this.deps.entitlements.upsertEntitlement({ ...ent, cancelAtPeriodEnd: false });
    return this.deps.entitlementService.getEffective(tenantId, domainId);
  }

  /** Ask for a lower plan: it takes effect when the current term ends, nothing is charged now. */
  async scheduleChange(tenantId: string, input: QuoteInput): Promise<ZalfieEffectiveEntitlement> {
    const q = await this.quote(tenantId, input);
    if (q.kind !== 'SCHEDULED_CHANGE') {
      throw new ProblemError(409, 'ZALFIE_PAYMENT_NEEDED', 'This change is an upgrade and takes effect now. Pay for it at checkout.');
    }
    const ent = await this.paidEntitlement(tenantId, input.domainId);
    await this.deps.entitlements.upsertEntitlement({
      ...ent,
      pendingPlanSku: q.plan.sku,
      pendingPlanVersion: q.plan.version,
      pendingTerm: q.term,
    });
    return this.deps.entitlementService.getEffective(tenantId, input.domainId);
  }

  async clearScheduledChange(tenantId: string, domainId: string): Promise<ZalfieEffectiveEntitlement> {
    const ent = await this.paidEntitlement(tenantId, domainId);
    await this.deps.entitlements.upsertEntitlement({ ...ent, pendingPlanSku: null, pendingPlanVersion: null, pendingTerm: null });
    return this.deps.entitlementService.getEffective(tenantId, domainId);
  }

  private async paidEntitlement(tenantId: string, domainId: string): Promise<ZalfieEntitlementRecord> {
    const effective = await this.deps.entitlementService.getEffective(tenantId, domainId);
    const ent = await this.deps.entitlements.getEntitlementByDomain(tenantId, domainId);
    if (!ent || ent.source !== 'purchase' || (effective.state !== 'paid' && effective.state !== 'grace')) {
      throw new ProblemError(409, 'ZALFIE_NO_ACTIVE_PLAN', 'This site has no active paid plan.');
    }
    return ent;
  }

  /**
   * Give a site a plan as part of another product (no charge). Used by bundles. Nothing is sold through this yet:
   * there is no route and no seeded bundle.
   */
  async activateBundle(
    tenantId: string,
    domainId: string,
    input: { bundleSku: string; sku: ZalfieSku; term: ZalfieChargeTerm; months?: number },
  ): Promise<ZalfieEffectiveEntitlement> {
    const effective = await this.deps.entitlementService.getEffective(tenantId, domainId);
    if (effective.state === 'paid' || effective.state === 'grace') {
      throw new ProblemError(409, 'ZALFIE_ALREADY_SUBSCRIBED', 'This site already has an active plan.');
    }
    const plan = await this.deps.catalog.getPlanSnapshot(input.sku, input.term);
    const now = this.now();
    const saved = await this.deps.entitlements.upsertEntitlement({
      tenantId,
      domainId,
      planSku: plan.sku,
      planVersion: plan.version,
      term: input.term,
      status: 'active',
      source: 'bundle',
      bundleSku: input.bundleSku,
      periodStart: now.toISOString(),
      periodEnd: addMonthsUtc(now, input.months ?? MONTHS[input.term]).toISOString(),
      graceUntil: null,
      nextCreditRefreshAt: now.toISOString(),
      cancelAtPeriodEnd: false,
      exportUntil: null,
      pendingPlanSku: null,
      pendingPlanVersion: null,
      pendingTerm: null,
      lastRenewalAttemptAt: null,
    });
    await this.grantFirstBuild(saved, plan);
    await this.deps.creditJobs?.refreshEntitlement(saved);
    return this.deps.entitlementService.getEffective(tenantId, domainId);
  }

  /**
   * Finance: give the money back and end the plan now. Unused trial and plan credits are removed so they cannot be
   * spent after the refund. The site goes offline; the customer can still export for the export period.
   * Partial refunds are not supported (Finance and Legal have not set a rule yet).
   */
  async refund(chargeId: string, reason: string): Promise<ZalfieChargeDto> {
    const charge = await this.deps.charges.getChargeById(chargeId);
    if (!charge) throw new ProblemError(404, 'ZALFIE_CHARGE_NOT_FOUND', 'Payment not found');
    if (charge.status === 'REFUNDED') return dto(charge, null);
    if (charge.status !== 'PAID' || !charge.paymentIntentId) {
      throw new ProblemError(409, 'ZALFIE_NOT_REFUNDABLE', 'Only a paid card payment can be refunded.');
    }
    await this.deps.payments.refundIntent(charge.paymentIntentId, undefined, `zalfie-refund:${charge.chargeId}`);
    const refunded = await this.deps.charges.transition(charge.chargeId, ['PAID'], 'REFUNDED', { failureReason: reason.slice(0, 300) });
    if (!refunded) return dto((await this.deps.charges.getChargeById(chargeId))!, null);

    await this.endPlanIfResting(charge);
    await this.issueCreditNote(refunded);
    await this.notify(charge.tenantId, 'Zalfie payment refunded', 'Your Zalfie payment was refunded and the plan has ended. You can still export your site for a limited time.');
    return dto(refunded, null);
  }

  /**
   * The bank took a payment back after a dispute we lost. Treated like a refund: the plan ends, unused credits are removed
   * and a credit note is issued. A payment that was already refunded only has its record updated.
   */
  async chargebackLost(chargeId: string): Promise<ZalfieChargeRecord | null> {
    const charge = await this.deps.charges.getChargeById(chargeId);
    if (!charge) return null;
    const lost = await this.deps.charges.transition(chargeId, ['PAID'], 'CHARGEBACK', { failureReason: 'Payment disputed and the dispute was lost' });
    if (!lost) return charge;
    await this.endPlanIfResting(charge);
    await this.issueCreditNote(lost);
    await this.notify(charge.tenantId, 'Zalfie payment reversed', 'Your bank reversed a Zalfie payment after a dispute, so the plan has ended. You can still export your site for a limited time. Contact support if this was a mistake.', true);
    return lost;
  }

  /**
   * End the plan when the reversed payment is the one the current plan rests on. It rests on this
   * charge when either (a) its period matches the entitlement's current period, or (b) no NEWER paid
   * charge has since funded the plan. Only an upgrade/renewal that was itself paid (a newer PAID
   * charge) keeps the plan alive — otherwise a customer could reverse the funding charge and keep an
   * active plan with unspent credits. (Separately-purchased packs survive; see revokeDomainCredits.)
   */
  private async endPlanIfResting(charge: ZalfieChargeRecord): Promise<void> {
    const now = this.now();
    const ent = await this.deps.entitlements.getEntitlementByDomain(charge.tenantId, charge.domainId);
    if (!ent || ent.source !== 'purchase' || !ent.periodEnd) return;
    const fundsCurrentPeriod = new Date(ent.periodEnd).getTime() === new Date(charge.periodEnd).getTime();
    const chargeMs = new Date(charge.createdAt).getTime();
    const recentCharges = await this.deps.charges.listChargesForDomain(charge.tenantId, charge.domainId, 50);
    const supersededByPaidCharge = recentCharges.some(
      (c) => c.chargeId !== charge.chargeId && c.status === 'PAID' && new Date(c.createdAt).getTime() > chargeMs,
    );
    if (fundsCurrentPeriod || !supersededByPaidCharge) {
      await this.deps.entitlements.upsertEntitlement({
        ...ent,
        status: 'lapsed',
        nextCreditRefreshAt: null,
        cancelAtPeriodEnd: false,
        graceUntil: null,
        exportUntil: new Date(now.getTime() + this.exportDays * DAY_MS).toISOString(),
        pendingPlanSku: null,
        pendingPlanVersion: null,
        pendingTerm: null,
      });
      await this.deps.credits.revokeDomainCredits(charge.tenantId, charge.domainId, now);
    }
  }

  // ---------------------------------------------------------- background

  /** One pass of renewals, lapsing and reconciliation. Safe to run often and from two servers at once. */
  async runBilling(): Promise<ZalfieBillingRunSummary> {
    const summary: ZalfieBillingRunSummary = { renewed: 0, failed: 0, lapsed: 0, reconciled: 0, voided: 0, errors: [] };
    const now = this.now();
    const due = await this.deps.entitlements.listPeriodEnding(new Date(now.getTime() + RENEWAL_LEAD_MS), this.batch);
    for (const e of due) {
      try {
        const r = await this.handleEntitlement(e, now);
        if (r !== 'skipped') summary[r]++;
      } catch (err) {
        summary.errors.push(`${e.entitlementId}: ${err instanceof Error ? err.message : String(err)}`);
        this.opts.logger?.error(`[zalfie-billing] ${e.entitlementId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    try {
      const r = await this.reconcile();
      summary.reconciled += r.reconciled;
      summary.voided += r.voided;
    } catch (err) {
      summary.errors.push(`reconcile: ${err instanceof Error ? err.message : String(err)}`);
    }
    return summary;
  }

  private async handleEntitlement(e: ZalfieEntitlementRecord, now: Date): Promise<'renewed' | 'failed' | 'lapsed' | 'skipped'> {
    const periodEnd = new Date(e.periodEnd!);
    // Cancelled: nothing to charge; once the period is over the plan lapses.
    if (e.cancelAtPeriodEnd || e.status === 'cancelled') {
      if (periodEnd > now) return 'skipped'; // not due yet
      await this.lapse(e, periodEnd);
      return 'lapsed';
    }
    const graceEnd = e.graceUntil ? new Date(e.graceUntil) : new Date(periodEnd.getTime() + this.graceDays * DAY_MS);
    const lastTry = e.lastRenewalAttemptAt ? new Date(e.lastRenewalAttemptAt).getTime() : 0;
    if (now.getTime() - lastTry < RETRY_EVERY_MS && now < graceEnd) return 'skipped'; // tried recently
    const outcome = await this.tryRenewal(e, now);
    if (outcome === 'renewed') return 'renewed';
    if (outcome === 'pending') return 'skipped'; // payment in flight; reconcile settles it
    if (now >= graceEnd) {
      await this.lapse(e, graceEnd);
      return 'lapsed';
    }
    return 'failed';
  }

  private async lapse(e: ZalfieEntitlementRecord, stoppedAt: Date): Promise<void> {
    const fresh = (await this.deps.entitlements.getEntitlementByDomain(e.tenantId, e.domainId)) ?? e;
    if (fresh.status === 'lapsed') return;
    await this.deps.entitlements.upsertEntitlement({
      ...fresh,
      status: 'lapsed',
      nextCreditRefreshAt: null,
      exportUntil: new Date(stoppedAt.getTime() + this.exportDays * DAY_MS).toISOString(),
    });
    await this.notify(
      e.tenantId,
      'Your Zalfie site is offline',
      `Your plan ended${fresh.cancelAtPeriodEnd ? '' : ' because the renewal payment failed'}. Your site is offline. You can export it until ${new Date(
        stoppedAt.getTime() + this.exportDays * DAY_MS,
      )
        .toISOString()
        .slice(0, 10)}, or choose a plan to bring it back.`,
      true,
    );
  }

  /** Take the renewal payment off the saved card. Returns what happened; never throws for a declined card. */
  private async tryRenewal(e: ZalfieEntitlementRecord, now: Date): Promise<'renewed' | 'failed' | 'pending'> {
    const tenantId = e.tenantId;
    const periodStart = e.periodEnd!;
    const sku = e.pendingPlanSku ?? e.planSku;
    const term = (e.pendingTerm ?? e.term) as ZalfieChargeTerm;
    let plan: ZalfiePlanSnapshot | null = null;
    try {
      plan = await this.deps.catalog.getPlanSnapshot(sku, term);
    } catch {
      // The plan is no longer on sale. Renew at the price the customer last agreed to.
      if (sku === e.planSku && term === e.term) {
        const last = (await this.deps.charges.listChargesForDomain(tenantId, e.domainId, 50)).find(
          (c) => c.status === 'PAID' && c.planSku === sku && c.term === term,
        );
        plan = last?.planSnapshot ?? null;
      }
    }
    if (!plan) throw new Error(`no price for ${sku} (${term})`);
    const newEnd = addMonthsUtc(new Date(periodStart), MONTHS[term]).toISOString();
    const key = `renew:${e.entitlementId}:${newEnd}`;
    const created = await this.deps.charges.createCharge({
      tenantId,
      domainId: e.domainId,
      kind: 'RENEWAL',
      planSku: plan.sku,
      planVersion: plan.version,
      term,
      planSnapshot: plan,
      periodStart,
      periodEnd: newEnd,
      subtotalMinor: plan.priceMinor,
      currency: plan.currency,
      prorationCreditMinor: 0,
      status: 'PENDING',
      paymentIntentId: null,
      failureReason: null,
      idempotencyKey: key,
      consentAt: null,
    });
    let charge = created.charge;
    if (charge.status === 'PAID') return 'renewed';
    if (charge.status === 'UNKNOWN' || charge.status === 'REFUNDED') return 'pending'; // reconcile settles these
    if (charge.status === 'FAILED' || charge.status === 'VOID') {
      // A failed or cancelled earlier try for this same renewal: try again.
      const again = await this.deps.charges.transition(charge.chargeId, [charge.status], 'PENDING', { failureReason: null });
      if (!again) return 'pending';
      charge = again;
    } else if (!created.created) {
      // Another server is working on it right now, unless it stopped part-way (no payment started, and it has been a while).
      const stale = !charge.paymentIntentId && now.getTime() - new Date(charge.createdAt).getTime() > RECONCILE_AFTER_MS;
      if (!stale) return 'pending';
    }

    const attempt = now.toISOString();
    const fail = async (reason: string): Promise<'failed'> => {
      await this.deps.charges.transition(charge.chargeId, ['PENDING'], 'FAILED', { failureReason: reason.slice(0, 300) });
      const first = !e.lastRenewalAttemptAt;
      const fresh = (await this.deps.entitlements.getEntitlementByDomain(tenantId, e.domainId)) ?? e;
      const periodOver = new Date(e.periodEnd!) <= now;
      await this.deps.entitlements.upsertEntitlement({
        ...fresh,
        lastRenewalAttemptAt: attempt,
        ...(periodOver ? { status: 'grace' as const, graceUntil: new Date(new Date(e.periodEnd!).getTime() + this.graceDays * DAY_MS).toISOString() } : {}),
      });
      if (first) {
        await this.notify(
          tenantId,
          'Zalfie renewal payment failed',
          `We could not charge your card for ${planName(plan!.sku)}. Update your card within ${this.graceDays} days after your renewal date to keep your site online.`,
          true,
        );
      }
      return 'failed';
    };

    const owner = await this.deps.store.findOwnerEmailByTenant(tenantId);
    if (!owner) return fail('No account owner to charge');
    const card = await this.deps.payments.autoRenewCard(tenantId, owner.userId);
    if (!card) return fail('No saved card');
    const auth = await this.deps.payments.authorizeOffSession({
      tenantId,
      userId: owner.userId,
      quoteIds: [charge.chargeId],
      amountMinor: charge.subtotalMinor,
      currency: charge.currency,
      paymentMethodId: card,
      idempotencyKey: `zalfie-renew:${e.entitlementId}:${e.periodEnd}:${attempt.slice(0, 10)}`,
      source: 'zalfie_renewal',
    });
    if (!auth.ok) return fail(auth.reason);
    const tax = await this.deps.payments.chargeTax(auth.paymentIntentId);
    const taxMinor = tax?.taxMinor ?? 0;
    await this.deps.charges.updateCharge(charge.chargeId, { paymentIntentId: auth.paymentIntentId, taxMinor });
    try {
      await this.deps.payments.captureIntent(auth.paymentIntentId, charge.subtotalMinor + taxMinor);
    } catch (err) {
      const st = await this.deps.payments.chargeIntentStatus(auth.paymentIntentId, tenantId).catch(() => null);
      if (st?.status !== 'succeeded') {
        await this.deps.charges.transition(charge.chargeId, ['PENDING'], 'UNKNOWN', {
          failureReason: err instanceof Error ? err.message : 'Capture outcome unknown',
        });
        return 'pending';
      }
    }
    await this.applyPaid({ ...charge, paymentIntentId: auth.paymentIntentId, taxMinor });
    return 'renewed';
  }

  /**
   * Settle payments whose outcome we do not know: ask the provider. Money taken means the plan is applied;
   * a checkout left open for a day is cancelled.
   */
  async reconcile(): Promise<{ reconciled: number; voided: number }> {
    const now = this.now();
    const open = await this.deps.charges.listOpenCharges(new Date(now.getTime() - RECONCILE_AFTER_MS), this.batch);
    let reconciled = 0;
    let voided = 0;
    for (const c of open) {
      if (c.status !== 'PENDING' && c.status !== 'UNKNOWN') continue;
      const age = now.getTime() - new Date(c.createdAt).getTime();
      if (!c.paymentIntentId) {
        // A renewal with no payment started is retried by the renewal run itself, never cancelled here.
        if (c.status === 'PENDING' && c.kind !== 'RENEWAL' && age > ABANDON_AFTER_MS) {
          if (await this.deps.charges.transition(c.chargeId, ['PENDING'], 'VOID', { failureReason: 'Checkout abandoned' })) voided++;
        }
        continue;
      }
      const st = await this.deps.payments.chargeIntentStatus(c.paymentIntentId, c.tenantId).catch(() => null);
      if (!st) continue;
      if (st.status === 'succeeded') {
        await this.applyPaid(c);
        reconciled++;
      } else if (st.status === 'requires_capture' && (c.status === 'UNKNOWN' || c.kind === 'RENEWAL')) {
        // A renewal was authorised on the saved card and the run stopped before taking it: finish it.
        await this.deps.payments.captureIntent(c.paymentIntentId, c.subtotalMinor + c.taxMinor);
        await this.applyPaid(c);
        reconciled++;
      } else if (st.status === 'canceled' || (st.status === 'requires_payment_method' && c.status === 'UNKNOWN')) {
        if (await this.deps.charges.transition(c.chargeId, ['PENDING', 'UNKNOWN'], 'FAILED', { failureReason: `Payment ${st.status}` })) reconciled++;
      } else if (c.status === 'PENDING' && age > ABANDON_AFTER_MS) {
        await this.deps.payments.cancelIntent(c.paymentIntentId).catch(() => undefined);
        if (await this.deps.charges.transition(c.chargeId, ['PENDING'], 'VOID', { failureReason: 'Checkout abandoned' })) voided++;
      }
    }
    return { reconciled, voided };
  }

  // ----------------------------------------------------------------- views

  /** Finance: the newest payments across all customers, with the site's name and the customer's email. */
  async listForAdmin(limit = 100, status?: ZalfieChargeRecord['status']): Promise<AdminZalfieChargeDto[]> {
    const rows = await this.deps.charges.listRecentCharges(Math.min(Math.max(limit, 1), 200), status);
    const invoices = await this.deps.store.listInvoicesForZalfieCharges(rows.map((c) => c.chargeId));
    const out: AdminZalfieChargeDto[] = [];
    for (const c of rows) {
      const domain = await this.deps.store.getDomain(c.tenantId, c.domainId).catch(() => null);
      const owner = await this.deps.store.findOwnerEmailByTenant(c.tenantId).catch(() => null);
      out.push({
        ...dto(c, invoices.find((i) => i.zalfieChargeId === c.chargeId && i.kind === 'INVOICE')?.number ?? null),
        tenantId: c.tenantId,
        domainId: c.domainId,
        domainName: domain?.nameULabel ?? null,
        customerEmail: owner?.email ?? null,
        failureReason: c.failureReason,
      });
    }
    return out;
  }

  async getBilling(tenantId: string, domainId: string): Promise<ZalfieBillingView> {
    const entitlement = await this.deps.entitlementService.getEffective(tenantId, domainId);
    const charges = (await this.deps.charges.listChargesForDomain(tenantId, domainId, 50)).filter((c) => c.status !== 'VOID');
    const invoices = await this.deps.store.listInvoicesForZalfieCharges(charges.map((c) => c.chargeId));
    const numberOf = (id: string) => invoices.find((i) => i.zalfieChargeId === id && i.kind === 'INVOICE')?.number ?? null;
    let nextRenewal: ZalfieBillingView['nextRenewal'] = null;
    const ent = await this.deps.entitlements.getEntitlementByDomain(tenantId, domainId);
    if (ent?.source === 'purchase' && ent.periodEnd && !ent.cancelAtPeriodEnd && (entitlement.state === 'paid' || entitlement.state === 'grace')) {
      const sku = ent.pendingPlanSku ?? ent.planSku;
      const term = (ent.pendingTerm ?? ent.term) as ZalfieChargeTerm;
      const plan = await this.deps.catalog.getPlanSnapshot(sku, term).catch(() => null);
      if (plan) nextRenewal = { at: ent.periodEnd, plan: { sku, term }, priceMinor: plan.priceMinor, currency: plan.currency };
    }
    return { entitlement, charges: charges.map((c) => dto(c, numberOf(c.chargeId))), nextRenewal };
  }

  async invoicePdf(tenantId: string, chargeId: string, kind: 'INVOICE' | 'CREDIT_NOTE' = 'INVOICE') {
    if (!this.deps.invoices) throw new ProblemError(503, 'INVOICES_UNAVAILABLE', 'Invoices are not configured');
    const charge = await this.deps.charges.getCharge(tenantId, chargeId);
    if (!charge) throw new ProblemError(404, 'ZALFIE_CHARGE_NOT_FOUND', 'Payment not found');
    return this.deps.invoices.pdfForZalfieCharge(await this.invoiceInput(charge), kind);
  }

  private async invoiceInput(c: ZalfieChargeRecord): Promise<ZalfieChargeForInvoice> {
    const domain = await this.deps.store.getDomain(c.tenantId, c.domainId).catch(() => null);
    return {
      chargeId: c.chargeId,
      tenantId: c.tenantId,
      kind: c.kind,
      planName: planName(c.planSku),
      term: c.term,
      domainName: domain?.nameULabel ?? 'your domain',
      periodEnd: c.periodEnd,
      subtotalMinor: c.subtotalMinor,
      taxMinor: c.taxMinor,
      prorationCreditMinor: c.prorationCreditMinor,
      currency: c.currency,
      status: c.status,
      paymentIntentId: c.paymentIntentId,
    };
  }

  private async issueInvoice(c: ZalfieChargeRecord): Promise<void> {
    if (!this.deps.invoices) return;
    try {
      await this.deps.invoices.ensureForZalfieCharge(await this.invoiceInput(c));
    } catch (err) {
      // The payment is already taken and applied. An invoice that fails now is issued on the next view.
      this.opts.logger?.error(`[zalfie-billing] invoice for ${c.chargeId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async issueCreditNote(c: ZalfieChargeRecord): Promise<void> {
    if (!this.deps.invoices) return;
    try {
      await this.deps.invoices.ensureForZalfieCharge(await this.invoiceInput(c), 'CREDIT_NOTE');
    } catch (err) {
      this.opts.logger?.error(`[zalfie-billing] credit note for ${c.chargeId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async notify(tenantId: string, title: string, detail: string, actionRequired = false): Promise<void> {
    await this.deps.store
      .createNotification({ tenantId, category: 'billing', title, detail, targetRoute: '/domains', actionRequired })
      .catch(() => undefined);
    // The email never blocks or fails the billing work it reports on.
    await this.deps.notices?.send(tenantId, title, detail).catch((err: unknown) => {
      this.opts.logger?.error(`[zalfie-billing] notice email for ${tenantId}: ${err instanceof Error ? err.message : String(err)}`);
    });
  }
}
