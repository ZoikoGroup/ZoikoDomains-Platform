// Zalfie plan catalog service (ZC-01). All prices, credits and limits come from the database.
import { ProblemError } from '../services/errors.js';
import {
  ZALFIE_SKUS,
  type ZalfieCatalogStore,
  type ZalfieGate,
  type ZalfiePackRecord,
  type ZalfiePlanInput,
  type ZalfiePlanRecord,
  type ZalfieSku,
  type ZalfieTerm,
} from './store.js';

export interface ZalfieCatalogOptions {
  /** Release gates that are open for sale. Plans on any other gate show as "coming soon". Default: R2 only. */
  openGates?: readonly ZalfieGate[];
  /** Master switch for selling paid plans. Off by default: the catalog can be read but nothing can be bought. */
  paidEnabled?: boolean;
  /** Master switch for top-up packs. Off by default. */
  packsEnabled?: boolean;
  now?: () => Date;
}

export interface ZalfiePlanDto {
  planId: string;
  sku: ZalfieSku;
  version: number;
  term: ZalfieTerm;
  currency: string;
  /** Charged per billing period (minor units). For annual: the whole year. */
  priceMinor: number;
  /** Display price per month (minor units). */
  monthlyEquivalentMinor: number;
  releaseGate: ZalfieGate;
  unitsPerMonth: number;
  setupGenerations: number;
  siteLimit: number;
  hostingQuota: Record<string, unknown>;
  features: string[];
  /** Annual plans only: percent saved against twelve monthly payments, one decimal place. */
  annualSavingsPercent: number | null;
  /** True only when its gate is open, paid sales are on and the plan is active. Preview is never "purchasable". */
  purchasable: boolean;
  /** Shown but not yet sellable. */
  comingSoon: boolean;
}

export interface ZalfiePackDto {
  code: string;
  currency: string;
  units: number;
  priceMinor: number;
  validityMonths: number;
}

export interface ZalfieCatalogDto {
  market: string;
  currency: string;
  paidEnabled: boolean;
  plans: ZalfiePlanDto[];
  packs: ZalfiePackDto[];
}

/** A frozen copy of a plan's price at order time. Later price changes never alter an existing order. */
export interface ZalfiePlanSnapshot {
  planId: string;
  sku: ZalfieSku;
  version: number;
  market: string;
  currency: string;
  term: ZalfieTerm;
  priceMinor: number;
  monthlyEquivalentMinor: number;
  taxClass: string;
  unitsPerMonth: number;
  setupGenerations: number;
  siteLimit: number;
  hostingQuota: Readonly<Record<string, unknown>>;
  capturedAt: string;
}

export const DEFAULT_MARKET = 'US';
export const DEFAULT_CURRENCY = 'USD';

/** Percent saved by paying annually instead of twelve monthly payments, rounded to one decimal. */
export function annualSavingsPercent(monthlyMinor: number, annualMinor: number): number {
  const twelve = monthlyMinor * 12;
  if (twelve <= 0) return 0;
  return Math.round(((twelve - annualMinor) / twelve) * 1000) / 10;
}

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object') {
    Object.values(v as object).forEach(deepFreeze);
    Object.freeze(v);
  }
  return v;
}

export class ZalfieCatalogService {
  private readonly openGates: ReadonlySet<ZalfieGate>;
  private readonly paidEnabled: boolean;
  private readonly packsEnabled: boolean;
  private readonly now: () => Date;

  constructor(
    private readonly store: ZalfieCatalogStore,
    opts: ZalfieCatalogOptions = {},
  ) {
    this.openGates = new Set(opts.openGates ?? ['R2']);
    this.paidEnabled = opts.paidEnabled ?? false;
    this.packsEnabled = opts.packsEnabled ?? false;
    this.now = opts.now ?? (() => new Date());
  }

  private inWindow(p: ZalfiePlanRecord, at: Date): boolean {
    if (p.effectiveFrom && new Date(p.effectiveFrom) > at) return false;
    if (p.effectiveTo && new Date(p.effectiveTo) <= at) return false;
    return true;
  }

  /** Every plan version that is approved or active and dated for today. Drafts and retired plans are never included. */
  private async eligiblePlans(market: string, currency: string): Promise<ZalfiePlanRecord[]> {
    const at = this.now();
    const all = await this.store.listPlans({ market, currency });
    return all.filter((p) => (p.status === 'approved' || p.status === 'active') && this.inWindow(p, at));
  }

  /** Plans a customer may see: the newest eligible version of each plan and term. */
  private async visiblePlans(market: string, currency: string): Promise<ZalfiePlanRecord[]> {
    const visible = await this.eligiblePlans(market, currency);
    // If several versions of a plan are visible, only the newest per sku and term counts.
    const newest = new Map<string, ZalfiePlanRecord>();
    for (const p of visible) {
      const key = `${p.sku}|${p.term}`;
      const cur = newest.get(key);
      if (!cur || p.version > cur.version) newest.set(key, p);
    }
    return [...newest.values()];
  }

  private isPurchasable(p: ZalfiePlanRecord): boolean {
    return p.sku !== 'preview' && p.status === 'active' && this.paidEnabled && this.openGates.has(p.releaseGate);
  }

  async getCatalog(market = DEFAULT_MARKET, currency = DEFAULT_CURRENCY): Promise<ZalfieCatalogDto> {
    const plans = await this.visiblePlans(market, currency);
    // Savings compare an annual plan with the monthly plan of the SAME version, never a newer or older price.
    // Older monthly versions are not shown, but they are still used here so the older annual plan can be compared.
    const monthlyByVersion = new Map<string, number>();
    for (const p of await this.eligiblePlans(market, currency)) if (p.term === 'monthly') monthlyByVersion.set(`${p.sku}|${p.version}`, p.priceMinor);

    const order = (s: ZalfieSku) => ZALFIE_SKUS.indexOf(s);
    const termOrder = (t: ZalfieTerm) => ['none', 'annual', 'monthly'].indexOf(t);
    const dtos: ZalfiePlanDto[] = plans
      .sort((a, b) => order(a.sku) - order(b.sku) || termOrder(a.term) - termOrder(b.term))
      .map((p) => {
        const monthly = monthlyByVersion.get(`${p.sku}|${p.version}`);
        const purchasable = this.isPurchasable(p);
        return {
          planId: p.planId,
          sku: p.sku,
          version: p.version,
          term: p.term,
          currency: p.currency,
          priceMinor: p.priceMinor,
          monthlyEquivalentMinor: p.monthlyEquivalentMinor,
          releaseGate: p.releaseGate,
          unitsPerMonth: p.unitsPerMonth,
          setupGenerations: p.setupGenerations,
          siteLimit: p.siteLimit,
          hostingQuota: p.hostingQuota,
          features: p.features,
          annualSavingsPercent: p.term === 'annual' && monthly ? annualSavingsPercent(monthly, p.priceMinor) : null,
          purchasable,
          comingSoon: p.sku !== 'preview' && !purchasable && !this.openGates.has(p.releaseGate),
        };
      });

    let packs: ZalfiePackDto[] = [];
    if (this.packsEnabled) {
      packs = (await this.store.listPacks({ market, currency }))
        .filter((k: ZalfiePackRecord) => k.status === 'active')
        .map((k) => ({ code: k.code, currency: k.currency, units: k.units, priceMinor: k.priceMinor, validityMonths: k.validityMonths }));
    }
    return { market, currency, paidEnabled: this.paidEnabled, plans: dtos, packs };
  }

  /** Freeze today's price for an order. Refuses anything that cannot be bought right now. */
  async getPlanSnapshot(
    sku: ZalfieSku,
    term: ZalfieTerm,
    market = DEFAULT_MARKET,
    currency = DEFAULT_CURRENCY,
  ): Promise<ZalfiePlanSnapshot> {
    if (sku === 'preview') throw new ProblemError(400, 'ZALFIE_PLAN_NOT_PURCHASABLE', 'The free preview is not sold');
    if (!this.paidEnabled) throw new ProblemError(409, 'ZALFIE_SALES_CLOSED', 'Zalfie plans are not on sale yet');
    const plan = (await this.visiblePlans(market, currency)).find((p) => p.sku === sku && p.term === term);
    if (!plan || !this.isPurchasable(plan)) {
      throw new ProblemError(409, 'ZALFIE_PLAN_UNAVAILABLE', 'This plan is not available to buy');
    }
    return deepFreeze({
      planId: plan.planId,
      sku: plan.sku,
      version: plan.version,
      market: plan.market,
      currency: plan.currency,
      term: plan.term,
      priceMinor: plan.priceMinor,
      monthlyEquivalentMinor: plan.monthlyEquivalentMinor,
      taxClass: plan.taxClass,
      unitsPerMonth: plan.unitsPerMonth,
      setupGenerations: plan.setupGenerations,
      siteLimit: plan.siteLimit,
      hostingQuota: structuredClone(plan.hostingQuota),
      capturedAt: this.now().toISOString(),
    });
  }

  // ---------------------------------------------------------------- admin

  async listPlansForAdmin(): Promise<ZalfiePlanRecord[]> {
    return this.store.listPlans();
  }

  async listPlanHistory(planId: string) {
    return this.store.listPlanAudit(planId);
  }

  /** Check a plan's numbers are internally consistent before it is stored. */
  private validate(input: ZalfiePlanInput): void {
    const bad = (m: string) => new ProblemError(400, 'ZALFIE_PLAN_INVALID', m);
    if (input.term === 'none' && (input.priceMinor !== 0 || input.monthlyEquivalentMinor !== 0)) throw bad('A plan with no term must be free');
    if (input.term === 'monthly' && input.monthlyEquivalentMinor !== input.priceMinor) throw bad('A monthly plan\'s monthly price must equal its price');
    if (input.term === 'annual' && input.monthlyEquivalentMinor * 12 !== input.priceMinor) {
      throw bad('An annual plan\'s total must be exactly twelve times its monthly equivalent');
    }
    if (input.sku === 'preview' && input.term !== 'none') throw bad('The preview is free and has no term');
    if (input.sku !== 'preview' && input.term === 'none') throw bad('Paid plans need a monthly or annual term');
    if (input.sku === 'app' && input.status !== 'draft') throw bad('Applications has no price book yet and must stay a draft');
    if (input.effectiveFrom && input.effectiveTo && new Date(input.effectiveTo) <= new Date(input.effectiveFrom)) {
      throw bad('effectiveTo must be after effectiveFrom');
    }
  }

  /**
   * Create or change a plan. A plan that is approved or active can only change status (for example retire it):
   * a new price or allowance needs a new version, so existing orders keep the price they were quoted.
   */
  async savePlan(actor: string, input: ZalfiePlanInput): Promise<ZalfiePlanRecord> {
    this.validate(input);
    const existing = (await this.store.listPlans({ market: input.market, currency: input.currency })).find(
      (p) => p.sku === input.sku && p.version === input.version && p.term === input.term,
    );
    if (existing && (existing.status === 'approved' || existing.status === 'active')) {
      const same =
        existing.priceMinor === input.priceMinor &&
        existing.monthlyEquivalentMinor === input.monthlyEquivalentMinor &&
        existing.unitsPerMonth === input.unitsPerMonth &&
        existing.setupGenerations === input.setupGenerations &&
        existing.siteLimit === input.siteLimit &&
        existing.releaseGate === input.releaseGate &&
        existing.taxClass === input.taxClass;
      if (!same) {
        throw new ProblemError(409, 'ZALFIE_PLAN_LOCKED', 'An approved plan cannot be changed. Create a new version instead');
      }
    }
    const becomesApproved = input.status === 'approved' || input.status === 'active';
    const wasApproved = existing && (existing.status === 'approved' || existing.status === 'active');
    const approvedBy = becomesApproved ? (wasApproved ? existing!.approvedBy : actor) : null;
    const approvedAt = becomesApproved ? (wasApproved ? existing!.approvedAt : this.now().toISOString()) : null;
    const saved = await this.store.upsertPlan({ ...input, approvedBy, approvedAt });
    await this.store.appendPlanAudit({
      planId: saved.planId,
      actor,
      action: existing ? (existing.status !== saved.status ? `STATUS_${existing.status}_TO_${saved.status}` : 'UPDATED') : 'CREATED',
      before: existing ?? null,
      after: saved,
    });
    return saved;
  }
}
