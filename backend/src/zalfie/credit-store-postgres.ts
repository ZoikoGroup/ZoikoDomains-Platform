import type pg from 'pg';
import type {
  CreditBalance,
  CreditBucketRecord,
  GrantInput,
  JournalRecord,
  ReserveInput,
  ReserveOutcome,
  ZalfieCreditStore,
} from './credit-store.js';

type Row = Record<string, unknown>;
const iso = (v: unknown) => new Date(v as string).toISOString();
const isoOrNull = (v: unknown) => (v === null || v === undefined ? null : iso(v));
const strOrNull = (v: unknown) => (v === null || v === undefined ? null : String(v));

/** Trial first, then plan, then pack; soonest expiry first; no expiry last. Used by every query that locks buckets. */
const BUCKET_ORDER = `CASE kind WHEN 'trial' THEN 0 WHEN 'plan' THEN 1 ELSE 2 END, expires_at ASC NULLS LAST, bucket_id`;

function mapBucket(r: Row): CreditBucketRecord {
  return {
    bucketId: String(r.bucket_id),
    tenantId: String(r.tenant_id),
    domainId: strOrNull(r.domain_id),
    kind: r.kind as CreditBucketRecord['kind'],
    granted: Number(r.granted),
    remaining: Number(r.remaining),
    expiresAt: isoOrNull(r.expires_at),
    grantKey: strOrNull(r.grant_key),
    createdAt: iso(r.created_at),
  };
}

function mapJob(r: Row): JournalRecord {
  return {
    jobId: String(r.job_id),
    tenantId: String(r.tenant_id),
    domainId: String(r.domain_id),
    idempotencyKey: String(r.idempotency_key),
    action: String(r.action),
    unitsReserved: Number(r.units_reserved),
    unitsSettled: Number(r.units_settled),
    unitsReleased: Number(r.units_released),
    breakdown: (r.breakdown ?? []) as JournalRecord['breakdown'],
    status: r.status as JournalRecord['status'],
    reason: strOrNull(r.reason),
    vendorCostMicros: Number(r.vendor_cost_micros),
    trial: Boolean(r.is_trial),
    createdAt: iso(r.created_at),
    settledAt: isoOrNull(r.settled_at),
  };
}

export class PostgresZalfieCreditStore implements ZalfieCreditStore {
  constructor(private readonly pool: pg.Pool) {}

  /** Run `fn` in one transaction; roll back on any error. */
  private async tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const out = await fn(c);
      await c.query('COMMIT');
      return out;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }

  async grant(i: GrantInput): Promise<{ bucket: CreditBucketRecord; created: boolean }> {
    if (i.units <= 0) throw new Error('A grant must be at least one credit');
    const ins = await this.pool.query(
      `INSERT INTO zalfie_credit_buckets (tenant_id, domain_id, kind, granted, remaining, expires_at, grant_key)
       VALUES ($1,$2,$3,$4,$4,$5,$6)
       ON CONFLICT (grant_key) DO NOTHING
       RETURNING *`,
      [i.tenantId, i.domainId, i.kind, i.units, i.expiresAt, i.grantKey],
    );
    if (ins.rows[0]) return { bucket: mapBucket(ins.rows[0]), created: true };
    const existing = await this.pool.query(`SELECT * FROM zalfie_credit_buckets WHERE grant_key = $1`, [i.grantKey]);
    return { bucket: mapBucket(existing.rows[0]), created: false };
  }

  async getBalance(tenantId: string, domainId: string, now: Date): Promise<CreditBalance> {
    const r = await this.pool.query(
      `SELECT kind, COALESCE(SUM(remaining), 0)::int AS units, MIN(expires_at) AS soonest
       FROM zalfie_credit_buckets
       WHERE tenant_id = $1 AND (domain_id = $2 OR (kind = 'pack' AND domain_id IS NULL))
         AND remaining > 0 AND (expires_at IS NULL OR expires_at > $3)
       GROUP BY kind`,
      [tenantId, domainId, now.toISOString()],
    );
    const by: Record<string, number> = {};
    let soonest: string | null = null;
    for (const row of r.rows as Row[]) {
      by[String(row.kind)] = Number(row.units);
      const s = isoOrNull(row.soonest);
      if (s && (!soonest || s < soonest)) soonest = s;
    }
    const trial = by.trial ?? 0, plan = by.plan ?? 0, pack = by.pack ?? 0;
    return { trial, plan, pack, total: trial + plan + pack, nextExpiryAt: soonest };
  }

  async reserve(i: ReserveInput): Promise<ReserveOutcome> {
    return this.tx(async (c) => {
      // Claim the request key first. A second request with the same key waits here, then sees the first one's row.
      const ins = await c.query(
        `INSERT INTO zalfie_usage_journal (tenant_id, domain_id, idempotency_key, action, units_reserved, status, created_at, is_trial)
         VALUES ($1,$2,$3,$4,$5,'reserved',$6,$7)
         ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
         RETURNING *`,
        [i.tenantId, i.domainId, i.idempotencyKey, i.action, i.units, i.now.toISOString(), Boolean(i.trial)],
      );
      if (!ins.rows[0]) {
        const dup = await c.query(`SELECT * FROM zalfie_usage_journal WHERE tenant_id = $1 AND idempotency_key = $2`, [i.tenantId, i.idempotencyKey]);
        return { kind: 'replay', job: mapJob(dup.rows[0]) } as ReserveOutcome;
      }
      const job = mapJob(ins.rows[0]);
      // Lock the customer's usable buckets, always in the same order, so two requests cannot both spend the same credit.
      const locked = await c.query(
        `SELECT * FROM zalfie_credit_buckets
         WHERE tenant_id = $1 AND (domain_id = $2 OR (kind = 'pack' AND domain_id IS NULL))
           AND remaining > 0 AND (expires_at IS NULL OR expires_at > $3)
         ORDER BY ${BUCKET_ORDER}
         FOR UPDATE`,
        [i.tenantId, i.domainId, i.now.toISOString()],
      );
      const buckets = (locked.rows as Row[]).map(mapBucket);
      if (i.limit) {
        // Counted while the customer's credits are locked, so two requests for the same site take turns.
        const cnt = await c.query(
          `SELECT count(*)::int AS n FROM zalfie_usage_journal
           WHERE tenant_id = $1 AND domain_id = $2 AND action = $3 AND status IN ('reserved', 'settled') AND job_id <> $4`,
          [i.tenantId, i.domainId, i.limit.action, job.jobId],
        );
        const used = Number(cnt.rows[0]?.n ?? 0);
        if (used >= i.limit.max) throw new LimitReached(used);
      }
      const available = buckets.reduce((n, b) => n + b.remaining, 0);
      if (i.units > available) {
        // Throwing rolls back the journal row too, so a refused request leaves no trace.
        throw new InsufficientCredits(available);
      }
      let need = i.units;
      const breakdown: JournalRecord['breakdown'] = [];
      for (const b of buckets) {
        if (need === 0) break;
        const take = Math.min(b.remaining, need);
        await c.query(`UPDATE zalfie_credit_buckets SET remaining = remaining - $1 WHERE bucket_id = $2`, [take, b.bucketId]);
        need -= take;
        breakdown.push({ bucketId: b.bucketId, units: take });
      }
      const upd = await c.query(`UPDATE zalfie_usage_journal SET breakdown = $1::jsonb WHERE job_id = $2 RETURNING *`, [JSON.stringify(breakdown), job.jobId]);
      return { kind: 'reserved', job: mapJob(upd.rows[0]) } as ReserveOutcome;
    }).catch((err) => {
      if (err instanceof InsufficientCredits) return { kind: 'insufficient', available: err.available } as ReserveOutcome;
      if (err instanceof LimitReached) return { kind: 'limit_reached', used: err.used } as ReserveOutcome;
      throw err;
    });
  }

  /** Lock the job, then the buckets it drew on, put `units` back, and return the locked job row. */
  private async giveBack(c: pg.PoolClient, job: JournalRecord, units: number): Promise<void> {
    if (units <= 0 || job.breakdown.length === 0) return;
    const ids = job.breakdown.map((p) => p.bucketId);
    const locked = await c.query(`SELECT * FROM zalfie_credit_buckets WHERE bucket_id = ANY($1::uuid[]) ORDER BY ${BUCKET_ORDER} FOR UPDATE`, [ids]);
    const byId = new Map((locked.rows as Row[]).map((r) => [String(r.bucket_id), mapBucket(r)]));
    let left = units;
    for (const part of [...job.breakdown].reverse()) {
      if (left === 0) break;
      const b = byId.get(part.bucketId);
      if (!b) continue;
      const back = Math.min(part.units, left, b.granted - b.remaining);
      if (back > 0) await c.query(`UPDATE zalfie_credit_buckets SET remaining = remaining + $1 WHERE bucket_id = $2`, [back, b.bucketId]);
      left -= back;
    }
  }

  async settle(jobId: string, actualUnits: number, vendorCostMicros: number, now: Date): Promise<JournalRecord> {
    return this.tx(async (c) => {
      const cur = await c.query(`SELECT * FROM zalfie_usage_journal WHERE job_id = $1 FOR UPDATE`, [jobId]);
      if (!cur.rows[0]) throw new Error('Unknown job');
      const job = mapJob(cur.rows[0]);
      if (job.status !== 'reserved') return job; // already settled or released: nothing more to do
      const charged = Math.max(0, Math.min(actualUnits, job.unitsReserved));
      await this.giveBack(c, job, job.unitsReserved - charged);
      const upd = await c.query(
        `UPDATE zalfie_usage_journal SET status = 'settled', units_settled = $2, units_released = $3,
           vendor_cost_micros = $4, settled_at = $5 WHERE job_id = $1 RETURNING *`,
        [jobId, charged, job.unitsReserved - charged, Math.max(0, Math.round(vendorCostMicros)), now.toISOString()],
      );
      return mapJob(upd.rows[0]);
    });
  }

  async release(jobId: string, reason: string, vendorCostMicros: number, now: Date): Promise<JournalRecord> {
    return this.tx(async (c) => {
      const cur = await c.query(`SELECT * FROM zalfie_usage_journal WHERE job_id = $1 FOR UPDATE`, [jobId]);
      if (!cur.rows[0]) throw new Error('Unknown job');
      const job = mapJob(cur.rows[0]);
      if (job.status !== 'reserved') return job;
      await this.giveBack(c, job, job.unitsReserved);
      const upd = await c.query(
        `UPDATE zalfie_usage_journal SET status = 'released', units_released = units_reserved, reason = $2,
           vendor_cost_micros = $3, settled_at = $4 WHERE job_id = $1 RETURNING *`,
        [jobId, reason, Math.max(0, Math.round(vendorCostMicros)), now.toISOString()],
      );
      return mapJob(upd.rows[0]);
    });
  }

  async revokeDomainCredits(tenantId: string, domainId: string, now: Date): Promise<number> {
    const r = await this.pool.query(
      `UPDATE zalfie_credit_buckets b
       SET remaining = 0, expires_at = LEAST(COALESCE(b.expires_at, $3::timestamptz), $3::timestamptz)
       FROM (SELECT bucket_id, remaining FROM zalfie_credit_buckets
             WHERE tenant_id = $1 AND domain_id = $2 AND remaining > 0 AND kind <> 'pack' FOR UPDATE) o
       WHERE b.bucket_id = o.bucket_id
       RETURNING o.remaining AS removed`,
      [tenantId, domainId, now.toISOString()],
    );
    return (r.rows as Row[]).reduce((n, row) => n + Number(row.removed), 0);
  }

  async getVendorCostMicros(tenantId: string, domainId: string): Promise<number> {
    const r = await this.pool.query(
      `SELECT COALESCE(SUM(vendor_cost_micros), 0)::bigint AS micros FROM zalfie_usage_journal WHERE tenant_id = $1 AND domain_id = $2`,
      [tenantId, domainId],
    );
    return Number(r.rows[0]?.micros ?? 0);
  }

  async sumVendorCostMicros(from: Date, to: Date, trialOnly: boolean): Promise<number> {
    const r = await this.pool.query(
      `SELECT COALESCE(SUM(vendor_cost_micros), 0)::bigint AS n FROM zalfie_usage_journal WHERE created_at >= $1 AND created_at < $2 AND ($3::boolean = false OR is_trial)`,
      [from.toISOString(), to.toISOString(), trialOnly],
    );
    return Number(r.rows[0].n);
  }

  async getJob(jobId: string): Promise<JournalRecord | null> {
    const r = await this.pool.query(`SELECT * FROM zalfie_usage_journal WHERE job_id = $1`, [jobId]);
    return r.rows[0] ? mapJob(r.rows[0]) : null;
  }

  async listStaleReserved(before: Date, limit: number): Promise<JournalRecord[]> {
    const r = await this.pool.query(
      `SELECT * FROM zalfie_usage_journal WHERE status = 'reserved' AND created_at < $1 ORDER BY created_at LIMIT $2`,
      [before.toISOString(), limit],
    );
    return (r.rows as Row[]).map(mapJob);
  }
}

class LimitReached extends Error {
  constructor(readonly used: number) {
    super('Trial limit reached');
  }
}

class InsufficientCredits extends Error {
  constructor(readonly available: number) {
    super('Insufficient credits');
  }
}
