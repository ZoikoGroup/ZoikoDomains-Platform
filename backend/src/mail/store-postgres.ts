import type pg from 'pg';
import {
  MailUniqueViolation,
  seatsAfterRelease,
  seatsAfterImmediateRelease,
  type MailboxCancelResult,
  type MailAliasRecord,
  type MailDomainRecord,
  type MailDomainPatch,
  type MailDomainClaimRecord,
  type MailDomainClaimPatch,
  type MailEventRecord,
  type MailForwardRecord,
  type MailPlanRecord,
  type MailStore,
  type MailSubscriptionRecord,
  type MailboxRecord,
  type MailboxTwoFactorRecord,
  type MailChargeRecord,
} from './store.js';

type Row = Record<string, unknown>;
/** Advisory-lock namespace (classid) for per-tenant mail seat locks; keeps them from colliding with other advisory locks. */
const MAIL_SEAT_LOCK_CLASS = 0x7a4d; // "zM"
const iso = (v: unknown) => new Date(v as string).toISOString();
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

function uniqueOr<T>(what: string) {
  return (err: unknown): T => {
    if ((err as { code?: string }).code === '23505') throw new MailUniqueViolation(what);
    throw err;
  };
}

const mapPlan = (r: Row): MailPlanRecord => ({
  code: String(r.code),
  name: String(r.name),
  storageGb: Number(r.storage_gb),
  priceMonthMinor: Number(r.price_month_minor),
  priceYearMinor: Number(r.price_year_minor),
  wholesaleMonthMinor: Number(r.wholesale_month_minor),
  currency: String(r.currency).trim(),
  active: Boolean(r.active),
  sortOrder: Number(r.sort_order),
});

const mapSub = (r: Row): MailSubscriptionRecord => ({
  subscriptionId: String(r.subscription_id),
  tenantId: String(r.tenant_id),
  planCode: String(r.plan_code),
  seats: Number(r.seats),
  interval: r.billing_interval as MailSubscriptionRecord['interval'],
  status: r.status as MailSubscriptionRecord['status'],
  currentPeriodEnd: iso(r.current_period_end),
  cancelAtPeriodEnd: Boolean(r.cancel_at_period_end),
  pastDueSince: r.past_due_since ? iso(r.past_due_since) : null,
  suspendedAt: r.suspended_at ? iso(r.suspended_at) : null,
  pendingSeats: r.pending_seats === null || r.pending_seats === undefined ? null : Number(r.pending_seats),
  lastRenewalAttemptAt: r.last_renewal_attempt_at ? iso(r.last_renewal_attempt_at) : null,
});

const mapCharge = (r: Row): MailChargeRecord => ({
  chargeId: String(r.charge_id),
  tenantId: String(r.tenant_id),
  kind: r.kind as MailChargeRecord['kind'],
  planCode: String(r.plan_code),
  interval: r.billing_interval as MailChargeRecord['interval'],
  seats: Number(r.seats),
  seatsCharged: Number(r.seats_charged),
  periodEnd: iso(r.period_end),
  subtotalMinor: Number(r.subtotal_minor),
  taxMinor: Number(r.tax_minor),
  currency: String(r.currency).trim(),
  status: r.status as MailChargeRecord['status'],
  paymentIntentId: str(r.payment_intent_id),
  failureReason: str(r.failure_reason),
  createdAt: iso(r.created_at),
  paidAt: r.paid_at ? iso(r.paid_at) : null,
});

const mapDomain = (r: Row): MailDomainRecord => ({
  mailDomainId: String(r.mail_domain_id),
  tenantId: String(r.tenant_id),
  domainId: str(r.domain_id),
  domainName: String(r.domain_name),
  dnsMode: r.dns_mode as MailDomainRecord['dnsMode'],
  status: r.status as MailDomainRecord['status'],
  providerRef: str(r.provider_ref),
  createdAt: iso(r.created_at),
  verificationCode: str(r.verification_code),
  verifiedAt: r.verified_at ? iso(r.verified_at) : null,
  verifiedBy: str(r.verified_by),
});

const mapClaim = (r: Row): MailDomainClaimRecord => ({
  claimId: String(r.claim_id),
  tenantId: String(r.tenant_id),
  requestedBy: str(r.requested_by),
  domainName: String(r.domain_name),
  token: String(r.token),
  status: r.status as MailDomainClaimRecord['status'],
  mailDomainId: str(r.mail_domain_id),
  lastCheckedAt: r.last_checked_at ? iso(r.last_checked_at) : null,
  verifiedAt: r.verified_at ? iso(r.verified_at) : null,
  ownershipOk: r.ownership_ok === null || r.ownership_ok === undefined ? null : Boolean(r.ownership_ok),
  ownershipCheckedAt: r.ownership_checked_at ? iso(r.ownership_checked_at) : null,
  closedReason: str(r.closed_reason),
  createdAt: iso(r.created_at),
});

const mapMailbox = (r: Row): MailboxRecord => ({
  mailboxId: String(r.mailbox_id),
  tenantId: String(r.tenant_id),
  mailDomainId: String(r.mail_domain_id),
  localPart: String(r.local_part),
  address: String(r.address),
  displayName: String(r.display_name),
  status: r.status as MailboxRecord['status'],
  extraStorageGb: Number(r.extra_storage_gb),
  usedMb: Number(r.used_mb),
  suspendedByBilling: Boolean(r.suspended_by_billing),
  recoveryEmail: (r.recovery_email as string | null) ?? null,
  cancelAtRenewal: Boolean(r.cancel_at_renewal),
  providerRef: str(r.provider_ref),
  createdAt: iso(r.created_at),
});

const mapAlias = (r: Row): MailAliasRecord => ({
  aliasId: String(r.alias_id),
  tenantId: String(r.tenant_id),
  mailboxId: String(r.mailbox_id),
  address: String(r.address),
  providerRef: str(r.provider_ref),
  createdAt: iso(r.created_at),
});

const mapForward = (r: Row): MailForwardRecord => ({
  forwardId: String(r.forward_id),
  tenantId: String(r.tenant_id),
  mailDomainId: String(r.mail_domain_id),
  sourceAddress: String(r.source_address),
  targets: (r.targets as string[]) ?? [],
  providerRef: str(r.provider_ref),
  createdAt: iso(r.created_at),
});

export class PostgresMailStore implements MailStore {
  constructor(private readonly pool: pg.Pool) {}

  async withSeatLock<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
    // Cluster-wide per-tenant lock via a session-level Postgres advisory lock held on a
    // dedicated connection. Concurrent mailbox creates for the same tenant (even across
    // app instances) serialize here, so the seat check cannot be raced. The two-int form
    // (classid, objid) namespaces the lock so it can't collide with other advisory locks.
    const client = await this.pool.connect();
    try {
      await client.query(`SELECT pg_advisory_lock($1, hashtext($2))`, [MAIL_SEAT_LOCK_CLASS, tenantId]);
      try {
        return await fn();
      } finally {
        await client.query(`SELECT pg_advisory_unlock($1, hashtext($2))`, [MAIL_SEAT_LOCK_CLASS, tenantId]);
      }
    } finally {
      client.release();
    }
  }

  async listPlans(activeOnly: boolean) {
    const r = await this.pool.query(
      `SELECT * FROM mail_plans ${activeOnly ? 'WHERE active' : ''} ORDER BY sort_order, code`,
    );
    return r.rows.map(mapPlan);
  }
  async getPlan(code: string) {
    const r = await this.pool.query(`SELECT * FROM mail_plans WHERE code = $1`, [code]);
    return r.rows[0] ? mapPlan(r.rows[0]) : null;
  }

  async savePlan(p: MailPlanRecord) {
    const r = await this.pool.query(
      `INSERT INTO mail_plans (code, name, storage_gb, price_month_minor, price_year_minor, wholesale_month_minor, currency, active, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (code) DO UPDATE SET
         name = EXCLUDED.name, storage_gb = EXCLUDED.storage_gb, price_month_minor = EXCLUDED.price_month_minor,
         price_year_minor = EXCLUDED.price_year_minor, wholesale_month_minor = EXCLUDED.wholesale_month_minor,
         currency = EXCLUDED.currency, active = EXCLUDED.active, sort_order = EXCLUDED.sort_order
       RETURNING *`,
      [p.code, p.name, p.storageGb, p.priceMonthMinor, p.priceYearMinor, p.wholesaleMonthMinor, p.currency, p.active, p.sortOrder],
    );
    return mapPlan(r.rows[0]);
  }

  async getLiveSubscription(tenantId: string) {
    const r = await this.pool.query(`SELECT * FROM mail_subscriptions WHERE tenant_id = $1 AND status <> 'CANCELED'`, [
      tenantId,
    ]);
    return r.rows[0] ? mapSub(r.rows[0]) : null;
  }
  async saveSubscription(input: Omit<MailSubscriptionRecord, 'subscriptionId'>) {
    const r = await this.pool.query(
      `INSERT INTO mail_subscriptions (tenant_id, plan_code, seats, billing_interval, status, current_period_end, cancel_at_period_end,
         past_due_since, suspended_at, pending_seats, last_renewal_attempt_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (tenant_id) WHERE status <> 'CANCELED' DO UPDATE SET
         plan_code = EXCLUDED.plan_code, seats = EXCLUDED.seats, billing_interval = EXCLUDED.billing_interval,
         status = EXCLUDED.status, current_period_end = EXCLUDED.current_period_end,
         cancel_at_period_end = EXCLUDED.cancel_at_period_end, past_due_since = EXCLUDED.past_due_since,
         suspended_at = EXCLUDED.suspended_at, pending_seats = EXCLUDED.pending_seats,
         last_renewal_attempt_at = EXCLUDED.last_renewal_attempt_at, updated_at = now()
       RETURNING *`,
      [input.tenantId, input.planCode, input.seats, input.interval, input.status, input.currentPeriodEnd, input.cancelAtPeriodEnd,
        input.pastDueSince, input.suspendedAt, input.pendingSeats, input.lastRenewalAttemptAt],
    );
    return mapSub(r.rows[0]);
  }

  async updateSubscription(id: string, patch: Partial<Omit<MailSubscriptionRecord, 'subscriptionId' | 'tenantId'>>) {
    const cols: Record<string, string> = {
      planCode: 'plan_code', seats: 'seats', interval: 'billing_interval', status: 'status',
      currentPeriodEnd: 'current_period_end', cancelAtPeriodEnd: 'cancel_at_period_end', pastDueSince: 'past_due_since',
      suspendedAt: 'suspended_at', pendingSeats: 'pending_seats', lastRenewalAttemptAt: 'last_renewal_attempt_at',
    };
    const sets: string[] = [];
    const values: unknown[] = [id];
    for (const [key, value] of Object.entries(patch)) {
      const col = cols[key];
      if (!col || value === undefined) continue;
      values.push(value);
      sets.push(`${col} = $${values.length}`);
    }
    if (sets.length === 0) {
      const r = await this.pool.query(`SELECT * FROM mail_subscriptions WHERE subscription_id = $1`, [id]);
      return r.rows[0] ? mapSub(r.rows[0]) : null;
    }
    const r = await this.pool.query(
      `UPDATE mail_subscriptions SET ${sets.join(', ')}, updated_at = now() WHERE subscription_id = $1 RETURNING *`,
      values,
    );
    return r.rows[0] ? mapSub(r.rows[0]) : null;
  }
  async listSubscriptionsNeedingBilling(nowIso: string) {
    const r = await this.pool.query(
      `SELECT * FROM mail_subscriptions
       WHERE status <> 'CANCELED' AND (status <> 'ACTIVE' OR current_period_end <= $1)
       ORDER BY current_period_end LIMIT 500`,
      [nowIso],
    );
    return r.rows.map(mapSub);
  }

  async createCharge(input: Omit<MailChargeRecord, 'chargeId' | 'createdAt' | 'paidAt'>) {
    const r = await this.pool.query(
      `INSERT INTO mail_charges (tenant_id, kind, plan_code, billing_interval, seats, seats_charged, period_end, subtotal_minor,
         tax_minor, currency, status, payment_intent_id, failure_reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [input.tenantId, input.kind, input.planCode, input.interval, input.seats, input.seatsCharged, input.periodEnd,
        input.subtotalMinor, input.taxMinor, input.currency, input.status, input.paymentIntentId, input.failureReason],
    );
    return mapCharge(r.rows[0]);
  }
  async getCharge(tenantId: string, id: string) {
    const r = await this.pool.query(`SELECT * FROM mail_charges WHERE tenant_id = $1 AND charge_id = $2`, [tenantId, id]);
    return r.rows[0] ? mapCharge(r.rows[0]) : null;
  }
  async updateCharge(
    id: string,
    patch: Partial<Pick<MailChargeRecord, 'status' | 'paymentIntentId' | 'failureReason' | 'taxMinor' | 'paidAt'>>,
  ) {
    const r = await this.pool.query(
      `UPDATE mail_charges SET
         status = COALESCE($2, status), payment_intent_id = COALESCE($3, payment_intent_id),
         failure_reason = COALESCE($4, failure_reason), tax_minor = COALESCE($5, tax_minor), paid_at = COALESCE($6, paid_at)
       WHERE charge_id = $1 RETURNING *`,
      [id, patch.status ?? null, patch.paymentIntentId ?? null, patch.failureReason ?? null, patch.taxMinor ?? null, patch.paidAt ?? null],
    );
    return r.rows[0] ? mapCharge(r.rows[0]) : null;
  }
  async listCharges(tenantId: string, limit: number) {
    const r = await this.pool.query(`SELECT * FROM mail_charges WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT $2`, [
      tenantId,
      limit,
    ]);
    return r.rows.map(mapCharge);
  }

  async createMailDomain(input: Omit<MailDomainRecord, 'mailDomainId' | 'createdAt'>) {
    const r = await this.pool
      .query(
        `INSERT INTO mail_domains (tenant_id, domain_id, domain_name, dns_mode, status, provider_ref)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [input.tenantId, input.domainId, input.domainName, input.dnsMode, input.status, input.providerRef],
      )
      .catch(uniqueOr<pg.QueryResult>('Mail domain'));
    return mapDomain(r.rows[0]);
  }
  async getMailDomain(tenantId: string, id: string) {
    const r = await this.pool.query(`SELECT * FROM mail_domains WHERE tenant_id = $1 AND mail_domain_id = $2`, [tenantId, id]);
    return r.rows[0] ? mapDomain(r.rows[0]) : null;
  }
  async findMailDomainByName(name: string) {
    const r = await this.pool.query(`SELECT * FROM mail_domains WHERE domain_name = $1`, [name]);
    return r.rows[0] ? mapDomain(r.rows[0]) : null;
  }
  async listMailDomains(tenantId: string) {
    const r = await this.pool.query(`SELECT * FROM mail_domains WHERE tenant_id = $1 ORDER BY domain_name`, [tenantId]);
    return r.rows.map(mapDomain);
  }
  async updateMailDomain(tenantId: string, id: string, patch: MailDomainPatch) {
    const r = await this.pool.query(
      `UPDATE mail_domains SET status = COALESCE($3, status), provider_ref = COALESCE($4, provider_ref),
              dns_mode = COALESCE($5, dns_mode), verification_code = COALESCE($6, verification_code),
              verified_at = COALESCE($7::timestamptz, verified_at), verified_by = COALESCE($8, verified_by),
              updated_at = now()
       WHERE tenant_id = $1 AND mail_domain_id = $2 RETURNING *`,
      [
        tenantId,
        id,
        patch.status ?? null,
        patch.providerRef ?? null,
        patch.dnsMode ?? null,
        patch.verificationCode ?? null,
        patch.verifiedAt ?? null,
        patch.verifiedBy ?? null,
      ],
    );
    return r.rows[0] ? mapDomain(r.rows[0]) : null;
  }
  async deleteMailDomain(tenantId: string, id: string) {
    await this.pool.query(`DELETE FROM mail_domains WHERE tenant_id = $1 AND mail_domain_id = $2`, [tenantId, id]);
  }

  async createClaim(input: Pick<MailDomainClaimRecord, 'tenantId' | 'requestedBy' | 'domainName' | 'token'>) {
    const r = await this.pool
      .query(
        `INSERT INTO mail_domain_claims (tenant_id, requested_by, domain_name, token) VALUES ($1,$2,$3,$4) RETURNING *`,
        [input.tenantId, input.requestedBy, input.domainName, input.token],
      )
      .catch(uniqueOr<pg.QueryResult>('Mail domain claim'));
    return mapClaim(r.rows[0]);
  }
  async getClaim(claimId: string) {
    const r = await this.pool.query(`SELECT * FROM mail_domain_claims WHERE claim_id = $1`, [claimId]);
    return r.rows[0] ? mapClaim(r.rows[0]) : null;
  }
  async listClaims(tenantId: string) {
    const r = await this.pool.query(`SELECT * FROM mail_domain_claims WHERE tenant_id = $1 ORDER BY created_at DESC`, [tenantId]);
    return r.rows.map(mapClaim);
  }
  async listAllClaims() {
    const r = await this.pool.query(`SELECT * FROM mail_domain_claims ORDER BY created_at DESC`);
    return r.rows.map(mapClaim);
  }
  async updateClaim(claimId: string, patch: MailDomainClaimPatch) {
    const cols: string[] = [];
    const vals: unknown[] = [claimId];
    const map: Record<string, string> = {
      status: 'status',
      mailDomainId: 'mail_domain_id',
      lastCheckedAt: 'last_checked_at',
      verifiedAt: 'verified_at',
      ownershipOk: 'ownership_ok',
      ownershipCheckedAt: 'ownership_checked_at',
      closedReason: 'closed_reason',
    };
    for (const [k, col] of Object.entries(map)) {
      if (k in patch) {
        vals.push((patch as Record<string, unknown>)[k] ?? null);
        cols.push(`${col} = $${vals.length}`);
      }
    }
    if (cols.length === 0) return this.getClaim(claimId);
    const r = await this.pool.query(
      `UPDATE mail_domain_claims SET ${cols.join(', ')}, updated_at = now() WHERE claim_id = $1 RETURNING *`,
      vals,
    );
    return r.rows[0] ? mapClaim(r.rows[0]) : null;
  }

  async createMailbox(input: Omit<MailboxRecord, 'mailboxId' | 'createdAt'>) {
    const r = await this.pool
      .query(
        `INSERT INTO mailboxes (tenant_id, mail_domain_id, local_part, address, display_name, status, extra_storage_gb, used_mb,
           provider_ref, suspended_by_billing, recovery_email)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [input.tenantId, input.mailDomainId, input.localPart, input.address, input.displayName, input.status,
          input.extraStorageGb, input.usedMb, input.providerRef, input.suspendedByBilling, input.recoveryEmail ?? null],
      )
      .catch(uniqueOr<pg.QueryResult>('Mailbox'));
    return mapMailbox(r.rows[0]);
  }
  async getMailbox(tenantId: string, id: string) {
    const r = await this.pool.query(`SELECT * FROM mailboxes WHERE tenant_id = $1 AND mailbox_id = $2`, [tenantId, id]);
    return r.rows[0] ? mapMailbox(r.rows[0]) : null;
  }
  async listMailboxes(tenantId: string) {
    const r = await this.pool.query(`SELECT * FROM mailboxes WHERE tenant_id = $1 ORDER BY address`, [tenantId]);
    return r.rows.map(mapMailbox);
  }
  async updateMailbox(
    tenantId: string,
    id: string,
    patch: Partial<Pick<MailboxRecord, 'displayName' | 'status' | 'extraStorageGb' | 'usedMb' | 'providerRef' | 'suspendedByBilling'>>,
  ) {
    const r = await this.pool.query(
      `UPDATE mailboxes SET
         display_name = COALESCE($3, display_name), status = COALESCE($4, status),
         extra_storage_gb = COALESCE($5, extra_storage_gb), used_mb = COALESCE($6, used_mb),
         provider_ref = COALESCE($7, provider_ref), suspended_by_billing = COALESCE($8, suspended_by_billing), updated_at = now()
       WHERE tenant_id = $1 AND mailbox_id = $2 RETURNING *`,
      [tenantId, id, patch.displayName ?? null, patch.status ?? null, patch.extraStorageGb ?? null, patch.usedMb ?? null,
        patch.providerRef ?? null, patch.suspendedByBilling ?? null],
    );
    return r.rows[0] ? mapMailbox(r.rows[0]) : null;
  }
  async deleteMailbox(tenantId: string, id: string) {
    await this.pool.query(`DELETE FROM mailboxes WHERE tenant_id = $1 AND mailbox_id = $2`, [tenantId, id]);
  }

  /** Runs `fn` in one transaction holding the live subscription row lock (always taken first: no deadlocks). */
  private async seatTx<T>(tenantId: string, fn: (c: pg.PoolClient, sub: Row | null) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const sub = await client.query(
        `SELECT * FROM mail_subscriptions WHERE tenant_id = $1 AND status <> 'CANCELED' FOR UPDATE`,
        [tenantId],
      );
      const out = await fn(client, (sub.rows[0] as Row | undefined) ?? null);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async setMailboxCancelAtRenewal(tenantId: string, id: string, cancel: boolean): Promise<MailboxCancelResult> {
    return this.seatTx(tenantId, async (c, subRow) => {
      const box = await c.query(`SELECT * FROM mailboxes WHERE tenant_id = $1 AND mailbox_id = $2 FOR UPDATE`, [tenantId, id]);
      if (!box.rows[0]) return { ok: false, reason: 'NOT_FOUND' } as const;
      if (!subRow) return { ok: false, reason: 'NO_PLAN' } as const;
      const sub = mapSub(subRow);
      const current = sub.pendingSeats ?? sub.seats;
      if (Boolean(box.rows[0].cancel_at_renewal) === cancel) {
        return { ok: true, changed: false, mailbox: mapMailbox(box.rows[0]), renewalSeats: current } as const;
      }
      const next = cancel ? current - 1 : current + 1;
      if (next > sub.seats) return { ok: false, reason: 'NEEDS_PAYMENT' } as const;
      const pending = next === sub.seats ? null : Math.max(0, next);
      await c.query(`UPDATE mail_subscriptions SET pending_seats = $2, updated_at = now() WHERE subscription_id = $1`, [sub.subscriptionId, pending]);
      const upd = await c.query(
        `UPDATE mailboxes SET cancel_at_renewal = $3, updated_at = now() WHERE tenant_id = $1 AND mailbox_id = $2 RETURNING *`,
        [tenantId, id, cancel],
      );
      return { ok: true, changed: true, mailbox: mapMailbox(upd.rows[0]), renewalSeats: pending ?? sub.seats } as const;
    });
  }

  async deleteMailboxAndSeat(tenantId: string, id: string, release: 'NONE' | 'RENEWAL' | 'IMMEDIATE') {
    return this.seatTx(tenantId, async (c, subRow) => {
      const del = await c.query(`DELETE FROM mailboxes WHERE tenant_id = $1 AND mailbox_id = $2 RETURNING cancel_at_renewal`, [tenantId, id]);
      if (!del.rows[0]) return { deleted: false, seatReleased: false };
      if (release === 'NONE' || del.rows[0].cancel_at_renewal || !subRow) return { deleted: true, seatReleased: false };
      const sub = mapSub(subRow);
      const kept = await c.query(`SELECT count(*)::int AS n FROM mailboxes WHERE tenant_id = $1 AND NOT cancel_at_renewal`, [tenantId]);
      const keptN = Number(kept.rows[0].n);
      if (release === 'IMMEDIATE') {
        const next = seatsAfterImmediateRelease(sub, keptN);
        await c.query(`UPDATE mail_subscriptions SET seats = $2, pending_seats = $3, updated_at = now() WHERE subscription_id = $1`,
          [sub.subscriptionId, next.seats, next.pendingSeats]);
      } else {
        await c.query(`UPDATE mail_subscriptions SET pending_seats = $2, updated_at = now() WHERE subscription_id = $1`,
          [sub.subscriptionId, seatsAfterRelease(sub, keptN)]);
      }
      return { deleted: true, seatReleased: true };
    });
  }

  async createAlias(input: Omit<MailAliasRecord, 'aliasId' | 'createdAt'>) {
    const r = await this.pool
      .query(
        `INSERT INTO mail_aliases (tenant_id, mailbox_id, address, provider_ref) VALUES ($1,$2,$3,$4) RETURNING *`,
        [input.tenantId, input.mailboxId, input.address, input.providerRef],
      )
      .catch(uniqueOr<pg.QueryResult>('Alias'));
    return mapAlias(r.rows[0]);
  }
  async listAliases(tenantId: string) {
    const r = await this.pool.query(`SELECT * FROM mail_aliases WHERE tenant_id = $1 ORDER BY address`, [tenantId]);
    return r.rows.map(mapAlias);
  }
  async getAlias(tenantId: string, id: string) {
    const r = await this.pool.query(`SELECT * FROM mail_aliases WHERE tenant_id = $1 AND alias_id = $2`, [tenantId, id]);
    return r.rows[0] ? mapAlias(r.rows[0]) : null;
  }
  async deleteAlias(tenantId: string, id: string) {
    await this.pool.query(`DELETE FROM mail_aliases WHERE tenant_id = $1 AND alias_id = $2`, [tenantId, id]);
  }

  async createForward(input: Omit<MailForwardRecord, 'forwardId' | 'createdAt'>) {
    const r = await this.pool
      .query(
        `INSERT INTO mail_forwards (tenant_id, mail_domain_id, source_address, targets, provider_ref)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [input.tenantId, input.mailDomainId, input.sourceAddress, input.targets, input.providerRef],
      )
      .catch(uniqueOr<pg.QueryResult>('Forward'));
    return mapForward(r.rows[0]);
  }
  async listForwards(tenantId: string) {
    const r = await this.pool.query(`SELECT * FROM mail_forwards WHERE tenant_id = $1 ORDER BY source_address`, [tenantId]);
    return r.rows.map(mapForward);
  }
  async getForward(tenantId: string, id: string) {
    const r = await this.pool.query(`SELECT * FROM mail_forwards WHERE tenant_id = $1 AND forward_id = $2`, [tenantId, id]);
    return r.rows[0] ? mapForward(r.rows[0]) : null;
  }
  async deleteForward(tenantId: string, id: string) {
    await this.pool.query(`DELETE FROM mail_forwards WHERE tenant_id = $1 AND forward_id = $2`, [tenantId, id]);
  }

  async findMailboxByAddress(address: string) {
    const r = await this.pool.query(`SELECT * FROM mailboxes WHERE address = $1`, [address]);
    return r.rows[0] ? mapMailbox(r.rows[0]) : null;
  }  async setRecoveryEmail(tenantId: string, id: string, email: string | null) {
    await this.pool.query(
      `UPDATE mailboxes SET recovery_email = $3, updated_at = now() WHERE tenant_id = $1 AND mailbox_id = $2`,
      [tenantId, id, email],
    );
  }
  async saveResetCode(code: { address: string; codeHash: string; expiresAt: string }) {
    await this.pool.query(
      `INSERT INTO mailbox_reset_codes (address, code_hash, expires_at) VALUES ($1, $2, $3)
       ON CONFLICT (address) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at,
         attempts = 0, created_at = now()`,
      [code.address, code.codeHash, code.expiresAt],
    );
  }
  async getResetCode(address: string) {
    const r = await this.pool.query(`SELECT * FROM mailbox_reset_codes WHERE address = $1`, [address]);
    const x = r.rows[0];
    return x
      ? {
          address: x.address as string,
          codeHash: x.code_hash as string,
          expiresAt: new Date(x.expires_at).toISOString(),
          attempts: Number(x.attempts),
          createdAt: new Date(x.created_at).toISOString(),
        }
      : null;
  }
  async bumpResetAttempts(address: string) {
    await this.pool.query(`UPDATE mailbox_reset_codes SET attempts = attempts + 1 WHERE address = $1`, [address]);
  }
  async saveRecoveryPending(p: { mailboxId: string; email: string; codeHash: string; expiresAt: string }) {
    await this.pool.query(
      `INSERT INTO mailbox_recovery_pending (mailbox_id, email, code_hash, expires_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (mailbox_id) DO UPDATE SET email = EXCLUDED.email, code_hash = EXCLUDED.code_hash,
         expires_at = EXCLUDED.expires_at, attempts = 0, created_at = now()`,
      [p.mailboxId, p.email, p.codeHash, p.expiresAt],
    );
  }

  async getRecoveryPending(mailboxId: string) {
    const r = await this.pool.query<{ mailbox_id: string; email: string; code_hash: string; expires_at: Date; attempts: number; created_at: Date }>(
      `SELECT mailbox_id, email, code_hash, expires_at, attempts, created_at FROM mailbox_recovery_pending WHERE mailbox_id = $1`,
      [mailboxId],
    );
    const x = r.rows[0];
    return x
      ? {
          mailboxId: x.mailbox_id,
          email: x.email,
          codeHash: x.code_hash,
          expiresAt: new Date(x.expires_at).toISOString(),
          attempts: x.attempts,
          createdAt: new Date(x.created_at).toISOString(),
        }
      : null;
  }

  async bumpRecoveryAttempts(mailboxId: string) {
    await this.pool.query(`UPDATE mailbox_recovery_pending SET attempts = attempts + 1 WHERE mailbox_id = $1`, [mailboxId]);
  }

  async deleteRecoveryPending(mailboxId: string) {
    await this.pool.query(`DELETE FROM mailbox_recovery_pending WHERE mailbox_id = $1`, [mailboxId]);
  }

  async saveMailboxSecret(address: string, secret: string) {
    await this.pool.query(
      `INSERT INTO mailbox_secrets (address, secret) VALUES ($1, $2)
       ON CONFLICT (address) DO UPDATE SET secret = EXCLUDED.secret, updated_at = now()`,
      [address, secret],
    );
  }

  async getMailboxSecret(address: string) {
    const r = await this.pool.query<{ secret: string }>(`SELECT secret FROM mailbox_secrets WHERE address = $1`, [address]);
    return r.rows[0]?.secret ?? null;
  }

  async deleteMailboxSecret(address: string) {
    await this.pool.query(`DELETE FROM mailbox_secrets WHERE address = $1`, [address]);
  }

  async getMailboxTwoFactor(address: string): Promise<MailboxTwoFactorRecord | null> {
    const r = await this.pool.query<{ secret: string; backup_code_hashes: string[]; last_step: string; enabled_at: Date }>(
      `SELECT secret, backup_code_hashes, last_step, enabled_at FROM mailbox_two_factor WHERE address = $1`,
      [address],
    );
    const row = r.rows[0];
    return row
      ? { address, secret: row.secret, backupCodeHashes: row.backup_code_hashes ?? [], lastStep: Number(row.last_step), enabledAt: row.enabled_at.toISOString() }
      : null;
  }

  async saveMailboxTwoFactor(rec: MailboxTwoFactorRecord) {
    await this.pool.query(
      `INSERT INTO mailbox_two_factor (address, secret, backup_code_hashes, last_step, enabled_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (address) DO UPDATE SET secret = EXCLUDED.secret, backup_code_hashes = EXCLUDED.backup_code_hashes,
         last_step = EXCLUDED.last_step, enabled_at = EXCLUDED.enabled_at`,
      [rec.address, rec.secret, rec.backupCodeHashes, rec.lastStep, rec.enabledAt],
    );
  }

  async deleteMailboxTwoFactor(address: string) {
    await this.pool.query(`DELETE FROM mailbox_two_factor WHERE address = $1`, [address]);
  }

  async countPaidUnusedSeats() {
    const r = await this.pool.query<{ n: string | null }>(
      `SELECT COALESCE(SUM(GREATEST(s.seats - COALESCE(m.cnt, 0), 0)), 0) AS n
       FROM mail_subscriptions s
       LEFT JOIN (SELECT tenant_id, COUNT(*) AS cnt FROM mailboxes GROUP BY tenant_id) m ON m.tenant_id = s.tenant_id
       WHERE s.status IN ('ACTIVE', 'PAST_DUE')`,
    );
    return Number(r.rows[0]?.n ?? 0);
  }

  async listAllMailDomains() {
    const r = await this.pool.query(`SELECT * FROM mail_domains ORDER BY domain_name`);
    return r.rows.map(mapDomain);
  }

  async listTwoFactorAddresses(addresses: string[]) {
    if (addresses.length === 0) return [];
    const r = await this.pool.query<{ address: string }>(`SELECT address FROM mailbox_two_factor WHERE address = ANY($1)`, [addresses]);
    return r.rows.map((x) => x.address);
  }

  async deleteResetCode(address: string) {
    await this.pool.query(`DELETE FROM mailbox_reset_codes WHERE address = $1`, [address]);
  }

  async addressInUse(address: string) {
    const r = await this.pool.query(
      `SELECT EXISTS (SELECT 1 FROM mailboxes WHERE address = $1)
           OR EXISTS (SELECT 1 FROM mail_aliases WHERE address = $1)
           OR EXISTS (SELECT 1 FROM mail_forwards WHERE source_address = $1) AS used`,
      [address],
    );
    return Boolean(r.rows[0].used);
  }

  async recordEvent(input: Omit<MailEventRecord, 'eventId' | 'createdAt'>) {
    await this.pool.query(
      `INSERT INTO mail_events (tenant_id, actor_user_id, action, target, detail) VALUES ($1,$2,$3,$4,$5::jsonb)`,
      [input.tenantId, input.actorUserId, input.action, input.target, JSON.stringify(input.detail)],
    );
  }
  async listEvents(tenantId: string, limit: number) {
    const r = await this.pool.query(
      `SELECT * FROM mail_events WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [tenantId, limit],
    );
    return r.rows.map(
      (row: Row): MailEventRecord => ({
        eventId: String(row.event_id),
        tenantId: String(row.tenant_id),
        actorUserId: str(row.actor_user_id),
        action: String(row.action),
        target: String(row.target),
        detail: (row.detail as Record<string, unknown>) ?? {},
        createdAt: iso(row.created_at),
      }),
    );
  }
}
