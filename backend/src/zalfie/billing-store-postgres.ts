import type pg from 'pg';
import type {
  NewZalfieCharge,
  ZalfieChargePatch,
  ZalfieChargeRecord,
  ZalfieChargeStatus,
  ZalfieChargeStore,
} from './billing-store.js';

type Row = Record<string, unknown>;
const iso = (v: unknown) => new Date(v as string).toISOString();
const isoOrNull = (v: unknown) => (v === null || v === undefined ? null : iso(v));
const strOrNull = (v: unknown) => (v === null || v === undefined ? null : String(v));

function mapCharge(r: Row): ZalfieChargeRecord {
  return {
    chargeId: String(r.charge_id),
    tenantId: String(r.tenant_id),
    domainId: String(r.domain_id),
    kind: r.kind as ZalfieChargeRecord['kind'],
    planSku: r.plan_sku as ZalfieChargeRecord['planSku'],
    planVersion: Number(r.plan_version),
    term: r.term as ZalfieChargeRecord['term'],
    planSnapshot: r.plan_snapshot as ZalfieChargeRecord['planSnapshot'],
    periodStart: iso(r.period_start),
    periodEnd: iso(r.period_end),
    subtotalMinor: Number(r.subtotal_minor),
    taxMinor: Number(r.tax_minor),
    currency: String(r.currency),
    prorationCreditMinor: Number(r.proration_credit_minor),
    status: r.status as ZalfieChargeRecord['status'],
    paymentIntentId: strOrNull(r.payment_intent_id),
    failureReason: strOrNull(r.failure_reason),
    idempotencyKey: String(r.idempotency_key),
    consentAt: isoOrNull(r.consent_at),
    createdAt: iso(r.created_at),
    paidAt: isoOrNull(r.paid_at),
    refundedAt: isoOrNull(r.refunded_at),
  };
}

export class PostgresZalfieChargeStore implements ZalfieChargeStore {
  /** `now` is only for tests that move the clock; production uses the real time. */
  constructor(
    private readonly pool: pg.Pool,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async createCharge(i: NewZalfieCharge): Promise<{ charge: ZalfieChargeRecord; created: boolean }> {
    const ins = await this.pool.query(
      `INSERT INTO zalfie_charges
         (tenant_id, domain_id, kind, plan_sku, plan_version, term, plan_snapshot, period_start, period_end, subtotal_minor,
          tax_minor, currency, proration_credit_minor, status, payment_intent_id, failure_reason, idempotency_key, consent_at, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
       RETURNING *`,
      [
        i.tenantId, i.domainId, i.kind, i.planSku, i.planVersion, i.term, JSON.stringify(i.planSnapshot), i.periodStart, i.periodEnd,
        i.subtotalMinor, i.taxMinor ?? 0, i.currency, i.prorationCreditMinor, i.status, i.paymentIntentId, i.failureReason,
        i.idempotencyKey, i.consentAt, this.now().toISOString(),
      ],
    );
    if (ins.rows[0]) return { charge: mapCharge(ins.rows[0]), created: true };
    const existing = await this.pool.query(`SELECT * FROM zalfie_charges WHERE tenant_id = $1 AND idempotency_key = $2`, [i.tenantId, i.idempotencyKey]);
    return { charge: mapCharge(existing.rows[0]), created: false };
  }

  async getCharge(tenantId: string, chargeId: string): Promise<ZalfieChargeRecord | null> {
    const r = await this.pool.query(`SELECT * FROM zalfie_charges WHERE tenant_id = $1 AND charge_id = $2`, [tenantId, chargeId]);
    return r.rows[0] ? mapCharge(r.rows[0]) : null;
  }

  async getChargeByIntent(paymentIntentId: string): Promise<ZalfieChargeRecord | null> {
    const r = await this.pool.query(`SELECT * FROM zalfie_charges WHERE payment_intent_id = $1 LIMIT 1`, [paymentIntentId]);
    return r.rows[0] ? mapCharge(r.rows[0]) : null;
  }

  async getChargeById(chargeId: string): Promise<ZalfieChargeRecord | null> {
    const r = await this.pool.query(`SELECT * FROM zalfie_charges WHERE charge_id = $1`, [chargeId]);
    return r.rows[0] ? mapCharge(r.rows[0]) : null;
  }

  async getChargeByKey(tenantId: string, idempotencyKey: string): Promise<ZalfieChargeRecord | null> {
    const r = await this.pool.query(`SELECT * FROM zalfie_charges WHERE tenant_id = $1 AND idempotency_key = $2`, [tenantId, idempotencyKey]);
    return r.rows[0] ? mapCharge(r.rows[0]) : null;
  }

  async updateCharge(chargeId: string, patch: ZalfieChargePatch): Promise<ZalfieChargeRecord | null> {
    const r = await this.pool.query(
      `UPDATE zalfie_charges SET
         payment_intent_id = COALESCE($2, payment_intent_id),
         tax_minor = COALESCE($3, tax_minor),
         failure_reason = CASE WHEN $5 THEN $4 ELSE failure_reason END
       WHERE charge_id = $1 RETURNING *`,
      [chargeId, patch.paymentIntentId ?? null, patch.taxMinor ?? null, patch.failureReason ?? null, 'failureReason' in patch],
    );
    return r.rows[0] ? mapCharge(r.rows[0]) : null;
  }

  async transition(
    chargeId: string,
    from: ZalfieChargeStatus[],
    to: ZalfieChargeStatus,
    patch: ZalfieChargePatch = {},
  ): Promise<ZalfieChargeRecord | null> {
    // One statement, so of two simultaneous calls only one finds the charge still in a "from" state.
    const r = await this.pool.query(
      `UPDATE zalfie_charges SET
         status = $3,
         payment_intent_id = COALESCE($4, payment_intent_id),
         tax_minor = COALESCE($5, tax_minor),
         failure_reason = CASE WHEN $7 THEN $6 ELSE failure_reason END,
         paid_at = CASE WHEN $3 = 'PAID' THEN $8::timestamptz ELSE paid_at END,
         refunded_at = CASE WHEN $3 IN ('REFUNDED', 'CHARGEBACK') THEN $8::timestamptz ELSE refunded_at END
       WHERE charge_id = $1 AND status = ANY($2::text[])
       RETURNING *`,
      [chargeId, from, to, patch.paymentIntentId ?? null, patch.taxMinor ?? null, patch.failureReason ?? null, 'failureReason' in patch, this.now().toISOString()],
    );
    return r.rows[0] ? mapCharge(r.rows[0]) : null;
  }

  async listChargesForDomain(tenantId: string, domainId: string, limit: number): Promise<ZalfieChargeRecord[]> {
    const r = await this.pool.query(
      `SELECT * FROM zalfie_charges WHERE tenant_id = $1 AND domain_id = $2 ORDER BY created_at DESC LIMIT $3`,
      [tenantId, domainId, limit],
    );
    return (r.rows as Row[]).map(mapCharge);
  }

  async listRecentCharges(limit: number, status?: ZalfieChargeStatus): Promise<ZalfieChargeRecord[]> {
    const r = await this.pool.query(
      `SELECT * FROM zalfie_charges WHERE ($2::text IS NULL OR status = $2) ORDER BY created_at DESC LIMIT $1`,
      [limit, status ?? null],
    );
    return r.rows.map(mapCharge);
  }

  async listChargesSince(since: Date, limit: number): Promise<ZalfieChargeRecord[]> {
    const r = await this.pool.query(`SELECT * FROM zalfie_charges WHERE created_at >= $1 ORDER BY created_at LIMIT $2`, [since.toISOString(), limit]);
    return r.rows.map(mapCharge);
  }

  async listOpenCharges(before: Date, limit: number): Promise<ZalfieChargeRecord[]> {
    const r = await this.pool.query(
      `SELECT * FROM zalfie_charges WHERE status IN ('PENDING', 'UNKNOWN') AND created_at < $1 ORDER BY created_at LIMIT $2`,
      [before.toISOString(), limit],
    );
    return (r.rows as Row[]).map(mapCharge);
  }
}
