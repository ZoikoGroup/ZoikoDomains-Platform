import type pg from 'pg';
import type {
  StartTrialInput,
  ZalfieEntitlementInput,
  ZalfieEntitlementRecord,
  ZalfieEntitlementStore,
  ZalfieTrialRecord,
} from './entitlement-store.js';

type Row = Record<string, unknown>;
const iso = (v: unknown) => new Date(v as string).toISOString();
const isoOrNull = (v: unknown) => (v === null || v === undefined ? null : iso(v));
const strOrNull = (v: unknown) => (v === null || v === undefined ? null : String(v));

function mapEntitlement(r: Row): ZalfieEntitlementRecord {
  return {
    entitlementId: String(r.entitlement_id),
    tenantId: String(r.tenant_id),
    domainId: String(r.domain_id),
    planSku: r.plan_sku as ZalfieEntitlementRecord['planSku'],
    planVersion: Number(r.plan_version),
    term: r.term as ZalfieEntitlementRecord['term'],
    status: r.status as ZalfieEntitlementRecord['status'],
    source: r.source as ZalfieEntitlementRecord['source'],
    bundleSku: strOrNull(r.bundle_sku),
    periodStart: isoOrNull(r.period_start),
    periodEnd: isoOrNull(r.period_end),
    graceUntil: isoOrNull(r.grace_until),
    nextCreditRefreshAt: isoOrNull(r.next_credit_refresh_at),
    cancelAtPeriodEnd: Boolean(r.cancel_at_period_end),
    exportUntil: isoOrNull(r.export_until),
    pendingPlanSku: (r.pending_plan_sku ?? null) as ZalfieEntitlementRecord['pendingPlanSku'],
    pendingPlanVersion: r.pending_plan_version === null || r.pending_plan_version === undefined ? null : Number(r.pending_plan_version),
    pendingTerm: (r.pending_term ?? null) as ZalfieEntitlementRecord['pendingTerm'],
    lastRenewalAttemptAt: isoOrNull(r.last_renewal_attempt_at),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

function mapTrial(r: Row): ZalfieTrialRecord {
  return {
    trialId: String(r.trial_id),
    domainName: String(r.domain_name),
    domainId: strOrNull(r.domain_id),
    tenantId: String(r.tenant_id),
    startedAt: iso(r.started_at),
    expiresAt: iso(r.expires_at),
    refinementsUsed: Number(r.refinements_used),
    internalCostMicros: Number(r.internal_cost_micros),
    startIpHash: strOrNull(r.start_ip_hash),
    draftPurgedAt: isoOrNull(r.draft_purged_at),
  };
}

export class PostgresZalfieEntitlementStore implements ZalfieEntitlementStore {
  constructor(private readonly pool: pg.Pool) {}

  async getEntitlementByDomain(tenantId: string, domainId: string): Promise<ZalfieEntitlementRecord | null> {
    const r = await this.pool.query(`SELECT * FROM zalfie_entitlements WHERE tenant_id = $1 AND domain_id = $2`, [tenantId, domainId]);
    return r.rows[0] ? mapEntitlement(r.rows[0]) : null;
  }

  async upsertEntitlement(i: ZalfieEntitlementInput): Promise<ZalfieEntitlementRecord> {
    // The WHERE clause makes a row that belongs to another tenant untouchable: it returns nothing and we throw.
    const r = await this.pool.query(
      `INSERT INTO zalfie_entitlements
         (tenant_id, domain_id, plan_sku, plan_version, term, status, source, bundle_sku, period_start, period_end,
          grace_until, next_credit_refresh_at, cancel_at_period_end, export_until,
          pending_plan_sku, pending_plan_version, pending_term, last_renewal_attempt_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       ON CONFLICT (domain_id) DO UPDATE SET
         plan_sku = EXCLUDED.plan_sku, plan_version = EXCLUDED.plan_version, term = EXCLUDED.term,
         status = EXCLUDED.status, source = EXCLUDED.source, bundle_sku = EXCLUDED.bundle_sku,
         period_start = EXCLUDED.period_start, period_end = EXCLUDED.period_end, grace_until = EXCLUDED.grace_until,
         next_credit_refresh_at = EXCLUDED.next_credit_refresh_at, cancel_at_period_end = EXCLUDED.cancel_at_period_end,
         export_until = EXCLUDED.export_until, pending_plan_sku = EXCLUDED.pending_plan_sku,
         pending_plan_version = EXCLUDED.pending_plan_version, pending_term = EXCLUDED.pending_term,
         last_renewal_attempt_at = EXCLUDED.last_renewal_attempt_at, updated_at = now()
       WHERE zalfie_entitlements.tenant_id = EXCLUDED.tenant_id
       RETURNING *`,
      [
        i.tenantId, i.domainId, i.planSku, i.planVersion, i.term, i.status, i.source, i.bundleSku, i.periodStart, i.periodEnd,
        i.graceUntil, i.nextCreditRefreshAt, i.cancelAtPeriodEnd, i.exportUntil,
        i.pendingPlanSku ?? null, i.pendingPlanVersion ?? null, i.pendingTerm ?? null, i.lastRenewalAttemptAt ?? null,
      ],
    );
    if (!r.rows[0]) throw new Error('The domain\'s entitlement belongs to another account');
    return mapEntitlement(r.rows[0]);
  }

  async listPeriodEnding(before: Date, limit: number): Promise<ZalfieEntitlementRecord[]> {
    const r = await this.pool.query(
      `SELECT * FROM zalfie_entitlements
       WHERE source = 'purchase' AND status IN ('active', 'grace', 'cancelled')
         AND period_end IS NOT NULL AND period_end <= $1
       ORDER BY period_end LIMIT $2`,
      [before.toISOString(), limit],
    );
    return r.rows.map(mapEntitlement);
  }

  async countTrialsStartedByIp(ipHash: string, since: Date): Promise<number> {
    const r = await this.pool.query(`SELECT count(*)::int AS n FROM zalfie_trials WHERE start_ip_hash = $1 AND started_at >= $2`, [ipHash, since.toISOString()]);
    return Number(r.rows[0]?.n ?? 0);
  }

  /**
   * Published websites that do not yet have an entitlement. Must be zero before trial rules are enforced,
   * otherwise a site that is live today could be switched off.
   */
  async countPublishedSitesWithoutEntitlement(): Promise<number> {
    const r = await this.pool.query(
      `SELECT count(*)::int AS n FROM domain_starter_pages p
       JOIN domains d ON d.domain_id = p.domain_id
       LEFT JOIN zalfie_entitlements e ON e.domain_id = p.domain_id
       WHERE p.published IS NOT NULL AND e.entitlement_id IS NULL`,
    );
    return Number(r.rows[0]?.n ?? 0);
  }

  async listDueForCreditRefresh(now: Date, limit: number): Promise<ZalfieEntitlementRecord[]> {
    const r = await this.pool.query(
      `SELECT * FROM zalfie_entitlements
       WHERE source <> 'legacy_free' AND status IN ('active', 'cancelled')
         AND next_credit_refresh_at IS NOT NULL AND next_credit_refresh_at <= $1
       ORDER BY next_credit_refresh_at LIMIT $2`,
      [now.toISOString(), limit],
    );
    return r.rows.map(mapEntitlement);
  }

  async listUnconvertedTrialsExpiredBefore(before: Date, limit: number): Promise<ZalfieTrialRecord[]> {
    const r = await this.pool.query(
      `SELECT t.* FROM zalfie_trials t
       WHERE t.draft_purged_at IS NULL AND t.domain_id IS NOT NULL AND t.expires_at < $1
         AND NOT EXISTS (SELECT 1 FROM zalfie_entitlements e WHERE e.domain_id = t.domain_id)
       ORDER BY t.expires_at LIMIT $2`,
      [before.toISOString(), limit],
    );
    return (r.rows as Row[]).map(mapTrial);
  }

  async listPurchaseEntitlements(limit: number): Promise<ZalfieEntitlementRecord[]> {
    const r = await this.pool.query(`SELECT * FROM zalfie_entitlements WHERE source = 'purchase' ORDER BY created_at LIMIT $1`, [limit]);
    return r.rows.map(mapEntitlement);
  }

  async getTrialFunnel(from: Date, to: Date, now: Date): Promise<{ started: number; converted: number; runningNow: number }> {
    const r = await this.pool.query(
      `SELECT
         count(*) FILTER (WHERE t.started_at >= $1 AND t.started_at < $2)::int AS started,
         count(*) FILTER (WHERE t.started_at >= $1 AND t.started_at < $2 AND e.source = 'purchase')::int AS converted,
         count(*) FILTER (WHERE t.expires_at > $3 AND e.domain_id IS NULL)::int AS running_now
       FROM zalfie_trials t LEFT JOIN zalfie_entitlements e ON e.domain_id = t.domain_id`,
      [from.toISOString(), to.toISOString(), now.toISOString()],
    );
    const row = r.rows[0];
    return { started: Number(row.started), converted: Number(row.converted), runningNow: Number(row.running_now) };
  }

  async markTrialPurged(trialId: string, at: Date): Promise<void> {
    await this.pool.query(`UPDATE zalfie_trials SET draft_purged_at = $2 WHERE trial_id = $1`, [trialId, at.toISOString()]);
  }

  async getTrialByDomainName(domainName: string): Promise<ZalfieTrialRecord | null> {
    const r = await this.pool.query(`SELECT * FROM zalfie_trials WHERE domain_name = $1`, [domainName.toLowerCase()]);
    return r.rows[0] ? mapTrial(r.rows[0]) : null;
  }

  async startTrial(i: StartTrialInput): Promise<{ trial: ZalfieTrialRecord; created: boolean }> {
    const name = i.domainName.toLowerCase();
    const ins = await this.pool.query(
      `INSERT INTO zalfie_trials (domain_name, domain_id, tenant_id, started_at, expires_at, start_ip_hash)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (domain_name) DO NOTHING
       RETURNING *`,
      [name, i.domainId, i.tenantId, i.startedAt, i.expiresAt, i.startIpHash ?? null],
    );
    if (ins.rows[0]) return { trial: mapTrial(ins.rows[0]), created: true };
    const existing = await this.pool.query(`SELECT * FROM zalfie_trials WHERE domain_name = $1`, [name]);
    return { trial: mapTrial(existing.rows[0]), created: false };
  }

  /**
   * Mark every published website that has no entitlement yet as legacy_free. Idempotent. Run it again just before
   * charging rules start to be enforced, to catch sites published after migration 079.
   */
  async backfillLegacyFree(): Promise<number> {
    const r = await this.pool.query(
      `INSERT INTO zalfie_entitlements (tenant_id, domain_id, plan_sku, plan_version, term, status, source)
       SELECT p.tenant_id, p.domain_id, 'site', 1, 'none', 'active', 'legacy_free'
       FROM domain_starter_pages p
       JOIN domains d ON d.domain_id = p.domain_id
       WHERE p.published IS NOT NULL
       ON CONFLICT (domain_id) DO NOTHING`,
    );
    return r.rowCount ?? 0;
  }
}
