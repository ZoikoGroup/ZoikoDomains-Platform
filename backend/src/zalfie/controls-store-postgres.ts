import type pg from 'pg';
import type {
  BlockKind, FlagKind, FlagStatus, RequestKind, RequestStatus, ZalfieBlock, ZalfieChangeRequest, ZalfieControlsStore, ZalfieDispute, ZalfieFlag,
} from './controls-store.js';

type Row = Record<string, unknown>;
const iso = (v: unknown) => new Date(v as string).toISOString();
const isoOrNull = (v: unknown) => (v === null || v === undefined ? null : iso(v));
const strOrNull = (v: unknown) => (v === null || v === undefined ? null : String(v));

const mapFlag = (r: Row): ZalfieFlag => ({
  flagId: String(r.flag_id), kind: r.kind as FlagKind, subject: String(r.subject), dedupeKey: String(r.dedupe_key),
  detail: (r.detail ?? {}) as Record<string, unknown>, status: r.status as FlagStatus, createdAt: iso(r.created_at),
  reviewedBy: strOrNull(r.reviewed_by), reviewedAt: isoOrNull(r.reviewed_at),
});
const mapBlock = (r: Row): ZalfieBlock => ({
  blockId: String(r.block_id), kind: r.kind as BlockKind, value: String(r.value), reason: String(r.reason), createdBy: String(r.created_by), createdAt: iso(r.created_at),
});
const mapRequest = (r: Row): ZalfieChangeRequest => ({
  requestId: String(r.request_id), kind: r.kind as RequestKind, summary: String(r.summary), payload: (r.payload ?? {}) as Record<string, unknown>,
  requestedBy: String(r.requested_by), requestedAt: iso(r.requested_at), status: r.status as RequestStatus,
  decidedBy: strOrNull(r.decided_by), decidedAt: isoOrNull(r.decided_at), decisionNote: strOrNull(r.decision_note),
});
const mapDispute = (r: Row): ZalfieDispute => ({
  disputeId: String(r.dispute_id), chargeId: String(r.charge_id), tenantId: String(r.tenant_id), amountMinor: Number(r.amount_minor),
  currency: String(r.currency), reason: strOrNull(r.reason), status: String(r.status), evidenceDueBy: isoOrNull(r.evidence_due_by),
  outcome: (r.outcome ?? null) as ZalfieDispute['outcome'], openedAt: iso(r.opened_at), updatedAt: iso(r.updated_at), closedAt: isoOrNull(r.closed_at),
});

export class PostgresZalfieControlsStore implements ZalfieControlsStore {
  constructor(private readonly pool: pg.Pool) {}

  async getSetting<T>(key: string): Promise<T | null> {
    const r = await this.pool.query(`SELECT value FROM zalfie_settings WHERE key = $1`, [key]);
    return r.rows[0] ? (r.rows[0].value as T) : null;
  }
  async setSetting(key: string, value: unknown, by: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO zalfie_settings (key, value, updated_by, updated_at) VALUES ($1, $2::jsonb, $3, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [key, JSON.stringify(value), by],
    );
  }

  async addFlag(i: { kind: FlagKind; subject: string; dedupeKey: string; detail: Record<string, unknown> }) {
    const ins = await this.pool.query(
      `INSERT INTO zalfie_flags (kind, subject, dedupe_key, detail) VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT (kind, dedupe_key) DO NOTHING RETURNING *`,
      [i.kind, i.subject, i.dedupeKey, JSON.stringify(i.detail)],
    );
    if (ins.rows[0]) return { flag: mapFlag(ins.rows[0]), created: true };
    const ex = await this.pool.query(`SELECT * FROM zalfie_flags WHERE kind = $1 AND dedupe_key = $2`, [i.kind, i.dedupeKey]);
    return { flag: mapFlag(ex.rows[0]), created: false };
  }
  async listFlags(status: FlagStatus | undefined, limit: number) {
    const r = await this.pool.query(`SELECT * FROM zalfie_flags WHERE ($1::text IS NULL OR status = $1) ORDER BY created_at DESC LIMIT $2`, [status ?? null, limit]);
    return r.rows.map(mapFlag);
  }
  async reviewFlag(flagId: string, status: 'reviewed' | 'dismissed', by: string) {
    const r = await this.pool.query(`UPDATE zalfie_flags SET status = $2, reviewed_by = $3, reviewed_at = now() WHERE flag_id = $1 RETURNING *`, [flagId, status, by]);
    return r.rows[0] ? mapFlag(r.rows[0]) : null;
  }

  async addBlock(i: { kind: BlockKind; value: string; reason: string; createdBy: string }) {
    const ins = await this.pool.query(
      `INSERT INTO zalfie_blocks (kind, value, reason, created_by) VALUES ($1,$2,$3,$4) ON CONFLICT (kind, value) DO NOTHING RETURNING *`,
      [i.kind, i.value, i.reason, i.createdBy],
    );
    if (ins.rows[0]) return { block: mapBlock(ins.rows[0]), created: true };
    const ex = await this.pool.query(`SELECT * FROM zalfie_blocks WHERE kind = $1 AND value = $2`, [i.kind, i.value]);
    return { block: mapBlock(ex.rows[0]), created: false };
  }
  async removeBlock(blockId: string) {
    const r = await this.pool.query(`DELETE FROM zalfie_blocks WHERE block_id = $1`, [blockId]);
    return (r.rowCount ?? 0) > 0;
  }
  async listBlocks() {
    return (await this.pool.query(`SELECT * FROM zalfie_blocks ORDER BY created_at DESC`)).rows.map(mapBlock);
  }
  async findBlock(kind: BlockKind, value: string) {
    const r = await this.pool.query(`SELECT * FROM zalfie_blocks WHERE kind = $1 AND value = $2`, [kind, value]);
    return r.rows[0] ? mapBlock(r.rows[0]) : null;
  }

  async createRequest(i: { kind: RequestKind; summary: string; payload: Record<string, unknown>; requestedBy: string }) {
    const r = await this.pool.query(
      `INSERT INTO zalfie_change_requests (kind, summary, payload, requested_by) VALUES ($1,$2,$3::jsonb,$4) RETURNING *`,
      [i.kind, i.summary, JSON.stringify(i.payload), i.requestedBy],
    );
    return mapRequest(r.rows[0]);
  }
  async getRequest(id: string) {
    const r = await this.pool.query(`SELECT * FROM zalfie_change_requests WHERE request_id = $1`, [id]);
    return r.rows[0] ? mapRequest(r.rows[0]) : null;
  }
  async listRequests(status: RequestStatus | undefined, limit: number) {
    const r = await this.pool.query(`SELECT * FROM zalfie_change_requests WHERE ($1::text IS NULL OR status = $1) ORDER BY requested_at DESC LIMIT $2`, [status ?? null, limit]);
    return r.rows.map(mapRequest);
  }
  async decideRequest(id: string, status: Exclude<RequestStatus, 'pending'>, by: string, note: string | null) {
    // One statement: of two admins deciding at once only one finds it pending. The table's own check refuses self-approval.
    const r = await this.pool.query(
      `UPDATE zalfie_change_requests SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4
       WHERE request_id = $1 AND status = 'pending' RETURNING *`,
      [id, status, by, note],
    );
    return r.rows[0] ? mapRequest(r.rows[0]) : null;
  }

  async upsertDispute(i: Omit<ZalfieDispute, 'openedAt' | 'updatedAt' | 'closedAt'> & { closedAt?: string | null }) {
    const r = await this.pool.query(
      `INSERT INTO zalfie_disputes (dispute_id, charge_id, tenant_id, amount_minor, currency, reason, status, evidence_due_by, outcome, closed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (dispute_id) DO UPDATE SET status = EXCLUDED.status, reason = EXCLUDED.reason, evidence_due_by = EXCLUDED.evidence_due_by,
         outcome = COALESCE(EXCLUDED.outcome, zalfie_disputes.outcome), closed_at = COALESCE(EXCLUDED.closed_at, zalfie_disputes.closed_at), updated_at = now()
       RETURNING *`,
      [i.disputeId, i.chargeId, i.tenantId, i.amountMinor, i.currency, i.reason, i.status, i.evidenceDueBy, i.outcome, i.closedAt ?? null],
    );
    return mapDispute(r.rows[0]);
  }
  async getDispute(id: string) {
    const r = await this.pool.query(`SELECT * FROM zalfie_disputes WHERE dispute_id = $1`, [id]);
    return r.rows[0] ? mapDispute(r.rows[0]) : null;
  }
  async listDisputes(limit: number) {
    return (await this.pool.query(`SELECT * FROM zalfie_disputes ORDER BY opened_at DESC LIMIT $1`, [limit])).rows.map(mapDispute);
  }
}
