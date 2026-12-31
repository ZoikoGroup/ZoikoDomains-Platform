import { presentNameservers } from '../domain/nameservers.js';
import { randomUUID } from 'node:crypto';
import type { InternalTransferRecord } from './types.js';
import { openSecret, sealSecret } from '../services/secret-box.js';
import type pg from 'pg';
import type {
  AdminAuditLogDto,
  AdminReportsDto,
  AuthUser,
  ChildNameserverDto,
  CouponDto,
  CreateCouponInput,
  CreateSupportTicketInput,
  DnsHistoryEntryDto,
  DnsRecordDto,
  DnsRecordType,
  DnssecDsRecordDto,
  DomainActivityCategory,
  DomainActivityLogDto,
  DomainContactsDto,
  DomainHoldType,
  DomainRedirectDto,
  EmailDeliveryHistoryItemDto,
  EmailPreferencesDto,
  NotificationDto,
  OAuthConnectionDto,
  OrderDto,
  OrderFulfillmentState,
  OrderPaymentState,
  PricingRoundingMode,
  QuoteDto,
  SiteTickerDto,
  SocialProvider,
  SupportTicketDto,
  AbuseReportDto,
  AbuseReportStatus,
  CreateAbuseReportInput,
  TldPricingRuleDto,
  IntroOfferDto,
  RegistryData,
  InvoiceDto,
  InvoiceKind,
  InvoiceSnapshot,
  OrderTaxDto,
  QuoteIntroDto,
  UpsertIntroOfferInput,
  UpdateCouponInput,
  UpdateEmailPreferencesInput,
  UpdateSiteTickerInput,
  AddonKey,
  OrderAddonDto,
  OrderAddonStatus,
  QuoteAddonLineDto,
  UpdateAddonPricingRuleInput,
} from '@zoiko/shared';
import {
  OpenOperationConflict,
  type ConfirmRegistration,
  type ConfirmRenewal,
  type CreateUserInput,
  type DomainRecord,
  type EmailOutboxItem,
  type NewNotificationInput,
  type NewOperation,
  type NewOrderInput,
  type NewQuoteInput,
  type Operation,
  type OperationAction,
  type OperationState,
  type AutoRenewAttempt,
  type AutoRenewAttemptRow,
  type JobRunRecord,
  type StarterPageRecord,
  type StarterProjectRow,
  type AdminStarterPageRow,
  type StarterPageLifecycleRow,
  type RegistrarCallRecord,
  type RegistrarCallStats,
  type ChatbotHistoryMessage,
  type AutoRenewOutcome,
  type RegistrarAccountRecord,
  type Store,
  type StoredOtpChallenge,
  type StoredTwoFactorChallenge,
  type StoredUser,
  type UpdateUserPatch,
  type NewOrderAddonInput,
  type OrderAddonPatch,
  type NewBulkJobInput,
  type BulkJobItemUpdate,
  summarizeBulkJob,
  PaymentTaxRecord,
  NewInvoiceInput,
  formatInvoiceNumber,
  abuseReference,
  TermsAcceptance,
  type AdminCustomerNote,
  type AccountCreditEntry,
  type PaymentDisputeRecord,
  type BlocklistEntry,
  type BlocklistKind,
  type FraudReviewRecord,
  type FraudReviewStatus,
} from './types.js';
import type { BulkItemStatus, BulkJobDto, BulkJobKind, StarterPageContent } from '@zoiko/shared';
import type { AddonPricingRuleRecord } from '../domain/addons.js';

const OP_COLUMNS = `operation_id, tenant_id, idempotency_key, request_hash, action, name_alabel, domain_id,
  account_id, state, years, price_minor, currency, auto_renew, external_ref, reason, version, created_at, updated_at`;

const USER_COLUMNS = `user_id, tenant_id, customer_id, email, username, password_hash, password_updated_at, display_name, first_name, last_name,
  account_type, company_name, tax_id, country, phone, secondary_phone, default_currency, address_line1, city, state_region, postal_code,
  email_verified, onboarding_completed, two_factor_enabled, two_factor_method, totp_secret, role, stripe_customer_id, registrar_contact_handle, admin_role, suspended_at, suspended_reason, suspended_by, tax_exempt, tax_exempt_reason, tax_exempt_by, created_at, updated_at`;

const QUOTE_COLUMNS = `quote_id, tenant_id, user_id, domain_alabel, domain_ulabel, tld, operation, years,
  unit_price_minor, renewal_minor, total_minor, wholesale_unit_minor, commission_bps, currency, premium, sponsor_id, quote_hash, expires_at,
  consumed_at, created_at, addons, addons_total_minor, intro, registry_data`;

const ORDER_COLUMNS = `order_id, tenant_id, user_id, quote_id, idempotency_key, payment_state, fulfillment_state,
  operation_id, domain_id, domain_alabel, years, total_minor, addons_total_minor, coupon_code, discount_minor,
  wholesale_total_minor, commission_bps, currency, auto_renew, tax_minor, tax,
  stripe_payment_intent_id, stripe_payment_method_id, refunded_minor, fraud_hold, consent_version, accepted_at, created_at, updated_at,
  (SELECT q.operation FROM quotes q WHERE q.quote_id = orders.quote_id) AS order_type`;

const NOTIFICATION_COLUMNS = `notification_id, tenant_id, category, title, detail, target_route,
  action_required, read_at, created_at`;

function mapBlocklistEntry(row: Record<string, unknown>): BlocklistEntry {
  return {
    entryId: String(row.entry_id),
    kind: row.kind as BlocklistKind,
    value: String(row.value),
    reason: String(row.reason),
    createdBy: String(row.created_by),
    createdAt: new Date(row.created_at as string).toISOString(),
  };
}

function mapFraudReview(row: Record<string, unknown>): FraudReviewRecord {
  return {
    reviewId: String(row.review_id),
    tenantId: String(row.tenant_id),
    userId: (row.user_id as string | null) ?? null,
    orderIds: ((row.order_ids as string[] | null) ?? []).map(String),
    paymentIntentId: (row.payment_intent_id as string | null) ?? null,
    reasons: Array.isArray(row.reasons) ? (row.reasons as unknown[]).map(String) : [],
    totalMinor: Number(row.total_minor),
    currency: String(row.currency).trim(),
    clientIp: (row.client_ip as string | null) ?? null,
    status: row.status as FraudReviewStatus,
    decidedBy: (row.decided_by as string | null) ?? null,
    decisionReason: (row.decision_reason as string | null) ?? null,
    decidedAt: row.decided_at ? new Date(row.decided_at as string).toISOString() : null,
    createdAt: new Date(row.created_at as string).toISOString(),
  };
}

function mapAccountCredit(row: Record<string, unknown>): AccountCreditEntry {
  return {
    creditId: String(row.credit_id),
    userId: String(row.user_id),
    amountMinor: Number(row.amount_minor),
    currency: String(row.currency).trim(),
    reason: String(row.reason),
    actorEmail: String(row.actor_email),
    createdAt: new Date(row.created_at as string).toISOString(),
  };
}

function mapPaymentDispute(row: Record<string, unknown>): PaymentDisputeRecord {
  return {
    disputeId: String(row.dispute_id),
    tenantId: String(row.tenant_id),
    orderId: (row.order_id as string | null) ?? null,
    paymentIntentId: (row.payment_intent_id as string | null) ?? null,
    amountMinor: Number(row.amount_minor),
    currency: String(row.currency).trim(),
    reason: (row.reason as string | null) ?? null,
    status: String(row.status),
    evidenceDueBy: row.evidence_due_by ? new Date(row.evidence_due_by as string).toISOString() : null,
    openedAt: new Date(row.opened_at as string).toISOString(),
    updatedAt: new Date(row.updated_at as string).toISOString(),
  };
}

function mapAdminCustomerNote(row: Record<string, unknown>): AdminCustomerNote {
  return {
    noteId: String(row.note_id),
    userId: String(row.user_id),
    authorEmail: String(row.author_email),
    note: String(row.note),
    createdAt: new Date(row.created_at as string).toISOString(),
  };
}

export class PostgresStore implements Store {
  constructor(private readonly pool: pg.Pool) {}

  /** Encrypt TOTP seeds still stored as plaintext (run at startup when DATA_ENCRYPTION_KEY is set). */
  async sealPlaintextTotpSecrets(): Promise<number> {
    const r = await this.pool.query(
      `SELECT user_id, totp_secret FROM users WHERE totp_secret IS NOT NULL AND totp_secret NOT LIKE 'enc:v1:%'`,
    );
    for (const row of r.rows) {
      await this.pool.query(`UPDATE users SET totp_secret = $2 WHERE user_id = $1 AND totp_secret = $3`, [
        row.user_id,
        sealSecret(row.totp_secret as string),
        row.totp_secret,
      ]);
    }
    return r.rowCount ?? 0;
  }

  async ensureAccount(acc: RegistrarAccountRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO registrar_accounts (account_id, provider_id, sponsor_id, mode, environment)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (account_id) DO NOTHING`,
      [acc.accountId, acc.providerId, acc.sponsorId, acc.mode, acc.environment],
    );
  }

  async findOperationByKey(tenantId: string, key: string): Promise<Operation | null> {
    const r = await this.pool.query(
      `SELECT ${OP_COLUMNS} FROM operations WHERE tenant_id = $1 AND idempotency_key = $2`,
      [tenantId, key],
    );
    return r.rows[0] ? mapOp(r.rows[0]) : null;
  }

  async createOperation(op: NewOperation): Promise<{ op: Operation; created: boolean }> {
    try {
      const r = await this.pool.query(
        `INSERT INTO operations (tenant_id, idempotency_key, request_hash, action, name_alabel, domain_id, account_id,
           state, years, price_minor, currency, auto_renew)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
         RETURNING ${OP_COLUMNS}`,
        [
          op.tenantId,
          op.idempotencyKey,
          op.requestHash,
          op.action,
          op.nameALabel,
          op.domainId ?? null,
          op.accountId,
          op.state,
          op.years,
          op.priceMinor,
          op.currency,
          Boolean(op.autoRenew),
        ],
      );
      if (r.rows[0]) return { op: mapOp(r.rows[0]), created: true };
      const existing = await this.findOperationByKey(op.tenantId, op.idempotencyKey);
      if (!existing) throw new Error('Idempotency conflict but no existing row');
      return { op: existing, created: false };
    } catch (err) {
      if (isUniqueViolation(err, 'operations_one_open_register')) {
        throw new OpenOperationConflict('Another registration for this name is in progress');
      }
      if (isUniqueViolation(err, 'operations_one_open_transfer')) {
        throw new OpenOperationConflict('Another transfer for this name is in progress');
      }
      throw err;
    }
  }

  async getOperation(tenantId: string, operationId: string): Promise<Operation | null> {
    const r = await this.pool.query(
      `SELECT ${OP_COLUMNS} FROM operations WHERE tenant_id = $1 AND operation_id = $2`,
      [tenantId, operationId],
    );
    return r.rows[0] ? mapOp(r.rows[0]) : null;
  }

  async listOperations(tenantId: string): Promise<Operation[]> {
    const r = await this.pool.query(
      `SELECT ${OP_COLUMNS} FROM operations WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 100`,
      [tenantId],
    );
    return r.rows.map(mapOp);
  }

  async listStaleOperations(input: {
    states: OperationState[];
    updatedBefore: string;
    limit: number;
  }): Promise<Operation[]> {
    const r = await this.pool.query(
      `SELECT ${OP_COLUMNS} FROM operations
       WHERE state = ANY($1::text[]) AND updated_at < $2
       ORDER BY updated_at ASC LIMIT $3`,
      [input.states, input.updatedBefore, input.limit],
    );
    return r.rows.map(mapOp);
  }

  async listDomainsExpiringBefore(before: string, limit: number): Promise<DomainRecord[]> {
    const r = await this.pool.query(
      `SELECT d.domain_id, d.tenant_id, d.name_alabel, d.name_ulabel, d.lifecycle_state, d.expires_at,
              d.auto_renew, d.registrar_lock, d.transfer_lock_until, d.dnssec_enabled, d.privacy_enabled,
              d.nameservers, d.contacts, d.dnssec_ds_records,
              d.hold_type, d.hold_reason, d.hold_by, d.hold_at, d.last_wdrp_sent_at,
              h.sponsor_id, h.account_id, cs.epoch
       FROM domains d
       LEFT JOIN current_sponsorship cs ON cs.domain_id = d.domain_id
       LEFT JOIN sponsorship_history h ON h.domain_id = cs.domain_id AND h.epoch = cs.epoch
       WHERE d.lifecycle_state = 'ACTIVE' AND d.expires_at IS NOT NULL AND d.expires_at < $1
       ORDER BY d.expires_at ASC
       LIMIT $2`,
      [before, limit],
    );
    return r.rows.map(mapDomain);
  }

  async claimExpiryReminder(domainId: string, expiresAt: string, daysBefore: number): Promise<boolean> {
    const r = await this.pool.query(
      `INSERT INTO expiry_reminders (domain_id, expires_at, days_before) VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING RETURNING domain_id`,
      [domainId, expiresAt, daysBefore],
    );
    return r.rowCount === 1;
  }

  async getParking(tenantId: string, domainId: string): Promise<boolean | null> {
    const r = await this.pool.query(
      `SELECT p.enabled FROM domain_parking p
       JOIN domains d ON d.domain_id = p.domain_id
       WHERE d.tenant_id = $1 AND p.domain_id = $2`,
      [tenantId, domainId],
    );
    return r.rows[0] ? Boolean(r.rows[0].enabled) : null;
  }

  async setParking(tenantId: string, domainId: string, enabled: boolean): Promise<void> {
    // Insert only for a domain the tenant owns; ownership is part of the statement itself.
    await this.pool.query(
      `INSERT INTO domain_parking (domain_id, enabled)
       SELECT domain_id, $3 FROM domains WHERE tenant_id = $1 AND domain_id = $2
       ON CONFLICT (domain_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()`,
      [tenantId, domainId, enabled],
    );
  }

  private mapStarterPage(row: Record<string, unknown>): StarterPageRecord {
    return {
      projectId: String(row.project_id),
      domainId: row.domain_id ? String(row.domain_id) : null,
      tenantId: String(row.tenant_id),
      draft: row.draft as StarterPageContent,
      published: (row.published as StarterPageContent | null) ?? null,
      publishedAt: row.published_at ? new Date(row.published_at as string).toISOString() : null,
      suspendedAt: row.suspended_at ? new Date(row.suspended_at as string).toISOString() : null,
      suspendedBy: (row.suspended_by as string | null) ?? null,
      suspendedReason: (row.suspended_reason as string | null) ?? null,
      previousPublished: (row.previous_published as StarterPageContent | null) ?? null,
      previousPublishedAt: row.previous_published_at ? new Date(row.previous_published_at as string).toISOString() : null,
      rulesAcceptedAt: row.rules_accepted_at ? new Date(row.rules_accepted_at as string).toISOString() : null,
      rulesVersion: (row.rules_version as string | null) ?? null,
      draftVersion: Number(row.draft_version ?? 1),
      draftUpdatedAt: new Date(row.draft_updated_at as string).toISOString(),
      updatedAt: new Date(row.updated_at as string).toISOString(),
    };
  }

  async getStarterPage(tenantId: string, domainId: string): Promise<StarterPageRecord | null> {
    const r = await this.pool.query(
      `SELECT p.* FROM domain_starter_pages p WHERE p.tenant_id = $1 AND p.project_id = $2`,
      [tenantId, domainId],
    );
    return r.rows[0] ? this.mapStarterPage(r.rows[0]) : null;
  }

  async saveStarterDraft(
    tenantId: string,
    domainId: string,
    content: StarterPageContent,
    expectedVersion?: number,
  ): Promise<StarterPageRecord | null | 'CONFLICT'> {
    // Insert only for a domain the tenant owns. `published` is never touched here. With an expected
    // version the update only happens while the draft is still at that version (one statement, so two
    // saves at the same moment cannot both win).
    const r = await this.pool.query(
      `INSERT INTO domain_starter_pages (project_id, domain_id, tenant_id, draft)
       SELECT $2::uuid, d.domain_id, d.tenant_id, $3::jsonb FROM domains d WHERE d.tenant_id = $1 AND d.domain_id = $2::uuid
       UNION ALL
       SELECT $2::uuid, NULL, $1, $3::jsonb WHERE NOT EXISTS (SELECT 1 FROM domains WHERE domain_id = $2::uuid)
       ON CONFLICT (project_id) DO UPDATE
         SET draft = EXCLUDED.draft, draft_version = domain_starter_pages.draft_version + 1,
             draft_updated_at = now(), updated_at = now()
         WHERE domain_starter_pages.tenant_id = $1
           AND ($4::int IS NULL OR domain_starter_pages.draft_version = $4::int)
       RETURNING *`,
      [tenantId, domainId, JSON.stringify(content), expectedVersion ?? null],
    );
    if (r.rows[0]) return this.mapStarterPage(r.rows[0]);
    // No row: either the domain is not theirs, or the version was out of date.
    return (await this.getStarterPage(tenantId, domainId)) ? 'CONFLICT' : null;
  }

  async publishStarterPage(
    tenantId: string,
    domainId: string,
    opts: { rulesVersion?: string; keepPrevious?: boolean } = {},
  ): Promise<StarterPageRecord | null> {
    // One statement. Every right-hand side reads the row as it was before the update.
    const r = await this.pool.query(
      `UPDATE domain_starter_pages p SET
         previous_published    = CASE WHEN $3::boolean AND p.published IS NOT NULL THEN p.published ELSE p.previous_published END,
         previous_published_at = CASE WHEN $3::boolean AND p.published IS NOT NULL THEN p.published_at ELSE p.previous_published_at END,
         published = p.draft, published_at = now(),
         rules_accepted_at = CASE WHEN $4::text IS NULL THEN p.rules_accepted_at ELSE now() END,
         rules_version = COALESCE($4::text, p.rules_version),
         updated_at = now()
       WHERE p.tenant_id = $1 AND p.project_id = $2 AND p.domain_id IS NOT NULL
       RETURNING p.*`,
      [tenantId, domainId, Boolean(opts.keepPrevious), opts.rulesVersion ?? null],
    );
    return r.rows[0] ? this.mapStarterPage(r.rows[0]) : null;
  }

  async unpublishStarterPage(tenantId: string, domainId: string): Promise<StarterPageRecord | null> {
    const r = await this.pool.query(
      `UPDATE domain_starter_pages p SET
         previous_published    = COALESCE(p.published, p.previous_published),
         previous_published_at = CASE WHEN p.published IS NOT NULL THEN p.published_at ELSE p.previous_published_at END,
         published = NULL, published_at = NULL, updated_at = now()
       WHERE p.tenant_id = $1 AND p.project_id = $2
       RETURNING p.*`,
      [tenantId, domainId],
    );
    return r.rows[0] ? this.mapStarterPage(r.rows[0]) : null;
  }

  async restorePreviousStarterPage(tenantId: string, domainId: string): Promise<StarterPageRecord | null> {
    const r = await this.pool.query(
      `UPDATE domain_starter_pages p SET
         published = p.previous_published, published_at = p.previous_published_at,
         previous_published = p.published, previous_published_at = p.published_at,
         updated_at = now()
       WHERE p.tenant_id = $1 AND p.project_id = $2 AND p.previous_published IS NOT NULL
       RETURNING p.*`,
      [tenantId, domainId],
    );
    return r.rows[0] ? this.mapStarterPage(r.rows[0]) : null;
  }

  async revertStarterDraft(tenantId: string, domainId: string): Promise<StarterPageRecord | null> {
    const r = await this.pool.query(
      `UPDATE domain_starter_pages p SET draft = p.published, draft_version = p.draft_version + 1, draft_updated_at = now(), updated_at = now()
       WHERE p.tenant_id = $1 AND p.project_id = $2 AND p.published IS NOT NULL
       RETURNING p.*`,
      [tenantId, domainId],
    );
    return r.rows[0] ? this.mapStarterPage(r.rows[0]) : null;
  }

  async listStarterPagesOnInactiveDomains(): Promise<StarterPageLifecycleRow[]> {
    const r = await this.pool.query(
      `SELECT d.domain_id, d.tenant_id, d.name_alabel, d.lifecycle_state, d.expires_at
       FROM domain_starter_pages p JOIN domains d ON d.domain_id = p.domain_id
       WHERE d.lifecycle_state <> 'ACTIVE'`,
    );
    return r.rows.map((row) => ({
      domainId: String(row.domain_id),
      tenantId: String(row.tenant_id),
      nameALabel: String(row.name_alabel),
      lifecycleState: String(row.lifecycle_state),
      expiresAt: row.expires_at ? new Date(row.expires_at as string).toISOString() : null,
    }));
  }

  async reserveWebsiteAiGeneration(tenantId: string, day: string, dailyLimit: number): Promise<{ ok: boolean; used: number }> {
    if (dailyLimit <= 0) return { ok: false, used: await this.getWebsiteAiUsed(tenantId, day) };
    // One statement: the count only goes up while it is below the limit, so a burst cannot overshoot it.
    const r = await this.pool.query(
      `INSERT INTO website_ai_usage (tenant_id, day, generations) VALUES ($1, $2::date, 1)
       ON CONFLICT (tenant_id, day) DO UPDATE SET generations = website_ai_usage.generations + 1
         WHERE website_ai_usage.generations < $3
       RETURNING generations`,
      [tenantId, day, dailyLimit],
    );
    return r.rows[0] ? { ok: true, used: Number(r.rows[0].generations) } : { ok: false, used: await this.getWebsiteAiUsed(tenantId, day) };
  }

  async releaseWebsiteAiGeneration(tenantId: string, day: string): Promise<void> {
    await this.pool.query(
      `UPDATE website_ai_usage SET generations = GREATEST(generations - 1, 0) WHERE tenant_id = $1 AND day = $2::date`,
      [tenantId, day],
    );
  }

  async addWebsiteAiCost(tenantId: string, day: string, costMicros: number): Promise<void> {
    await this.pool.query(
      `INSERT INTO website_ai_usage (tenant_id, day, cost_micros) VALUES ($1, $2::date, $3)
       ON CONFLICT (tenant_id, day) DO UPDATE SET cost_micros = website_ai_usage.cost_micros + EXCLUDED.cost_micros`,
      [tenantId, day, Math.max(0, Math.round(costMicros))],
    );
  }

  async reserveWebsiteAiImages(tenantId: string, day: string, count: number, dailyLimit: number): Promise<{ ok: boolean; used: number }> {
    if (dailyLimit <= 0 || count <= 0 || count > dailyLimit) return { ok: false, used: await this.getWebsiteAiImagesUsed(tenantId, day) };
    // One statement, so a burst cannot pass the limit.
    const r = await this.pool.query(
      `INSERT INTO website_ai_usage (tenant_id, day, images) VALUES ($1, $2::date, $3)
       ON CONFLICT (tenant_id, day) DO UPDATE SET images = website_ai_usage.images + $3
         WHERE website_ai_usage.images + $3 <= $4
       RETURNING images`,
      [tenantId, day, count, dailyLimit],
    );
    return r.rows[0] ? { ok: true, used: Number(r.rows[0].images) } : { ok: false, used: await this.getWebsiteAiImagesUsed(tenantId, day) };
  }

  async releaseWebsiteAiImages(tenantId: string, day: string, count: number): Promise<void> {
    await this.pool.query(
      `UPDATE website_ai_usage SET images = GREATEST(images - $3, 0) WHERE tenant_id = $1 AND day = $2::date`,
      [tenantId, day, Math.max(0, count)],
    );
  }

  async getWebsiteAiImagesUsed(tenantId: string, day: string): Promise<number> {
    const r = await this.pool.query(`SELECT images FROM website_ai_usage WHERE tenant_id = $1 AND day = $2::date`, [tenantId, day]);
    return r.rows[0] ? Number(r.rows[0].images) : 0;
  }

  async getWebsiteAiUsed(tenantId: string, day: string): Promise<number> {
    const r = await this.pool.query(`SELECT generations FROM website_ai_usage WHERE tenant_id = $1 AND day = $2::date`, [tenantId, day]);
    return r.rows[0] ? Number(r.rows[0].generations) : 0;
  }

  async websiteAiMonthSpendMicros(month: string): Promise<number> {
    const r = await this.pool.query(
      `SELECT COALESCE(SUM(cost_micros), 0) AS total FROM website_ai_usage
       WHERE day >= ($1 || '-01')::date AND day < (($1 || '-01')::date + interval '1 month')`,
      [month],
    );
    return Number(r.rows[0].total);
  }

  async getStarterPageByDomain(domainId: string): Promise<StarterPageRecord | null> {
    const r = await this.pool.query(`SELECT * FROM domain_starter_pages WHERE domain_id = $1`, [domainId]);
    return r.rows[0] ? this.mapStarterPage(r.rows[0]) : null;
  }

  async setStarterPageSuspension(domainId: string, suspension: { by: string; reason: string } | null): Promise<StarterPageRecord | null> {
    const r = suspension
      ? await this.pool.query(
          `UPDATE domain_starter_pages SET suspended_at = now(), suspended_by = $2, suspended_reason = $3, updated_at = now()
           WHERE domain_id = $1 RETURNING *`,
          [domainId, suspension.by, suspension.reason],
        )
      : await this.pool.query(
          `UPDATE domain_starter_pages SET suspended_at = NULL, suspended_by = NULL, suspended_reason = NULL, updated_at = now()
           WHERE domain_id = $1 RETURNING *`,
          [domainId],
        );
    return r.rows[0] ? this.mapStarterPage(r.rows[0]) : null;
  }

  async listStarterPagesForAdmin(q: { status?: AdminStarterPageRow['status']; search?: string; limit: number }): Promise<AdminStarterPageRow[]> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (q.status === 'SUSPENDED') where.push('p.suspended_at IS NOT NULL');
    if (q.status === 'LIVE') where.push('p.suspended_at IS NULL AND p.published IS NOT NULL');
    if (q.status === 'DRAFT') where.push('p.suspended_at IS NULL AND p.published IS NULL');
    if (q.search?.trim()) {
      params.push(`%${q.search.trim().replace(/[\\%_]/g, '\\$&')}%`);
      where.push(`d.name_ulabel ILIKE $${params.length}`);
    }
    params.push(q.limit);
    const r = await this.pool.query(
      `SELECT p.*, d.name_ulabel FROM domain_starter_pages p JOIN domains d ON d.domain_id = p.domain_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY p.updated_at DESC LIMIT $${params.length}`,
      params,
    );
    return r.rows.map((row) => {
      const rec = this.mapStarterPage(row);
      const shown = rec.published ?? rec.draft;
      return {
        domainId: rec.domainId, tenantId: rec.tenantId, domainName: String(row.name_ulabel),
        status: rec.suspendedAt ? 'SUSPENDED' : rec.published ? 'LIVE' : 'DRAFT',
        siteTitle: shown.siteTitle, headline: shown.headline, publishedAt: rec.publishedAt,
        suspendedAt: rec.suspendedAt, suspendedBy: rec.suspendedBy, suspendedReason: rec.suspendedReason, updatedAt: rec.updatedAt,
      } as AdminStarterPageRow;
    });
  }

  async eraseStarterDataForTenant(tenantId: string): Promise<{ domainIds: string[]; usageRowsRemoved: number }> {
    const pages = await this.pool.query(`DELETE FROM domain_starter_pages WHERE tenant_id = $1 RETURNING domain_id`, [tenantId]);
    const usage = await this.pool.query(`DELETE FROM website_ai_usage WHERE tenant_id = $1`, [tenantId]);
    return { domainIds: pages.rows.filter((r) => r.domain_id).map((r) => String(r.domain_id)), usageRowsRemoved: usage.rowCount ?? 0 };
  }

  async deleteStarterPage(tenantId: string, domainId: string): Promise<boolean> {
    const r = await this.pool.query(
      `DELETE FROM domain_starter_pages WHERE tenant_id = $1 AND project_id = $2`,
      [tenantId, domainId],
    );
    return (r.rowCount ?? 0) > 0;
  }

  async listStarterProjects(tenantId: string): Promise<StarterProjectRow[]> {
    const r = await this.pool.query(
      `SELECT project_id, domain_id, COALESCE(published->>'siteTitle', draft->>'siteTitle', '') AS site_title,
              (published IS NOT NULL) AS live, draft_updated_at
       FROM domain_starter_pages WHERE tenant_id = $1 ORDER BY draft_updated_at DESC`,
      [tenantId],
    );
    return r.rows.map((row) => ({
      projectId: String(row.project_id),
      domainId: row.domain_id ? String(row.domain_id) : null,
      siteTitle: String(row.site_title),
      live: Boolean(row.live),
      updatedAt: new Date(row.draft_updated_at as string).toISOString(),
    }));
  }

  async attachStarterProject(tenantId: string, projectId: string, domainId: string): Promise<StarterPageRecord | null> {
    try {
      const r = await this.pool.query(
        `UPDATE domain_starter_pages p SET domain_id = $3, updated_at = now()
         WHERE p.tenant_id = $1 AND p.project_id = $2 AND p.domain_id IS NULL
           AND EXISTS (SELECT 1 FROM domains d WHERE d.domain_id = $3 AND d.tenant_id = $1)
         RETURNING p.*`,
        [tenantId, projectId, domainId],
      );
      return r.rows[0] ? this.mapStarterPage(r.rows[0]) : null;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') return null; // another project already uses this domain
      throw err;
    }
  }

  async createStarterShareLink(tenantId: string, projectId: string, code: string, expiresAt: Date): Promise<void> {
    await this.pool.query('DELETE FROM starter_share_links WHERE expires_at <= now() OR project_id = $1', [projectId]);
    await this.pool.query(
      'INSERT INTO starter_share_links (code, tenant_id, project_id, expires_at) VALUES ($1, $2, $3, $4)',
      [code, tenantId, projectId, expiresAt],
    );
  }

  async getStarterShareLink(code: string): Promise<{ tenantId: string; projectId: string; expiresAt: Date } | null> {
    const r = await this.pool.query(
      'SELECT tenant_id, project_id, expires_at FROM starter_share_links WHERE code = $1 AND expires_at > now()',
      [code],
    );
    const row = r.rows[0];
    return row ? { tenantId: row.tenant_id as string, projectId: row.project_id as string, expiresAt: new Date(row.expires_at as string) } : null;
  }

  async detachStarterProject(tenantId: string, projectId: string): Promise<void> {
    await this.pool.query(
      `UPDATE domain_starter_pages SET domain_id = NULL, updated_at = now()
       WHERE tenant_id = $1 AND project_id = $2 AND published IS NULL`,
      [tenantId, projectId],
    );
  }

  async findDomainByName(aLabel: string): Promise<DomainRecord | null> {
    const r = await this.pool.query(
      `SELECT d.domain_id, d.tenant_id, d.name_alabel, d.name_ulabel, d.lifecycle_state, d.expires_at,
              d.auto_renew, d.registrar_lock, d.dnssec_enabled, d.privacy_enabled,
              d.nameservers, d.contacts, d.dnssec_ds_records,
              d.hold_type, d.hold_reason, d.hold_by, d.hold_at, d.last_wdrp_sent_at,
              h.sponsor_id, h.account_id, cs.epoch
       FROM domains d
       LEFT JOIN current_sponsorship cs ON cs.domain_id = d.domain_id
       LEFT JOIN sponsorship_history h ON h.domain_id = cs.domain_id AND h.epoch = cs.epoch
       WHERE d.name_alabel = $1 AND d.lifecycle_state <> 'RELEASED'
       ORDER BY (d.lifecycle_state = 'ACTIVE') DESC, d.created_at DESC
       LIMIT 1`,
      [aLabel],
    );
    return r.rows[0] ? mapDomain(r.rows[0]) : null;
  }

  async createBulkJob(input: NewBulkJobInput): Promise<BulkJobDto> {
    const jobId = randomUUID();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const r = await client.query(
        `INSERT INTO bulk_jobs (job_id, tenant_id, user_id, actor_email, kind, summary)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING created_at`,
        [jobId, input.tenantId, input.userId, input.actorEmail, input.kind, input.summary],
      );
      for (let i = 0; i < input.items.length; i++) {
        const it = input.items[i]!;
        await client.query(
          `INSERT INTO bulk_job_items (job_id, seq, subject, status, detail, quote_id, order_id, amount_minor, currency)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [jobId, i + 1, it.subject, it.status, it.detail, it.quoteId, it.orderId, it.amountMinor, it.currency],
        );
      }
      await client.query('COMMIT');
      return (await this.getBulkJob(input.tenantId, jobId)) ?? summarizeBulkJob(
        { jobId, kind: input.kind, summary: input.summary, actorEmail: input.actorEmail, createdAt: new Date(r.rows[0].created_at).toISOString() },
        input.items.map((it, i) => ({ ...it, seq: i + 1 })),
        true,
      );
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async updateBulkJobItems(tenantId: string, jobId: string, updates: BulkJobItemUpdate[]): Promise<void> {
    for (const u of updates) {
      await this.pool.query(
        `UPDATE bulk_job_items i SET
           status = COALESCE($3, i.status),
           detail = COALESCE($4, i.detail),
           order_id = CASE WHEN $6::boolean THEN $5::uuid ELSE i.order_id END,
           updated_at = now()
         FROM bulk_jobs j
         WHERE i.job_id = j.job_id AND j.tenant_id = $1 AND i.job_id = $2 AND i.seq = $7`,
        [tenantId, jobId, u.status ?? null, u.detail ?? null, u.orderId ?? null, u.orderId !== undefined, u.seq],
      );
    }
  }

  private async loadBulkJobs(where: string, params: unknown[], withItems: boolean): Promise<BulkJobDto[]> {
    const jobs = await this.pool.query(
      `SELECT job_id, kind, summary, actor_email, created_at FROM bulk_jobs WHERE ${where} ORDER BY created_at DESC`,
      params,
    );
    if (jobs.rows.length === 0) return [];
    const items = await this.pool.query(
      `SELECT job_id, seq, subject, status, detail, quote_id, order_id, amount_minor, currency
       FROM bulk_job_items WHERE job_id = ANY($1::uuid[])`,
      [jobs.rows.map((j) => j.job_id)],
    );
    return jobs.rows.map((j) =>
      summarizeBulkJob(
        {
          jobId: String(j.job_id),
          kind: j.kind as BulkJobKind,
          summary: String(j.summary),
          actorEmail: String(j.actor_email),
          createdAt: new Date(j.created_at).toISOString(),
        },
        items.rows
          .filter((i) => i.job_id === j.job_id)
          .map((i) => ({
            seq: Number(i.seq),
            subject: String(i.subject),
            status: i.status as BulkItemStatus,
            detail: String(i.detail),
            quoteId: (i.quote_id as string | null) ?? null,
            orderId: (i.order_id as string | null) ?? null,
            amountMinor: i.amount_minor === null ? null : Number(i.amount_minor),
            currency: (i.currency as string | null) ?? null,
          })),
        withItems,
      ),
    );
  }

  async getBulkJob(tenantId: string, jobId: string): Promise<BulkJobDto | null> {
    const [job] = await this.loadBulkJobs('tenant_id = $1 AND job_id = $2', [tenantId, jobId], true);
    return job ?? null;
  }

  async listBulkJobs(tenantId: string, limit: number): Promise<BulkJobDto[]> {
    return this.loadBulkJobs(
      'job_id IN (SELECT job_id FROM bulk_jobs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT $2)',
      [tenantId, limit],
      false,
    );
  }

  async claimVerificationReminder(domainId: string, key: string): Promise<boolean> {
    const r = await this.pool.query(
      `INSERT INTO verification_reminders (domain_id, reminder_key) VALUES ($1, $2)
       ON CONFLICT DO NOTHING RETURNING domain_id`,
      [domainId, key],
    );
    return r.rowCount === 1;
  }

  async releaseExpiryReminder(domainId: string, expiresAt: string, daysBefore: number): Promise<void> {
    await this.pool.query(
      'DELETE FROM expiry_reminders WHERE domain_id = $1 AND expires_at = $2 AND days_before = $3',
      [domainId, expiresAt, daysBefore],
    );
  }

  async recordAutoRenewAttempt(input: Omit<AutoRenewAttempt, 'attemptedAt'>): Promise<void> {
    await this.pool.query(
      `INSERT INTO auto_renew_attempts (domain_id, tenant_id, expires_at, outcome, detail, order_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [input.domainId, input.tenantId, input.expiresAt, input.outcome, input.detail, input.orderId],
    );
  }

  async listRecentAutoRenewAttempts(since: string, limit: number): Promise<AutoRenewAttemptRow[]> {
    const r = await this.pool.query(
      `SELECT a.domain_id, a.tenant_id, a.expires_at, a.outcome, a.detail, a.order_id, a.attempted_at,
              d.name_ulabel, d.expires_at AS domain_expires_at, d.auto_renew
       FROM auto_renew_attempts a JOIN domains d ON d.domain_id = a.domain_id
       WHERE a.attempted_at >= $1 ORDER BY a.attempted_at DESC LIMIT $2`,
      [since, limit],
    );
    return r.rows.map((row) => ({
      domainId: row.domain_id as string,
      tenantId: row.tenant_id as string,
      expiresAt: new Date(row.expires_at as string).toISOString(),
      outcome: row.outcome as AutoRenewOutcome,
      detail: (row.detail as string | null) ?? null,
      orderId: (row.order_id as string | null) ?? null,
      attemptedAt: new Date(row.attempted_at as string).toISOString(),
      domainName: row.name_ulabel as string,
      domainExpiresAt: row.domain_expires_at ? new Date(row.domain_expires_at as string).toISOString() : null,
      domainAutoRenew: Boolean(row.auto_renew),
    }));
  }

  async recordRegistrarCalls(entries: Array<Omit<RegistrarCallRecord, 'logId'>>): Promise<void> {
    if (entries.length === 0) return;
    await this.pool.query(
      `INSERT INTO registrar_api_log (at, account_id, method, operation, status, ok, duration_ms, error)
       SELECT * FROM unnest($1::timestamptz[], $2::text[], $3::text[], $4::text[], $5::int[], $6::boolean[], $7::int[], $8::text[])`,
      [
        entries.map((e) => e.at),
        entries.map((e) => e.accountId),
        entries.map((e) => e.method),
        entries.map((e) => e.operation),
        entries.map((e) => e.status),
        entries.map((e) => e.ok),
        entries.map((e) => e.durationMs),
        entries.map((e) => e.error),
      ],
    );
  }

  async listRegistrarCalls(opts: { failedOnly?: boolean; minDurationMs?: number; limit: number }): Promise<RegistrarCallRecord[]> {
    const r = await this.pool.query(
      `SELECT * FROM registrar_api_log
       WHERE ($1::boolean IS NOT TRUE OR NOT ok) AND ($2::int IS NULL OR duration_ms >= $2)
       ORDER BY at DESC, log_id DESC LIMIT $3`,
      [opts.failedOnly ?? false, opts.minDurationMs ?? null, opts.limit],
    );
    return r.rows.map((row) => ({
      logId: String(row.log_id),
      at: new Date(row.at as string).toISOString(),
      accountId: row.account_id as string,
      method: row.method as string,
      operation: row.operation as string,
      status: row.status === null ? null : Number(row.status),
      ok: Boolean(row.ok),
      durationMs: Number(row.duration_ms),
      error: (row.error as string | null) ?? null,
    }));
  }

  async registrarCallStats(since: string): Promise<RegistrarCallStats> {
    const [t, ops] = await Promise.all([
      this.pool.query(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE NOT ok)::int AS failed,
                COALESCE(round(avg(duration_ms)), 0)::int AS avg_ms, COALESCE(max(duration_ms), 0)::int AS max_ms,
                COALESCE(percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms), 0)::int AS p95_ms
         FROM registrar_api_log WHERE at >= $1`,
        [since],
      ),
      this.pool.query(
        `SELECT operation, count(*)::int AS total, count(*) FILTER (WHERE NOT ok)::int AS failed, round(avg(duration_ms))::int AS avg_ms
         FROM registrar_api_log WHERE at >= $1 GROUP BY operation ORDER BY failed DESC, total DESC LIMIT 12`,
        [since],
      ),
    ]);
    const row = t.rows[0] as Record<string, number>;
    return {
      total: row.total ?? 0,
      failed: row.failed ?? 0,
      avgMs: row.avg_ms ?? 0,
      p95Ms: row.p95_ms ?? 0,
      maxMs: row.max_ms ?? 0,
      byOperation: ops.rows.map((o: Record<string, unknown>) => ({
        operation: o.operation as string,
        total: Number(o.total),
        failed: Number(o.failed),
        avgMs: Number(o.avg_ms),
      })),
    };
  }

  async pruneRegistrarCalls(before: string): Promise<number> {
    const r = await this.pool.query(`DELETE FROM registrar_api_log WHERE at < $1`, [before]);
    return r.rowCount ?? 0;
  }

  async getRegistrarSetting<T>(key: string): Promise<T | null> {
    const r = await this.pool.query(`SELECT value FROM registrar_settings WHERE key = $1`, [key]);
    return r.rows[0] ? (r.rows[0].value as T) : null;
  }

  async setRegistrarSetting(key: string, value: unknown, updatedBy: string | null): Promise<void> {
    await this.pool.query(
      `INSERT INTO registrar_settings (key, value, updated_by, updated_at) VALUES ($1, $2, $3, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [key, JSON.stringify(value), updatedBy],
    );
  }

  async recordJobRun(input: Omit<JobRunRecord, 'runId'>): Promise<JobRunRecord> {
    const r = await this.pool.query(
      `INSERT INTO job_runs (trigger, steps, started_by, started_at, duration_ms, status, summary, errors)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING run_id`,
      [input.trigger, input.steps, input.startedBy, input.startedAt, input.durationMs, input.status, JSON.stringify(input.summary), JSON.stringify(input.errors)],
    );
    return { ...input, runId: r.rows[0].run_id as string };
  }

  async listJobRuns(limit: number): Promise<JobRunRecord[]> {
    const r = await this.pool.query(`SELECT * FROM job_runs ORDER BY started_at DESC LIMIT $1`, [limit]);
    return r.rows.map((row) => ({
      runId: row.run_id as string,
      trigger: row.trigger as JobRunRecord['trigger'],
      steps: (row.steps as string[]) ?? [],
      startedBy: (row.started_by as string | null) ?? null,
      startedAt: new Date(row.started_at as string).toISOString(),
      durationMs: Number(row.duration_ms),
      status: row.status as JobRunRecord['status'],
      summary: (row.summary as Record<string, unknown>) ?? {},
      errors: (row.errors as string[]) ?? [],
    }));
  }

  async pruneJobRuns(before: string): Promise<number> {
    const r = await this.pool.query(`DELETE FROM job_runs WHERE started_at < $1`, [before]);
    return r.rowCount ?? 0;
  }

  async listAutoRenewAttempts(domainId: string, expiresAt: string): Promise<AutoRenewAttempt[]> {
    const r = await this.pool.query(
      `SELECT domain_id, tenant_id, expires_at, outcome, detail, order_id, attempted_at
       FROM auto_renew_attempts WHERE domain_id = $1 AND expires_at = $2
       ORDER BY attempted_at DESC LIMIT 50`,
      [domainId, expiresAt],
    );
    return r.rows.map((row) => ({
      domainId: row.domain_id as string,
      tenantId: row.tenant_id as string,
      expiresAt: new Date(row.expires_at as string).toISOString(),
      outcome: row.outcome as AutoRenewOutcome,
      detail: (row.detail as string | null) ?? null,
      orderId: (row.order_id as string | null) ?? null,
      attemptedAt: new Date(row.attempted_at as string).toISOString(),
    }));
  }

  async findReusablePaymentMethod(tenantId: string): Promise<string | null> {
    const r = await this.pool.query<{ pm: string }>(
      `SELECT stripe_payment_method_id AS pm FROM orders
       WHERE tenant_id = $1 AND stripe_payment_method_id IS NOT NULL AND payment_state = 'CAPTURED'
       ORDER BY created_at DESC LIMIT 1`,
      [tenantId],
    );
    return r.rows[0]?.pm ?? null;
  }

  async updateOperation(
    operationId: string,
    expectedVersion: number,
    patch: { state: OperationState; reason?: string | null; externalRef?: string | null },
  ): Promise<Operation> {
    const r = await this.pool.query(
      `UPDATE operations SET state = $3, reason = COALESCE($4, reason), external_ref = COALESCE($5, external_ref),
         version = version + 1, updated_at = now()
       WHERE operation_id = $1 AND version = $2
       RETURNING ${OP_COLUMNS}`,
      [operationId, expectedVersion, patch.state, patch.reason ?? null, patch.externalRef ?? null],
    );
    if (!r.rows[0]) throw new Error(`Operation ${operationId} was changed concurrently`);
    return mapOp(r.rows[0]);
  }

  async confirmRegistration(c: ConfirmRegistration, expectedVersion: number): Promise<Operation> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const d = await client.query<{ domain_id: string }>(
        // New registrations and inbound transfers start with the 60-day transfer-out lock (ICANN),
        // in the same transaction as the confirmation so the two can never disagree.
        `INSERT INTO domains (tenant_id, name_alabel, name_ulabel, lifecycle_state, expires_at, auto_renew, privacy_enabled, dnssec_enabled,
                              registrar_lock, transfer_lock_until)
         VALUES ($1, $2, $3, 'ACTIVE', $4, $5, false, false, true, now() + interval '60 days') RETURNING domain_id`,
        [c.tenantId, c.nameALabel, c.nameULabel, c.expiresAt ?? null, Boolean(c.autoRenew)],
      );
      const domainId = d.rows[0]!.domain_id;
      await client.query(
        `INSERT INTO sponsorship_history (domain_id, epoch, account_id, sponsor_id, external_domain_ref, source, evidence_ref)
         VALUES ($1, 1, $2, $3, $4, $5, $6)`,
        [domainId, c.accountId, c.sponsorId, c.nameALabel, c.source, c.externalRef],
      );
      await client.query('INSERT INTO current_sponsorship (domain_id, epoch) VALUES ($1, 1)', [domainId]);
      const r = await client.query(
        `UPDATE operations SET state = 'CONFIRMED', domain_id = $3, external_ref = $4, reason = NULL,
           version = version + 1, updated_at = now()
         WHERE operation_id = $1 AND version = $2 RETURNING ${OP_COLUMNS}`,
        [c.operationId, expectedVersion, domainId, c.externalRef],
      );
      if (!r.rows[0]) throw new Error(`Operation ${c.operationId} was changed concurrently`);
      await client.query('COMMIT');
      return mapOp(r.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async confirmRenewal(c: ConfirmRenewal, expectedVersion: number): Promise<Operation> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      if (c.expiresAt) {
        await client.query(
          `UPDATE domains SET expires_at = $2, updated_at = now() WHERE domain_id = $1`,
          [c.domainId, c.expiresAt],
        );
      }
      const r = await client.query(
        `UPDATE operations SET state = 'CONFIRMED', domain_id = $3, external_ref = $4, reason = NULL,
           version = version + 1, updated_at = now()
         WHERE operation_id = $1 AND version = $2 RETURNING ${OP_COLUMNS}`,
        [c.operationId, expectedVersion, c.domainId, c.externalRef],
      );
      if (!r.rows[0]) throw new Error(`Operation ${c.operationId} was changed concurrently`);
      await client.query('COMMIT');
      return mapOp(r.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async reassignDomainTenant(
    domainId: string,
    newTenantId: string,
    transferLockUntil?: string | null,
  ): Promise<DomainRecord | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query(
        `UPDATE domains
         SET tenant_id = $2,
             transfer_lock_until = COALESCE($3::timestamptz, transfer_lock_until),
             updated_at = NOW()
         WHERE domain_id = $1
         RETURNING domain_id`,
        [domainId, newTenantId, transferLockUntil ?? null],
      );
      if (!res.rows[0]) {
        await client.query('ROLLBACK');
        return null;
      }
      // Move every domain-attached resource keyed by (tenant_id, domain_id) so the new owner
      // actually sees their DNS, website and history. Billing history (order_addons) and mailboxes
      // are intentionally NOT moved: those belong to the paying/previous account.
      // domain_activity_logs is deliberately excluded: it is an append-only audit trail (a DB
      // trigger blocks any UPDATE), so its past entries stay with the previous owner. The accept
      // flow writes a fresh INTERNAL_TRANSFER_COMPLETED entry under the new owner instead.
      const RESOURCE_TABLES = [
        'dns_records',
        'dns_history',
        'child_nameservers',
        'domain_redirects',
        'domain_ssl_certs',
        'auto_renew_attempts',
        'domain_starter_pages',
        'zalfie_entitlements',
        'zalfie_trials',
      ];
      for (const table of RESOURCE_TABLES) {
        await client.query(
          `UPDATE ${table} SET tenant_id = $2 WHERE domain_id = $1`,
          [domainId, newTenantId],
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
    return this.getDomain(newTenantId, domainId);
  }

  private mapInternalTransferRow(row: Record<string, unknown>): InternalTransferRecord {
    return {
      id: row.id as string,
      domainId: row.domain_id as string,
      domainName: row.domain_name as string,
      fromTenantId: row.from_tenant_id as string,
      toTenantId: row.to_tenant_id as string,
      recipientCustomerId: row.recipient_customer_id as string,
      recipientEmail: row.recipient_email as string,
      updateRegistrantDetails: row.update_registrant_details as boolean,
      acceptedTerms: row.accepted_terms as boolean,
      status: row.status as InternalTransferRecord['status'],
      createdAt: (row.created_at as Date).toISOString(),
      resolvedAt: row.resolved_at ? (row.resolved_at as Date).toISOString() : null,
    };
  }

  async createInternalTransfer(input: {
    domainId: string;
    domainName: string;
    fromTenantId: string;
    toTenantId: string;
    recipientCustomerId: string;
    recipientEmail: string;
    updateRegistrantDetails: boolean;
    acceptedTerms: boolean;
  }): Promise<InternalTransferRecord> {
    const res = await this.pool.query(
      `INSERT INTO internal_transfers
         (domain_id, domain_name, from_tenant_id, to_tenant_id, recipient_customer_id, recipient_email, update_registrant_details, accepted_terms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        input.domainId,
        input.domainName,
        input.fromTenantId,
        input.toTenantId,
        input.recipientCustomerId,
        input.recipientEmail,
        input.updateRegistrantDetails,
        input.acceptedTerms,
      ],
    );
    return this.mapInternalTransferRow(res.rows[0]!);
  }

  async listInternalTransfers(tenantId: string): Promise<InternalTransferRecord[]> {
    const res = await this.pool.query(
      `SELECT * FROM internal_transfers
       WHERE from_tenant_id = $1 OR to_tenant_id = $1
       ORDER BY created_at DESC`,
      [tenantId],
    );
    return res.rows.map((r) => this.mapInternalTransferRow(r));
  }

  async getInternalTransfer(id: string): Promise<InternalTransferRecord | null> {
    const res = await this.pool.query(`SELECT * FROM internal_transfers WHERE id = $1`, [id]);
    return res.rows[0] ? this.mapInternalTransferRow(res.rows[0]) : null;
  }

  async resolveInternalTransfer(
    id: string,
    status: 'ACCEPTED' | 'DECLINED' | 'CANCELLED',
  ): Promise<InternalTransferRecord | null> {
    const res = await this.pool.query(
      `UPDATE internal_transfers
       SET status = $2, resolved_at = NOW()
       WHERE id = $1 AND status = 'PENDING'
       RETURNING *`,
      [id, status],
    );
    return res.rows[0] ? this.mapInternalTransferRow(res.rows[0]) : null;
  }

  async claimInternalTransfer(id: string): Promise<InternalTransferRecord | null> {
    const res = await this.pool.query(
      `UPDATE internal_transfers
       SET status = 'ACCEPTED', resolved_at = NOW()
       WHERE id = $1 AND status = 'PENDING'
       RETURNING *`,
      [id],
    );
    return res.rows[0] ? this.mapInternalTransferRow(res.rows[0]) : null;
  }

  async releaseInternalTransfer(id: string): Promise<InternalTransferRecord | null> {
    const res = await this.pool.query(
      `UPDATE internal_transfers
       SET status = 'PENDING', resolved_at = NULL
       WHERE id = $1 AND status = 'ACCEPTED'
       RETURNING *`,
      [id],
    );
    return res.rows[0] ? this.mapInternalTransferRow(res.rows[0]) : null;
  }

  async findPendingInternalTransferByDomain(domainId: string): Promise<InternalTransferRecord | null> {
    const res = await this.pool.query(
      `SELECT * FROM internal_transfers WHERE domain_id = $1 AND status = 'PENDING' ORDER BY created_at DESC LIMIT 1`,
      [domainId],
    );
    return res.rows[0] ? this.mapInternalTransferRow(res.rows[0]) : null;
  }

  async listDomains(tenantId: string): Promise<DomainRecord[]> {
    const r = await this.pool.query(
      `SELECT d.domain_id, d.tenant_id, d.name_alabel, d.name_ulabel, d.lifecycle_state, d.expires_at,
              d.auto_renew, d.registrar_lock, d.transfer_lock_until, d.dnssec_enabled, d.privacy_enabled,
              d.nameservers, d.contacts, d.dnssec_ds_records,
              d.hold_type, d.hold_reason, d.hold_by, d.hold_at, d.last_wdrp_sent_at,
              h.sponsor_id, h.account_id, cs.epoch
       FROM domains d
       LEFT JOIN current_sponsorship cs ON cs.domain_id = d.domain_id
       LEFT JOIN sponsorship_history h ON h.domain_id = cs.domain_id AND h.epoch = cs.epoch
       WHERE d.tenant_id = $1 ORDER BY d.created_at DESC`,
      [tenantId],
    );
    return r.rows.map(mapDomain);
  }

  async getDomain(tenantId: string, domainId: string): Promise<DomainRecord | null> {
    const r = await this.pool.query(
      `SELECT d.domain_id, d.tenant_id, d.name_alabel, d.name_ulabel, d.lifecycle_state, d.expires_at,
              d.auto_renew, d.registrar_lock, d.transfer_lock_until, d.dnssec_enabled, d.privacy_enabled,
              d.nameservers, d.contacts, d.dnssec_ds_records,
              d.hold_type, d.hold_reason, d.hold_by, d.hold_at, d.last_wdrp_sent_at,
              h.sponsor_id, h.account_id, cs.epoch
       FROM domains d
       LEFT JOIN current_sponsorship cs ON cs.domain_id = d.domain_id
       LEFT JOIN sponsorship_history h ON h.domain_id = cs.domain_id AND h.epoch = cs.epoch
       WHERE d.tenant_id = $1 AND d.domain_id = $2`,
      [tenantId, domainId],
    );
    return r.rows[0] ? mapDomain(r.rows[0]) : null;
  }

  async updateDomainSettings(
    tenantId: string,
    domainId: string,
    patch: {
      autoRenew?: boolean;
      registrarLock?: boolean;
      transferLockUntil?: string | null;
      dnssecEnabled?: boolean;
      privacyEnabled?: boolean;
      nameservers?: string[];
      contacts?: DomainContactsDto;
      dnssecDsRecords?: DnssecDsRecordDto[];
      lifecycleState?: string;
      expiresAt?: string | null;
      holdType?: DomainHoldType | null;
      holdReason?: string | null;
      holdBy?: string | null;
      holdAt?: string | null;
      lastWdrpSentAt?: string | null;
    },
  ): Promise<DomainRecord | null> {
    const clearHold = patch.holdType === null;
    const r = await this.pool.query(
      `UPDATE domains
       SET auto_renew = COALESCE($3, auto_renew),
           registrar_lock = COALESCE($4, registrar_lock),
           transfer_lock_until = COALESCE($12, transfer_lock_until),
           dnssec_enabled = COALESCE($5, dnssec_enabled),
           privacy_enabled = COALESCE($6, privacy_enabled),
           nameservers = COALESCE($7::jsonb, nameservers),
           contacts = COALESCE($8::jsonb, contacts),
           dnssec_ds_records = COALESCE($9::jsonb, dnssec_ds_records),
           lifecycle_state = COALESCE($10, lifecycle_state),
           expires_at = COALESCE($11, expires_at),
           hold_type = CASE WHEN $13::boolean THEN NULL ELSE COALESCE($14, hold_type) END,
           hold_reason = CASE WHEN $13::boolean THEN NULL ELSE COALESCE($15, hold_reason) END,
           hold_by = CASE WHEN $13::boolean THEN NULL ELSE COALESCE($16, hold_by) END,
           hold_at = CASE WHEN $13::boolean THEN NULL ELSE COALESCE($17, hold_at) END,
           last_wdrp_sent_at = COALESCE($18, last_wdrp_sent_at),
           updated_at = now()
       WHERE tenant_id = $1 AND domain_id = $2
       RETURNING domain_id`,
      [
        tenantId,
        domainId,
        patch.autoRenew ?? null,
        patch.registrarLock ?? null,
        patch.dnssecEnabled ?? null,
        patch.privacyEnabled ?? null,
        patch.nameservers ? JSON.stringify(patch.nameservers) : null,
        patch.contacts ? JSON.stringify(patch.contacts) : null,
        patch.dnssecDsRecords ? JSON.stringify(patch.dnssecDsRecords) : null,
        patch.lifecycleState ?? null,
        patch.expiresAt ?? null,
        patch.transferLockUntil ?? null,
        clearHold,
        patch.holdType ?? null,
        patch.holdReason ?? null,
        patch.holdBy ?? null,
        patch.holdAt ?? null,
        patch.lastWdrpSentAt ?? null,
      ],
    );
    if (!r.rows[0]) return null;
    return this.getDomain(tenantId, domainId);
  }

  async listDnsRecords(tenantId: string, domainId: string): Promise<DnsRecordDto[]> {
    const r = await this.pool.query(
      `SELECT record_id, domain_id, record_type, name, value, ttl, priority, created_at, updated_at
       FROM dns_records
       WHERE tenant_id = $1 AND domain_id = $2
       ORDER BY record_type ASC, name ASC, created_at ASC`,
      [tenantId, domainId],
    );
    return r.rows.map(mapDnsRecord);
  }

  async createDnsRecord(input: {
    tenantId: string;
    domainId: string;
    type: DnsRecordType;
    name: string;
    value: string;
    ttl: number;
    priority: number | null;
  }): Promise<DnsRecordDto> {
    const r = await this.pool.query(
      `INSERT INTO dns_records (tenant_id, domain_id, record_type, name, value, ttl, priority)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING record_id, domain_id, record_type, name, value, ttl, priority, created_at, updated_at`,
      [input.tenantId, input.domainId, input.type, input.name, input.value, input.ttl, input.priority],
    );
    return mapDnsRecord(r.rows[0]!);
  }

  async updateDnsRecord(
    tenantId: string,
    domainId: string,
    recordId: string,
    patch: Partial<{ type: DnsRecordType; name: string; value: string; ttl: number; priority: number | null }>,
  ): Promise<DnsRecordDto | null> {
    const r = await this.pool.query(
      `UPDATE dns_records
       SET record_type = COALESCE($4, record_type),
           name = COALESCE($5, name),
           value = COALESCE($6, value),
           ttl = COALESCE($7, ttl),
           priority = CASE WHEN $8::boolean THEN $9 ELSE priority END,
           updated_at = now()
       WHERE tenant_id = $1 AND domain_id = $2 AND record_id = $3
       RETURNING record_id, domain_id, record_type, name, value, ttl, priority, created_at, updated_at`,
      [
        tenantId,
        domainId,
        recordId,
        patch.type ?? null,
        patch.name ?? null,
        patch.value ?? null,
        patch.ttl ?? null,
        patch.priority !== undefined,
        patch.priority ?? null,
      ],
    );
    return r.rows[0] ? mapDnsRecord(r.rows[0]) : null;
  }

  async deleteDnsRecord(tenantId: string, domainId: string, recordId: string): Promise<boolean> {
    const r = await this.pool.query(
      `DELETE FROM dns_records WHERE tenant_id = $1 AND domain_id = $2 AND record_id = $3`,
      [tenantId, domainId, recordId],
    );
    return (r.rowCount ?? 0) > 0;
  }

  async replaceDnsRecords(
    tenantId: string,
    domainId: string,
    records: Array<{ type: DnsRecordType; name: string; value: string; ttl: number; priority: number | null }>,
  ): Promise<DnsRecordDto[]> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`DELETE FROM dns_records WHERE tenant_id = $1 AND domain_id = $2`, [
        tenantId,
        domainId,
      ]);
      const inserted: DnsRecordDto[] = [];
      for (const rec of records) {
        const r = await client.query(
          `INSERT INTO dns_records (tenant_id, domain_id, record_type, name, value, ttl, priority)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING record_id, domain_id, record_type, name, value, ttl, priority, created_at, updated_at`,
          [tenantId, domainId, rec.type, rec.name, rec.value, rec.ttl, rec.priority],
        );
        inserted.push(mapDnsRecord(r.rows[0]!));
      }
      await client.query('COMMIT');
      return inserted;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async listChildNameservers(tenantId: string, domainId: string): Promise<ChildNameserverDto[]> {
    const r = await this.pool.query(
      `SELECT child_ns_id, domain_id, hostname, ip_addresses, created_at
       FROM child_nameservers
       WHERE tenant_id = $1 AND domain_id = $2
       ORDER BY hostname ASC`,
      [tenantId, domainId],
    );
    return r.rows.map(mapChildNs);
  }

  async upsertChildNameserver(input: {
    tenantId: string;
    domainId: string;
    hostname: string;
    ipAddresses: string[];
  }): Promise<ChildNameserverDto> {
    const r = await this.pool.query(
      `INSERT INTO child_nameservers (tenant_id, domain_id, hostname, ip_addresses)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (domain_id, hostname) DO UPDATE SET ip_addresses = EXCLUDED.ip_addresses
       RETURNING child_ns_id, domain_id, hostname, ip_addresses, created_at`,
      [input.tenantId, input.domainId, input.hostname, JSON.stringify(input.ipAddresses)],
    );
    return mapChildNs(r.rows[0]!);
  }

  async deleteChildNameserver(
    tenantId: string,
    domainId: string,
    childNsId: string,
  ): Promise<ChildNameserverDto | null> {
    const r = await this.pool.query(
      `DELETE FROM child_nameservers
       WHERE tenant_id = $1 AND domain_id = $2 AND child_ns_id = $3
       RETURNING child_ns_id, domain_id, hostname, ip_addresses, created_at`,
      [tenantId, domainId, childNsId],
    );
    return r.rows[0] ? mapChildNs(r.rows[0]) : null;
  }

  async listRedirects(tenantId: string, domainId: string): Promise<DomainRedirectDto[]> {
    const r = await this.pool.query(
      `SELECT redirect_id, domain_id, source_host, target_url, redirect_type, forward_path, created_at
       FROM domain_redirects
       WHERE tenant_id = $1 AND domain_id = $2
       ORDER BY source_host ASC`,
      [tenantId, domainId],
    );
    return r.rows.map(mapRedirect);
  }

  async findRedirectForHost(domainALabel: string, sourceHost: string): Promise<DomainRedirectDto | null> {
    const r = await this.pool.query(
      `SELECT dr.redirect_id, dr.domain_id, dr.source_host, dr.target_url, dr.redirect_type, dr.forward_path, dr.created_at
       FROM domain_redirects dr
       JOIN domains d ON d.domain_id = dr.domain_id
       WHERE d.name_alabel = $1 AND dr.source_host = $2
       LIMIT 1`,
      [domainALabel.toLowerCase(), sourceHost.toLowerCase()],
    );
    return r.rows[0] ? mapRedirect(r.rows[0]) : null;
  }

  async upsertRedirect(input: {
    tenantId: string;
    domainId: string;
    sourceHost: string;
    targetUrl: string;
    redirectType: 301 | 302;
    forwardPath: boolean;
  }): Promise<DomainRedirectDto> {
    const r = await this.pool.query(
      `INSERT INTO domain_redirects (tenant_id, domain_id, source_host, target_url, redirect_type, forward_path)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (domain_id, source_host) DO UPDATE SET
         target_url = EXCLUDED.target_url,
         redirect_type = EXCLUDED.redirect_type,
         forward_path = EXCLUDED.forward_path
       RETURNING redirect_id, domain_id, source_host, target_url, redirect_type, forward_path, created_at`,
      [input.tenantId, input.domainId, input.sourceHost, input.targetUrl, input.redirectType, input.forwardPath],
    );
    return mapRedirect(r.rows[0]!);
  }

  async deleteRedirect(tenantId: string, domainId: string, redirectId: string): Promise<boolean> {
    const r = await this.pool.query(
      `DELETE FROM domain_redirects WHERE tenant_id = $1 AND domain_id = $2 AND redirect_id = $3`,
      [tenantId, domainId, redirectId],
    );
    return (r.rowCount ?? 0) > 0;
  }

  async createDnsHistory(input: {
    tenantId: string;
    domainId: string;
    actorUserId: string;
    actorEmail: string;
    changeType: string;
    summary: string;
    snapshot: DnsRecordDto[];
  }): Promise<DnsHistoryEntryDto> {
    const r = await this.pool.query(
      `INSERT INTO dns_history (tenant_id, domain_id, actor_user_id, actor_email, change_type, summary, snapshot)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
       RETURNING history_id, domain_id, actor_email, change_type, summary, snapshot, created_at`,
      [
        input.tenantId,
        input.domainId,
        input.actorUserId,
        input.actorEmail,
        input.changeType,
        input.summary,
        JSON.stringify(input.snapshot),
      ],
    );
    return mapDnsHistory(r.rows[0]!);
  }

  async listDnsHistory(tenantId: string, domainId: string, limit = 50): Promise<DnsHistoryEntryDto[]> {
    const r = await this.pool.query(
      `SELECT history_id, domain_id, actor_email, change_type, summary, snapshot, created_at
       FROM dns_history
       WHERE tenant_id = $1 AND domain_id = $2
       ORDER BY created_at DESC
       LIMIT $3`,
      [tenantId, domainId, limit],
    );
    return r.rows.map(mapDnsHistory);
  }

  async getDnsHistoryEntry(
    tenantId: string,
    domainId: string,
    historyId: string,
  ): Promise<DnsHistoryEntryDto | null> {
    const r = await this.pool.query(
      `SELECT history_id, domain_id, actor_email, change_type, summary, snapshot, created_at
       FROM dns_history
       WHERE tenant_id = $1 AND domain_id = $2 AND history_id = $3`,
      [tenantId, domainId, historyId],
    );
    return r.rows[0] ? mapDnsHistory(r.rows[0]) : null;
  }

  async createDomainActivityLog(input: {
    tenantId: string;
    domainId: string;
    actorUserId: string;
    actorEmail: string;
    category: DomainActivityCategory;
    action: string;
    summary: string;
    detail?: Record<string, unknown>;
  }): Promise<DomainActivityLogDto> {
    const r = await this.pool.query(
      `INSERT INTO domain_activity_logs (tenant_id, domain_id, actor_user_id, actor_email, category, action, summary, detail)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
       RETURNING log_id, domain_id, actor_email, category, action, summary, detail, created_at`,
      [
        input.tenantId,
        input.domainId,
        input.actorUserId,
        input.actorEmail,
        input.category,
        input.action,
        input.summary,
        JSON.stringify(input.detail ?? {}),
      ],
    );
    return mapDomainActivityLog(r.rows[0]!);
  }

  async listDomainActivityLogs(
    tenantId: string,
    domainId: string,
    limit = 100,
  ): Promise<DomainActivityLogDto[]> {
    const r = await this.pool.query(
      `SELECT log_id, domain_id, actor_email, category, action, summary, detail, created_at
       FROM domain_activity_logs
       WHERE tenant_id = $1 AND domain_id = $2
       ORDER BY created_at DESC
       LIMIT $3`,
      [tenantId, domainId, limit],
    );
    return r.rows.map(mapDomainActivityLog);
  }

  async findUserByEmail(email: string): Promise<StoredUser | null> {
    const r = await this.pool.query(`SELECT ${USER_COLUMNS} FROM users WHERE email = $1`, [
      email.trim().toLowerCase(),
    ]);
    return r.rows[0] ? mapUser(r.rows[0]) : null;
  }

  async findUserById(userId: string): Promise<StoredUser | null> {
    const r = await this.pool.query(`SELECT ${USER_COLUMNS} FROM users WHERE user_id = $1`, [userId]);
    return r.rows[0] ? mapUser(r.rows[0]) : null;
  }

  async findUserByCustomerId(customerId: string): Promise<StoredUser | null> {
    const r = await this.pool.query(`SELECT ${USER_COLUMNS} FROM users WHERE customer_id = $1`, [customerId]);
    return r.rows[0] ? mapUser(r.rows[0]) : null;
  }

  async findUserByUsername(username: string): Promise<StoredUser | null> {
    const r = await this.pool.query(
      `SELECT ${USER_COLUMNS} FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1`,
      [username.trim()],
    );
    return r.rows[0] ? mapUser(r.rows[0]) : null;
  }

  async listOAuthConnections(userId: string): Promise<OAuthConnectionDto[]> {
    const r = await this.pool.query(
      `SELECT connection_id, provider, provider_email, display_name, connected_at, last_used_at
       FROM oauth_connections
       WHERE user_id = $1 AND revoked_at IS NULL
       ORDER BY connected_at DESC`,
      [userId],
    );
    return r.rows.map((row) => ({
      connectionId: String(row.connection_id),
      provider: row.provider as SocialProvider,
      providerEmail: String(row.provider_email),
      displayName: (row.display_name as string | null) ?? null,
      connectedAt: new Date(row.connected_at as string).toISOString(),
      lastUsedAt: row.last_used_at ? new Date(row.last_used_at as string).toISOString() : null,
    }));
  }

  async upsertOAuthConnection(input: {
    userId: string;
    provider: SocialProvider;
    providerUserId: string;
    providerEmail: string;
    displayName?: string | null;
  }): Promise<OAuthConnectionDto> {
    const existing = await this.pool.query(
      `SELECT connection_id FROM oauth_connections
       WHERE user_id = $1 AND provider = $2 AND revoked_at IS NULL
       LIMIT 1`,
      [input.userId, input.provider],
    );
    if (existing.rows[0]) {
      const r = await this.pool.query(
        `UPDATE oauth_connections
         SET provider_user_id = $2,
             provider_email = $3,
             display_name = COALESCE($4, display_name),
             last_used_at = now()
         WHERE connection_id = $1
         RETURNING connection_id, provider, provider_email, display_name, connected_at, last_used_at`,
        [
          existing.rows[0].connection_id,
          input.providerUserId,
          input.providerEmail.trim().toLowerCase(),
          input.displayName ?? null,
        ],
      );
      const row = r.rows[0]!;
      return {
        connectionId: String(row.connection_id),
        provider: row.provider as SocialProvider,
        providerEmail: String(row.provider_email),
        displayName: (row.display_name as string | null) ?? null,
        connectedAt: new Date(row.connected_at as string).toISOString(),
        lastUsedAt: row.last_used_at ? new Date(row.last_used_at as string).toISOString() : null,
      };
    }

    const r = await this.pool.query(
      `INSERT INTO oauth_connections (user_id, provider, provider_user_id, provider_email, display_name, last_used_at)
       VALUES ($1, $2, $3, $4, $5, now())
       RETURNING connection_id, provider, provider_email, display_name, connected_at, last_used_at`,
      [
        input.userId,
        input.provider,
        input.providerUserId,
        input.providerEmail.trim().toLowerCase(),
        input.displayName ?? null,
      ],
    );
    const row = r.rows[0]!;
    return {
      connectionId: String(row.connection_id),
      provider: row.provider as SocialProvider,
      providerEmail: String(row.provider_email),
      displayName: (row.display_name as string | null) ?? null,
      connectedAt: new Date(row.connected_at as string).toISOString(),
      lastUsedAt: row.last_used_at ? new Date(row.last_used_at as string).toISOString() : null,
    };
  }

  async revokeOAuthConnection(userId: string, connectionId: string): Promise<boolean> {
    const r = await this.pool.query(
      `UPDATE oauth_connections
       SET revoked_at = now()
       WHERE user_id = $1 AND connection_id = $2 AND revoked_at IS NULL`,
      [userId, connectionId],
    );
    return (r.rowCount ?? 0) > 0;
  }

  async createUser(input: CreateUserInput): Promise<StoredUser> {
    const r = await this.pool.query(
      `INSERT INTO users (
         tenant_id, customer_id, email, password_hash, password_updated_at, display_name, first_name, last_name,
         account_type, company_name, country, phone, address_line1, city, state_region,
         postal_code, email_verified, onboarding_completed, two_factor_enabled, two_factor_method
       ) VALUES ($1,$2,$3,$4,now(),$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       RETURNING ${USER_COLUMNS}`,
      [
        input.tenantId,
        input.customerId,
        input.email.trim().toLowerCase(),
        input.passwordHash,
        input.displayName,
        input.firstName ?? null,
        input.lastName ?? null,
        input.accountType ?? null,
        input.companyName ?? null,
        input.country ?? null,
        input.phone ?? null,
        input.addressLine1 ?? null,
        input.city ?? null,
        input.stateRegion ?? null,
        input.postalCode ?? null,
        Boolean(input.emailVerified),
        Boolean(input.onboardingCompleted),
        Boolean(input.twoFactorEnabled),
        input.twoFactorMethod ?? null,
      ],
    );
    return mapUser(r.rows[0]!);
  }

  async updateUser(userId: string, patch: UpdateUserPatch): Promise<StoredUser> {
    const current = await this.findUserById(userId);
    if (!current) throw new Error(`Unknown user ${userId}`);
    const r = await this.pool.query(
      `UPDATE users SET
         password_hash = $2,
         tenant_id = $3,
         customer_id = $4,
         display_name = $5,
         first_name = $6,
         last_name = $7,
         account_type = $8,
         company_name = $9,
         country = $10,
         phone = $11,
         address_line1 = $12,
         city = $13,
         state_region = $14,
         postal_code = $15,
         email_verified = $16,
         onboarding_completed = $17,
         two_factor_enabled = $18,
         two_factor_method = $19,
         role = $20,
         stripe_customer_id = $21,
         totp_secret = $22,
         secondary_phone = $23,
         default_currency = $24,
         username = $25,
         password_updated_at = $26,
         registrar_contact_handle = $27,
         tax_id = $28,
         updated_at = now()
       WHERE user_id = $1
       RETURNING ${USER_COLUMNS}`,
      [
        userId,
        patch.passwordHash ?? current.passwordHash,
        patch.tenantId ?? current.tenantId,
        patch.customerId ?? current.customerId ?? null,
        patch.displayName ?? current.displayName,
        patch.firstName ?? current.firstName ?? null,
        patch.lastName ?? current.lastName ?? null,
        patch.accountType ?? current.accountType ?? null,
        patch.companyName ?? current.companyName ?? null,
        patch.country ?? current.country ?? null,
        patch.phone ?? current.phone ?? null,
        patch.addressLine1 ?? current.addressLine1 ?? null,
        patch.city ?? current.city ?? null,
        patch.stateRegion ?? current.stateRegion ?? null,
        patch.postalCode ?? current.postalCode ?? null,
        patch.emailVerified ?? current.emailVerified,
        patch.onboardingCompleted ?? current.onboardingCompleted,
        patch.twoFactorEnabled ?? current.twoFactorEnabled,
        patch.twoFactorMethod === null ? null : (patch.twoFactorMethod ?? current.twoFactorMethod ?? null),
        patch.role ?? current.role,
        patch.stripeCustomerId === null ? null : (patch.stripeCustomerId ?? current.stripeCustomerId ?? null),
        sealSecret(patch.totpSecret === null ? null : (patch.totpSecret ?? current.totpSecret ?? null)),
        patch.secondaryPhone === null ? null : (patch.secondaryPhone ?? current.secondaryPhone ?? null),
        patch.defaultCurrency ?? current.defaultCurrency ?? 'USD',
        patch.username === null ? null : (patch.username ?? current.username ?? null),
        patch.passwordUpdatedAt === null ? null : (patch.passwordUpdatedAt ?? current.passwordUpdatedAt ?? null),
        patch.registrarContactHandle === null ? null : (patch.registrarContactHandle ?? current.registrarContactHandle ?? null),
        patch.taxId === null ? null : (patch.taxId ?? current.taxId ?? null),
      ],
    );
    return mapUser(r.rows[0]!);
  }

  async createSession(
    userId: string,
    tokenHash: string,
    expiresAt: string,
    meta?: { deviceName?: string; userAgent?: string; ipAddress?: string; location?: string },
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO auth_sessions (user_id, token_hash, expires_at, device_name, user_agent, ip_address, location)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        userId,
        tokenHash,
        expiresAt,
        meta?.deviceName ?? null,
        meta?.userAgent ?? null,
        meta?.ipAddress ?? null,
        meta?.location ?? null,
      ],
    );
  }

  async findSessionByTokenHash(
    tokenHash: string,
  ): Promise<{ sessionId: string; user: StoredUser; expiresAt: string } | null> {
    const r = await this.pool.query(
      `SELECT s.session_id, s.expires_at AS session_expires_at, ${USER_COLUMNS.split(',')
        .map((c) => `u.${c.trim()}`)
        .join(', ')}
       FROM auth_sessions s
       JOIN users u ON u.user_id = s.user_id
       WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.suspended_at IS NULL`,
      [tokenHash],
    );
    if (!r.rows[0]) return null;
    const row = r.rows[0] as Record<string, unknown>;
    return {
      sessionId: String(row.session_id),
      expiresAt: new Date(row.session_expires_at as string).toISOString(),
      user: mapUser(row),
    };
  }

  async listActiveUserSessions(userId: string): Promise<
    Array<{
      sessionId: string;
      tokenHash: string;
      deviceName: string | null;
      ipAddress: string | null;
      location: string | null;
      createdAt: string;
      expiresAt: string;
    }>
  > {
    const r = await this.pool.query(
      `SELECT session_id, token_hash, device_name, ip_address, location, created_at, expires_at
       FROM auth_sessions
       WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
       ORDER BY created_at DESC`,
      [userId],
    );
    return r.rows.map((row: Record<string, unknown>) => ({
      sessionId: String(row.session_id),
      tokenHash: String(row.token_hash),
      deviceName: row.device_name ? String(row.device_name) : null,
      ipAddress: row.ip_address ? String(row.ip_address) : null,
      location: row.location ? String(row.location) : null,
      createdAt: new Date(row.created_at as string).toISOString(),
      expiresAt: new Date(row.expires_at as string).toISOString(),
    }));
  }

  async extendSessionExpiry(tokenHash: string, expiresAt: string): Promise<void> {
    await this.pool.query(
      `UPDATE auth_sessions SET expires_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at < $2`,
      [tokenHash, expiresAt],
    );
  }

  async revokeSessionByTokenHash(tokenHash: string): Promise<void> {
    await this.pool.query(
      `UPDATE auth_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`,
      [tokenHash],
    );
  }

  async revokeUserSessionById(userId: string, sessionId: string): Promise<boolean> {
    const r = await this.pool.query(
      `UPDATE auth_sessions
       SET revoked_at = now()
       WHERE user_id = $1 AND session_id = $2 AND revoked_at IS NULL`,
      [userId, sessionId],
    );
    return (r.rowCount ?? 0) > 0;
  }

  async listAdminUsers(): Promise<StoredUser[]> {
    const r = await this.pool.query(`SELECT ${USER_COLUMNS} FROM users WHERE role = 'admin' ORDER BY created_at DESC`);
    return r.rows.map(mapUser);
  }

  async setAdminRole(userId: string, adminRole: 'super_admin' | 'support' | 'finance'): Promise<StoredUser> {
    const r = await this.pool.query(
      `UPDATE users SET admin_role = $2, updated_at = now() WHERE user_id = $1 AND role = 'admin' RETURNING ${USER_COLUMNS}`,
      [userId, adminRole],
    );
    if (!r.rows[0]) throw new Error(`Unknown administrator ${userId}`);
    return mapUser(r.rows[0]);
  }

  async revokeAdmin(userId: string): Promise<StoredUser> {
    const r = await this.pool.query(
      `UPDATE users SET role = 'customer', admin_role = NULL, updated_at = now() WHERE user_id = $1 AND role = 'admin' RETURNING ${USER_COLUMNS}`,
      [userId],
    );
    if (!r.rows[0]) throw new Error(`Unknown administrator ${userId}`);
    return mapUser(r.rows[0]);
  }

  async setUserSuspension(userId: string, suspension: { reason: string; by: string } | null): Promise<StoredUser> {
    const r = suspension
      ? await this.pool.query(
          `UPDATE users SET suspended_at = now(), suspended_reason = $2, suspended_by = $3, updated_at = now()
           WHERE user_id = $1 RETURNING ${USER_COLUMNS}`,
          [userId, suspension.reason, suspension.by],
        )
      : await this.pool.query(
          `UPDATE users SET suspended_at = NULL, suspended_reason = NULL, suspended_by = NULL, updated_at = now()
           WHERE user_id = $1 RETURNING ${USER_COLUMNS}`,
          [userId],
        );
    if (!r.rows[0]) throw new Error(`Unknown user ${userId}`);
    if (suspension) await this.revokeAllUserSessions(userId);
    return mapUser(r.rows[0]);
  }

  async revokeAllUserSessions(userId: string, exceptTokenHash?: string): Promise<void> {
    if (exceptTokenHash) {
      await this.pool.query(
        `UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL AND token_hash <> $2`,
        [userId, exceptTokenHash],
      );
      return;
    }
    await this.pool.query(
      `UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
  }

  async createOtpChallenge(input: {
    email: string;
    purpose: 'signup_verify' | 'password_reset' | 'step_up';
    codeHash: string;
    expiresAt: string;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO otp_challenges (email, purpose, code_hash, expires_at) VALUES ($1, $2, $3, $4)`,
      [input.email.trim().toLowerCase(), input.purpose, input.codeHash, input.expiresAt],
    );
  }

  async getLatestOtpChallenge(
    email: string,
    purpose: 'signup_verify' | 'password_reset' | 'step_up',
  ): Promise<StoredOtpChallenge | null> {
    const r = await this.pool.query(
      `SELECT challenge_id, email, purpose, code_hash, attempts, expires_at, consumed_at, created_at
       FROM otp_challenges
       WHERE email = $1 AND purpose = $2 AND consumed_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
      [email.trim().toLowerCase(), purpose],
    );
    if (!r.rows[0]) return null;
    const row = r.rows[0] as Record<string, unknown>;
    return {
      challengeId: String(row.challenge_id),
      email: String(row.email),
      purpose: row.purpose as 'signup_verify' | 'password_reset',
      codeHash: String(row.code_hash),
      attempts: Number(row.attempts),
      expiresAt: new Date(row.expires_at as string).toISOString(),
      consumedAt: row.consumed_at ? new Date(row.consumed_at as string).toISOString() : null,
      createdAt: new Date(row.created_at as string).toISOString(),
    };
  }

  async incrementOtpAttempts(challengeId: string): Promise<number> {
    const r = await this.pool.query<{ attempts: number }>(
      `UPDATE otp_challenges SET attempts = attempts + 1 WHERE challenge_id = $1 RETURNING attempts`,
      [challengeId],
    );
    return Number(r.rows[0]?.attempts ?? 0);
  }

  async consumeOtpChallenge(challengeId: string): Promise<void> {
    await this.pool.query(
      `UPDATE otp_challenges SET consumed_at = now() WHERE challenge_id = $1 AND consumed_at IS NULL`,
      [challengeId],
    );
  }

  async createTwoFactorChallenge(input: {
    userId: string;
    tokenHash: string;
    rememberMe: boolean;
    expiresAt: string;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO two_factor_challenges (user_id, token_hash, remember_me, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [input.userId, input.tokenHash, input.rememberMe, input.expiresAt],
    );
  }

  async findTwoFactorChallengeByTokenHash(tokenHash: string): Promise<StoredTwoFactorChallenge | null> {
    const r = await this.pool.query(
      `SELECT challenge_id, user_id, token_hash, remember_me, attempts, expires_at, consumed_at, created_at
       FROM two_factor_challenges
       WHERE token_hash = $1
       LIMIT 1`,
      [tokenHash],
    );
    const row = r.rows[0];
    if (!row) return null;
    return {
      challengeId: String(row.challenge_id),
      userId: String(row.user_id),
      tokenHash: String(row.token_hash),
      rememberMe: Boolean(row.remember_me),
      attempts: Number(row.attempts),
      expiresAt: new Date(row.expires_at as string).toISOString(),
      consumedAt: row.consumed_at ? new Date(row.consumed_at as string).toISOString() : null,
      createdAt: new Date(row.created_at as string).toISOString(),
    };
  }

  async incrementTwoFactorAttempts(challengeId: string): Promise<number> {
    const r = await this.pool.query<{ attempts: number }>(
      `UPDATE two_factor_challenges SET attempts = attempts + 1 WHERE challenge_id = $1 RETURNING attempts`,
      [challengeId],
    );
    return Number(r.rows[0]?.attempts ?? 0);
  }

  async consumeTwoFactorChallenge(challengeId: string): Promise<void> {
    await this.pool.query(
      `UPDATE two_factor_challenges SET consumed_at = now() WHERE challenge_id = $1 AND consumed_at IS NULL`,
      [challengeId],
    );
  }

  async createQuote(input: NewQuoteInput): Promise<QuoteDto> {
    const r = await this.pool.query(
      `INSERT INTO quotes (
         tenant_id, user_id, domain_alabel, domain_ulabel, tld, operation, years,
         unit_price_minor, renewal_minor, total_minor, wholesale_unit_minor, commission_bps, currency, premium, sponsor_id, quote_hash, expires_at,
         addons, addons_total_minor, intro
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19,$20::jsonb)
       RETURNING ${QUOTE_COLUMNS}`,
      [
        input.tenantId,
        input.userId,
        input.domainALabel,
        input.domainULabel,
        input.tld,
        input.operation,
        input.years,
        input.unitPriceMinor,
        input.renewalMinor,
        input.totalMinor,
        input.wholesaleUnitMinor ?? null,
        input.commissionBps ?? null,
        input.currency,
        input.premium,
        input.sponsorId,
        input.quoteHash,
        input.expiresAt,
        JSON.stringify(input.addons ?? []),
        input.addonsTotalMinor ?? 0,
        input.intro ? JSON.stringify(input.intro) : null,
      ],
    );
    return mapQuote(r.rows[0]!);
  }

  async getQuote(tenantId: string, quoteId: string): Promise<QuoteDto | null> {
    const r = await this.pool.query(
      `SELECT ${QUOTE_COLUMNS} FROM quotes WHERE tenant_id = $1 AND quote_id = $2`,
      [tenantId, quoteId],
    );
    return r.rows[0] ? mapQuote(r.rows[0]) : null;
  }

  async consumeQuote(tenantId: string, quoteId: string): Promise<QuoteDto | null> {
    const r = await this.pool.query(
      `UPDATE quotes SET consumed_at = now()
       WHERE tenant_id = $1 AND quote_id = $2 AND consumed_at IS NULL AND expires_at > now()
       RETURNING ${QUOTE_COLUMNS}`,
      [tenantId, quoteId],
    );
    return r.rows[0] ? mapQuote(r.rows[0]) : null;
  }

  async findOrderByKey(tenantId: string, idempotencyKey: string): Promise<OrderDto | null> {
    const r = await this.pool.query(
      `SELECT ${ORDER_COLUMNS} FROM orders WHERE tenant_id = $1 AND idempotency_key = $2`,
      [tenantId, idempotencyKey],
    );
    return r.rows[0] ? mapOrder(r.rows[0]) : null;
  }

  async createOrder(input: NewOrderInput): Promise<{ order: OrderDto; created: boolean }> {
    const r = await this.pool.query(
      `INSERT INTO orders (
         tenant_id, user_id, quote_id, idempotency_key, payment_state, fulfillment_state,
         domain_alabel, years, total_minor, wholesale_total_minor, commission_bps, currency, auto_renew,
         stripe_payment_intent_id, stripe_payment_method_id, consent_version, addons_total_minor, coupon_code, discount_minor,
         tax_minor, tax, fraud_hold
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21::jsonb,$22)
       ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
       RETURNING ${ORDER_COLUMNS}`,
      [
        input.tenantId,
        input.userId,
        input.quoteId,
        input.idempotencyKey,
        input.paymentState,
        input.fulfillmentState,
        input.domainName,
        input.years,
        input.totalMinor,
        input.wholesaleTotalMinor ?? null,
        input.commissionBps ?? null,
        input.currency,
        input.autoRenew,
        input.stripePaymentIntentId ?? null,
        input.stripePaymentMethodId ?? null,
        input.consentVersion,
        input.addonsTotalMinor ?? 0,
        input.couponCode ?? null,
        input.discountMinor ?? 0,
        input.taxMinor ?? 0,
        input.tax ? JSON.stringify(input.tax) : null,
        Boolean(input.fraudHold),
      ],
    );
    if (r.rows[0]) return { order: mapOrder(r.rows[0]), created: true };
    const existing = await this.findOrderByKey(input.tenantId, input.idempotencyKey);
    if (!existing) throw new Error('Order idempotency conflict but no existing row');
    return { order: existing, created: false };
  }

  async updateOrder(
    tenantId: string,
    orderId: string,
    patch: {
      paymentState?: OrderPaymentState;
      fulfillmentState?: OrderFulfillmentState;
      operationId?: string | null;
      domainId?: string | null;
      stripePaymentIntentId?: string | null;
      stripePaymentMethodId?: string | null;
      refundedMinor?: number;
      fraudHold?: boolean;
      /** Compare-and-set: only update when the order is still in this payment state. */
      expectPaymentState?: OrderPaymentState;
      expectRefundedMinor?: number;
    },
  ): Promise<OrderDto | null> {
    const r = await this.pool.query(
      `UPDATE orders SET
         payment_state = COALESCE($3, payment_state),
         fulfillment_state = COALESCE($4, fulfillment_state),
         operation_id = COALESCE($5, operation_id),
         domain_id = COALESCE($6, domain_id),
         stripe_payment_intent_id = COALESCE($7, stripe_payment_intent_id),
         stripe_payment_method_id = COALESCE($8, stripe_payment_method_id),
         refunded_minor = COALESCE($10, refunded_minor),
         fraud_hold = COALESCE($12, fraud_hold),
         updated_at = now()
       WHERE tenant_id = $1 AND order_id = $2 AND ($9::text IS NULL OR payment_state = $9)
         AND ($11::int IS NULL OR refunded_minor = $11)
       RETURNING ${ORDER_COLUMNS}`,
      [
        tenantId,
        orderId,
        patch.paymentState ?? null,
        patch.fulfillmentState ?? null,
        patch.operationId ?? null,
        patch.domainId ?? null,
        patch.stripePaymentIntentId ?? null,
        patch.stripePaymentMethodId ?? null,
        patch.expectPaymentState ?? null,
        patch.refundedMinor ?? null,
        patch.expectRefundedMinor ?? null,
        patch.fraudHold ?? null,
      ],
    );
    return r.rows[0] ? mapOrder(r.rows[0]) : null;
  }

  async listOrders(tenantId: string): Promise<OrderDto[]> {
    const r = await this.pool.query(
      `SELECT ${ORDER_COLUMNS} FROM orders WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 100`,
      [tenantId],
    );
    return r.rows.map(mapOrder);
  }

  async getOrder(tenantId: string, orderId: string): Promise<OrderDto | null> {
    const r = await this.pool.query(
      `SELECT ${ORDER_COLUMNS} FROM orders WHERE tenant_id = $1 AND order_id = $2`,
      [tenantId, orderId],
    );
    return r.rows[0] ? mapOrder(r.rows[0]) : null;
  }

  async findOrderByOperation(tenantId: string, operationId: string): Promise<OrderDto | null> {
    const r = await this.pool.query(
      `SELECT ${ORDER_COLUMNS} FROM orders WHERE tenant_id = $1 AND operation_id = $2`,
      [tenantId, operationId],
    );
    return r.rows[0] ? mapOrder(r.rows[0]) : null;
  }

  async findOrdersByPaymentIntent(paymentIntentId: string): Promise<OrderDto[]> {
    const r = await this.pool.query(
      `SELECT ${ORDER_COLUMNS} FROM orders WHERE stripe_payment_intent_id = $1 ORDER BY created_at DESC`,
      [paymentIntentId],
    );
    return r.rows.map(mapOrder);
  }

  async forgetStripeWebhookEvent(eventId: string): Promise<void> {
    await this.pool.query('DELETE FROM stripe_webhook_events WHERE event_id = $1', [eventId]);
  }

  async recordStripeWebhookEvent(eventId: string, eventType: string): Promise<boolean> {
    const r = await this.pool.query(
      `INSERT INTO stripe_webhook_events (event_id, event_type) VALUES ($1, $2) ON CONFLICT (event_id) DO NOTHING RETURNING event_id`,
      [eventId, eventType],
    );
    return (r.rowCount ?? 0) > 0;
  }

  async createNotification(input: NewNotificationInput): Promise<NotificationDto> {
    const r = await this.pool.query(
      `INSERT INTO notifications (tenant_id, category, title, detail, target_route, action_required)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${NOTIFICATION_COLUMNS}`,
      [
        input.tenantId,
        input.category,
        input.title,
        input.detail,
        input.targetRoute,
        Boolean(input.actionRequired),
      ],
    );
    return mapNotification(r.rows[0]!);
  }

  async listNotifications(tenantId: string): Promise<NotificationDto[]> {
    const r = await this.pool.query(
      `SELECT ${NOTIFICATION_COLUMNS} FROM notifications WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [tenantId],
    );
    return r.rows.map(mapNotification);
  }

  async markNotificationRead(tenantId: string, notificationId: string): Promise<NotificationDto | null> {
    const r = await this.pool.query(
      `UPDATE notifications SET read_at = COALESCE(read_at, now())
       WHERE tenant_id = $1 AND notification_id = $2
       RETURNING ${NOTIFICATION_COLUMNS}`,
      [tenantId, notificationId],
    );
    return r.rows[0] ? mapNotification(r.rows[0]) : null;
  }

  async markAllNotificationsRead(tenantId: string): Promise<void> {
    await this.pool.query(
      `UPDATE notifications SET read_at = now() WHERE tenant_id = $1 AND read_at IS NULL`,
      [tenantId],
    );
  }

  async issueInvoice(input: NewInvoiceInput): Promise<InvoiceDto> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const mailChargeId = input.mailChargeId ?? null;
      const zalfieChargeId = input.zalfieChargeId ?? null;
      const sourceCol = zalfieChargeId ? 'zalfie_charge_id' : mailChargeId ? 'mail_charge_id' : 'order_id';
      const sourceId = zalfieChargeId ?? mailChargeId ?? input.orderId;
      const existing = await client.query(`SELECT * FROM invoices WHERE ${sourceCol} = $1 AND kind = $2`, [sourceId, input.kind]);
      if (existing.rows[0]) {
        await client.query('COMMIT');
        return mapInvoice(existing.rows[0]);
      }
      const year = new Date().getUTCFullYear();
      // The counter row is locked until COMMIT, so numbers are gap-free and never reused.
      const counter = await client.query(
        `INSERT INTO invoice_counters (kind, year, last_number) VALUES ($1, $2, 1)
         ON CONFLICT (kind, year) DO UPDATE SET last_number = invoice_counters.last_number + 1
         RETURNING last_number`,
        [input.kind, year],
      );
      const number = formatInvoiceNumber(input.kind, year, Number(counter.rows[0].last_number));
      const r = await client.query(
        `INSERT INTO invoices (tenant_id, order_id, mail_charge_id, zalfie_charge_id, kind, number, currency, subtotal_minor, tax_minor, total_minor, snapshot)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb) RETURNING *`,
        [input.tenantId, mailChargeId || zalfieChargeId ? null : input.orderId, mailChargeId, zalfieChargeId, input.kind, number, input.currency,
          input.subtotalMinor, input.taxMinor, input.totalMinor, JSON.stringify(input.snapshot)],
      );
      await client.query('COMMIT');
      return mapInvoice(r.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      // A concurrent request issued it first: return that one.
      if ((err as { code?: string }).code === '23505') {
        const col = input.zalfieChargeId ? 'zalfie_charge_id' : input.mailChargeId ? 'mail_charge_id' : 'order_id';
        const again = await this.pool.query(`SELECT * FROM invoices WHERE ${col} = $1 AND kind = $2`, [
          input.zalfieChargeId ?? input.mailChargeId ?? input.orderId,
          input.kind,
        ]);
        if (again.rows[0]) return mapInvoice(again.rows[0]);
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async getInvoice(tenantId: string, orderId: string, kind: InvoiceKind): Promise<InvoiceDto | null> {
    const r = await this.pool.query(`SELECT * FROM invoices WHERE tenant_id = $1 AND order_id = $2 AND kind = $3`, [
      tenantId,
      orderId,
      kind,
    ]);
    return r.rows[0] ? mapInvoice(r.rows[0]) : null;
  }

  async getMailChargeInvoice(tenantId: string, mailChargeId: string, kind: InvoiceKind): Promise<InvoiceDto | null> {
    const r = await this.pool.query(`SELECT * FROM invoices WHERE tenant_id = $1 AND mail_charge_id = $2 AND kind = $3`, [
      tenantId,
      mailChargeId,
      kind,
    ]);
    return r.rows[0] ? mapInvoice(r.rows[0]) : null;
  }

  async getZalfieChargeInvoice(tenantId: string, zalfieChargeId: string, kind: InvoiceKind): Promise<InvoiceDto | null> {
    const r = await this.pool.query(`SELECT * FROM invoices WHERE tenant_id = $1 AND zalfie_charge_id = $2 AND kind = $3`, [
      tenantId,
      zalfieChargeId,
      kind,
    ]);
    return r.rows[0] ? mapInvoice(r.rows[0]) : null;
  }

  async listInvoicesForZalfieCharges(ids: string[]): Promise<Array<InvoiceDto & { zalfieChargeId: string }>> {
    if (ids.length === 0) return [];
    const r = await this.pool.query(`SELECT * FROM invoices WHERE zalfie_charge_id = ANY($1::uuid[]) ORDER BY issued_at`, [ids]);
    return r.rows.map((row: Record<string, unknown>) => ({ ...mapInvoice(row), zalfieChargeId: String(row.zalfie_charge_id) }));
  }

  async listInvoicesForMailCharges(ids: string[]): Promise<InvoiceDto[]> {
    if (ids.length === 0) return [];
    const r = await this.pool.query(`SELECT * FROM invoices WHERE mail_charge_id = ANY($1::uuid[]) ORDER BY issued_at`, [ids]);
    return r.rows.map(mapInvoice);
  }

  async listInvoicesForOrders(orderIds: string[]): Promise<InvoiceDto[]> {
    if (orderIds.length === 0) return [];
    const r = await this.pool.query(`SELECT * FROM invoices WHERE order_id = ANY($1::uuid[]) ORDER BY issued_at`, [orderIds]);
    return r.rows.map(mapInvoice);
  }

  async getDefaultPaymentMethod(tenantId: string): Promise<string | null> {
    const r = await this.pool.query(`SELECT default_payment_method_id FROM payment_preferences WHERE tenant_id = $1`, [tenantId]);
    return (r.rows[0]?.default_payment_method_id as string | null | undefined) ?? null;
  }

  async setDefaultPaymentMethod(tenantId: string, paymentMethodId: string | null): Promise<void> {
    await this.pool.query(
      `INSERT INTO payment_preferences (tenant_id, default_payment_method_id, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (tenant_id) DO UPDATE SET default_payment_method_id = EXCLUDED.default_payment_method_id, updated_at = now()`,
      [tenantId, paymentMethodId],
    );
  }

  async savePaymentTax(rec: PaymentTaxRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO payment_taxes (payment_intent_id, tenant_id, calculation_id, currency, subtotal_minor, tax_minor, per_quote, summary)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)
       ON CONFLICT (payment_intent_id) DO NOTHING`,
      [rec.paymentIntentId, rec.tenantId, rec.calculationId, rec.currency, rec.subtotalMinor, rec.taxMinor,
        JSON.stringify(rec.perQuote), JSON.stringify(rec.summary)],
    );
  }

  async getPaymentTax(paymentIntentId: string): Promise<PaymentTaxRecord | null> {
    const r = await this.pool.query(`SELECT * FROM payment_taxes WHERE payment_intent_id = $1`, [paymentIntentId]);
    const row = r.rows[0];
    if (!row) return null;
    return {
      paymentIntentId: String(row.payment_intent_id),
      tenantId: String(row.tenant_id),
      calculationId: row.calculation_id ? String(row.calculation_id) : null,
      currency: String(row.currency).trim(),
      subtotalMinor: Number(row.subtotal_minor),
      taxMinor: Number(row.tax_minor),
      perQuote: row.per_quote as PaymentTaxRecord['perQuote'],
      summary: row.summary as PaymentTaxRecord['summary'],
      transactionId: row.transaction_id ? String(row.transaction_id) : null,
    };
  }

  async setPaymentTaxTransaction(paymentIntentId: string, transactionId: string): Promise<void> {
    await this.pool.query(
      `UPDATE payment_taxes SET transaction_id = $2 WHERE payment_intent_id = $1 AND transaction_id IS NULL`,
      [paymentIntentId, transactionId],
    );
  }

  async listIntroOffers(): Promise<IntroOfferDto[]> {
    const r = await this.pool.query(`SELECT * FROM intro_offers ORDER BY tld`);
    return r.rows.map(mapIntroOffer);
  }

  async getIntroOffer(tld: string): Promise<IntroOfferDto | null> {
    const r = await this.pool.query(`SELECT * FROM intro_offers WHERE tld = $1`, [tld]);
    return r.rows[0] ? mapIntroOffer(r.rows[0]) : null;
  }

  async upsertIntroOffer(tld: string, input: UpsertIntroOfferInput, updatedBy: string): Promise<IntroOfferDto> {
    const r = await this.pool.query(
      `INSERT INTO intro_offers (tld, first_year_minor, currency, min_years, new_customers_only, starts_at, ends_at, active, updated_by, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now())
       ON CONFLICT (tld) DO UPDATE SET first_year_minor = EXCLUDED.first_year_minor, currency = EXCLUDED.currency,
         min_years = EXCLUDED.min_years, new_customers_only = EXCLUDED.new_customers_only, starts_at = EXCLUDED.starts_at,
         ends_at = EXCLUDED.ends_at, active = EXCLUDED.active, updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING *`,
      [tld, input.firstYearMinor, input.currency, input.minYears, input.newCustomersOnly, input.startsAt, input.endsAt, input.active, updatedBy],
    );
    return mapIntroOffer(r.rows[0]);
  }

  async deleteIntroOffer(tld: string): Promise<boolean> {
    const r = await this.pool.query(`DELETE FROM intro_offers WHERE tld = $1`, [tld]);
    return (r.rowCount ?? 0) > 0;
  }

  async countIntroRedemptions(tenantId: string, tld: string): Promise<number> {
    const r = await this.pool.query(
      `SELECT count(*)::int AS n FROM quotes
       WHERE tenant_id = $1 AND tld = $2 AND consumed_at IS NOT NULL AND (intro->>'applied')::boolean IS TRUE`,
      [tenantId, tld],
    );
    return Number(r.rows[0]?.n ?? 0);
  }

  async listPricingRules(): Promise<TldPricingRuleDto[]> {
    const r = await this.pool.query(
      `SELECT tld, commission_bps, min_margin_minor, transfer_price_minor, rounding_mode, active, updated_by, updated_at
       FROM tld_pricing_rules
       ORDER BY (tld = '*') DESC, tld ASC`,
    );
    return r.rows.map(mapPricingRule);
  }

  async upsertPricingRule(input: {
    tld: string;
    commissionBps: number;
    minMarginMinor: number;
    transferPriceMinor?: number | null;
    roundingMode: PricingRoundingMode;
    active: boolean;
    updatedBy: string;
  }): Promise<TldPricingRuleDto> {
    const tld = input.tld === '*' ? '*' : `.${input.tld.trim().toLowerCase().replace(/^\.+/, '')}`;
    const r = await this.pool.query(
      `INSERT INTO tld_pricing_rules (tld, commission_bps, min_margin_minor, transfer_price_minor, rounding_mode, active, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now())
       ON CONFLICT (tld) DO UPDATE SET
         commission_bps = EXCLUDED.commission_bps,
         min_margin_minor = EXCLUDED.min_margin_minor,
         transfer_price_minor = EXCLUDED.transfer_price_minor,
         rounding_mode = EXCLUDED.rounding_mode,
         active = EXCLUDED.active,
         updated_by = EXCLUDED.updated_by,
         updated_at = now()
       RETURNING tld, commission_bps, min_margin_minor, transfer_price_minor, rounding_mode, active, updated_by, updated_at`,
      [tld, input.commissionBps, input.minMarginMinor, input.transferPriceMinor ?? null, input.roundingMode, input.active, input.updatedBy],
    );
    return mapPricingRule(r.rows[0]!);
  }

  async listAddonPricingRules(): Promise<AddonPricingRuleRecord[]> {
    const r = await this.pool.query(
      `SELECT addon_key, display_name, description, category, wholesale_minor, commission_bps, min_margin_minor,
              rounding_mode, currency, active, updated_at
       FROM addon_pricing_rules ORDER BY category, addon_key`,
    );
    return r.rows.map(mapAddonRule);
  }

  async updateAddonPricingRule(
    addonKey: AddonKey,
    patch: UpdateAddonPricingRuleInput,
    updatedBy: string,
  ): Promise<AddonPricingRuleRecord | null> {
    const r = await this.pool.query(
      `UPDATE addon_pricing_rules
       SET wholesale_minor = COALESCE($2, wholesale_minor),
           commission_bps = $3, min_margin_minor = $4, rounding_mode = $5, active = $6,
           updated_by = $7, updated_at = now()
       WHERE addon_key = $1
       RETURNING addon_key, display_name, description, category, wholesale_minor, commission_bps, min_margin_minor,
                 rounding_mode, currency, active, updated_at`,
      [addonKey, patch.wholesaleMinor ?? null, patch.commissionBps, patch.minMarginMinor, patch.roundingMode, patch.active, updatedBy],
    );
    return r.rows[0] ? mapAddonRule(r.rows[0]) : null;
  }

  async setQuoteRegistryData(tenantId: string, quoteId: string, data: RegistryData): Promise<QuoteDto | null> {
    const r = await this.pool.query(
      `UPDATE quotes SET registry_data = $3::jsonb
       WHERE tenant_id = $1 AND quote_id = $2 AND consumed_at IS NULL AND expires_at > now()
       RETURNING ${QUOTE_COLUMNS}`,
      [tenantId, quoteId, JSON.stringify(data)],
    );
    return r.rows[0] ? mapQuote(r.rows[0]) : null;
  }

  async setQuoteAddons(
    tenantId: string,
    quoteId: string,
    addons: QuoteAddonLineDto[],
    addonsTotalMinor: number,
    totalMinor: number,
  ): Promise<QuoteDto | null> {
    const r = await this.pool.query(
      `UPDATE quotes SET addons = $3::jsonb, addons_total_minor = $4, total_minor = $5
       WHERE tenant_id = $1 AND quote_id = $2 AND consumed_at IS NULL AND expires_at > now()
       RETURNING ${QUOTE_COLUMNS}`,
      [tenantId, quoteId, JSON.stringify(addons), addonsTotalMinor, totalMinor],
    );
    return r.rows[0] ? mapQuote(r.rows[0]) : null;
  }

  async createOrderAddons(rows: NewOrderAddonInput[]): Promise<OrderAddonDto[]> {
    const out: OrderAddonDto[] = [];
    for (const row of rows) {
      const r = await this.pool.query(
        `INSERT INTO order_addons (order_id, tenant_id, domain_id, domain_alabel, addon_key, display_name, category,
           wholesale_minor, retail_minor, currency)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (order_id, addon_key) DO UPDATE SET updated_at = order_addons.updated_at
         RETURNING ${ORDER_ADDON_COLUMNS}`,
        [row.orderId, row.tenantId, row.domainId, row.domainALabel, row.addonKey, row.displayName, row.category,
          row.wholesaleMinor, row.retailMinor, row.currency],
      );
      out.push(mapOrderAddon(r.rows[0]!));
    }
    return out;
  }

  async listOrderAddons(tenantId: string, orderId: string): Promise<OrderAddonDto[]> {
    const r = await this.pool.query(
      `SELECT ${ORDER_ADDON_COLUMNS} FROM order_addons WHERE tenant_id = $1 AND order_id = $2 ORDER BY created_at, addon_key`,
      [tenantId, orderId],
    );
    return r.rows.map(mapOrderAddon);
  }

  async listDomainAddons(tenantId: string, domainId: string): Promise<OrderAddonDto[]> {
    const r = await this.pool.query(
      `SELECT ${ORDER_ADDON_COLUMNS} FROM order_addons WHERE tenant_id = $1 AND domain_id = $2 ORDER BY created_at DESC`,
      [tenantId, domainId],
    );
    return r.rows.map(mapOrderAddon);
  }

  async updateOrderAddon(tenantId: string, orderAddonId: string, patch: OrderAddonPatch): Promise<OrderAddonDto | null> {
    const r = await this.pool.query(
      `UPDATE order_addons
       SET status = COALESCE($3, status),
           domain_id = CASE WHEN $4::boolean THEN $5::uuid ELSE domain_id END,
           external_ref = COALESCE($6, external_ref),
           failure_reason = CASE WHEN $7::boolean THEN $8 ELSE failure_reason END,
           updated_at = now()
       WHERE tenant_id = $1 AND order_addon_id = $2
       RETURNING ${ORDER_ADDON_COLUMNS}`,
      [
        tenantId, orderAddonId, patch.status ?? null,
        patch.domainId !== undefined, patch.domainId ?? null,
        patch.externalRef ?? null,
        patch.failureReason !== undefined, patch.failureReason ?? null,
      ],
    );
    return r.rows[0] ? mapOrderAddon(r.rows[0]) : null;
  }

  async findOrderByIdAdmin(orderId: string): Promise<OrderDto | null> {
    const r = await this.pool.query(`SELECT ${ORDER_COLUMNS} FROM orders WHERE order_id = $1`, [orderId]);
    return r.rows[0] ? mapOrder(r.rows[0]) : null;
  }

  async listAllOrders(limit = 100): Promise<OrderDto[]> {
    const r = await this.pool.query(
      `SELECT ${ORDER_COLUMNS} FROM orders ORDER BY created_at DESC LIMIT $1`,
      [limit],
    );
    return r.rows.map(mapOrder);
  }

  async listAllDomains(limit = 100): Promise<DomainRecord[]> {
    const r = await this.pool.query(
      `SELECT d.domain_id, d.tenant_id, d.name_alabel, d.name_ulabel, d.lifecycle_state, d.expires_at,
              d.auto_renew, d.registrar_lock, d.transfer_lock_until, d.dnssec_enabled, d.privacy_enabled,
              d.nameservers, d.contacts, d.dnssec_ds_records,
              d.hold_type, d.hold_reason, d.hold_by, d.hold_at, d.last_wdrp_sent_at,
              h.sponsor_id, h.account_id, cs.epoch
       FROM domains d
       LEFT JOIN current_sponsorship cs ON cs.domain_id = d.domain_id
       LEFT JOIN sponsorship_history h ON h.domain_id = cs.domain_id AND h.epoch = cs.epoch
       ORDER BY d.created_at DESC
       LIMIT $1`,
      [limit],
    );
    return r.rows.map(mapDomain);
  }

  async countAdmins(): Promise<number> {
    const r = await this.pool.query(`SELECT count(*)::int AS n FROM users WHERE role = 'admin'`);
    return r.rows[0]!.n as number;
  }

  async searchCustomers(query: string, limit = 25): Promise<AuthUser[]> {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    const digits = q.replace(/\D/g, '');
    const r = await this.pool.query(
      `SELECT ${USER_COLUMNS} FROM users
        WHERE lower(email) LIKE $1
           OR lower(display_name) LIKE $1
           OR lower(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) LIKE $1
           OR lower(coalesce(username, '')) LIKE $1
           OR lower(coalesce(company_name, '')) LIKE $1
           OR lower(tenant_id) LIKE $1
           OR customer_id LIKE $1
           OR ($2 <> '' AND length($2) >= 2 AND (
                regexp_replace(coalesce(phone, ''), '\\D', '', 'g') LIKE '%' || $2 || '%'
             OR regexp_replace(coalesce(secondary_phone, ''), '\\D', '', 'g') LIKE '%' || $2 || '%'))
        ORDER BY created_at DESC
        LIMIT $3`,
      [like, digits, limit],
    );
    return r.rows.map((row) => {
      const u = mapUser(row);
      const { passwordHash: _pw, stripeCustomerId: _sc, registrarContactHandle: _rch, totpSecret, updatedAt: _u, ...rest } = u;
      return { ...rest, totpConfigured: Boolean(totpSecret) } as AuthUser;
    });
  }

  async listAllCustomers(limit = 100): Promise<AuthUser[]> {
    const r = await this.pool.query(
      `SELECT ${USER_COLUMNS} FROM users ORDER BY created_at DESC LIMIT $1`,
      [limit],
    );
    return r.rows.map((row) => {
      const u = mapUser(row);
      const {
        passwordHash: _pw,
        stripeCustomerId: _sc,
        registrarContactHandle: _rch,
        totpSecret,
        updatedAt: _u,
        ...rest
      } = u;
      return { ...rest, totpConfigured: Boolean(totpSecret) };
    });
  }

  async findOpenOperationByName(aLabel: string): Promise<Operation | null> {
    const r = await this.pool.query(
      `SELECT ${OP_COLUMNS} FROM operations
       WHERE name_alabel = $1 AND action IN ('register', 'transfer')
         AND state IN ('ACCEPTED', 'QUEUED', 'SUBMITTING', 'PENDING_EXTERNAL', 'UNKNOWN_OUTCOME', 'REVIEW_REQUIRED')
       ORDER BY created_at DESC LIMIT 1`,
      [aLabel],
    );
    return r.rows[0] ? mapOp(r.rows[0]) : null;
  }

  async getOperationById(operationId: string): Promise<Operation | null> {
    const r = await this.pool.query(`SELECT ${OP_COLUMNS} FROM operations WHERE operation_id = $1`, [operationId]);
    return r.rows[0] ? mapOp(r.rows[0]) : null;
  }

  async addAdminCustomerNote(input: { userId: string; authorUserId: string; authorEmail: string; note: string }): Promise<AdminCustomerNote> {
    const r = await this.pool.query(
      `INSERT INTO admin_customer_notes (user_id, author_user_id, author_email, note)
       VALUES ($1, $2, $3, $4)
       RETURNING note_id, user_id, author_email, note, created_at`,
      [input.userId, input.authorUserId, input.authorEmail, input.note],
    );
    return mapAdminCustomerNote(r.rows[0]!);
  }

  async listAdminCustomerNotes(userId: string, limit = 100): Promise<AdminCustomerNote[]> {
    const r = await this.pool.query(
      `SELECT note_id, user_id, author_email, note, created_at
       FROM admin_customer_notes WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [userId, limit],
    );
    return r.rows.map((row: Record<string, unknown>) => mapAdminCustomerNote(row));
  }

  async setUserTaxExempt(userId: string, exemption: { reason: string; by: string } | null): Promise<StoredUser> {
    const r = await this.pool.query(
      `UPDATE users SET tax_exempt = $2, tax_exempt_reason = $3, tax_exempt_by = $4, updated_at = now()
       WHERE user_id = $1 RETURNING ${USER_COLUMNS}`,
      [userId, Boolean(exemption), exemption?.reason ?? null, exemption?.by ?? null],
    );
    if (!r.rows[0]) throw new Error(`Unknown user ${userId}`);
    return mapUser(r.rows[0]);
  }

  async addAccountCredit(input: { userId: string; amountMinor: number; currency: string; reason: string; actorEmail: string }): Promise<AccountCreditEntry> {
    const r = await this.pool.query(
      `INSERT INTO account_credits (user_id, amount_minor, currency, reason, actor_email)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING credit_id, user_id, amount_minor, currency, reason, actor_email, created_at`,
      [input.userId, input.amountMinor, input.currency.toUpperCase(), input.reason, input.actorEmail],
    );
    return mapAccountCredit(r.rows[0]!);
  }

  async listAccountCredits(userId: string, limit = 100): Promise<AccountCreditEntry[]> {
    const r = await this.pool.query(
      `SELECT credit_id, user_id, amount_minor, currency, reason, actor_email, created_at
       FROM account_credits WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [userId, limit],
    );
    return r.rows.map((row: Record<string, unknown>) => mapAccountCredit(row));
  }

  async getAccountCreditBalances(userId: string): Promise<Array<{ currency: string; balanceMinor: number }>> {
    const r = await this.pool.query(
      `SELECT currency, SUM(amount_minor)::int AS balance FROM account_credits WHERE user_id = $1 GROUP BY currency ORDER BY currency`,
      [userId],
    );
    return r.rows.map((row: Record<string, unknown>) => ({ currency: String(row.currency).trim(), balanceMinor: Number(row.balance) }));
  }

  async upsertPaymentDispute(input: Omit<PaymentDisputeRecord, 'openedAt' | 'updatedAt'>): Promise<PaymentDisputeRecord> {
    const r = await this.pool.query(
      `INSERT INTO payment_disputes (dispute_id, tenant_id, order_id, payment_intent_id, amount_minor, currency, reason, status, evidence_due_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (dispute_id) DO UPDATE SET status = EXCLUDED.status, reason = EXCLUDED.reason,
         evidence_due_by = EXCLUDED.evidence_due_by, amount_minor = EXCLUDED.amount_minor, updated_at = now()
       RETURNING *`,
      [input.disputeId, input.tenantId, input.orderId, input.paymentIntentId, input.amountMinor, input.currency.toUpperCase(), input.reason, input.status, input.evidenceDueBy],
    );
    return mapPaymentDispute(r.rows[0]!);
  }

  async listPaymentDisputes(limit = 200): Promise<PaymentDisputeRecord[]> {
    const r = await this.pool.query(`SELECT * FROM payment_disputes ORDER BY opened_at DESC LIMIT $1`, [limit]);
    return r.rows.map((row: Record<string, unknown>) => mapPaymentDispute(row));
  }

  async addBlocklistEntry(input: { kind: BlocklistKind; value: string; reason: string; createdBy: string }): Promise<BlocklistEntry> {
    const r = await this.pool.query(
      `INSERT INTO fraud_blocklist (kind, value, reason, created_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (kind, value) DO UPDATE SET kind = EXCLUDED.kind
       RETURNING *`,
      [input.kind, input.value, input.reason, input.createdBy],
    );
    return mapBlocklistEntry(r.rows[0]!);
  }

  async listBlocklist(): Promise<BlocklistEntry[]> {
    const r = await this.pool.query(`SELECT * FROM fraud_blocklist ORDER BY created_at DESC`);
    return r.rows.map((row: Record<string, unknown>) => mapBlocklistEntry(row));
  }

  async removeBlocklistEntry(entryId: string): Promise<BlocklistEntry | null> {
    const r = await this.pool.query(`DELETE FROM fraud_blocklist WHERE entry_id = $1 RETURNING *`, [entryId]);
    return r.rows[0] ? mapBlocklistEntry(r.rows[0]) : null;
  }

  async createFraudReview(input: Omit<FraudReviewRecord, 'reviewId' | 'status' | 'decidedBy' | 'decisionReason' | 'decidedAt' | 'createdAt'>): Promise<FraudReviewRecord> {
    const r = await this.pool.query(
      `INSERT INTO fraud_reviews (tenant_id, user_id, order_ids, payment_intent_id, reasons, total_minor, currency, client_ip)
       VALUES ($1, $2, $3::uuid[], $4, $5::jsonb, $6, $7, $8)
       RETURNING *`,
      [input.tenantId, input.userId, input.orderIds, input.paymentIntentId, JSON.stringify(input.reasons), input.totalMinor, input.currency.toUpperCase(), input.clientIp],
    );
    return mapFraudReview(r.rows[0]!);
  }

  async getFraudReview(reviewId: string): Promise<FraudReviewRecord | null> {
    const r = await this.pool.query(`SELECT * FROM fraud_reviews WHERE review_id = $1`, [reviewId]);
    return r.rows[0] ? mapFraudReview(r.rows[0]) : null;
  }

  async listFraudReviews(status?: FraudReviewStatus, limit = 200): Promise<FraudReviewRecord[]> {
    const r = await this.pool.query(
      `SELECT * FROM fraud_reviews WHERE ($1::text IS NULL OR status = $1) ORDER BY created_at DESC LIMIT $2`,
      [status ?? null, limit],
    );
    return r.rows.map((row: Record<string, unknown>) => mapFraudReview(row));
  }

  async decideFraudReview(reviewId: string, decision: { status: Exclude<FraudReviewStatus, 'PENDING'>; decidedBy: string; reason: string }): Promise<FraudReviewRecord | null> {
    const r = await this.pool.query(
      `UPDATE fraud_reviews SET status = $2, decided_by = $3, decision_reason = $4, decided_at = now()
       WHERE review_id = $1 AND status = 'PENDING' RETURNING *`,
      [reviewId, decision.status, decision.decidedBy, decision.reason],
    );
    return r.rows[0] ? mapFraudReview(r.rows[0]) : null;
  }

  async createAuditLog(input: {
    actorUserId: string;
    actorEmail: string;
    action: string;
    target: string;
    detail: Record<string, unknown>;
  }): Promise<AdminAuditLogDto> {
    const r = await this.pool.query(
      `INSERT INTO admin_audit_logs (actor_user_id, actor_email, action, target, detail)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       RETURNING audit_id, actor_user_id, actor_email, action, target, detail, created_at`,
      [input.actorUserId, input.actorEmail, input.action, input.target, JSON.stringify(input.detail)],
    );
    return mapAuditLog(r.rows[0]!);
  }

  async listAuditLogs(limit = 100): Promise<AdminAuditLogDto[]> {
    const r = await this.pool.query(
      `SELECT audit_id, actor_user_id, actor_email, action, target, detail, created_at
       FROM admin_audit_logs
       ORDER BY created_at DESC
       LIMIT $1`,
      [limit],
    );
    return r.rows.map(mapAuditLog);
  }

  async recordTermsAcceptance(input: Omit<TermsAcceptance, 'acceptedAt'>): Promise<void> {
    await this.pool.query(
      `INSERT INTO terms_acceptances (order_id, tenant_id, user_id, user_email, terms_version, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (order_id, terms_version) DO NOTHING`,
      [input.orderId, input.tenantId, input.userId, input.userEmail, input.termsVersion, input.ipAddress, input.userAgent],
    );
  }

  async listTermsAcceptances(orderId: string): Promise<TermsAcceptance[]> {
    const r = await this.pool.query(
      `SELECT order_id, tenant_id, user_id, user_email, terms_version, ip_address, user_agent, accepted_at
       FROM terms_acceptances WHERE order_id = $1 ORDER BY accepted_at`,
      [orderId],
    );
    return r.rows.map((row) => ({
      orderId: row.order_id,
      tenantId: row.tenant_id,
      userId: row.user_id,
      userEmail: row.user_email,
      termsVersion: row.terms_version,
      ipAddress: row.ip_address,
      userAgent: row.user_agent,
      acceptedAt: new Date(row.accepted_at).toISOString(),
    }));
  }

  async getEmailPreferences(userId: string): Promise<EmailPreferencesDto> {
    const r = await this.pool.query(
      `SELECT domain_registration_on, dns_and_ssl_alerts_on, product_updates_on, login_alerts_on, updated_at
       FROM email_preferences
       WHERE user_id = $1`,
      [userId],
    );
    const row = r.rows[0];
    if (!row) {
      return {
        mandatorySecurityAndBilling: true,
        domainRegistrationOn: true,
        dnsAndSslAlertsOn: true,
        productUpdatesOn: false,
        loginAlertsOn: true,
        updatedAt: new Date(0).toISOString(),
      };
    }
    return {
      mandatorySecurityAndBilling: true,
      domainRegistrationOn: Boolean(row.domain_registration_on),
      dnsAndSslAlertsOn: Boolean(row.dns_and_ssl_alerts_on),
      productUpdatesOn: Boolean(row.product_updates_on),
      loginAlertsOn: row.login_alerts_on !== false,
      updatedAt: new Date(row.updated_at as string).toISOString(),
    };
  }

  async upsertEmailPreferences(
    userId: string,
    input: UpdateEmailPreferencesInput,
  ): Promise<EmailPreferencesDto> {
    const r = await this.pool.query(
      `INSERT INTO email_preferences (user_id, domain_registration_on, dns_and_ssl_alerts_on, product_updates_on, login_alerts_on, updated_at)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (user_id) DO UPDATE SET
         domain_registration_on = EXCLUDED.domain_registration_on,
         dns_and_ssl_alerts_on = EXCLUDED.dns_and_ssl_alerts_on,
         product_updates_on = EXCLUDED.product_updates_on,
         login_alerts_on = EXCLUDED.login_alerts_on,
         updated_at = now()
       RETURNING domain_registration_on, dns_and_ssl_alerts_on, product_updates_on, login_alerts_on, updated_at`,
      [
        userId,
        input.domainRegistrationOn,
        input.dnsAndSslAlertsOn,
        input.productUpdatesOn,
        input.loginAlertsOn ?? true,
      ],
    );
    const row = r.rows[0]!;
    return {
      mandatorySecurityAndBilling: true,
      domainRegistrationOn: Boolean(row.domain_registration_on),
      dnsAndSslAlertsOn: Boolean(row.dns_and_ssl_alerts_on),
      productUpdatesOn: Boolean(row.product_updates_on),
      loginAlertsOn: row.login_alerts_on !== false,
      updatedAt: new Date(row.updated_at as string).toISOString(),
    };
  }

  async recordEmailDelivery(input: {
    userId?: string | null;
    recipient: string;
    eventKey: string;
    subject: string;
    status: 'SENT' | 'SKIPPED_OPT_OUT' | 'DEV_NOOP' | 'FAILED';
    providerId?: string | null;
    errorMessage?: string | null;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO email_delivery_logs (user_id, recipient, event_key, subject, status, provider_id, error_message)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        input.userId ?? null,
        input.recipient,
        input.eventKey,
        input.subject,
        input.status,
        input.providerId ?? null,
        input.errorMessage ?? null,
      ],
    );
  }

  async listEmailDeliveries(userId: string, limit = 50): Promise<EmailDeliveryHistoryItemDto[]> {
    const r = await this.pool.query(
      `SELECT delivery_id, recipient, event_key, subject, status, created_at
       FROM email_delivery_logs
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [userId, limit],
    );
    return r.rows.map((row: Record<string, unknown>) => ({
      deliveryId: String(row.delivery_id),
      recipient: String(row.recipient),
      eventKey: String(row.event_key),
      subject: String(row.subject),
      status: row.status as EmailDeliveryHistoryItemDto['status'],
      createdAt: new Date(row.created_at as string).toISOString(),
    }));
  }

  async deleteEmailDelivery(userId: string, deliveryId: string): Promise<boolean> {
    const r = await this.pool.query(
      `DELETE FROM email_delivery_logs
       WHERE delivery_id = $1 AND user_id = $2`,
      [deliveryId, userId],
    );
    return (r.rowCount ?? 0) > 0;
  }

  async clearEmailDeliveries(userId: string): Promise<number> {
    const r = await this.pool.query(
      `DELETE FROM email_delivery_logs
       WHERE user_id = $1`,
      [userId],
    );
    return r.rowCount ?? 0;
  }

  async enqueueEmailOutbox(input: {
    userId?: string | null;
    recipient: string;
    eventKey: string;
    subject: string;
    html: string;
    text: string;
    lastError?: string | null;
    nextAttemptAt?: string;
    maxAttempts?: number;
  }): Promise<EmailOutboxItem> {
    const r = await this.pool.query(
      `INSERT INTO email_outbox (user_id, recipient, event_key, subject, html, text, attempts, max_attempts, next_attempt_at, last_error)
       VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $8, $9)
       RETURNING outbox_id, user_id, recipient, event_key, subject, html, text, status, attempts, max_attempts, next_attempt_at, last_error`,
      [
        input.userId ?? null,
        input.recipient,
        input.eventKey,
        input.subject,
        input.html,
        input.text,
        input.maxAttempts ?? 5,
        input.nextAttemptAt ?? new Date().toISOString(),
        input.lastError ?? null,
      ],
    );
    const row = r.rows[0] as Record<string, unknown>;
    return {
      outboxId: String(row.outbox_id),
      userId: row.user_id ? String(row.user_id) : null,
      recipient: String(row.recipient),
      eventKey: String(row.event_key),
      subject: String(row.subject),
      html: String(row.html),
      text: String(row.text),
      status: row.status as EmailOutboxItem['status'],
      attempts: Number(row.attempts),
      maxAttempts: Number(row.max_attempts),
      nextAttemptAt: new Date(row.next_attempt_at as string).toISOString(),
      lastError: row.last_error ? String(row.last_error) : null,
    };
  }

  async listDueEmailOutbox(nowIso: string, limit = 25): Promise<EmailOutboxItem[]> {
    const r = await this.pool.query(
      `SELECT outbox_id, user_id, recipient, event_key, subject, html, text, status, attempts, max_attempts, next_attempt_at, last_error
       FROM email_outbox
       WHERE status = 'PENDING' AND next_attempt_at <= $1
       ORDER BY next_attempt_at ASC
       LIMIT $2`,
      [nowIso, limit],
    );
    return r.rows.map((row: Record<string, unknown>) => ({
      outboxId: String(row.outbox_id),
      userId: row.user_id ? String(row.user_id) : null,
      recipient: String(row.recipient),
      eventKey: String(row.event_key),
      subject: String(row.subject),
      html: String(row.html),
      text: String(row.text),
      status: row.status as EmailOutboxItem['status'],
      attempts: Number(row.attempts),
      maxAttempts: Number(row.max_attempts),
      nextAttemptAt: new Date(row.next_attempt_at as string).toISOString(),
      lastError: row.last_error ? String(row.last_error) : null,
    }));
  }

  async markEmailOutboxSent(outboxId: string): Promise<void> {
    await this.pool.query(
      `UPDATE email_outbox SET status = 'SENT', updated_at = now() WHERE outbox_id = $1`,
      [outboxId],
    );
  }

  async rescheduleEmailOutbox(input: {
    outboxId: string;
    attempts: number;
    nextAttemptAt: string;
    lastError: string;
    deadLetter: boolean;
  }): Promise<void> {
    await this.pool.query(
      `UPDATE email_outbox
       SET attempts = $2,
           next_attempt_at = $3,
           last_error = $4,
           status = CASE WHEN $5 THEN 'DEAD_LETTER' ELSE 'PENDING' END,
           updated_at = now()
       WHERE outbox_id = $1`,
      [input.outboxId, input.attempts, input.nextAttemptAt, input.lastError, input.deadLetter],
    );
  }

  async findOwnerEmailByTenant(
    tenantId: string,
  ): Promise<{ userId: string; email: string; displayName: string } | null> {
    const r = await this.pool.query(
      `SELECT user_id, email, display_name
       FROM users
       WHERE tenant_id = $1
       ORDER BY created_at ASC
       LIMIT 1`,
      [tenantId],
    );
    const row = r.rows[0];
    if (!row) return null;
    return {
      userId: String(row.user_id),
      email: String(row.email),
      displayName: String(row.display_name),
    };
  }

  async createSupportTicket(
    tenantId: string,
    userId: string,
    input: CreateSupportTicketInput,
  ): Promise<SupportTicketDto> {
    const initialTimeline = JSON.stringify([
      { status: 'OPEN', label: 'Ticket raised', timestamp: new Date().toISOString() },
    ]);
    const client = await this.pool.connect();
    let row: Record<string, unknown>;
    try {
      await client.query('BEGIN');
      // References are "#<customer id>-<n>"; tickets and abuse reports share one count per customer.
      const cu = await client.query('SELECT customer_id FROM users WHERE user_id = $1', [userId]);
      const customerId = String(cu.rows[0]?.customer_id ?? tenantId);
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [customerId]);
      const seqRes = await client.query(
        `SELECT COALESCE(MAX(n), 0) + 1 AS next_seq FROM (
           SELECT (substring(reference from '-([0-9]+)$'))::int AS n FROM support_tickets
            WHERE starts_with(reference, '#' || $1 || '-') AND substring(reference from length($1) + 3) ~ '^[0-9]+$'
           UNION ALL
           SELECT (substring(reference from '-([0-9]+)$'))::int FROM abuse_reports
            WHERE starts_with(reference, '#' || $1 || '-') AND substring(reference from length($1) + 3) ~ '^[0-9]+$'
         ) s`,
        [customerId],
      );
      const nextSeq = Number(seqRes.rows[0]?.next_seq ?? 1);
      const reference = `#${customerId}-${nextSeq}`;
      const r = await client.query(
        `INSERT INTO support_tickets (tenant_id, user_id, reference, category, domain_name, subject, message, timeline)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
         RETURNING ticket_id, reference, category, domain_name, subject, message, status, admin_note, timeline, created_at`,
        [
          tenantId,
          userId,
          reference,
          input.category,
          input.domainName?.trim() || null,
          input.subject.trim(),
          input.message.trim(),
          initialTimeline,
        ],
      );
      await client.query('COMMIT');
      row = r.rows[0] as Record<string, unknown>;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
    return {
      ticketId: String(row.ticket_id),
      reference: String(row.reference),
      category: String(row.category),
      domainName: row.domain_name ? String(row.domain_name) : null,
      subject: String(row.subject),
      message: String(row.message),
      status: (row.status as SupportTicketDto['status']) ?? 'OPEN',
      adminNote: row.admin_note ? String(row.admin_note) : null,
      timeline: Array.isArray(row.timeline) ? (row.timeline as SupportTicketDto['timeline']) : [],
      createdAt: new Date(row.created_at as string).toISOString(),
    };
  }

  async listSupportTickets(userId: string): Promise<SupportTicketDto[]> {
    const r = await this.pool.query(
      `SELECT ticket_id, reference, category, domain_name, subject, message, status, admin_note, timeline, created_at
       FROM support_tickets
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [userId],
    );
    return r.rows.map((row: Record<string, unknown>) => ({
      ticketId: String(row.ticket_id),
      reference: String(row.reference),
      category: String(row.category),
      domainName: row.domain_name ? String(row.domain_name) : null,
      subject: String(row.subject),
      message: String(row.message),
      status: (row.status as SupportTicketDto['status']) ?? 'OPEN',
      adminNote: row.admin_note ? String(row.admin_note) : null,
      timeline: Array.isArray(row.timeline) ? (row.timeline as SupportTicketDto['timeline']) : [],
      createdAt: new Date(row.created_at as string).toISOString(),
    }));
  }

  async createAbuseReport(
    input: Omit<CreateAbuseReportInput, 'website'> & {
      domainManaged: boolean;
      reporterIp: string | null;
      customerId?: string | null;
    },
  ): Promise<AbuseReportDto> {
    const initialTimeline = JSON.stringify([
      { status: 'OPEN', label: 'Report raised', timestamp: new Date().toISOString() },
    ]);
    const tenant = input.customerId || 'ABU';
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [tenant]);
      const seqRes = await client.query(
        `SELECT COALESCE(MAX(n), 0) + 1 AS next_seq FROM (
           SELECT (substring(reference from '-([0-9]+)$'))::int AS n FROM support_tickets
            WHERE starts_with(reference, '#' || $1 || '-') AND substring(reference from length($1) + 3) ~ '^[0-9]+$'
           UNION ALL
           SELECT (substring(reference from '-([0-9]+)$'))::int FROM abuse_reports
            WHERE starts_with(reference, '#' || $1 || '-') AND substring(reference from length($1) + 3) ~ '^[0-9]+$'
         ) s`,
        [tenant],
      );
      const reference = `#${tenant}-${Number(seqRes.rows[0]?.next_seq ?? 1)}`;
      const r = await client.query(
        `INSERT INTO abuse_reports (reference, category, domain_name, evidence_urls, description, reporter_name,
           reporter_email, reporter_type, reporter_ip, domain_managed, timeline)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb) RETURNING *`,
        [
          reference,
          input.category,
          input.domainName,
          input.evidenceUrls ?? [],
          input.description,
          input.reporterName?.trim() || null,
          input.reporterEmail,
          input.reporterType ?? 'public',
          input.reporterIp,
          input.domainManaged,
          initialTimeline,
        ],
      );
      await client.query('COMMIT');
      return mapAbuseReport(r.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async listAbuseReports(limit = 100): Promise<AbuseReportDto[]> {
    const r = await this.pool.query(
      `SELECT * FROM abuse_reports
       ORDER BY (status IN ('OPEN','IN_PROGRESS')) DESC, (reporter_type = 'law_enforcement') DESC, created_at DESC
       LIMIT $1`,
      [limit],
    );
    return r.rows.map(mapAbuseReport);
  }

  async listAbuseReportsByReporterEmail(email: string, limit = 100): Promise<AbuseReportDto[]> {
    const r = await this.pool.query(
      `SELECT * FROM abuse_reports
       WHERE LOWER(reporter_email) = LOWER($1)
       ORDER BY created_at DESC
       LIMIT $2`,
      [email.trim(), limit],
    );
    return r.rows.map(mapAbuseReport);
  }

  async updateAbuseReport(reportId: string, status: AbuseReportStatus, adminNote?: string | null): Promise<AbuseReportDto | null> {
    const label =
      status === 'IN_PROGRESS'
        ? 'Review started'
        : status === 'ACTIONED'
          ? 'Actioned'
          : status === 'REJECTED'
            ? 'Rejected'
            : 'Reopened';
    const eventJson = JSON.stringify([
      {
        status,
        label,
        note: adminNote?.trim() || null,
        timestamp: new Date().toISOString(),
      },
    ]);
    const r = await this.pool.query(
      `UPDATE abuse_reports
       SET status = $2,
           admin_note = CASE WHEN $3::boolean THEN $4 ELSE admin_note END,
           timeline = COALESCE(timeline, '[]'::jsonb) || $5::jsonb,
           updated_at = now()
       WHERE report_id = $1 RETURNING *`,
      [reportId, status, adminNote !== undefined, adminNote ?? null, eventJson],
    );
    return r.rows[0] ? mapAbuseReport(r.rows[0]) : null;
  }

  async listAllSupportTickets(limit = 100): Promise<SupportTicketDto[]> {
    const r = await this.pool.query(
      `SELECT ticket_id, reference, category, domain_name, subject, message, status, admin_note, timeline, created_at
       FROM support_tickets
       ORDER BY created_at DESC
       LIMIT $1`,
      [limit],
    );
    return r.rows.map((row: Record<string, unknown>) => ({
      ticketId: String(row.ticket_id),
      reference: String(row.reference),
      category: String(row.category),
      domainName: row.domain_name ? String(row.domain_name) : null,
      subject: String(row.subject),
      message: String(row.message),
      status: (row.status as SupportTicketDto['status']) ?? 'OPEN',
      adminNote: row.admin_note ? String(row.admin_note) : null,
      timeline: Array.isArray(row.timeline) ? (row.timeline as SupportTicketDto['timeline']) : [],
      createdAt: new Date(row.created_at as string).toISOString(),
    }));
  }

  async addSupportTicketReply(
    ticketId: string,
    message: string,
  ): Promise<(SupportTicketDto & { tenantId: string; userId: string }) | null> {
    const clean = message.trim();
    const eventJson = JSON.stringify([
      { status: 'REPLY', label: 'Reply from support', note: clean, timestamp: new Date().toISOString() },
    ]);
    const r = await this.pool.query(
      `UPDATE support_tickets
       SET status = CASE WHEN status = 'OPEN' THEN 'IN_PROGRESS' ELSE status END,
           admin_note = $2,
           timeline = COALESCE(timeline, '[]'::jsonb) || $3::jsonb
       WHERE ticket_id = $1
       RETURNING ticket_id, tenant_id, user_id, reference, category, domain_name, subject, message, status, admin_note, timeline, created_at`,
      [ticketId, clean, eventJson],
    );
    const row = r.rows[0] as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      ticketId: String(row.ticket_id),
      tenantId: String(row.tenant_id),
      userId: String(row.user_id),
      reference: String(row.reference),
      category: String(row.category),
      domainName: row.domain_name ? String(row.domain_name) : null,
      subject: String(row.subject),
      message: String(row.message),
      status: (row.status as SupportTicketDto['status']) ?? 'OPEN',
      adminNote: row.admin_note ? String(row.admin_note) : null,
      timeline: Array.isArray(row.timeline) ? (row.timeline as SupportTicketDto['timeline']) : [],
      createdAt: new Date(row.created_at as string).toISOString(),
    };
  }

  async updateSupportTicketStatus(
    ticketId: string,
    status: SupportTicketDto['status'],
    note?: string,
  ): Promise<(SupportTicketDto & { tenantId: string; userId: string }) | null> {
    const cleanNote = note?.trim() || null;
    const label =
      status === 'IN_PROGRESS' ? 'Review started' : status === 'RESOLVED' ? 'Resolved' : 'Reopened';
    const eventJson = JSON.stringify([
      {
        status,
        label,
        note: cleanNote,
        timestamp: new Date().toISOString(),
      },
    ]);
    const r = await this.pool.query(
      `UPDATE support_tickets
       SET status = $2,
           admin_note = COALESCE($3, admin_note),
           timeline = COALESCE(timeline, '[]'::jsonb) || $4::jsonb
       WHERE ticket_id = $1
       RETURNING ticket_id, tenant_id, user_id, reference, category, domain_name, subject, message, status, admin_note, timeline, created_at`,
      [ticketId, status, cleanNote, eventJson],
    );
    const row = r.rows[0] as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      ticketId: String(row.ticket_id),
      tenantId: String(row.tenant_id),
      userId: String(row.user_id),
      reference: String(row.reference),
      category: String(row.category),
      domainName: row.domain_name ? String(row.domain_name) : null,
      subject: String(row.subject),
      message: String(row.message),
      status: (row.status as SupportTicketDto['status']) ?? 'OPEN',
      adminNote: row.admin_note ? String(row.admin_note) : null,
      timeline: Array.isArray(row.timeline) ? (row.timeline as SupportTicketDto['timeline']) : [],
      createdAt: new Date(row.created_at as string).toISOString(),
    };
  }

  async listCoupons(): Promise<CouponDto[]> {
    const r = await this.pool.query(
      `SELECT coupon_id, code, discount_type, discount_value, currency, min_order_minor, max_discount_minor,
              max_redemptions, redemption_count, expires_at, active, created_at, updated_at
       FROM coupons
       ORDER BY created_at DESC`,
    );
    return r.rows.map((row: Record<string, unknown>) => mapCoupon(row));
  }

  async getCouponByCode(code: string): Promise<CouponDto | null> {
    const r = await this.pool.query(
      `SELECT coupon_id, code, discount_type, discount_value, currency, min_order_minor, max_discount_minor,
              max_redemptions, redemption_count, expires_at, active, created_at, updated_at
       FROM coupons
       WHERE upper(code) = $1
       LIMIT 1`,
      [code.trim().toUpperCase()],
    );
    return r.rows[0] ? mapCoupon(r.rows[0] as Record<string, unknown>) : null;
  }

  async createCoupon(input: CreateCouponInput & { createdByUserId?: string | null }): Promise<CouponDto> {
    const normalized = input.code.trim().toUpperCase();
    const r = await this.pool.query(
      `INSERT INTO coupons (code, discount_type, discount_value, currency, min_order_minor, max_discount_minor, max_redemptions, expires_at, active, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING coupon_id, code, discount_type, discount_value, currency, min_order_minor, max_discount_minor,
                 max_redemptions, redemption_count, expires_at, active, created_at, updated_at`,
      [
        normalized,
        input.discountType,
        input.discountValue,
        input.discountType === 'FIXED' ? (input.currency ?? 'USD').toUpperCase() : null,
        input.minOrderMinor ?? 0,
        input.discountType === 'PERCENT' ? (input.maxDiscountMinor ?? null) : null,
        input.maxRedemptions ?? null,
        input.expiresAt ?? null,
        input.active ?? true,
        input.createdByUserId ?? null,
      ],
    );
    return mapCoupon(r.rows[0] as Record<string, unknown>);
  }

  async updateCoupon(couponId: string, patch: UpdateCouponInput): Promise<CouponDto | null> {
    const fields: string[] = [];
    const values: unknown[] = [couponId];
    if (patch.active !== undefined) {
      values.push(patch.active);
      fields.push(`active = $${values.length}`);
    }
    if (patch.maxDiscountMinor !== undefined) {
      values.push(patch.maxDiscountMinor);
      fields.push(`max_discount_minor = $${values.length}`);
    }
    if (patch.maxRedemptions !== undefined) {
      values.push(patch.maxRedemptions);
      fields.push(`max_redemptions = $${values.length}`);
    }
    if (patch.expiresAt !== undefined) {
      values.push(patch.expiresAt);
      fields.push(`expires_at = $${values.length}`);
    }
    if (fields.length === 0) {
      const existing = await this.pool.query(
        `SELECT coupon_id, code, discount_type, discount_value, currency, min_order_minor, max_discount_minor,
                max_redemptions, redemption_count, expires_at, active, created_at, updated_at
         FROM coupons WHERE coupon_id = $1`,
        [couponId],
      );
      return existing.rows[0] ? mapCoupon(existing.rows[0] as Record<string, unknown>) : null;
    }
    fields.push('updated_at = now()');
    const r = await this.pool.query(
      `UPDATE coupons SET ${fields.join(', ')}
       WHERE coupon_id = $1
       RETURNING coupon_id, code, discount_type, discount_value, currency, min_order_minor, max_discount_minor,
                 max_redemptions, redemption_count, expires_at, active, created_at, updated_at`,
      values,
    );
    return r.rows[0] ? mapCoupon(r.rows[0] as Record<string, unknown>) : null;
  }

  async incrementCouponRedemption(code: string): Promise<boolean> {
    const r = await this.pool.query(
      `UPDATE coupons
       SET redemption_count = redemption_count + 1, updated_at = now()
       WHERE upper(code) = $1
         AND active = true
         AND (max_redemptions IS NULL OR redemption_count < max_redemptions)`,
      [code.trim().toUpperCase()],
    );
    return (r.rowCount ?? 0) > 0;
  }

  async decrementCouponRedemption(code: string): Promise<void> {
    await this.pool.query(
      `UPDATE coupons
       SET redemption_count = GREATEST(redemption_count - 1, 0), updated_at = now()
       WHERE upper(code) = $1`,
      [code.trim().toUpperCase()],
    );
  }

  async getSiteTicker(): Promise<SiteTickerDto> {
    const r = await this.pool.query(
      `SELECT enabled, message, messages, expires_at, updated_at FROM site_ticker WHERE id = 1`,
    );
    const row = r.rows[0] as Record<string, unknown> | undefined;
    if (!row) {
      return { enabled: false, message: '', messages: [], expiresAt: null, updatedAt: new Date().toISOString() };
    }
    const rawMsgs = Array.isArray(row.messages)
      ? (row.messages as unknown[]).map((m) => String(m).trim()).filter(Boolean)
      : [];
    const fallbackMsg = String(row.message ?? '').trim();
    const messages = rawMsgs.length > 0 ? rawMsgs : fallbackMsg ? [fallbackMsg] : [];
    return {
      enabled: Boolean(row.enabled),
      message: messages[0] ?? '',
      messages,
      expiresAt: row.expires_at ? new Date(row.expires_at as string).toISOString() : null,
      updatedAt: new Date(row.updated_at as string).toISOString(),
    };
  }

  async upsertSiteTicker(input: UpdateSiteTickerInput): Promise<SiteTickerDto> {
    const messages = (input.messages ?? (input.message ? [input.message] : []))
      .map((m) => m.trim())
      .filter(Boolean);
    const firstMessage = messages[0] ?? '';
    const r = await this.pool.query(
      `INSERT INTO site_ticker (id, enabled, message, messages, expires_at, updated_at)
       VALUES (1, $1, $2, $3::jsonb, $4, now())
       ON CONFLICT (id) DO UPDATE SET
         enabled = EXCLUDED.enabled,
         message = EXCLUDED.message,
         messages = EXCLUDED.messages,
         expires_at = EXCLUDED.expires_at,
         updated_at = now()
       RETURNING enabled, message, messages, expires_at, updated_at`,
      [input.enabled, firstMessage, JSON.stringify(messages), input.expiresAt ?? null],
    );
    const row = r.rows[0] as Record<string, unknown>;
    const savedMsgs = Array.isArray(row.messages)
      ? (row.messages as unknown[]).map((m) => String(m).trim()).filter(Boolean)
      : [];
    return {
      enabled: Boolean(row.enabled),
      message: savedMsgs[0] ?? String(row.message ?? ''),
      messages: savedMsgs,
      expiresAt: row.expires_at ? new Date(row.expires_at as string).toISOString() : null,
      updatedAt: new Date(row.updated_at as string).toISOString(),
    };
  }

  async getAdminReports(days = 30): Promise<AdminReportsDto> {
    const windowDays = Math.max(1, Math.min(365, Math.round(days)));

    const [summaryRes, timeRes, domainsRes, renewalOrdersRes, tldOrdersRes, tldDomainsRes] =
      await Promise.all([
        this.pool.query(
          `SELECT
             COALESCE(SUM(total_minor) FILTER (WHERE payment_state = 'CAPTURED'), 0)::bigint AS rev,
             COALESCE(SUM(COALESCE(wholesale_total_minor, 0)) FILTER (WHERE payment_state = 'CAPTURED'), 0)::bigint AS wh,
             COUNT(*) FILTER (WHERE payment_state = 'CAPTURED')::int AS cap_cnt,
             COUNT(*) FILTER (WHERE payment_state = 'REFUNDED')::int AS ref_cnt
           FROM orders`,
        ),
        this.pool.query(
          `SELECT
             to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
             COALESCE(SUM(total_minor), 0)::bigint AS rev,
             COALESCE(SUM(COALESCE(wholesale_total_minor, 0)), 0)::bigint AS wh,
             COUNT(*)::int AS cnt
           FROM orders
           WHERE payment_state = 'CAPTURED'
             AND created_at >= now() - ($1::int || ' days')::interval
           GROUP BY 1
           ORDER BY 1 ASC`,
          [windowDays],
        ),
        this.pool.query(
          `SELECT
             COUNT(*) FILTER (WHERE lifecycle_state = 'ACTIVE')::int AS active_cnt,
             COUNT(*) FILTER (WHERE lifecycle_state = 'EXPIRED')::int AS expired_cnt,
             COUNT(*) FILTER (WHERE lifecycle_state = 'ACTIVE' AND auto_renew = true)::int AS autorenew_cnt
           FROM domains`,
        ),
        this.pool.query(
          `SELECT
             COUNT(*)::int AS cnt,
             COALESCE(SUM(o.total_minor), 0)::bigint AS rev
           FROM orders o
           JOIN quotes q ON q.quote_id = o.quote_id
           WHERE o.payment_state = 'CAPTURED' AND q.operation = 'RENEW'`,
        ),
        this.pool.query(
          `SELECT
             '.' || split_part(lower(domain_alabel), '.', 2) AS tld,
             COUNT(*)::int AS cnt,
             COALESCE(SUM(total_minor), 0)::bigint AS rev,
             COALESCE(SUM(total_minor - COALESCE(wholesale_total_minor, 0)), 0)::bigint AS margin
           FROM orders
           WHERE payment_state = 'CAPTURED' AND position('.' in domain_alabel) > 0
           GROUP BY 1`,
        ),
        this.pool.query(
          `SELECT
             '.' || split_part(lower(name_alabel), '.', 2) AS tld,
             COUNT(*)::int AS cnt
           FROM domains
           WHERE lifecycle_state = 'ACTIVE' AND position('.' in name_alabel) > 0
           GROUP BY 1`,
        ),
      ]);

    const s = summaryRes.rows[0] ?? {};
    const totalRevenueMinor = Number(s.rev ?? 0);
    const totalWholesaleMinor = Number(s.wh ?? 0);

    const d = domainsRes.rows[0] ?? {};
    const activeDomains = Number(d.active_cnt ?? 0);
    const expiredDomains = Number(d.expired_cnt ?? 0);
    const autoRenewEnabledCount = Number(d.autorenew_cnt ?? 0);
    const autoRenewRatePct =
      activeDomains > 0 ? Math.round((autoRenewEnabledCount / activeDomains) * 1000) / 10 : 0;
    const retainedDenom = activeDomains + expiredDomains;
    const retainedRatePct =
      retainedDenom > 0 ? Math.round((activeDomains / retainedDenom) * 1000) / 10 : 100;

    const rOrd = renewalOrdersRes.rows[0] ?? {};
    const tldMap = new Map<
      string,
      { tld: string; domainCount: number; ordersCount: number; revenueMinor: number; marginMinor: number }
    >();
    const ensureTld = (tld: string) => {
      let row = tldMap.get(tld);
      if (!row) {
        row = { tld, domainCount: 0, ordersCount: 0, revenueMinor: 0, marginMinor: 0 };
        tldMap.set(tld, row);
      }
      return row;
    };
    for (const row of tldOrdersRes.rows) {
      const t = ensureTld(String(row.tld));
      t.ordersCount = Number(row.cnt ?? 0);
      t.revenueMinor = Number(row.rev ?? 0);
      t.marginMinor = Number(row.margin ?? 0);
    }
    for (const row of tldDomainsRes.rows) {
      ensureTld(String(row.tld)).domainCount = Number(row.cnt ?? 0);
    }

    return {
      days: windowDays,
      currency: 'USD',
      summary: {
        totalRevenueMinor,
        totalWholesaleMinor,
        totalMarginMinor: totalRevenueMinor - totalWholesaleMinor,
        capturedOrdersCount: Number(s.cap_cnt ?? 0),
        refundedOrdersCount: Number(s.ref_cnt ?? 0),
      },
      renewalStats: {
        activeDomains,
        expiredDomains,
        autoRenewEnabledCount,
        autoRenewRatePct,
        retainedRatePct,
        renewalOrdersCount: Number(rOrd.cnt ?? 0),
        renewalRevenueMinor: Number(rOrd.rev ?? 0),
      },
      revenueOverTime: timeRes.rows.map((row: Record<string, unknown>) => {
        const rev = Number(row.rev ?? 0);
        const wh = Number(row.wh ?? 0);
        return {
          date: String(row.day),
          revenueMinor: rev,
          wholesaleMinor: wh,
          marginMinor: rev - wh,
          ordersCount: Number(row.cnt ?? 0),
        };
      }),
      topTlds: [...tldMap.values()]
        .sort((a, b) => b.revenueMinor - a.revenueMinor || b.domainCount - a.domainCount)
        .slice(0, 10),
    };
  }

  async listChatbotMessages(userId: string, limit = 30): Promise<ChatbotHistoryMessage[]> {
    const res = await this.pool.query(
      `SELECT message_id, role, text, action_json, feedback, created_at
       FROM (
         SELECT message_id, role, text, action_json, feedback, created_at
         FROM chatbot_messages
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT $2
       ) sub
       ORDER BY created_at ASC`,
      [userId, Math.max(1, Math.min(60, limit))],
    );
    return res.rows.map((row: Record<string, unknown>) => ({
      id: String(row.message_id),
      role: row.role as 'user' | 'assistant',
      text: String(row.text),
      ...(row.action_json !== null && row.action_json !== undefined ? { action: row.action_json } : {}),
      ...(row.feedback === 'up' || row.feedback === 'down' ? { feedback: row.feedback } : {}),
      createdAt: new Date(row.created_at as string).toISOString(),
    }));
  }

  async appendChatbotMessages(
    userId: string,
    entries: Array<{
      id: string;
      role: 'user' | 'assistant';
      text: string;
      action?: unknown;
      feedback?: 'up' | 'down';
    }>,
  ): Promise<void> {
    const baseMs = Date.now();
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i]!;
      const createdAt = new Date(baseMs + i).toISOString();
      await this.pool.query(
        `INSERT INTO chatbot_messages (message_id, user_id, role, text, action_json, feedback, created_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
         ON CONFLICT (message_id) DO NOTHING`,
        [
          e.id,
          userId,
          e.role,
          e.text,
          e.action !== undefined ? JSON.stringify(e.action) : null,
          e.feedback ?? null,
          createdAt,
        ],
      );
    }
  }

  async updateChatbotFeedback(userId: string, messageId: string, feedback: 'up' | 'down' | null): Promise<void> {
    await this.pool.query(
      `UPDATE chatbot_messages SET feedback = $3 WHERE user_id = $1 AND message_id = $2`,
      [userId, messageId, feedback],
    );
  }

  async clearChatbotMessages(userId: string): Promise<void> {
    await this.pool.query(`DELETE FROM chatbot_messages WHERE user_id = $1`, [userId]);
  }
}

function mapCoupon(row: Record<string, unknown>): CouponDto {
  return {
    couponId: String(row.coupon_id),
    code: String(row.code),
    discountType: row.discount_type as CouponDto['discountType'],
    discountValue: Number(row.discount_value),
    currency: row.currency ? String(row.currency) : null,
    minOrderMinor: Number(row.min_order_minor ?? 0),
    maxDiscountMinor: row.max_discount_minor !== null && row.max_discount_minor !== undefined ? Number(row.max_discount_minor) : null,
    maxRedemptions: row.max_redemptions !== null && row.max_redemptions !== undefined ? Number(row.max_redemptions) : null,
    redemptionCount: Number(row.redemption_count ?? 0),
    expiresAt: row.expires_at ? new Date(row.expires_at as string).toISOString() : null,
    active: Boolean(row.active),
    createdAt: new Date(row.created_at as string).toISOString(),
    updatedAt: new Date(row.updated_at as string).toISOString(),
  };
}

function mapOp(row: Record<string, unknown>): Operation {
  return {
    operationId: String(row.operation_id),
    tenantId: String(row.tenant_id),
    idempotencyKey: String(row.idempotency_key),
    requestHash: String(row.request_hash),
    action: row.action as OperationAction,
    nameALabel: String(row.name_alabel),
    domainId: (row.domain_id as string | null) ?? null,
    accountId: String(row.account_id),
    state: row.state as OperationState,
    years: Number(row.years),
    priceMinor: Number(row.price_minor),
    currency: String(row.currency),
    autoRenew: Boolean(row.auto_renew),
    externalRef: (row.external_ref as string | null) ?? null,
    reason: (row.reason as string | null) ?? null,
    version: Number(row.version),
    createdAt: new Date(row.created_at as string).toISOString(),
    updatedAt: new Date(row.updated_at as string).toISOString(),
  };
}

function mapDomain(row: Record<string, unknown>): DomainRecord {
  return {
    domainId: String(row.domain_id),
    tenantId: String(row.tenant_id),
    nameALabel: String(row.name_alabel),
    nameULabel: String(row.name_ulabel),
    lifecycleState: String(row.lifecycle_state),
    expiresAt: row.expires_at ? new Date(row.expires_at as string).toISOString() : null,
    sponsorId: (row.sponsor_id as string | null) ?? null,
    accountId: (row.account_id as string | null) ?? null,
    epoch: row.epoch != null ? Number(row.epoch) : null,
    autoRenew: Boolean(row.auto_renew),
    registrarLock: Boolean(row.registrar_lock),
    transferLockUntil: row.transfer_lock_until ? new Date(row.transfer_lock_until as string).toISOString() : null,
    dnssecEnabled: Boolean(row.dnssec_enabled),
    privacyEnabled: Boolean(row.privacy_enabled),
    // [] = Zoiko default nameservers (the registrar's hostnames are never shown to customers).
    nameservers: Array.isArray(row.nameservers) ? presentNameservers(row.nameservers as string[]) : [],
    contacts: (row.contacts as DomainContactsDto | null) ?? {},
    dnssecDsRecords: Array.isArray(row.dnssec_ds_records) ? (row.dnssec_ds_records as DnssecDsRecordDto[]) : [],
    holdType: (row.hold_type as DomainHoldType | null) ?? null,
    holdReason: (row.hold_reason as string | null) ?? null,
    holdBy: (row.hold_by as string | null) ?? null,
    holdAt: row.hold_at ? new Date(row.hold_at as string).toISOString() : null,
    lastWdrpSentAt: row.last_wdrp_sent_at ? new Date(row.last_wdrp_sent_at as string).toISOString() : null,
  };
}

function mapDnsRecord(row: Record<string, unknown>): DnsRecordDto {
  return {
    recordId: String(row.record_id),
    domainId: String(row.domain_id),
    type: row.record_type as DnsRecordType,
    name: String(row.name),
    value: String(row.value),
    ttl: Number(row.ttl),
    priority: row.priority != null ? Number(row.priority) : null,
    createdAt: new Date(row.created_at as string).toISOString(),
    updatedAt: new Date(row.updated_at as string).toISOString(),
  };
}

function mapChildNs(row: Record<string, unknown>): ChildNameserverDto {
  return {
    childNsId: String(row.child_ns_id),
    domainId: String(row.domain_id),
    hostname: String(row.hostname),
    ipAddresses: Array.isArray(row.ip_addresses) ? (row.ip_addresses as string[]) : [],
    createdAt: new Date(row.created_at as string).toISOString(),
  };
}

function mapRedirect(row: Record<string, unknown>): DomainRedirectDto {
  return {
    redirectId: String(row.redirect_id),
    domainId: String(row.domain_id),
    sourceHost: String(row.source_host),
    targetUrl: String(row.target_url),
    redirectType: (Number(row.redirect_type) === 302 ? 302 : 301) as 301 | 302,
    forwardPath: Boolean(row.forward_path),
    createdAt: new Date(row.created_at as string).toISOString(),
  };
}

function mapDnsHistory(row: Record<string, unknown>): DnsHistoryEntryDto {
  return {
    historyId: String(row.history_id),
    domainId: String(row.domain_id),
    actorEmail: String(row.actor_email),
    changeType: String(row.change_type),
    summary: String(row.summary),
    snapshot: Array.isArray(row.snapshot) ? (row.snapshot as DnsRecordDto[]) : [],
    createdAt: new Date(row.created_at as string).toISOString(),
  };
}

function mapDomainActivityLog(row: Record<string, unknown>): DomainActivityLogDto {
  return {
    logId: String(row.log_id),
    domainId: String(row.domain_id),
    actorEmail: String(row.actor_email),
    category: row.category as DomainActivityCategory,
    action: String(row.action),
    summary: String(row.summary),
    detail: (row.detail as Record<string, unknown>) ?? {},
    createdAt: new Date(row.created_at as string).toISOString(),
  };
}

function mapUser(row: Record<string, unknown>): StoredUser {
  return {
    userId: String(row.user_id),
    tenantId: String(row.tenant_id),
    customerId: (row.customer_id as string | null) ?? undefined,
    email: String(row.email),
    username: (row.username as string | null) ?? undefined,
    passwordHash: String(row.password_hash),
    passwordUpdatedAt: row.password_updated_at
      ? new Date(row.password_updated_at as string).toISOString()
      : new Date(row.created_at as string).toISOString(),
    displayName: String(row.display_name),
    firstName: (row.first_name as string | null) ?? undefined,
    lastName: (row.last_name as string | null) ?? undefined,
    accountType: (row.account_type as 'personal' | 'business' | null) ?? undefined,
    companyName: (row.company_name as string | null) ?? undefined,
    taxId: (row.tax_id as string | null) ?? undefined,
    country: (row.country as string | null) ?? undefined,
    phone: (row.phone as string | null) ?? undefined,
    secondaryPhone: (row.secondary_phone as string | null) ?? undefined,
    defaultCurrency: (row.default_currency as string | null) ?? 'USD',
    addressLine1: (row.address_line1 as string | null) ?? undefined,
    city: (row.city as string | null) ?? undefined,
    stateRegion: (row.state_region as string | null) ?? undefined,
    postalCode: (row.postal_code as string | null) ?? undefined,
    emailVerified: Boolean(row.email_verified),
    onboardingCompleted: Boolean(row.onboarding_completed),
    twoFactorEnabled: Boolean(row.two_factor_enabled),
    // 'sms' is no longer offered; map any legacy row to email-based 2FA.
    twoFactorMethod:
      row.two_factor_method === 'sms'
        ? 'email'
        : ((row.two_factor_method as 'authenticator' | 'email' | null) ?? undefined),
    totpSecret: openSecret((row.totp_secret as string | null) ?? null),
    role: ((row.role as string | undefined) === 'admin' ? 'admin' : 'customer'),
    stripeCustomerId: (row.stripe_customer_id as string | null) ?? null,
    registrarContactHandle: (row.registrar_contact_handle as string | null) ?? null,
    adminRole: (row.admin_role as 'super_admin' | 'support' | 'finance' | null) ?? undefined,
    suspendedAt: row.suspended_at ? new Date(row.suspended_at as string).toISOString() : null,
    suspendedReason: (row.suspended_reason as string | null) ?? null,
    suspendedBy: (row.suspended_by as string | null) ?? null,
    taxExempt: Boolean(row.tax_exempt),
    taxExemptReason: (row.tax_exempt_reason as string | null) ?? null,
    taxExemptBy: (row.tax_exempt_by as string | null) ?? null,
    isFirstLogin: false,
    authProvider: 'zoiko-id-oidc',
    createdAt: new Date(row.created_at as string).toISOString(),
    updatedAt: new Date(row.updated_at as string).toISOString(),
  };
}

function mapQuote(row: Record<string, unknown>): QuoteDto {
  return {
    quoteId: String(row.quote_id),
    tenantId: String(row.tenant_id),
    domainName: String(row.domain_alabel),
    displayName: String(row.domain_ulabel),
    tld: String(row.tld),
    operation: row.operation as QuoteDto['operation'],
    years: Number(row.years),
    unitPriceMinor: Number(row.unit_price_minor),
    renewalMinor: Number(row.renewal_minor),
    totalMinor: Number(row.total_minor),
    addons: Array.isArray(row.addons) ? (row.addons as QuoteAddonLineDto[]) : [],
    addonsTotalMinor: Number(row.addons_total_minor ?? 0),
    wholesaleUnitMinor: row.wholesale_unit_minor !== null && row.wholesale_unit_minor !== undefined ? Number(row.wholesale_unit_minor) : null,
    commissionBps: row.commission_bps !== null && row.commission_bps !== undefined ? Number(row.commission_bps) : null,
    currency: String(row.currency),
    premium: Boolean(row.premium),
    sponsorId: String(row.sponsor_id),
    expiresAt: new Date(row.expires_at as string).toISOString(),
    consumedAt: row.consumed_at ? new Date(row.consumed_at as string).toISOString() : null,
    createdAt: new Date(row.created_at as string).toISOString(),
    intro: row.intro && typeof row.intro === 'object' ? (row.intro as QuoteIntroDto) : null,
    registryData: row.registry_data && typeof row.registry_data === 'object' ? (row.registry_data as RegistryData) : null,
  };
}

function mapAbuseReport(row: Record<string, unknown>): AbuseReportDto {
  return {
    reportId: String(row.report_id),
    reference: String(row.reference),
    category: row.category as AbuseReportDto['category'],
    domainName: String(row.domain_name),
    evidenceUrls: (row.evidence_urls as string[] | null) ?? [],
    description: String(row.description),
    reporterName: row.reporter_name ? String(row.reporter_name) : null,
    reporterEmail: String(row.reporter_email),
    reporterType: row.reporter_type as AbuseReportDto['reporterType'],
    domainManaged: Boolean(row.domain_managed),
    status: row.status as AbuseReportStatus,
    adminNote: row.admin_note ? String(row.admin_note) : null,
    timeline: Array.isArray(row.timeline) ? (row.timeline as AbuseReportDto['timeline']) : [],
    createdAt: new Date(row.created_at as string).toISOString(),
    updatedAt: new Date(row.updated_at as string).toISOString(),
  };
}

function mapInvoice(row: Record<string, unknown>): InvoiceDto {
  return {
    invoiceId: String(row.invoice_id),
    orderId: row.order_id ? String(row.order_id) : null,
    mailChargeId: row.mail_charge_id ? String(row.mail_charge_id) : null,
    kind: row.kind as InvoiceKind,
    number: String(row.number),
    issuedAt: new Date(row.issued_at as string).toISOString(),
    currency: String(row.currency).trim(),
    subtotalMinor: Number(row.subtotal_minor),
    taxMinor: Number(row.tax_minor),
    totalMinor: Number(row.total_minor),
    snapshot: row.snapshot as InvoiceSnapshot,
  };
}

function mapIntroOffer(row: Record<string, unknown>): IntroOfferDto {
  return {
    tld: String(row.tld),
    firstYearMinor: Number(row.first_year_minor),
    currency: String(row.currency).trim(),
    minYears: Number(row.min_years),
    newCustomersOnly: Boolean(row.new_customers_only),
    startsAt: row.starts_at ? new Date(row.starts_at as string).toISOString() : null,
    endsAt: row.ends_at ? new Date(row.ends_at as string).toISOString() : null,
    active: Boolean(row.active),
    updatedBy: row.updated_by ? String(row.updated_by) : null,
    updatedAt: new Date(row.updated_at as string).toISOString(),
  };
}

const ORDER_ADDON_COLUMNS = `order_addon_id, order_id, domain_id, domain_alabel, addon_key, display_name, category,
  status, retail_minor, currency, failure_reason, created_at, updated_at`;

function mapOrderAddon(row: Record<string, unknown>): OrderAddonDto {
  return {
    orderAddonId: String(row.order_addon_id),
    orderId: String(row.order_id),
    domainId: (row.domain_id as string | null) ?? null,
    domainName: String(row.domain_alabel),
    addonKey: row.addon_key as AddonKey,
    displayName: String(row.display_name),
    category: row.category as OrderAddonDto['category'],
    status: row.status as OrderAddonStatus,
    retailMinor: Number(row.retail_minor),
    currency: String(row.currency).trim(),
    failureReason: (row.failure_reason as string | null) ?? null,
    createdAt: new Date(row.created_at as string).toISOString(),
    updatedAt: new Date(row.updated_at as string).toISOString(),
  };
}

function mapAddonRule(row: Record<string, unknown>): AddonPricingRuleRecord {
  return {
    addonKey: row.addon_key as AddonKey,
    displayName: String(row.display_name),
    description: String(row.description ?? ''),
    category: row.category as AddonPricingRuleRecord['category'],
    wholesaleMinor: Number(row.wholesale_minor),
    commissionBps: Number(row.commission_bps),
    minMarginMinor: Number(row.min_margin_minor),
    roundingMode: row.rounding_mode as PricingRoundingMode,
    currency: String(row.currency).trim(),
    active: Boolean(row.active),
    updatedAt: new Date(row.updated_at as string).toISOString(),
  };
}

function mapOrder(row: Record<string, unknown>): OrderDto {
  return {
    orderId: String(row.order_id),
    tenantId: String(row.tenant_id),
    quoteId: String(row.quote_id),
    domainName: String(row.domain_alabel),
    years: Number(row.years),
    totalMinor: Number(row.total_minor),
    addonsTotalMinor: Number(row.addons_total_minor ?? 0),
    couponCode: (row.coupon_code as string | null) ?? null,
    discountMinor: Number(row.discount_minor ?? 0),
    taxMinor: Number(row.tax_minor ?? 0),
    tax: row.tax && typeof row.tax === 'object' ? (row.tax as OrderTaxDto) : null,
    wholesaleTotalMinor: row.wholesale_total_minor !== null && row.wholesale_total_minor !== undefined ? Number(row.wholesale_total_minor) : null,
    commissionBps: row.commission_bps !== null && row.commission_bps !== undefined ? Number(row.commission_bps) : null,
    currency: String(row.currency),
    autoRenew: Boolean(row.auto_renew),
    paymentState: row.payment_state as OrderPaymentState,
    fulfillmentState: row.fulfillment_state as OrderFulfillmentState,
    operationId: (row.operation_id as string | null) ?? null,
    domainId: (row.domain_id as string | null) ?? null,
    orderType: (row.order_type as OrderDto['orderType']) ?? undefined,
    stripePaymentIntentId: (row.stripe_payment_intent_id as string | null) ?? null,
    refundedMinor: Number(row.refunded_minor ?? 0),
    fraudHold: Boolean(row.fraud_hold),
    consentVersion: String(row.consent_version),
    acceptedAt: new Date(row.accepted_at as string).toISOString(),
    createdAt: new Date(row.created_at as string).toISOString(),
    updatedAt: new Date(row.updated_at as string).toISOString(),
  };
}

function mapNotification(row: Record<string, unknown>): NotificationDto {
  return {
    notificationId: String(row.notification_id),
    tenantId: String(row.tenant_id),
    category: row.category as NotificationDto['category'],
    title: String(row.title),
    detail: String(row.detail),
    targetRoute: String(row.target_route),
    actionRequired: Boolean(row.action_required),
    readAt: row.read_at ? new Date(row.read_at as string).toISOString() : null,
    createdAt: new Date(row.created_at as string).toISOString(),
  };
}

function mapPricingRule(row: Record<string, unknown>): TldPricingRuleDto {
  return {
    tld: String(row.tld),
    commissionBps: Number(row.commission_bps),
    minMarginMinor: Number(row.min_margin_minor),
    transferPriceMinor: row.transfer_price_minor == null ? null : Number(row.transfer_price_minor),
    roundingMode: (row.rounding_mode as PricingRoundingMode) ?? 'EXACT',
    active: Boolean(row.active),
    updatedAt: new Date(row.updated_at as string).toISOString(),
  };
}

function mapAuditLog(row: Record<string, unknown>): AdminAuditLogDto {
  return {
    auditId: String(row.audit_id),
    actorUserId: String(row.actor_user_id),
    actorEmail: String(row.actor_email),
    action: String(row.action),
    target: String(row.target),
    detail: (row.detail as Record<string, unknown>) ?? {},
    createdAt: new Date(row.created_at as string).toISOString(),
  };
}

function isUniqueViolation(err: unknown, constraint: string): boolean {
  const e = err as { code?: string; constraint?: string };
  return e?.code === '23505' && e.constraint === constraint;
}
