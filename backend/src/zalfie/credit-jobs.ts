// Background work for the credit ledger: the monthly refresh, and giving back credits held by crashed requests.
import type { ZalfieCreditStore } from './credit-store.js';
import type { ZalfieEntitlementRecord, ZalfieEntitlementStore } from './entitlement-store.js';
import type { ZalfieCatalogStore } from './store.js';

const MINUTE_MS = 60 * 1000;

export interface CreditJobSummary {
  /** Entitlements that received a new month of credits. */
  refreshed: number;
  /** Credits held by requests that never finished, given back. */
  staleReleased: number;
  errors: string[];
}

export interface CreditJobOptions {
  now?: () => Date;
  /** A request holding credits longer than this is treated as crashed. Default 10 minutes. */
  staleAfterMs?: number;
  batchSize?: number;
  log?: (message: string) => void;
}

/** Add months in UTC, keeping the day of month where the month is long enough (Jan 31 + 1 month = Feb 28). */
export function addMonthsUtc(d: Date, months: number): Date {
  const total = d.getUTCMonth() + months;
  const year = d.getUTCFullYear() + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(d.getUTCDate(), lastDay), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()));
}

export class ZalfieCreditJobs {
  private readonly now: () => Date;
  private readonly staleAfterMs: number;
  private readonly batch: number;

  constructor(
    private readonly credits: ZalfieCreditStore,
    private readonly entitlements: ZalfieEntitlementStore,
    private readonly catalog: ZalfieCatalogStore,
    private readonly opts: CreditJobOptions = {},
  ) {
    this.now = opts.now ?? (() => new Date());
    this.staleAfterMs = opts.staleAfterMs ?? 10 * MINUTE_MS;
    this.batch = opts.batchSize ?? 200;
  }

  /** Safe to run as often as you like, and from two servers at once: every grant carries a unique key. */
  async run(): Promise<CreditJobSummary> {
    const summary: CreditJobSummary = { refreshed: 0, staleReleased: 0, errors: [] };
    try {
      summary.staleReleased = await this.releaseStaleHolds();
    } catch (err) {
      summary.errors.push(`stale holds: ${(err as Error).message}`);
    }
    try {
      summary.refreshed = await this.refreshMonthlyCredits();
    } catch (err) {
      summary.errors.push(`refresh: ${(err as Error).message}`);
    }
    return summary;
  }

  async releaseStaleHolds(): Promise<number> {
    const now = this.now();
    const stale = await this.credits.listStaleReserved(new Date(now.getTime() - this.staleAfterMs), this.batch);
    for (const job of stale) await this.credits.release(job.jobId, 'stale_hold', 0, now);
    return stale.length;
  }

  async refreshMonthlyCredits(): Promise<number> {
    const now = this.now();
    const due = await this.entitlements.listDueForCreditRefresh(now, this.batch);
    const plans = await this.catalog.listPlans();
    let refreshed = 0;
    for (const e of due) {
      try {
        if (await this.refreshOne(e, plans, now)) refreshed++;
      } catch (err) {
        // One bad record must not stop the rest. It stays due and is tried again next run.
        this.opts.log?.(`[zalfie] credit refresh failed for entitlement ${e.entitlementId}: ${(err as Error).message}`);
      }
    }
    return refreshed;
  }

  /** Give one site its current month of credits now (used right after a purchase, so nobody waits for the next job run). */
  async refreshEntitlement(e: ZalfieEntitlementRecord): Promise<boolean> {
    return this.refreshOne(e, await this.catalog.listPlans(), this.now());
  }

  private async refreshOne(e: ZalfieEntitlementRecord, plans: Awaited<ReturnType<ZalfieCatalogStore['listPlans']>>, now: Date): Promise<boolean> {
    const plan = plans.find((p) => p.sku === e.planSku && p.version === e.planVersion && p.term === e.term);
    if (!plan) throw new Error(`no plan ${e.planSku} v${e.planVersion} (${e.term})`);
    const periodEnd = e.periodEnd ? new Date(e.periodEnd) : null;
    if (periodEnd && periodEnd <= now) return false; // billing ends the entitlement; no more credits
    // Months are counted from the start of the paid period so a 31st does not drift to the 28th.
    const anchor = new Date(e.periodStart ?? e.nextCreditRefreshAt!);
    let n = 0;
    while (addMonthsUtc(anchor, n + 1) <= now) n++;
    const start = addMonthsUtc(anchor, n);
    const monthEnd = addMonthsUtc(anchor, n + 1);
    const end = periodEnd && periodEnd < monthEnd ? periodEnd : monthEnd;

    if (plan.unitsPerMonth > 0) {
      await this.credits.grant({
        tenantId: e.tenantId,
        domainId: e.domainId,
        kind: 'plan',
        units: plan.unitsPerMonth,
        expiresAt: end.toISOString(), // unused plan credits end here: no rollover
        grantKey: `refresh:${e.entitlementId}:${start.toISOString()}`,
      });
    }
    const next = periodEnd && monthEnd >= periodEnd ? null : monthEnd;
    await this.entitlements.upsertEntitlement({ ...e, nextCreditRefreshAt: next ? next.toISOString() : null });
    return true;
  }
}
