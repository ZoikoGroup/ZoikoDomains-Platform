import type pg from 'pg';
import type {
  ZalfieCatalogStore,
  ZalfieCreditCostRecord,
  ZalfiePackRecord,
  ZalfiePlanAuditRecord,
  ZalfiePlanInput,
  ZalfiePlanRecord,
} from './store.js';

type Row = Record<string, unknown>;
const iso = (v: unknown) => new Date(v as string).toISOString();
const isoOrNull = (v: unknown) => (v === null || v === undefined ? null : iso(v));
const strOrNull = (v: unknown) => (v === null || v === undefined ? null : String(v));

function mapPlan(r: Row): ZalfiePlanRecord {
  return {
    planId: String(r.plan_id),
    sku: r.sku as ZalfiePlanRecord['sku'],
    version: Number(r.version),
    market: String(r.market),
    currency: String(r.currency),
    term: r.term as ZalfiePlanRecord['term'],
    priceMinor: Number(r.price_minor),
    monthlyEquivalentMinor: Number(r.monthly_equivalent_minor),
    taxClass: String(r.tax_class),
    releaseGate: r.release_gate as ZalfiePlanRecord['releaseGate'],
    unitsPerMonth: Number(r.units_per_month),
    setupGenerations: Number(r.setup_generations),
    siteLimit: Number(r.site_limit),
    hostingQuota: (r.hosting_quota ?? {}) as Record<string, unknown>,
    features: (r.features ?? []) as string[],
    status: r.status as ZalfiePlanRecord['status'],
    effectiveFrom: isoOrNull(r.effective_from),
    effectiveTo: isoOrNull(r.effective_to),
    approvedBy: strOrNull(r.approved_by),
    approvedAt: isoOrNull(r.approved_at),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

function mapCost(r: Row): ZalfieCreditCostRecord {
  return {
    action: String(r.action),
    units: Number(r.units),
    description: String(r.description),
    status: r.status as ZalfieCreditCostRecord['status'],
    updatedBy: strOrNull(r.updated_by),
    updatedAt: iso(r.updated_at),
  };
}

function mapPack(r: Row): ZalfiePackRecord {
  return {
    packId: String(r.pack_id),
    code: String(r.code),
    market: String(r.market),
    currency: String(r.currency),
    units: Number(r.units),
    priceMinor: Number(r.price_minor),
    validityMonths: Number(r.validity_months),
    status: r.status as ZalfiePackRecord['status'],
    updatedBy: strOrNull(r.updated_by),
    updatedAt: iso(r.updated_at),
  };
}

export class PostgresZalfieCatalogStore implements ZalfieCatalogStore {
  constructor(private readonly pool: pg.Pool) {}

  async listPlans(filter: { market?: string; currency?: string } = {}): Promise<ZalfiePlanRecord[]> {
    const r = await this.pool.query(
      `SELECT * FROM zalfie_plans
       WHERE ($1::text IS NULL OR market = $1) AND ($2::text IS NULL OR currency = $2)
       ORDER BY sku, version, term`,
      [filter.market ?? null, filter.currency ?? null],
    );
    return r.rows.map(mapPlan);
  }

  async getPlan(planId: string): Promise<ZalfiePlanRecord | null> {
    const r = await this.pool.query(`SELECT * FROM zalfie_plans WHERE plan_id = $1`, [planId]);
    return r.rows[0] ? mapPlan(r.rows[0]) : null;
  }

  async upsertPlan(i: ZalfiePlanInput): Promise<ZalfiePlanRecord> {
    const r = await this.pool.query(
      `INSERT INTO zalfie_plans
         (sku, version, market, currency, term, price_minor, monthly_equivalent_minor, tax_class, release_gate,
          units_per_month, setup_generations, site_limit, hosting_quota, features, status,
          effective_from, effective_to, approved_by, approved_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15,$16,$17,$18,$19)
       ON CONFLICT (sku, version, market, currency, term) DO UPDATE SET
         price_minor = EXCLUDED.price_minor,
         monthly_equivalent_minor = EXCLUDED.monthly_equivalent_minor,
         tax_class = EXCLUDED.tax_class,
         release_gate = EXCLUDED.release_gate,
         units_per_month = EXCLUDED.units_per_month,
         setup_generations = EXCLUDED.setup_generations,
         site_limit = EXCLUDED.site_limit,
         hosting_quota = EXCLUDED.hosting_quota,
         features = EXCLUDED.features,
         status = EXCLUDED.status,
         effective_from = EXCLUDED.effective_from,
         effective_to = EXCLUDED.effective_to,
         approved_by = EXCLUDED.approved_by,
         approved_at = EXCLUDED.approved_at,
         updated_at = now()
       RETURNING *`,
      [
        i.sku, i.version, i.market, i.currency, i.term, i.priceMinor, i.monthlyEquivalentMinor, i.taxClass, i.releaseGate,
        i.unitsPerMonth, i.setupGenerations, i.siteLimit, JSON.stringify(i.hostingQuota), JSON.stringify(i.features), i.status,
        i.effectiveFrom, i.effectiveTo, i.approvedBy ?? null, i.approvedAt ?? null,
      ],
    );
    return mapPlan(r.rows[0]);
  }

  async appendPlanAudit(e: { planId: string; actor: string; action: string; before: ZalfiePlanRecord | null; after: ZalfiePlanRecord | null }): Promise<void> {
    await this.pool.query(
      `INSERT INTO zalfie_plan_audit (plan_id, actor, action, before_json, after_json) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb)`,
      [e.planId, e.actor, e.action, e.before ? JSON.stringify(e.before) : null, e.after ? JSON.stringify(e.after) : null],
    );
  }

  async listPlanAudit(planId: string): Promise<ZalfiePlanAuditRecord[]> {
    const r = await this.pool.query(`SELECT * FROM zalfie_plan_audit WHERE plan_id = $1 ORDER BY audit_id`, [planId]);
    return r.rows.map((x: Row) => ({
      auditId: Number(x.audit_id),
      planId: String(x.plan_id),
      actor: String(x.actor),
      action: String(x.action),
      before: (x.before_json ?? null) as ZalfiePlanRecord | null,
      after: (x.after_json ?? null) as ZalfiePlanRecord | null,
      createdAt: iso(x.created_at),
    }));
  }

  async listCreditCosts(): Promise<ZalfieCreditCostRecord[]> {
    const r = await this.pool.query(`SELECT * FROM zalfie_credit_costs ORDER BY action`);
    return r.rows.map(mapCost);
  }

  async upsertCreditCost(i: { action: string; units: number; description: string; status: ZalfieCreditCostRecord['status']; updatedBy: string | null }): Promise<ZalfieCreditCostRecord> {
    const r = await this.pool.query(
      `INSERT INTO zalfie_credit_costs (action, units, description, status, updated_by)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (action) DO UPDATE SET units = EXCLUDED.units, description = EXCLUDED.description,
         status = EXCLUDED.status, updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING *`,
      [i.action, i.units, i.description, i.status, i.updatedBy],
    );
    return mapCost(r.rows[0]);
  }

  async listPacks(filter: { market?: string; currency?: string } = {}): Promise<ZalfiePackRecord[]> {
    const r = await this.pool.query(
      `SELECT * FROM zalfie_packs
       WHERE ($1::text IS NULL OR market = $1) AND ($2::text IS NULL OR currency = $2)
       ORDER BY units`,
      [filter.market ?? null, filter.currency ?? null],
    );
    return r.rows.map(mapPack);
  }

  async upsertPack(i: Omit<ZalfiePackRecord, 'packId' | 'updatedAt'>): Promise<ZalfiePackRecord> {
    const r = await this.pool.query(
      `INSERT INTO zalfie_packs (code, market, currency, units, price_minor, validity_months, status, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (code, market, currency) DO UPDATE SET units = EXCLUDED.units, price_minor = EXCLUDED.price_minor,
         validity_months = EXCLUDED.validity_months, status = EXCLUDED.status, updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING *`,
      [i.code, i.market, i.currency, i.units, i.priceMinor, i.validityMonths, i.status, i.updatedBy],
    );
    return mapPack(r.rows[0]);
  }
}
