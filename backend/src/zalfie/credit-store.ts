// Storage for Zalfie credit buckets and the usage journal.
// The two implementations must behave the same: reserve, settle and release are each ONE atomic step.
import { randomUUID } from 'node:crypto';

export type CreditBucketKind = 'trial' | 'plan' | 'pack';
export type JournalStatus = 'reserved' | 'settled' | 'released';

export interface CreditBucketRecord {
  bucketId: string;
  tenantId: string;
  domainId: string | null;
  kind: CreditBucketKind;
  granted: number;
  remaining: number;
  expiresAt: string | null;
  grantKey: string | null;
  createdAt: string;
}

export interface JournalRecord {
  jobId: string;
  tenantId: string;
  domainId: string;
  idempotencyKey: string;
  action: string;
  unitsReserved: number;
  unitsSettled: number;
  unitsReleased: number;
  breakdown: Array<{ bucketId: string; units: number }>;
  status: JournalStatus;
  reason: string | null;
  vendorCostMicros: number;
  /** True when the job was run for a free preview (so free-preview spend can be added up). */
  trial: boolean;
  createdAt: string;
  settledAt: string | null;
}

export interface CreditBalance {
  trial: number;
  plan: number;
  pack: number;
  total: number;
  /** The soonest a credit in this balance expires (for "resets on" messages). */
  nextExpiryAt: string | null;
}

export type ReserveOutcome =
  | { kind: 'reserved'; job: JournalRecord }
  | { kind: 'insufficient'; available: number }
  /** The site already has as many jobs of this kind as the free preview allows. Nothing was held. */
  | { kind: 'limit_reached'; used: number }
  /** The same request key was already used. Nothing was charged this time. */
  | { kind: 'replay'; job: JournalRecord };

export interface GrantInput {
  tenantId: string;
  domainId: string | null;
  kind: CreditBucketKind;
  units: number;
  expiresAt: string | null;
  grantKey: string | null;
}

export interface ReserveInput {
  tenantId: string;
  domainId: string;
  idempotencyKey: string;
  action: string;
  units: number;
  now: Date;
  /**
   * Cap on how many jobs of this action one site may ever have (reserved or charged; released ones do not count).
   * Checked in the same atomic step as the hold, so simultaneous requests cannot slip past it.
   */
  limit?: { action: string; max: number };
  /** Mark the job as a free-preview job. */
  trial?: boolean;
}

export interface ZalfieCreditStore {
  /** Add credits. With a grantKey that already exists, nothing is added and `created` is false. */
  grant(input: GrantInput): Promise<{ bucket: CreditBucketRecord; created: boolean }>;
  getBalance(tenantId: string, domainId: string, now: Date): Promise<CreditBalance>;
  /** Hold credits for one job: trial first, then plan, then the pack that expires soonest. All or nothing. */
  reserve(input: ReserveInput): Promise<ReserveOutcome>;
  /** Charge the real amount (never more than reserved) and give the rest back. Safe to repeat. */
  settle(jobId: string, actualUnits: number, vendorCostMicros: number, now: Date): Promise<JournalRecord>;
  /** Give everything back and charge nothing. Safe to repeat, and a no-op on a job already settled. */
  release(jobId: string, reason: string, vendorCostMicros: number, now: Date): Promise<JournalRecord>;
  getJob(jobId: string): Promise<JournalRecord | null>;
  /** Take away the unused trial and plan credits of one site (for example after a refund). Returns how many were removed. */
  revokeDomainCredits(tenantId: string, domainId: string, now: Date): Promise<number>;
  /** What the AI supplier has cost us for one site so far, in millionths of a dollar, including failed attempts. */
  getVendorCostMicros(tenantId: string, domainId: string): Promise<number>;
  /** What the AI supplier cost across all customers for jobs started in [from, to), optionally only free-preview jobs. */
  sumVendorCostMicros(from: Date, to: Date, trialOnly: boolean): Promise<number>;
  /** Jobs still holding credits since before `before`: crashed requests. */
  listStaleReserved(before: Date, limit: number): Promise<JournalRecord[]>;
}

const RANK: Record<CreditBucketKind, number> = { trial: 0, plan: 1, pack: 2 };
const clone = <T>(v: T): T => structuredClone(v);

/** Same order the Postgres query uses: trial, plan, pack; soonest expiry first; no expiry last. */
export function bucketOrder(a: CreditBucketRecord, b: CreditBucketRecord): number {
  if (RANK[a.kind] !== RANK[b.kind]) return RANK[a.kind] - RANK[b.kind];
  const ea = a.expiresAt ? Date.parse(a.expiresAt) : Infinity;
  const eb = b.expiresAt ? Date.parse(b.expiresAt) : Infinity;
  if (ea !== eb) return ea < eb ? -1 : 1;
  return a.bucketId.localeCompare(b.bucketId);
}

export class MemoryZalfieCreditStore implements ZalfieCreditStore {
  private buckets = new Map<string, CreditBucketRecord>();
  private jobs = new Map<string, JournalRecord>();

  private usable(tenantId: string, domainId: string, now: Date): CreditBucketRecord[] {
    return [...this.buckets.values()]
      .filter(
        (b) =>
          b.tenantId === tenantId &&
          (b.domainId === domainId || (b.kind === 'pack' && b.domainId === null)) &&
          b.remaining > 0 &&
          (!b.expiresAt || Date.parse(b.expiresAt) > now.getTime()),
      )
      .sort(bucketOrder);
  }

  async grant(input: GrantInput): Promise<{ bucket: CreditBucketRecord; created: boolean }> {
    if (input.grantKey) {
      const dup = [...this.buckets.values()].find((b) => b.grantKey === input.grantKey);
      if (dup) return { bucket: clone(dup), created: false };
    }
    if (input.units <= 0) throw new Error('A grant must be at least one credit');
    const bucket: CreditBucketRecord = {
      bucketId: randomUUID(), tenantId: input.tenantId, domainId: input.domainId, kind: input.kind,
      granted: input.units, remaining: input.units, expiresAt: input.expiresAt, grantKey: input.grantKey,
      createdAt: new Date().toISOString(),
    };
    this.buckets.set(bucket.bucketId, bucket);
    return { bucket: clone(bucket), created: true };
  }

  async getBalance(tenantId: string, domainId: string, now: Date): Promise<CreditBalance> {
    const usable = this.usable(tenantId, domainId, now);
    const sum = (k: CreditBucketKind) => usable.filter((b) => b.kind === k).reduce((n, b) => n + b.remaining, 0);
    const expiries = usable.map((b) => b.expiresAt).filter((e): e is string => Boolean(e)).sort();
    return { trial: sum('trial'), plan: sum('plan'), pack: sum('pack'), total: usable.reduce((n, b) => n + b.remaining, 0), nextExpiryAt: expiries[0] ?? null };
  }

  // Nothing below awaits between reading and writing, so each method is atomic.
  async reserve(i: ReserveInput): Promise<ReserveOutcome> {
    const dup = [...this.jobs.values()].find((j) => j.tenantId === i.tenantId && j.idempotencyKey === i.idempotencyKey);
    if (dup) return { kind: 'replay', job: clone(dup) };
    if (i.limit) {
      const used = [...this.jobs.values()].filter(
        (j) => j.tenantId === i.tenantId && j.domainId === i.domainId && j.action === i.limit!.action && (j.status === 'reserved' || j.status === 'settled'),
      ).length;
      if (used >= i.limit.max) return { kind: 'limit_reached', used };
    }
    const usable = this.usable(i.tenantId, i.domainId, i.now);
    const available = usable.reduce((n, b) => n + b.remaining, 0);
    if (i.units > available) return { kind: 'insufficient', available };
    let need = i.units;
    const breakdown: JournalRecord['breakdown'] = [];
    for (const b of usable) {
      if (need === 0) break;
      const take = Math.min(b.remaining, need);
      b.remaining -= take;
      need -= take;
      breakdown.push({ bucketId: b.bucketId, units: take });
    }
    const job: JournalRecord = {
      jobId: randomUUID(), tenantId: i.tenantId, domainId: i.domainId, idempotencyKey: i.idempotencyKey, action: i.action,
      unitsReserved: i.units, unitsSettled: 0, unitsReleased: 0, breakdown, status: 'reserved', reason: null,
      vendorCostMicros: 0, trial: Boolean(i.trial), createdAt: i.now.toISOString(), settledAt: null,
    };
    this.jobs.set(job.jobId, job);
    return { kind: 'reserved', job: clone(job) };
  }

  /** Put `units` back, starting with the buckets used last (the ones that were drawn on most recently). */
  private giveBack(job: JournalRecord, units: number): void {
    let left = units;
    for (const part of [...job.breakdown].reverse()) {
      if (left === 0) break;
      const b = this.buckets.get(part.bucketId);
      if (!b) continue;
      const back = Math.min(part.units, left, b.granted - b.remaining);
      b.remaining += back;
      left -= back;
    }
  }

  async settle(jobId: string, actualUnits: number, vendorCostMicros: number, now: Date): Promise<JournalRecord> {
    const job = this.jobs.get(jobId);
    if (!job) throw new Error('Unknown job');
    if (job.status !== 'reserved') return clone(job);
    const charged = Math.max(0, Math.min(actualUnits, job.unitsReserved));
    this.giveBack(job, job.unitsReserved - charged);
    job.unitsSettled = charged;
    job.unitsReleased = job.unitsReserved - charged;
    job.vendorCostMicros = Math.max(0, Math.round(vendorCostMicros));
    job.status = 'settled';
    job.settledAt = now.toISOString();
    return clone(job);
  }

  async release(jobId: string, reason: string, vendorCostMicros: number, now: Date): Promise<JournalRecord> {
    const job = this.jobs.get(jobId);
    if (!job) throw new Error('Unknown job');
    if (job.status !== 'reserved') return clone(job);
    this.giveBack(job, job.unitsReserved);
    job.unitsReleased = job.unitsReserved;
    job.vendorCostMicros = Math.max(0, Math.round(vendorCostMicros));
    job.status = 'released';
    job.reason = reason;
    job.settledAt = now.toISOString();
    return clone(job);
  }

  async revokeDomainCredits(tenantId: string, domainId: string, now: Date): Promise<number> {
    let removed = 0;
    for (const b of this.buckets.values()) {
      // Separately-purchased packs are paid for on their own and are NOT voided by a plan refund.
      if (b.tenantId !== tenantId || b.domainId !== domainId || b.remaining <= 0 || b.kind === 'pack') continue;
      removed += b.remaining;
      b.remaining = 0;
      // Also expire it, so credits held by a job that finishes later cannot come back into a revoked bucket.
      if (!b.expiresAt || Date.parse(b.expiresAt) > now.getTime()) b.expiresAt = now.toISOString();
    }
    return removed;
  }

  async getVendorCostMicros(tenantId: string, domainId: string): Promise<number> {
    return [...this.jobs.values()].filter((j) => j.tenantId === tenantId && j.domainId === domainId).reduce((n, j) => n + j.vendorCostMicros, 0);
  }

  async sumVendorCostMicros(from: Date, to: Date, trialOnly: boolean): Promise<number> {
    return [...this.jobs.values()]
      .filter((j) => (!trialOnly || j.trial) && Date.parse(j.createdAt) >= from.getTime() && Date.parse(j.createdAt) < to.getTime())
      .reduce((n, j) => n + j.vendorCostMicros, 0);
  }

  async getJob(jobId: string): Promise<JournalRecord | null> {
    const j = this.jobs.get(jobId);
    return j ? clone(j) : null;
  }

  async listStaleReserved(before: Date, limit: number): Promise<JournalRecord[]> {
    return [...this.jobs.values()]
      .filter((j) => j.status === 'reserved' && Date.parse(j.createdAt) < before.getTime())
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .slice(0, limit)
      .map(clone);
  }
}
