// Storage for Zalfie entitlements and free trials. Same pattern as the catalog store.
import { randomUUID } from 'node:crypto';
import type { ZalfieSku, ZalfieTerm } from './store.js';

export type ZalfieEntitlementStatus = 'active' | 'grace' | 'lapsed' | 'cancelled';
export type ZalfieEntitlementSource = 'purchase' | 'bundle' | 'legacy_free';

export interface ZalfieEntitlementRecord {
  entitlementId: string;
  tenantId: string;
  domainId: string;
  planSku: ZalfieSku;
  planVersion: number;
  term: ZalfieTerm;
  status: ZalfieEntitlementStatus;
  source: ZalfieEntitlementSource;
  bundleSku: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  graceUntil: string | null;
  nextCreditRefreshAt: string | null;
  cancelAtPeriodEnd: boolean;
  exportUntil: string | null;
  /** A downgrade the customer asked for. It takes effect when the paid term ends. */
  pendingPlanSku: ZalfieSku | null;
  pendingPlanVersion: number | null;
  pendingTerm: ZalfieTerm | null;
  lastRenewalAttemptAt: string | null;
  createdAt: string;
  updatedAt: string;
}

type NewerFields = 'pendingPlanSku' | 'pendingPlanVersion' | 'pendingTerm' | 'lastRenewalAttemptAt';
/** What is stored. The fields added in migration 082 may be left out and then default to none. */
export type ZalfieEntitlementInput = Omit<ZalfieEntitlementRecord, 'entitlementId' | 'createdAt' | 'updatedAt' | NewerFields> &
  Partial<Pick<ZalfieEntitlementRecord, NewerFields>>;

export interface ZalfieTrialRecord {
  trialId: string;
  /** Lower-case ASCII domain name. A name can only ever have one trial. */
  domainName: string;
  domainId: string | null;
  tenantId: string;
  startedAt: string;
  expiresAt: string;
  refinementsUsed: number;
  internalCostMicros: number;
  /** One-way hash of the network address the trial was started from. Never the address itself. */
  startIpHash: string | null;
  /** When the draft of an expired, never-bought preview was deleted (null until then). */
  draftPurgedAt: string | null;
}

export interface StartTrialInput {
  domainName: string;
  domainId: string;
  tenantId: string;
  startedAt: string;
  expiresAt: string;
  startIpHash?: string | null;
}

export interface ZalfieEntitlementStore {
  /** The domain's current entitlement, only if it belongs to this tenant. */
  getEntitlementByDomain(tenantId: string, domainId: string): Promise<ZalfieEntitlementRecord | null>;
  /** Create or replace the domain's entitlement. Throws if the domain's entitlement belongs to another tenant. */
  upsertEntitlement(input: ZalfieEntitlementInput): Promise<ZalfieEntitlementRecord>;
  /** The trial for a domain name, whoever started it. */
  getTrialByDomainName(domainName: string): Promise<ZalfieTrialRecord | null>;
  /**
   * Start the trial for a name. Atomic: if the name already has a trial (running or finished, any account),
   * nothing changes and `created` is false.
   */
  startTrial(input: StartTrialInput): Promise<{ trial: ZalfieTrialRecord; created: boolean }>;
  /** How many trials were started from one (hashed) network address since a time. */
  countTrialsStartedByIp(ipHash: string, since: Date): Promise<number>;
  /** Previews that ended before `before`, were never bought (no plan record for the site) and whose draft is still there. */
  listUnconvertedTrialsExpiredBefore(before: Date, limit: number): Promise<ZalfieTrialRecord[]>;
  markTrialPurged(trialId: string, at: Date): Promise<void>;
  /** Plans bought by customers (not free-of-charge legacy sites), for Finance counts. */
  listPurchaseEntitlements(limit: number): Promise<ZalfieEntitlementRecord[]>;
  /** Previews started in [from, to), and how many of those sites later bought a plan. Plus previews running now. */
  getTrialFunnel(from: Date, to: Date, now: Date): Promise<{ started: number; converted: number; runningNow: number }>;
  /** Paid (bought) entitlements whose paid period ends before `before` and that are not yet lapsed. For renewals and lapsing. */
  listPeriodEnding(before: Date, limit: number): Promise<ZalfieEntitlementRecord[]>;
  /** Paid entitlements whose monthly credit refresh is due (soonest first). Grandfathered free sites are never included. */
  listDueForCreditRefresh(now: Date, limit: number): Promise<ZalfieEntitlementRecord[]>;
}

const clone = <T>(v: T): T => structuredClone(v);

export class MemoryZalfieEntitlementStore implements ZalfieEntitlementStore {
  private entitlements = new Map<string, ZalfieEntitlementRecord>(); // by domainId
  private trials = new Map<string, ZalfieTrialRecord>(); // by domainName

  async getEntitlementByDomain(tenantId: string, domainId: string): Promise<ZalfieEntitlementRecord | null> {
    const e = this.entitlements.get(domainId);
    return e && e.tenantId === tenantId ? clone(e) : null;
  }

  async upsertEntitlement(input: ZalfieEntitlementInput): Promise<ZalfieEntitlementRecord> {
    const now = new Date().toISOString();
    const existing = this.entitlements.get(input.domainId);
    if (existing && existing.tenantId !== input.tenantId) {
      throw new Error('The domain\'s entitlement belongs to another account');
    }
    const record: ZalfieEntitlementRecord = {
      ...clone(input),
      pendingPlanSku: input.pendingPlanSku ?? null,
      pendingPlanVersion: input.pendingPlanVersion ?? null,
      pendingTerm: input.pendingTerm ?? null,
      lastRenewalAttemptAt: input.lastRenewalAttemptAt ?? null,
      entitlementId: existing?.entitlementId ?? randomUUID(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.entitlements.set(input.domainId, record);
    return clone(record);
  }

  async listDueForCreditRefresh(now: Date, limit: number): Promise<ZalfieEntitlementRecord[]> {
    return [...this.entitlements.values()]
      .filter(
        (e) =>
          e.source !== 'legacy_free' &&
          (e.status === 'active' || e.status === 'cancelled') &&
          e.nextCreditRefreshAt !== null &&
          Date.parse(e.nextCreditRefreshAt) <= now.getTime(),
      )
      .sort((a, b) => a.nextCreditRefreshAt!.localeCompare(b.nextCreditRefreshAt!))
      .slice(0, limit)
      .map(clone);
  }

  async listPeriodEnding(before: Date, limit: number): Promise<ZalfieEntitlementRecord[]> {
    return [...this.entitlements.values()]
      .filter(
        (e) =>
          e.source === 'purchase' &&
          (e.status === 'active' || e.status === 'grace' || e.status === 'cancelled') &&
          e.periodEnd !== null &&
          Date.parse(e.periodEnd) <= before.getTime(),
      )
      .sort((a, b) => a.periodEnd!.localeCompare(b.periodEnd!))
      .slice(0, limit)
      .map(clone);
  }

  async countTrialsStartedByIp(ipHash: string, since: Date): Promise<number> {
    return [...this.trials.values()].filter((t) => t.startIpHash === ipHash && Date.parse(t.startedAt) >= since.getTime()).length;
  }

  async listUnconvertedTrialsExpiredBefore(before: Date, limit: number): Promise<ZalfieTrialRecord[]> {
    return [...this.trials.values()]
      .filter((t) => t.draftPurgedAt === null && t.domainId !== null && Date.parse(t.expiresAt) < before.getTime() && !this.entitlements.has(t.domainId))
      .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt))
      .slice(0, limit)
      .map(clone);
  }

  async listPurchaseEntitlements(limit: number): Promise<ZalfieEntitlementRecord[]> {
    return [...this.entitlements.values()].filter((e) => e.source === 'purchase').slice(0, limit).map(clone);
  }

  async getTrialFunnel(from: Date, to: Date, now: Date): Promise<{ started: number; converted: number; runningNow: number }> {
    const all = [...this.trials.values()];
    const inRange = all.filter((t) => Date.parse(t.startedAt) >= from.getTime() && Date.parse(t.startedAt) < to.getTime());
    return {
      started: inRange.length,
      converted: inRange.filter((t) => t.domainId !== null && this.entitlements.get(t.domainId)?.source === 'purchase').length,
      runningNow: all.filter((t) => Date.parse(t.expiresAt) > now.getTime() && !(t.domainId !== null && this.entitlements.has(t.domainId))).length,
    };
  }

  async markTrialPurged(trialId: string, at: Date): Promise<void> {
    for (const t of this.trials.values()) if (t.trialId === trialId) t.draftPurgedAt = at.toISOString();
  }

  async getTrialByDomainName(domainName: string): Promise<ZalfieTrialRecord | null> {
    const t = this.trials.get(domainName.toLowerCase());
    return t ? clone(t) : null;
  }

  async startTrial(input: StartTrialInput): Promise<{ trial: ZalfieTrialRecord; created: boolean }> {
    const key = input.domainName.toLowerCase();
    const existing = this.trials.get(key);
    if (existing) return { trial: clone(existing), created: false };
    const trial: ZalfieTrialRecord = {
      trialId: randomUUID(),
      domainName: key,
      domainId: input.domainId,
      tenantId: input.tenantId,
      startedAt: input.startedAt,
      expiresAt: input.expiresAt,
      refinementsUsed: 0,
      internalCostMicros: 0,
      startIpHash: input.startIpHash ?? null,
      draftPurgedAt: null,
    };
    this.trials.set(key, trial);
    return { trial: clone(trial), created: true };
  }
}
