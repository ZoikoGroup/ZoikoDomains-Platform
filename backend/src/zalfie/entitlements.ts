// The one place that decides what a customer may do with Zalfie on a domain.
// The rest of the app asks canGenerate / canPublish / canUseCustomDomain and never reads plan names itself.
import type { DomainRecord } from '../store/types.js';
import { ProblemError } from '../services/errors.js';
import type { ZalfieEntitlementRecord, ZalfieEntitlementStore, ZalfieTrialRecord } from './entitlement-store.js';
import type { ZalfieSku, ZalfieTerm } from './store.js';

export type ZalfieAccessState =
  | 'none' // nothing yet: may start the free preview
  | 'trial' // free private preview is running
  | 'trial_expired'
  | 'paid'
  | 'grace' // a renewal payment failed; service continues for a short while
  | 'lapsed' // paid period ended without renewal, or the plan was cancelled
  | 'legacy_free'; // website published before charging existed; keeps working

export interface ZalfieAccess {
  canStartTrial: boolean;
  canGenerate: boolean;
  canPublish: boolean;
  canUseCustomDomain: boolean;
  /** The published site is served to visitors. */
  siteLive: boolean;
}

/** Every rule in one table, so a policy change is one edit. */
export const ACCESS_BY_STATE: Readonly<Record<ZalfieAccessState, ZalfieAccess>> = {
  none: { canStartTrial: true, canGenerate: true, canPublish: false, canUseCustomDomain: false, siteLive: false },
  trial: { canStartTrial: false, canGenerate: true, canPublish: false, canUseCustomDomain: false, siteLive: false },
  trial_expired: { canStartTrial: false, canGenerate: false, canPublish: false, canUseCustomDomain: false, siteLive: false },
  paid: { canStartTrial: false, canGenerate: true, canPublish: true, canUseCustomDomain: true, siteLive: true },
  grace: { canStartTrial: false, canGenerate: true, canPublish: true, canUseCustomDomain: true, siteLive: true },
  lapsed: { canStartTrial: false, canGenerate: false, canPublish: false, canUseCustomDomain: false, siteLive: false },
  legacy_free: { canStartTrial: false, canGenerate: true, canPublish: true, canUseCustomDomain: true, siteLive: true },
};

export interface ZalfieEffectiveEntitlement {
  domainId: string;
  state: ZalfieAccessState;
  access: ZalfieAccess;
  plan: { sku: ZalfieSku; version: number; term: ZalfieTerm } | null;
  /** End of the paid period, grace period or trial, whichever applies. */
  endsAt: string | null;
  nextCreditRefreshAt: string | null;
  cancelAtPeriodEnd: boolean;
  /** A lapsed customer can still export their site until this date. */
  exportUntil: string | null;
  /** The website can be downloaded now: an active plan, a grandfathered site, or a plan that ended within the export period. */
  canExport: boolean;
  trial: { trialId: string; startedAt: string; expiresAt: string; refinementsUsed: number } | null;
  /** End of the current paid period (not the grace period). */
  periodEnd: string | null;
  /** A downgrade that takes effect when the paid term ends. */
  pendingChange: { sku: ZalfieSku; term: ZalfieTerm } | null;
}

export interface ZalfieDomainLookup {
  getDomain(tenantId: string, domainId: string): Promise<DomainRecord | null>;
}

export interface ZalfieEntitlementOptions {
  trialDays?: number;
  /** After a renewal payment fails, how long the site keeps working. Default 7. */
  graceDays?: number;
  /** After a plan ends, how long the customer can still export the site. Default 90 (Legal to confirm). */
  exportDays?: number;
  now?: () => Date;
}

export const DEFAULT_TRIAL_DAYS = 30;
export const DEFAULT_GRACE_DAYS = 7;
export const DEFAULT_EXPORT_DAYS = 90;

export class ZalfieEntitlementService {
  private readonly trialDays: number;
  private readonly graceDays: number;
  private readonly exportDays: number;
  private readonly now: () => Date;

  constructor(
    private readonly store: ZalfieEntitlementStore,
    private readonly domains: ZalfieDomainLookup,
    opts: ZalfieEntitlementOptions = {},
  ) {
    this.trialDays = opts.trialDays ?? DEFAULT_TRIAL_DAYS;
    this.graceDays = opts.graceDays ?? DEFAULT_GRACE_DAYS;
    this.exportDays = opts.exportDays ?? DEFAULT_EXPORT_DAYS;
    this.now = opts.now ?? (() => new Date());
  }

  private async ownedDomain(tenantId: string, domainId: string): Promise<DomainRecord> {
    // Same answer whether the domain does not exist or belongs to someone else.
    const d = await this.domains.getDomain(tenantId, domainId);
    if (!d) throw new ProblemError(404, 'DOMAIN_NOT_FOUND', 'Domain not found');
    return d;
  }

  /** What this customer may do on this domain right now. */
  async getEffective(tenantId: string, domainId: string): Promise<ZalfieEffectiveEntitlement> {
    const domain = await this.ownedDomain(tenantId, domainId);
    const at = this.now();
    const entitlement = await this.store.getEntitlementByDomain(tenantId, domainId);
    const trial = await this.store.getTrialByDomainName(domain.nameALabel);
    // A trial that belongs to the same name but another account is not this customer's trial.
    const myTrial = trial && trial.tenantId === tenantId ? trial : null;
    const otherTrial = trial && trial.tenantId !== tenantId ? trial : null;

    if (entitlement) {
      const state = this.entitlementState(entitlement, at);
      return this.build(domainId, state, entitlement, myTrial);
    }
    if (myTrial) {
      const state: ZalfieAccessState = new Date(myTrial.expiresAt) > at ? 'trial' : 'trial_expired';
      return this.build(domainId, state, null, myTrial);
    }
    // The name already used its free trial on another account: no second one.
    if (otherTrial) return this.build(domainId, 'trial_expired', null, null);
    return this.build(domainId, 'none', null, null);
  }

  private entitlementState(e: ZalfieEntitlementRecord, at: Date): ZalfieAccessState {
    if (e.source === 'legacy_free') return e.status === 'active' ? 'legacy_free' : 'lapsed';
    const end = e.periodEnd ? new Date(e.periodEnd) : null;
    if (e.status === 'active') {
      if (!end || end > at) return 'paid';
      // The paid period ended. A customer who asked to cancel stops now; otherwise the renewal payment is late or
      // failed, and the site keeps working for the grace period (worked out from the dates, so there is no gap
      // while the billing job catches up).
      if (e.cancelAtPeriodEnd) return 'lapsed';
      return this.graceEnd(e) > at ? 'grace' : 'lapsed';
    }
    if (e.status === 'grace') return this.graceEnd(e) > at ? 'grace' : 'lapsed';
    // 'cancelled' keeps working until the paid-through date, then stops.
    if (e.status === 'cancelled') return end && end > at ? 'paid' : 'lapsed';
    return 'lapsed';
  }

  /** When the grace period after a missed renewal ends. */
  private graceEnd(e: ZalfieEntitlementRecord): Date {
    if (e.graceUntil) return new Date(e.graceUntil);
    const end = e.periodEnd ? new Date(e.periodEnd) : new Date(0);
    return new Date(end.getTime() + this.graceDays * 24 * 60 * 60 * 1000);
  }

  /** The last day export is offered: a set date if one was stored, otherwise from when service stopped. */
  private exportDeadline(e: ZalfieEntitlementRecord): string | null {
    if (e.exportUntil) return e.exportUntil;
    if (!e.periodEnd) return null;
    const stopped = e.status === 'cancelled' || e.cancelAtPeriodEnd ? new Date(e.periodEnd) : this.graceEnd(e);
    return new Date(stopped.getTime() + this.exportDays * 24 * 60 * 60 * 1000).toISOString();
  }

  private build(
    domainId: string,
    state: ZalfieAccessState,
    e: ZalfieEntitlementRecord | null,
    trial: ZalfieTrialRecord | null,
  ): ZalfieEffectiveEntitlement {
    const exportUntil = state === 'lapsed' && e && e.source !== 'legacy_free' ? this.exportDeadline(e) : null;
    const endsAt = e ? (state === 'grace' ? this.graceEnd(e).toISOString() : e.periodEnd) : (trial?.expiresAt ?? null);
    return {
      domainId,
      state,
      access: { ...ACCESS_BY_STATE[state] },
      plan: e ? { sku: e.planSku, version: e.planVersion, term: e.term } : null,
      endsAt,
      nextCreditRefreshAt: e?.nextCreditRefreshAt ?? null,
      cancelAtPeriodEnd: e?.cancelAtPeriodEnd ?? false,
      exportUntil,
      canExport:
        state === 'paid' || state === 'grace' || state === 'legacy_free' || (state === 'lapsed' && exportUntil !== null && new Date(exportUntil) > this.now()),
      trial: trial ? { trialId: trial.trialId, startedAt: trial.startedAt, expiresAt: trial.expiresAt, refinementsUsed: trial.refinementsUsed } : null,
      periodEnd: e?.periodEnd ?? null,
      pendingChange: e?.pendingPlanSku && e.pendingTerm ? { sku: e.pendingPlanSku, term: e.pendingTerm } : null,
    };
  }

  /** How many trials one (hashed) network address started since a time. For the trial rate limit. */
  async trialsStartedByIp(ipHash: string, since: Date): Promise<number> {
    return this.store.countTrialsStartedByIp(ipHash, since);
  }

  /**
   * Stops a publish unless this domain may publish: a paid plan, a grace period, or a site that was free before charging.
   * A free preview (running or ended) and a lapsed plan are refused with a message saying what to do.
   */
  async assertCanPublish(tenantId: string, domainId: string): Promise<void> {
    const e = await this.getEffective(tenantId, domainId);
    if (e.access.canPublish) return;
    const message =
      e.state === 'none' || e.state === 'trial'
        ? 'Publishing needs a paid plan. Your free preview stays private. You can keep editing, and publish as soon as you choose a plan.'
        : e.state === 'trial_expired'
          ? 'The free preview has ended. Choose a plan to publish this site. Your draft is saved.'
          : 'This site\'s plan is not active. Renew or choose a plan to publish. Your draft is saved.';
    throw new ProblemError(403, 'ZALFIE_PUBLISH_NOT_ALLOWED', message, { state: e.state });
  }

  /** The only questions the rest of the app asks. */
  async canGenerate(tenantId: string, domainId: string): Promise<boolean> {
    return (await this.getEffective(tenantId, domainId)).access.canGenerate;
  }
  async canPublish(tenantId: string, domainId: string): Promise<boolean> {
    return (await this.getEffective(tenantId, domainId)).access.canPublish;
  }
  async canUseCustomDomain(tenantId: string, domainId: string): Promise<boolean> {
    return (await this.getEffective(tenantId, domainId)).access.canUseCustomDomain;
  }

  /**
   * Start the free preview for a domain, once. A second call, a re-added domain or a transfer to another
   * account never gives a second trial. Safe to call repeatedly: it returns the existing state.
   */
  async startTrial(
    tenantId: string,
    domainId: string,
    opts: { ipHash?: string | null; /** Runs just before a new preview is created; throw to refuse it. */ guard?: (domainName: string) => Promise<void> } = {},
  ): Promise<{ effective: ZalfieEffectiveEntitlement; created: boolean }> {
    const domain = await this.ownedDomain(tenantId, domainId);
    const current = await this.getEffective(tenantId, domainId);
    if (!current.access.canStartTrial) return { effective: current, created: false };
    if (opts.guard) await opts.guard(domain.nameALabel);
    const started = this.now();
    const expires = new Date(started.getTime() + this.trialDays * 24 * 60 * 60 * 1000);
    const { created } = await this.store.startTrial({
      domainName: domain.nameALabel,
      domainId,
      tenantId,
      startedAt: started.toISOString(),
      expiresAt: expires.toISOString(),
      startIpHash: opts.ipHash ?? null,
    });
    return { effective: await this.getEffective(tenantId, domainId), created };
  }
}
