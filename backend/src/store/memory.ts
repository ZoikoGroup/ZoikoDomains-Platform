import { randomUUID } from 'node:crypto';
import type { InternalTransferRecord } from './types.js';
import type {
  StarterPageContent,
  AdminAuditLogDto,
  AdminReportRevenuePointDto,
  AdminReportsDto,
  AdminReportTopTldDto,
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
  OrderTaxDto,
  UpsertIntroOfferInput,
  UpdateCouponInput,
  UpdateEmailPreferencesInput,
  UpdateSiteTickerInput,
  AddonKey,
  OrderAddonDto,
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
import type { BulkJobDto, BulkJobItemDto } from '@zoiko/shared';
import { DEFAULT_ADDON_RULES, type AddonPricingRuleRecord } from '../domain/addons.js';

const OPEN_STATES: OperationState[] = [
  'ACCEPTED', 'QUEUED', 'SUBMITTING', 'PENDING_EXTERNAL', 'UNKNOWN_OUTCOME', 'REVIEW_REQUIRED',
];

/** In-memory Store with the same invariants as the Postgres schema. Used by tests. */
export class MemoryStore implements Store {
  readonly accounts = new Map<string, RegistrarAccountRecord>();
  readonly chatbotMessages = new Map<string, ChatbotHistoryMessage[]>();
  readonly operations = new Map<string, Operation>();
  readonly domains = new Map<string, DomainRecord>();
  readonly users = new Map<string, StoredUser>();
  readonly sessions = new Map<
    string,
    {
      sessionId: string;
      userId: string;
      tokenHash: string;
      deviceName: string | null;
      userAgent: string | null;
      ipAddress: string | null;
      location: string | null;
      createdAt: string;
      expiresAt: string;
      revokedAt: string | null;
    }
  >();
  readonly otpChallenges: StoredOtpChallenge[] = [];
  readonly twoFactorChallenges = new Map<string, StoredTwoFactorChallenge>();
  readonly oauthConnections = new Map<
    string,
    OAuthConnectionDto & { userId: string; providerUserId: string; revokedAt: string | null }
  >();
  readonly quotes = new Map<string, QuoteDto>();
  readonly orders = new Map<
    string,
    OrderDto & { idempotencyKey: string; stripePaymentMethodId?: string | null }
  >();
  readonly notifications = new Map<string, NotificationDto>();
  readonly supportTickets: Array<SupportTicketDto & { tenantId: string; userId: string }> = [];
  readonly emailOutbox: EmailOutboxItem[] = [];
  readonly coupons = new Map<string, CouponDto>();
  private siteTicker: SiteTickerDto = {
    enabled: false,
    message: '',
    messages: [],
    expiresAt: null,
    updatedAt: new Date().toISOString(),
  };
  readonly pricingRules = new Map<string, TldPricingRuleDto>();
  readonly auditLogs: AdminAuditLogDto[] = [];
  readonly emailPreferences = new Map<string, EmailPreferencesDto>();
  readonly emailDeliveryLogs: Array<{
    deliveryId: string;
    userId: string | null;
    recipient: string;
    eventKey: string;
    subject: string;
    status: 'SENT' | 'SKIPPED_OPT_OUT' | 'DEV_NOOP' | 'FAILED';
    providerId: string | null;
    errorMessage: string | null;
    createdAt: string;
  }> = [];
  readonly dnsRecords = new Map<string, DnsRecordDto & { tenantId: string }>();
  readonly childNameservers = new Map<string, ChildNameserverDto & { tenantId: string }>();
  readonly redirects = new Map<string, DomainRedirectDto & { tenantId: string }>();
  readonly dnsHistory: Array<DnsHistoryEntryDto & { tenantId: string }> = [];
  readonly domainActivityLogs: Array<DomainActivityLogDto & { tenantId: string }> = [];

  constructor() {
    const now = new Date().toISOString();
    this.pricingRules.set('*', {
      tld: '*',
      commissionBps: 3000,
      minMarginMinor: 0,
      transferPriceMinor: null,
      roundingMode: 'EXACT',
      active: true,
      updatedAt: now,
    });
  }
  readonly webhookEvents = new Set<string>();

  async ensureAccount(acc: RegistrarAccountRecord): Promise<void> {
    if (!this.accounts.has(acc.accountId)) this.accounts.set(acc.accountId, acc);
  }

  async findOperationByKey(tenantId: string, key: string): Promise<Operation | null> {
    for (const op of this.operations.values()) {
      if (op.tenantId === tenantId && op.idempotencyKey === key) return { ...op };
    }
    return null;
  }

  async createOperation(n: NewOperation): Promise<{ op: Operation; created: boolean }> {
    const existing = await this.findOperationByKey(n.tenantId, n.idempotencyKey);
    if (existing) return { op: existing, created: false };
    for (const op of this.operations.values()) {
      if (
        (n.action === 'register' || n.action === 'transfer') &&
        op.action === n.action &&
        op.nameALabel === n.nameALabel &&
        OPEN_STATES.includes(op.state)
      ) {
        throw new OpenOperationConflict(
          `Another ${n.action === 'transfer' ? 'transfer' : 'registration'} for this name is in progress`,
        );
      }
    }
    if (!this.accounts.has(n.accountId)) throw new Error(`Unknown account ${n.accountId}`);
    const now = new Date().toISOString();
    const op: Operation = {
      ...n,
      autoRenew: Boolean(n.autoRenew),
      operationId: randomUUID(),
      domainId: n.domainId ?? null,
      externalRef: null,
      reason: null,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    this.operations.set(op.operationId, op);
    return { op: { ...op }, created: true };
  }

  async getOperation(tenantId: string, operationId: string): Promise<Operation | null> {
    const op = this.operations.get(operationId);
    return op && op.tenantId === tenantId ? { ...op } : null;
  }

  async listOperations(tenantId: string): Promise<Operation[]> {
    return [...this.operations.values()]
      .filter((op) => op.tenantId === tenantId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((op) => ({ ...op }));
  }

  readonly expiryReminders = new Set<string>();
  readonly verificationReminders = new Set<string>();

  readonly parking = new Map<string, boolean>();

  async getParking(tenantId: string, domainId: string): Promise<boolean | null> {
    if (!(await this.getDomain(tenantId, domainId))) return null;
    return this.parking.has(domainId) ? this.parking.get(domainId)! : null;
  }

  async setParking(tenantId: string, domainId: string, enabled: boolean): Promise<void> {
    if (!(await this.getDomain(tenantId, domainId))) return;
    this.parking.set(domainId, enabled);
  }

  readonly starterPages = new Map<string, StarterPageRecord>();
  readonly starterShareLinks = new Map<string, { tenantId: string; projectId: string; expiresAt: Date }>();

  async getStarterPage(tenantId: string, projectId: string): Promise<StarterPageRecord | null> {
    const page = this.starterPages.get(projectId);
    return page && page.tenantId === tenantId ? structuredClone(page) : null;
  }

  async saveStarterDraft(
    tenantId: string,
    domainId: string,
    content: StarterPageContent,
    expectedVersion?: number,
  ): Promise<StarterPageRecord | null | 'CONFLICT'> {
    const now = new Date().toISOString();
    const existing = this.starterPages.get(domainId);
    if (existing && existing.tenantId !== tenantId) return null;
    // A new project: the key is a domain of the account (an older site) or a fresh id (a draft with no domain yet).
    const ownDomain = existing ? null : this.domains.get(domainId) ?? null;
    if (!existing && ownDomain && ownDomain.tenantId !== tenantId) return null;
    if (existing && expectedVersion !== undefined && existing.draftVersion !== expectedVersion) return 'CONFLICT';
    const next: StarterPageRecord = {
      projectId: domainId,
      domainId: existing ? existing.domainId : ownDomain ? ownDomain.domainId : null,
      tenantId,
      draft: structuredClone(content),
      published: existing?.published ?? null,
      publishedAt: existing?.publishedAt ?? null,
      suspendedAt: existing?.suspendedAt ?? null,
      suspendedBy: existing?.suspendedBy ?? null,
      suspendedReason: existing?.suspendedReason ?? null,
      previousPublished: existing?.previousPublished ?? null,
      previousPublishedAt: existing?.previousPublishedAt ?? null,
      rulesAcceptedAt: existing?.rulesAcceptedAt ?? null,
      rulesVersion: existing?.rulesVersion ?? null,
      draftVersion: (existing?.draftVersion ?? 0) + 1,
      draftUpdatedAt: now,
      updatedAt: now,
    };
    this.starterPages.set(domainId, next);
    return structuredClone(next);
  }

  async publishStarterPage(
    tenantId: string,
    domainId: string,
    opts: { rulesVersion?: string; keepPrevious?: boolean } = {},
  ): Promise<StarterPageRecord | null> {
    const page = await this.getStarterPage(tenantId, domainId);
    if (!page || !page.domainId) return null;
    const now = new Date().toISOString();
    const archive = Boolean(opts.keepPrevious && page.published);
    const next: StarterPageRecord = {
      ...page,
      previousPublished: archive ? page.published : page.previousPublished,
      previousPublishedAt: archive ? page.publishedAt : page.previousPublishedAt,
      published: structuredClone(page.draft),
      publishedAt: now,
      rulesAcceptedAt: opts.rulesVersion ? now : page.rulesAcceptedAt,
      rulesVersion: opts.rulesVersion ?? page.rulesVersion,
      updatedAt: now,
    };
    this.starterPages.set(domainId, next);
    return structuredClone(next);
  }

  async unpublishStarterPage(tenantId: string, domainId: string): Promise<StarterPageRecord | null> {
    const page = await this.getStarterPage(tenantId, domainId);
    if (!page) return null;
    const next: StarterPageRecord = {
      ...page,
      previousPublished: page.published ?? page.previousPublished,
      previousPublishedAt: page.published ? page.publishedAt : page.previousPublishedAt,
      published: null,
      publishedAt: null,
      updatedAt: new Date().toISOString(),
    };
    this.starterPages.set(domainId, next);
    return structuredClone(next);
  }

  async restorePreviousStarterPage(tenantId: string, domainId: string): Promise<StarterPageRecord | null> {
    const page = await this.getStarterPage(tenantId, domainId);
    if (!page?.previousPublished) return null;
    const next: StarterPageRecord = {
      ...page,
      published: page.previousPublished,
      publishedAt: page.previousPublishedAt,
      previousPublished: page.published,
      previousPublishedAt: page.publishedAt,
      updatedAt: new Date().toISOString(),
    };
    this.starterPages.set(domainId, next);
    return structuredClone(next);
  }

  async revertStarterDraft(tenantId: string, domainId: string): Promise<StarterPageRecord | null> {
    const page = await this.getStarterPage(tenantId, domainId);
    if (!page?.published) return null;
    const now = new Date().toISOString();
    const next = { ...page, draft: structuredClone(page.published), draftVersion: page.draftVersion + 1, draftUpdatedAt: now, updatedAt: now };
    this.starterPages.set(domainId, next);
    return structuredClone(next);
  }

  async listStarterPagesOnInactiveDomains(): Promise<StarterPageLifecycleRow[]> {
    const rows: StarterPageLifecycleRow[] = [];
    for (const p of this.starterPages.values()) {
      const d = p.domainId ? this.domains.get(p.domainId) : undefined;
      if (d && d.lifecycleState !== 'ACTIVE') {
        rows.push({ domainId: d.domainId, tenantId: d.tenantId, nameALabel: d.nameALabel, lifecycleState: d.lifecycleState, expiresAt: d.expiresAt ?? null });
      }
    }
    return rows;
  }

  readonly websiteAiUsage = new Map<string, { generations: number; costMicros: number; images?: number }>();

  async reserveWebsiteAiImages(tenantId: string, day: string, count: number, dailyLimit: number): Promise<{ ok: boolean; used: number }> {
    const key = `${tenantId}|${day}`;
    const row = this.websiteAiUsage.get(key) ?? { generations: 0, costMicros: 0 };
    const used = row.images ?? 0;
    if (dailyLimit <= 0 || count <= 0 || used + count > dailyLimit) return { ok: false, used };
    row.images = used + count;
    this.websiteAiUsage.set(key, row);
    return { ok: true, used: row.images };
  }

  async releaseWebsiteAiImages(tenantId: string, day: string, count: number): Promise<void> {
    const row = this.websiteAiUsage.get(`${tenantId}|${day}`);
    if (row) row.images = Math.max(0, (row.images ?? 0) - Math.max(0, count));
  }

  async getWebsiteAiImagesUsed(tenantId: string, day: string): Promise<number> {
    return this.websiteAiUsage.get(`${tenantId}|${day}`)?.images ?? 0;
  }

  async reserveWebsiteAiGeneration(tenantId: string, day: string, dailyLimit: number): Promise<{ ok: boolean; used: number }> {
    const key = `${tenantId}|${day}`;
    const row = this.websiteAiUsage.get(key) ?? { generations: 0, costMicros: 0 };
    if (dailyLimit <= 0 || row.generations >= dailyLimit) return { ok: false, used: row.generations };
    row.generations += 1;
    this.websiteAiUsage.set(key, row);
    return { ok: true, used: row.generations };
  }

  async releaseWebsiteAiGeneration(tenantId: string, day: string): Promise<void> {
    const row = this.websiteAiUsage.get(`${tenantId}|${day}`);
    if (row && row.generations > 0) row.generations -= 1;
  }

  async addWebsiteAiCost(tenantId: string, day: string, costMicros: number): Promise<void> {
    const key = `${tenantId}|${day}`;
    const row = this.websiteAiUsage.get(key) ?? { generations: 0, costMicros: 0 };
    row.costMicros += Math.max(0, Math.round(costMicros));
    this.websiteAiUsage.set(key, row);
  }

  async getWebsiteAiUsed(tenantId: string, day: string): Promise<number> {
    return this.websiteAiUsage.get(`${tenantId}|${day}`)?.generations ?? 0;
  }

  async websiteAiMonthSpendMicros(month: string): Promise<number> {
    let total = 0;
    for (const [key, row] of this.websiteAiUsage) if (key.split('|')[1]!.startsWith(month)) total += row.costMicros;
    return total;
  }

  async getStarterPageByDomain(domainId: string): Promise<StarterPageRecord | null> {
    for (const page of this.starterPages.values()) if (page.domainId === domainId) return structuredClone(page);
    return null;
  }

  async setStarterPageSuspension(domainId: string, suspension: { by: string; reason: string } | null): Promise<StarterPageRecord | null> {
    const page = [...this.starterPages.values()].find((p) => p.domainId === domainId);
    if (!page) return null;
    const now = new Date().toISOString();
    const next: StarterPageRecord = suspension
      ? { ...page, suspendedAt: now, suspendedBy: suspension.by, suspendedReason: suspension.reason, updatedAt: now }
      : { ...page, suspendedAt: null, suspendedBy: null, suspendedReason: null, updatedAt: now };
    this.starterPages.set(page.projectId, next);
    return structuredClone(next);
  }

  async listStarterPagesForAdmin(q: { status?: AdminStarterPageRow['status']; search?: string; limit: number }): Promise<AdminStarterPageRow[]> {
    const needle = q.search?.trim().toLowerCase();
    const rows: AdminStarterPageRow[] = [];
    for (const p of this.starterPages.values()) {
      const domain = p.domainId ? this.domains.get(p.domainId) : undefined;
      if (!domain) continue;
      const status = p.suspendedAt ? 'SUSPENDED' : p.published ? 'LIVE' : 'DRAFT';
      if (q.status && status !== q.status) continue;
      if (needle && !domain.nameULabel.toLowerCase().includes(needle)) continue;
      const shown = p.published ?? p.draft;
      rows.push({
        domainId: p.domainId!, tenantId: p.tenantId, domainName: domain.nameULabel, status,
        siteTitle: shown.siteTitle, headline: shown.headline, publishedAt: p.publishedAt,
        suspendedAt: p.suspendedAt, suspendedBy: p.suspendedBy, suspendedReason: p.suspendedReason, updatedAt: p.updatedAt,
      });
    }
    return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, q.limit);
  }

  async listStarterProjects(tenantId: string): Promise<StarterProjectRow[]> {
    return [...this.starterPages.values()]
      .filter((p) => p.tenantId === tenantId)
      .map((p) => ({ projectId: p.projectId, domainId: p.domainId, siteTitle: (p.published ?? p.draft).siteTitle, live: p.published !== null, updatedAt: p.draftUpdatedAt }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async attachStarterProject(tenantId: string, projectId: string, domainId: string): Promise<StarterPageRecord | null> {
    const page = this.starterPages.get(projectId);
    const domain = this.domains.get(domainId);
    if (!page || page.tenantId !== tenantId || page.domainId !== null || !domain || domain.tenantId !== tenantId) return null;
    if ([...this.starterPages.values()].some((p) => p.domainId === domainId)) return null;
    const next = { ...page, domainId, updatedAt: new Date().toISOString() };
    this.starterPages.set(projectId, next);
    return structuredClone(next);
  }

  async createStarterShareLink(tenantId: string, projectId: string, code: string, expiresAt: Date): Promise<void> {
    for (const [k, v] of [...this.starterShareLinks]) {
      if (v.expiresAt.getTime() <= Date.now() || v.projectId === projectId) this.starterShareLinks.delete(k);
    }
    this.starterShareLinks.set(code, { tenantId, projectId, expiresAt });
  }

  async getStarterShareLink(code: string): Promise<{ tenantId: string; projectId: string; expiresAt: Date } | null> {
    const v = this.starterShareLinks.get(code);
    return v && v.expiresAt.getTime() > Date.now() ? { ...v } : null;
  }

  async detachStarterProject(tenantId: string, projectId: string): Promise<void> {
    const page = this.starterPages.get(projectId);
    if (page && page.tenantId === tenantId && page.published === null) this.starterPages.set(projectId, { ...page, domainId: null });
  }

  async eraseStarterDataForTenant(tenantId: string): Promise<{ domainIds: string[]; usageRowsRemoved: number }> {
    const domainIds: string[] = [];
    for (const [domainId, page] of [...this.starterPages]) {
      if (page.tenantId === tenantId) { this.starterPages.delete(domainId); if (page.domainId) domainIds.push(page.domainId); }
    }
    let usageRowsRemoved = 0;
    for (const key of [...this.websiteAiUsage.keys()]) {
      if (key.startsWith(`${tenantId}|`)) { this.websiteAiUsage.delete(key); usageRowsRemoved++; }
    }
    return { domainIds, usageRowsRemoved };
  }

  async deleteStarterPage(tenantId: string, projectId: string): Promise<boolean> {
    const page = this.starterPages.get(projectId);
    if (!page || page.tenantId !== tenantId) return false;
    return this.starterPages.delete(projectId);
  }

  async findDomainByName(aLabel: string): Promise<DomainRecord | null> {
    const all = [...this.domains.values()].filter((d) => d.nameALabel === aLabel && d.lifecycleState !== 'RELEASED');
    const pick = all.find((d) => d.lifecycleState === 'ACTIVE') ?? all[0];
    return pick ? { ...pick } : null;
  }

  readonly bulkJobs = new Map<string, { tenantId: string; base: Omit<BulkJobDto, 'status' | 'total' | 'succeeded' | 'failed' | 'skipped' | 'pending'>; items: BulkJobItemDto[] }>();

  async createBulkJob(input: NewBulkJobInput): Promise<BulkJobDto> {
    const jobId = randomUUID();
    this.bulkJobs.set(jobId, {
      tenantId: input.tenantId,
      base: { jobId, kind: input.kind, summary: input.summary, actorEmail: input.actorEmail, createdAt: new Date().toISOString() },
      items: input.items.map((it, i) => ({ ...it, seq: i + 1 })),
    });
    return (await this.getBulkJob(input.tenantId, jobId))!;
  }

  async updateBulkJobItems(tenantId: string, jobId: string, updates: BulkJobItemUpdate[]): Promise<void> {
    const job = this.bulkJobs.get(jobId);
    if (!job || job.tenantId !== tenantId) return;
    for (const u of updates) {
      const item = job.items.find((i) => i.seq === u.seq);
      if (!item) continue;
      if (u.status) item.status = u.status;
      if (u.detail !== undefined) item.detail = u.detail;
      if (u.orderId !== undefined) item.orderId = u.orderId;
    }
  }

  async getBulkJob(tenantId: string, jobId: string): Promise<BulkJobDto | null> {
    const job = this.bulkJobs.get(jobId);
    if (!job || job.tenantId !== tenantId) return null;
    return summarizeBulkJob(job.base, job.items.map((i) => ({ ...i })), true);
  }

  async listBulkJobs(tenantId: string, limit: number): Promise<BulkJobDto[]> {
    return [...this.bulkJobs.values()]
      .filter((j) => j.tenantId === tenantId)
      .sort((a, b) => b.base.createdAt.localeCompare(a.base.createdAt))
      .slice(0, limit)
      .map((j) => summarizeBulkJob(j.base, j.items, false));
  }

  async claimVerificationReminder(domainId: string, key: string): Promise<boolean> {
    const k = `${domainId}|${key}`;
    if (this.verificationReminders.has(k)) return false;
    this.verificationReminders.add(k);
    return true;
  }
  readonly autoRenewAttempts: AutoRenewAttempt[] = [];

  async listStaleOperations(input: {
    states: OperationState[];
    updatedBefore: string;
    limit: number;
  }): Promise<Operation[]> {
    return [...this.operations.values()]
      .filter((op) => input.states.includes(op.state) && op.updatedAt < input.updatedBefore)
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
      .slice(0, input.limit)
      .map((op) => ({ ...op }));
  }

  async listDomainsExpiringBefore(before: string, limit: number): Promise<DomainRecord[]> {
    const cutoff = new Date(before).getTime();
    return [...this.domains.values()]
      .filter((d) => d.lifecycleState === 'ACTIVE' && d.expiresAt && new Date(d.expiresAt).getTime() < cutoff)
      .sort((a, b) => new Date(a.expiresAt!).getTime() - new Date(b.expiresAt!).getTime())
      .slice(0, limit)
      .map((d) => ({ ...d }));
  }

  async claimExpiryReminder(domainId: string, expiresAt: string, daysBefore: number): Promise<boolean> {
    const key = `${domainId}|${new Date(expiresAt).toISOString()}|${daysBefore}`;
    if (this.expiryReminders.has(key)) return false;
    this.expiryReminders.add(key);
    return true;
  }

  async releaseExpiryReminder(domainId: string, expiresAt: string, daysBefore: number): Promise<void> {
    this.expiryReminders.delete(`${domainId}|${new Date(expiresAt).toISOString()}|${daysBefore}`);
  }

  async recordAutoRenewAttempt(input: Omit<AutoRenewAttempt, 'attemptedAt'>): Promise<void> {
    this.autoRenewAttempts.push({
      ...input,
      expiresAt: new Date(input.expiresAt).toISOString(),
      attemptedAt: new Date().toISOString(),
    });
  }

  readonly jobRuns: JobRunRecord[] = [];
  readonly registrarCalls: RegistrarCallRecord[] = [];
  readonly registrarSettings = new Map<string, unknown>();

  async recordRegistrarCalls(entries: Array<Omit<RegistrarCallRecord, 'logId'>>): Promise<void> {
    for (const e of entries) this.registrarCalls.push({ ...e, logId: String(this.registrarCalls.length + 1) });
  }

  async listRegistrarCalls(opts: { failedOnly?: boolean; minDurationMs?: number; limit: number }): Promise<RegistrarCallRecord[]> {
    return this.registrarCalls
      .filter((c) => (!opts.failedOnly || !c.ok) && (opts.minDurationMs === undefined || c.durationMs >= opts.minDurationMs))
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, opts.limit)
      .map((c) => ({ ...c }));
  }

  async registrarCallStats(since: string): Promise<RegistrarCallStats> {
    const rows = this.registrarCalls.filter((c) => c.at >= since);
    const sorted = rows.map((r) => r.durationMs).sort((a, b) => a - b);
    const ops = new Map<string, { total: number; failed: number; sum: number }>();
    for (const r of rows) {
      const o = ops.get(r.operation) ?? { total: 0, failed: 0, sum: 0 };
      o.total++;
      if (!r.ok) o.failed++;
      o.sum += r.durationMs;
      ops.set(r.operation, o);
    }
    return {
      total: rows.length,
      failed: rows.filter((r) => !r.ok).length,
      avgMs: rows.length ? Math.round(sorted.reduce((a, b) => a + b, 0) / rows.length) : 0,
      p95Ms: sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]! : 0,
      maxMs: sorted.length ? sorted[sorted.length - 1]! : 0,
      byOperation: [...ops.entries()]
        .map(([operation, o]) => ({ operation, total: o.total, failed: o.failed, avgMs: Math.round(o.sum / o.total) }))
        .sort((a, b) => b.failed - a.failed || b.total - a.total)
        .slice(0, 12),
    };
  }

  async pruneRegistrarCalls(before: string): Promise<number> {
    const keep = this.registrarCalls.filter((c) => c.at >= before);
    const removed = this.registrarCalls.length - keep.length;
    this.registrarCalls.length = 0;
    this.registrarCalls.push(...keep);
    return removed;
  }

  async getRegistrarSetting<T>(key: string): Promise<T | null> {
    return (this.registrarSettings.get(key) as T | undefined) ?? null;
  }

  async setRegistrarSetting(key: string, value: unknown): Promise<void> {
    this.registrarSettings.set(key, value);
  }


  async listRecentAutoRenewAttempts(since: string, limit: number): Promise<AutoRenewAttemptRow[]> {
    return this.autoRenewAttempts
      .filter((a) => a.attemptedAt >= since)
      .sort((a, b) => b.attemptedAt.localeCompare(a.attemptedAt))
      .slice(0, limit)
      .flatMap((a) => {
        const d = this.domains.get(a.domainId);
        if (!d) return [];
        return [{ ...a, domainName: d.nameULabel, domainExpiresAt: d.expiresAt ?? null, domainAutoRenew: d.autoRenew }];
      });
  }

  async recordJobRun(input: Omit<JobRunRecord, 'runId'>): Promise<JobRunRecord> {
    const rec: JobRunRecord = { ...input, runId: randomUUID() };
    this.jobRuns.push(rec);
    return { ...rec };
  }

  async listJobRuns(limit: number): Promise<JobRunRecord[]> {
    return [...this.jobRuns].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, limit).map((r) => ({ ...r }));
  }

  async pruneJobRuns(before: string): Promise<number> {
    const keep = this.jobRuns.filter((r) => r.startedAt >= before);
    const removed = this.jobRuns.length - keep.length;
    this.jobRuns.length = 0;
    this.jobRuns.push(...keep);
    return removed;
  }

  async listAutoRenewAttempts(domainId: string, expiresAt: string): Promise<AutoRenewAttempt[]> {
    const exp = new Date(expiresAt).toISOString();
    return this.autoRenewAttempts
      .filter((a) => a.domainId === domainId && a.expiresAt === exp)
      .sort((a, b) => b.attemptedAt.localeCompare(a.attemptedAt))
      .map((a) => ({ ...a }));
  }

  async findReusablePaymentMethod(tenantId: string): Promise<string | null> {
    const paid = [...this.orders.values()]
      .filter((o) => o.tenantId === tenantId && o.paymentState === 'CAPTURED' && o.stripePaymentMethodId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return paid[0]?.stripePaymentMethodId ?? null;
  }

  async updateOperation(
    operationId: string,
    expectedVersion: number,
    patch: { state: OperationState; reason?: string | null; externalRef?: string | null },
  ): Promise<Operation> {
    const op = this.mustGet(operationId, expectedVersion);
    op.state = patch.state;
    if (patch.reason !== undefined) op.reason = patch.reason;
    if (patch.externalRef !== undefined) op.externalRef = patch.externalRef;
    op.version++;
    op.updatedAt = new Date().toISOString();
    return { ...op };
  }

  async confirmRegistration(c: ConfirmRegistration, expectedVersion: number): Promise<Operation> {
    const op = this.mustGet(c.operationId, expectedVersion);
    for (const d of this.domains.values()) {
      if (d.nameALabel === c.nameALabel && d.lifecycleState !== 'RELEASED') {
        throw new Error('duplicate key value violates unique constraint "domains_one_active_name"');
      }
    }
    const domainId = randomUUID();
    this.domains.set(domainId, {
      domainId,
      tenantId: c.tenantId,
      nameALabel: c.nameALabel,
      nameULabel: c.nameULabel,
      lifecycleState: 'ACTIVE',
      expiresAt: c.expiresAt ?? null,
      sponsorId: c.sponsorId,
      accountId: c.accountId,
      epoch: 1,
      autoRenew: Boolean(c.autoRenew),
      registrarLock: true,
      transferLockUntil: new Date(Date.now() + 60 * 86_400_000).toISOString(), // 60-day transfer-out lock
      dnssecEnabled: false,
      privacyEnabled: false,
      nameservers: [],
      contacts: {},
      dnssecDsRecords: [],
    });
    op.state = 'CONFIRMED';
    op.domainId = domainId;
    op.externalRef = c.externalRef;
    op.reason = null;
    op.version++;
    op.updatedAt = new Date().toISOString();
    return { ...op };
  }

  async confirmRenewal(c: ConfirmRenewal, expectedVersion: number): Promise<Operation> {
    const op = this.mustGet(c.operationId, expectedVersion);
    const domain = this.domains.get(c.domainId);
    if (!domain) throw new Error(`Unknown domain ${c.domainId}`);
    if (c.expiresAt) domain.expiresAt = c.expiresAt;
    op.state = 'CONFIRMED';
    op.domainId = c.domainId;
    op.externalRef = c.externalRef;
    op.reason = null;
    op.version++;
    op.updatedAt = new Date().toISOString();
    return { ...op };
  }

  async listDomains(tenantId: string): Promise<DomainRecord[]> {
    return [...this.domains.values()]
      .filter((d) => d.tenantId === tenantId)
      .map((d) => ({ ...d }));
  }

  private readonly internalTransfers = new Map<string, InternalTransferRecord>();

  async reassignDomainTenant(
    domainId: string,
    newTenantId: string,
    transferLockUntil?: string | null,
  ): Promise<DomainRecord | null> {
    const existing = this.domains.get(domainId);
    if (!existing) return null;
    const updated: DomainRecord = {
      ...existing,
      tenantId: newTenantId,
      ...(transferLockUntil !== undefined ? { transferLockUntil } : {}),
    };
    this.domains.set(domainId, updated);
    // Move domain-attached resources keyed by tenant so the new owner sees them (parity with SQL store).
    for (const r of this.dnsRecords.values()) {
      if (r.domainId === domainId) r.tenantId = newTenantId;
    }
    for (const r of this.childNameservers.values()) {
      if (r.domainId === domainId) r.tenantId = newTenantId;
    }
    for (const r of this.redirects.values()) {
      if (r.domainId === domainId) r.tenantId = newTenantId;
    }
    const page = this.starterPages.get(domainId);
    if (page && 'tenantId' in page) {
      (page as { tenantId: string }).tenantId = newTenantId;
    }
    return { ...updated };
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
    const rec: InternalTransferRecord = {
      id: randomUUID(),
      ...input,
      status: 'PENDING',
      createdAt: new Date().toISOString(),
      resolvedAt: null,
    };
    this.internalTransfers.set(rec.id, rec);
    return { ...rec };
  }

  async listInternalTransfers(tenantId: string): Promise<InternalTransferRecord[]> {
    return [...this.internalTransfers.values()]
      .filter((t) => t.fromTenantId === tenantId || t.toTenantId === tenantId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((t) => ({ ...t }));
  }

  async getInternalTransfer(id: string): Promise<InternalTransferRecord | null> {
    const rec = this.internalTransfers.get(id);
    return rec ? { ...rec } : null;
  }

  async resolveInternalTransfer(
    id: string,
    status: 'ACCEPTED' | 'DECLINED' | 'CANCELLED',
  ): Promise<InternalTransferRecord | null> {
    const rec = this.internalTransfers.get(id);
    if (!rec || rec.status !== 'PENDING') return null;
    const updated: InternalTransferRecord = {
      ...rec,
      status,
      resolvedAt: new Date().toISOString(),
    };
    this.internalTransfers.set(id, updated);
    return { ...updated };
  }

  async claimInternalTransfer(id: string): Promise<InternalTransferRecord | null> {
    const rec = this.internalTransfers.get(id);
    if (!rec || rec.status !== 'PENDING') return null;
    const updated: InternalTransferRecord = { ...rec, status: 'ACCEPTED', resolvedAt: new Date().toISOString() };
    this.internalTransfers.set(id, updated);
    return { ...updated };
  }

  async releaseInternalTransfer(id: string): Promise<InternalTransferRecord | null> {
    const rec = this.internalTransfers.get(id);
    if (!rec || rec.status !== 'ACCEPTED') return null;
    const updated: InternalTransferRecord = { ...rec, status: 'PENDING', resolvedAt: null };
    this.internalTransfers.set(id, updated);
    return { ...updated };
  }

  async findPendingInternalTransferByDomain(domainId: string): Promise<InternalTransferRecord | null> {
    const match = [...this.internalTransfers.values()]
      .filter((t) => t.domainId === domainId && t.status === 'PENDING')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    return match ? { ...match } : null;
  }

  async getDomain(tenantId: string, domainId: string): Promise<DomainRecord | null> {
    const d = this.domains.get(domainId);
    return d && d.tenantId === tenantId ? { ...d } : null;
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
    const d = this.domains.get(domainId);
    if (!d || d.tenantId !== tenantId) return null;
    if (patch.autoRenew !== undefined) d.autoRenew = patch.autoRenew;
    if (patch.registrarLock !== undefined) d.registrarLock = patch.registrarLock;
    if (patch.transferLockUntil !== undefined) d.transferLockUntil = patch.transferLockUntil;
    if (patch.dnssecEnabled !== undefined) d.dnssecEnabled = patch.dnssecEnabled;
    if (patch.privacyEnabled !== undefined) d.privacyEnabled = patch.privacyEnabled;
    if (patch.nameservers !== undefined) d.nameservers = [...patch.nameservers];
    if (patch.contacts !== undefined) d.contacts = { ...patch.contacts };
    if (patch.dnssecDsRecords !== undefined) d.dnssecDsRecords = [...patch.dnssecDsRecords];
    if (patch.lifecycleState !== undefined) d.lifecycleState = patch.lifecycleState;
    if (patch.expiresAt !== undefined) d.expiresAt = patch.expiresAt;
    if (patch.holdType !== undefined) d.holdType = patch.holdType;
    if (patch.holdReason !== undefined) d.holdReason = patch.holdReason;
    if (patch.holdBy !== undefined) d.holdBy = patch.holdBy;
    if (patch.holdAt !== undefined) d.holdAt = patch.holdAt;
    if (patch.lastWdrpSentAt !== undefined) d.lastWdrpSentAt = patch.lastWdrpSentAt;
    return { ...d };
  }

  async listDnsRecords(tenantId: string, domainId: string): Promise<DnsRecordDto[]> {
    return [...this.dnsRecords.values()]
      .filter((r) => r.tenantId === tenantId && r.domainId === domainId)
      .map(({ tenantId: _t, ...rest }) => ({ ...rest }));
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
    const now = new Date().toISOString();
    const rec: DnsRecordDto & { tenantId: string } = {
      recordId: randomUUID(),
      domainId: input.domainId,
      tenantId: input.tenantId,
      type: input.type,
      name: input.name,
      value: input.value,
      ttl: input.ttl,
      priority: input.priority,
      createdAt: now,
      updatedAt: now,
    };
    this.dnsRecords.set(rec.recordId, rec);
    const { tenantId: _t, ...pub } = rec;
    return { ...pub };
  }

  async updateDnsRecord(
    tenantId: string,
    domainId: string,
    recordId: string,
    patch: Partial<{ type: DnsRecordType; name: string; value: string; ttl: number; priority: number | null }>,
  ): Promise<DnsRecordDto | null> {
    const rec = this.dnsRecords.get(recordId);
    if (!rec || rec.tenantId !== tenantId || rec.domainId !== domainId) return null;
    if (patch.type !== undefined) rec.type = patch.type;
    if (patch.name !== undefined) rec.name = patch.name;
    if (patch.value !== undefined) rec.value = patch.value;
    if (patch.ttl !== undefined) rec.ttl = patch.ttl;
    if (patch.priority !== undefined) rec.priority = patch.priority;
    rec.updatedAt = new Date().toISOString();
    const { tenantId: _t, ...pub } = rec;
    return { ...pub };
  }

  async deleteDnsRecord(tenantId: string, domainId: string, recordId: string): Promise<boolean> {
    const rec = this.dnsRecords.get(recordId);
    if (!rec || rec.tenantId !== tenantId || rec.domainId !== domainId) return false;
    return this.dnsRecords.delete(recordId);
  }

  async replaceDnsRecords(
    tenantId: string,
    domainId: string,
    records: Array<{ type: DnsRecordType; name: string; value: string; ttl: number; priority: number | null }>,
  ): Promise<DnsRecordDto[]> {
    for (const [id, rec] of this.dnsRecords.entries()) {
      if (rec.tenantId === tenantId && rec.domainId === domainId) {
        this.dnsRecords.delete(id);
      }
    }
    const created: DnsRecordDto[] = [];
    for (const r of records) {
      created.push(await this.createDnsRecord({ tenantId, domainId, ...r }));
    }
    return created;
  }

  async listChildNameservers(tenantId: string, domainId: string): Promise<ChildNameserverDto[]> {
    return [...this.childNameservers.values()]
      .filter((c) => c.tenantId === tenantId && c.domainId === domainId)
      .map(({ tenantId: _t, ...rest }) => ({ ...rest, ipAddresses: [...rest.ipAddresses] }));
  }

  async upsertChildNameserver(input: {
    tenantId: string;
    domainId: string;
    hostname: string;
    ipAddresses: string[];
  }): Promise<ChildNameserverDto> {
    const existing = [...this.childNameservers.values()].find(
      (c) => c.tenantId === input.tenantId && c.domainId === input.domainId && c.hostname === input.hostname,
    );
    if (existing) {
      existing.ipAddresses = [...input.ipAddresses];
      const { tenantId: _t, ...pub } = existing;
      return { ...pub, ipAddresses: [...pub.ipAddresses] };
    }
    const item: ChildNameserverDto & { tenantId: string } = {
      childNsId: randomUUID(),
      domainId: input.domainId,
      tenantId: input.tenantId,
      hostname: input.hostname,
      ipAddresses: [...input.ipAddresses],
      createdAt: new Date().toISOString(),
    };
    this.childNameservers.set(item.childNsId, item);
    const { tenantId: _t, ...pub } = item;
    return { ...pub, ipAddresses: [...pub.ipAddresses] };
  }

  async deleteChildNameserver(
    tenantId: string,
    domainId: string,
    childNsId: string,
  ): Promise<ChildNameserverDto | null> {
    const item = this.childNameservers.get(childNsId);
    if (!item || item.tenantId !== tenantId || item.domainId !== domainId) return null;
    this.childNameservers.delete(childNsId);
    const { tenantId: _t, ...pub } = item;
    return { ...pub, ipAddresses: [...pub.ipAddresses] };
  }

  async listRedirects(tenantId: string, domainId: string): Promise<DomainRedirectDto[]> {
    return [...this.redirects.values()]
      .filter((r) => r.tenantId === tenantId && r.domainId === domainId)
      .map(({ tenantId: _t, ...rest }) => ({ ...rest }));
  }

  async findRedirectForHost(domainALabel: string, sourceHost: string): Promise<DomainRedirectDto | null> {
    const dom = [...this.domains.values()].find((d) => d.nameALabel === domainALabel.toLowerCase());
    if (!dom) return null;
    const match = [...this.redirects.values()].find(
      (r) => r.domainId === dom.domainId && r.sourceHost === sourceHost.toLowerCase(),
    );
    if (!match) return null;
    const { tenantId: _t, ...pub } = match;
    return { ...pub };
  }

  async upsertRedirect(input: {
    tenantId: string;
    domainId: string;
    sourceHost: string;
    targetUrl: string;
    redirectType: 301 | 302;
    forwardPath: boolean;
  }): Promise<DomainRedirectDto> {
    const existing = [...this.redirects.values()].find(
      (r) => r.tenantId === input.tenantId && r.domainId === input.domainId && r.sourceHost === input.sourceHost,
    );
    if (existing) {
      existing.targetUrl = input.targetUrl;
      existing.redirectType = input.redirectType;
      existing.forwardPath = input.forwardPath;
      const { tenantId: _t, ...pub } = existing;
      return { ...pub };
    }
    const item: DomainRedirectDto & { tenantId: string } = {
      redirectId: randomUUID(),
      domainId: input.domainId,
      tenantId: input.tenantId,
      sourceHost: input.sourceHost,
      targetUrl: input.targetUrl,
      redirectType: input.redirectType,
      forwardPath: input.forwardPath,
      createdAt: new Date().toISOString(),
    };
    this.redirects.set(item.redirectId, item);
    const { tenantId: _t, ...pub } = item;
    return { ...pub };
  }

  async deleteRedirect(tenantId: string, domainId: string, redirectId: string): Promise<boolean> {
    const item = this.redirects.get(redirectId);
    if (!item || item.tenantId !== tenantId || item.domainId !== domainId) return false;
    return this.redirects.delete(redirectId);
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
    const entry: DnsHistoryEntryDto & { tenantId: string } = {
      historyId: randomUUID(),
      domainId: input.domainId,
      tenantId: input.tenantId,
      actorEmail: input.actorEmail,
      changeType: input.changeType,
      summary: input.summary,
      snapshot: input.snapshot.map((s) => ({ ...s })),
      createdAt: new Date().toISOString(),
    };
    this.dnsHistory.unshift(entry);
    const { tenantId: _t, ...pub } = entry;
    return { ...pub };
  }

  async listDnsHistory(tenantId: string, domainId: string, limit = 50): Promise<DnsHistoryEntryDto[]> {
    return this.dnsHistory
      .filter((h) => h.tenantId === tenantId && h.domainId === domainId)
      .slice(0, limit)
      .map(({ tenantId: _t, ...rest }) => ({ ...rest, snapshot: rest.snapshot.map((s) => ({ ...s })) }));
  }

  async getDnsHistoryEntry(
    tenantId: string,
    domainId: string,
    historyId: string,
  ): Promise<DnsHistoryEntryDto | null> {
    const h = this.dnsHistory.find(
      (entry) => entry.tenantId === tenantId && entry.domainId === domainId && entry.historyId === historyId,
    );
    if (!h) return null;
    const { tenantId: _t, ...pub } = h;
    return { ...pub, snapshot: pub.snapshot.map((s) => ({ ...s })) };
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
    const log: DomainActivityLogDto & { tenantId: string } = {
      logId: randomUUID(),
      domainId: input.domainId,
      tenantId: input.tenantId,
      actorEmail: input.actorEmail,
      category: input.category,
      action: input.action,
      summary: input.summary,
      detail: { ...(input.detail ?? {}) },
      createdAt: new Date().toISOString(),
    };
    this.domainActivityLogs.unshift(log);
    const { tenantId: _t, ...pub } = log;
    return { ...pub };
  }

  async listDomainActivityLogs(
    tenantId: string,
    domainId: string,
    limit = 100,
  ): Promise<DomainActivityLogDto[]> {
    return this.domainActivityLogs
      .filter((l) => l.tenantId === tenantId && l.domainId === domainId)
      .slice(0, limit)
      .map(({ tenantId: _t, ...rest }) => ({ ...rest, detail: { ...rest.detail } }));
  }

  async findUserByEmail(email: string): Promise<StoredUser | null> {
    const clean = email.trim().toLowerCase();
    for (const u of this.users.values()) {
      if (u.email === clean) return { ...u };
    }
    return null;
  }

  async findUserById(userId: string): Promise<StoredUser | null> {
    const u = this.users.get(userId);
    return u ? { ...u } : null;
  }

  async findUserByCustomerId(customerId: string): Promise<StoredUser | null> {
    for (const u of this.users.values()) {
      if (u.customerId === customerId) return { ...u };
    }
    return null;
  }

  async findUserByUsername(username: string): Promise<StoredUser | null> {
    const clean = username.trim().toLowerCase();
    for (const u of this.users.values()) {
      if (u.username && u.username.toLowerCase() === clean) return { ...u };
    }
    return null;
  }

  async listOAuthConnections(userId: string): Promise<OAuthConnectionDto[]> {
    return [...this.oauthConnections.values()]
      .filter((c) => c.userId === userId && !c.revokedAt)
      .sort((a, b) => b.connectedAt.localeCompare(a.connectedAt))
      .map(({ userId: _u, providerUserId: _p, revokedAt: _r, ...dto }) => ({ ...dto }));
  }

  async upsertOAuthConnection(input: {
    userId: string;
    provider: SocialProvider;
    providerUserId: string;
    providerEmail: string;
    displayName?: string | null;
  }): Promise<OAuthConnectionDto> {
    const now = new Date().toISOString();
    for (const existing of this.oauthConnections.values()) {
      if (existing.userId === input.userId && existing.provider === input.provider && !existing.revokedAt) {
        existing.providerUserId = input.providerUserId;
        existing.providerEmail = input.providerEmail.trim().toLowerCase();
        existing.displayName = input.displayName ?? existing.displayName ?? null;
        existing.lastUsedAt = now;
        const { userId: _u, providerUserId: _p, revokedAt: _r, ...dto } = existing;
        return { ...dto };
      }
    }
    const connectionId = randomUUID();
    const record = {
      connectionId,
      userId: input.userId,
      provider: input.provider,
      providerUserId: input.providerUserId,
      providerEmail: input.providerEmail.trim().toLowerCase(),
      displayName: input.displayName ?? null,
      connectedAt: now,
      lastUsedAt: now,
      revokedAt: null,
    };
    this.oauthConnections.set(connectionId, record);
    const { userId: _u, providerUserId: _p, revokedAt: _r, ...dto } = record;
    return { ...dto };
  }

  async revokeOAuthConnection(userId: string, connectionId: string): Promise<boolean> {
    const c = this.oauthConnections.get(connectionId);
    if (!c || c.userId !== userId || c.revokedAt) return false;
    c.revokedAt = new Date().toISOString();
    return true;
  }

  async createUser(input: CreateUserInput): Promise<StoredUser> {
    const email = input.email.trim().toLowerCase();
    if (await this.findUserByEmail(email)) {
      throw new Error('duplicate email');
    }
    const now = new Date().toISOString();
    const user: StoredUser = {
      userId: randomUUID(),
      tenantId: input.tenantId,
      customerId: input.customerId,
      email,
      passwordHash: input.passwordHash,
      displayName: input.displayName,
      firstName: input.firstName,
      lastName: input.lastName,
      accountType: input.accountType,
      companyName: input.companyName,
      country: input.country,
      phone: input.phone,
      addressLine1: input.addressLine1,
      city: input.city,
      stateRegion: input.stateRegion,
      postalCode: input.postalCode,
      emailVerified: Boolean(input.emailVerified),
      onboardingCompleted: Boolean(input.onboardingCompleted),
      role: input.role ?? 'customer',
      twoFactorEnabled: Boolean(input.twoFactorEnabled),
      twoFactorMethod: input.twoFactorMethod,
      passwordUpdatedAt: now,
      isFirstLogin: false,
      authProvider: 'zoiko-id-oidc',
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.userId, user);
    return { ...user };
  }

  async updateUser(userId: string, patch: UpdateUserPatch): Promise<StoredUser> {
    const u = this.users.get(userId);
    if (!u) throw new Error(`Unknown user ${userId}`);
    if (patch.passwordHash !== undefined) u.passwordHash = patch.passwordHash;
    if (patch.tenantId !== undefined) u.tenantId = patch.tenantId;
    if (patch.customerId !== undefined) u.customerId = patch.customerId;
    if (patch.displayName !== undefined) u.displayName = patch.displayName;
    if (patch.firstName !== undefined) u.firstName = patch.firstName;
    if (patch.lastName !== undefined) u.lastName = patch.lastName;
    if (patch.accountType !== undefined) u.accountType = patch.accountType;
    if (patch.companyName !== undefined) u.companyName = patch.companyName;
    if (patch.taxId !== undefined) u.taxId = patch.taxId ?? undefined;
    if (patch.country !== undefined) u.country = patch.country;
    if (patch.phone !== undefined) u.phone = patch.phone;
    if (patch.secondaryPhone !== undefined) {
      u.secondaryPhone = patch.secondaryPhone ?? undefined;
    }
    if (patch.defaultCurrency !== undefined) u.defaultCurrency = patch.defaultCurrency;
    if (patch.addressLine1 !== undefined) u.addressLine1 = patch.addressLine1;
    if (patch.city !== undefined) u.city = patch.city;
    if (patch.stateRegion !== undefined) u.stateRegion = patch.stateRegion;
    if (patch.postalCode !== undefined) u.postalCode = patch.postalCode;
    if (patch.emailVerified !== undefined) u.emailVerified = patch.emailVerified;
    if (patch.onboardingCompleted !== undefined) u.onboardingCompleted = patch.onboardingCompleted;
    if (patch.twoFactorEnabled !== undefined) u.twoFactorEnabled = patch.twoFactorEnabled;
    if (patch.twoFactorMethod !== undefined) {
      u.twoFactorMethod = patch.twoFactorMethod ?? undefined;
    }
    if (patch.role !== undefined) u.role = patch.role;
    if (patch.stripeCustomerId !== undefined) u.stripeCustomerId = patch.stripeCustomerId;
    if (patch.registrarContactHandle !== undefined) {
      u.registrarContactHandle = patch.registrarContactHandle;
    }
    if (patch.totpSecret !== undefined) u.totpSecret = patch.totpSecret ?? null;
    if (patch.username !== undefined) u.username = patch.username ?? undefined;
    if (patch.passwordUpdatedAt !== undefined) {
      u.passwordUpdatedAt = patch.passwordUpdatedAt ?? undefined;
    }
    u.updatedAt = new Date().toISOString();
    return { ...u };
  }

  async createSession(
    userId: string,
    tokenHash: string,
    expiresAt: string,
    meta?: { deviceName?: string; userAgent?: string; ipAddress?: string; location?: string },
  ): Promise<void> {
    const sessionId = randomUUID();
    this.sessions.set(tokenHash, {
      sessionId,
      userId,
      tokenHash,
      deviceName: meta?.deviceName ?? null,
      userAgent: meta?.userAgent ?? null,
      ipAddress: meta?.ipAddress ?? null,
      location: meta?.location ?? null,
      createdAt: new Date().toISOString(),
      expiresAt,
      revokedAt: null,
    });
  }

  async findSessionByTokenHash(
    tokenHash: string,
  ): Promise<{ sessionId: string; user: StoredUser; expiresAt: string } | null> {
    const s = this.sessions.get(tokenHash);
    if (!s || s.revokedAt || new Date(s.expiresAt).getTime() <= Date.now()) return null;
    const user = this.users.get(s.userId);
    if (!user || user.suspendedAt) return null;
    return { sessionId: s.sessionId, user: { ...user }, expiresAt: s.expiresAt };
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
    const now = Date.now();
    return [...this.sessions.values()]
      .filter((s) => s.userId === userId && !s.revokedAt && new Date(s.expiresAt).getTime() > now)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((s) => ({
        sessionId: s.sessionId,
        tokenHash: s.tokenHash,
        deviceName: s.deviceName,
        ipAddress: s.ipAddress,
        location: s.location,
        createdAt: s.createdAt,
        expiresAt: s.expiresAt,
      }));
  }

  async extendSessionExpiry(tokenHash: string, expiresAt: string): Promise<void> {
    const s = this.sessions.get(tokenHash);
    if (s && !s.revokedAt && Date.parse(expiresAt) > Date.parse(s.expiresAt)) s.expiresAt = expiresAt;
  }

  async revokeSessionByTokenHash(tokenHash: string): Promise<void> {
    const s = this.sessions.get(tokenHash);
    if (s) s.revokedAt = new Date().toISOString();
  }

  async revokeUserSessionById(userId: string, sessionId: string): Promise<boolean> {
    for (const s of this.sessions.values()) {
      if (s.userId === userId && s.sessionId === sessionId && !s.revokedAt) {
        s.revokedAt = new Date().toISOString();
        return true;
      }
    }
    return false;
  }

  async listAdminUsers(): Promise<StoredUser[]> {
    return [...this.users.values()]
      .filter((u) => u.role === 'admin')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((u) => ({ ...u }));
  }

  async setAdminRole(userId: string, adminRole: 'super_admin' | 'support' | 'finance'): Promise<StoredUser> {
    const user = this.users.get(userId);
    if (!user || user.role !== 'admin') throw new Error(`Unknown administrator ${userId}`);
    user.adminRole = adminRole;
    user.updatedAt = new Date().toISOString();
    return { ...user };
  }

  async revokeAdmin(userId: string): Promise<StoredUser> {
    const user = this.users.get(userId);
    if (!user || user.role !== 'admin') throw new Error(`Unknown administrator ${userId}`);
    user.role = 'customer';
    user.adminRole = undefined;
    user.updatedAt = new Date().toISOString();
    return { ...user };
  }

  async setUserSuspension(userId: string, suspension: { reason: string; by: string } | null): Promise<StoredUser> {
    const user = this.users.get(userId);
    if (!user) throw new Error(`Unknown user ${userId}`);
    user.suspendedAt = suspension ? new Date().toISOString() : null;
    user.suspendedReason = suspension?.reason ?? null;
    user.suspendedBy = suspension?.by ?? null;
    user.updatedAt = new Date().toISOString();
    if (suspension) await this.revokeAllUserSessions(userId);
    return { ...user };
  }

  async revokeAllUserSessions(userId: string, exceptTokenHash?: string): Promise<void> {
    const now = new Date().toISOString();
    for (const [tokenHash, s] of this.sessions.entries()) {
      if (s.userId === userId && !s.revokedAt && tokenHash !== exceptTokenHash) {
        s.revokedAt = now;
      }
    }
  }

  async createOtpChallenge(input: {
    email: string;
    purpose: 'signup_verify' | 'password_reset' | 'step_up';
    codeHash: string;
    expiresAt: string;
  }): Promise<void> {
    this.otpChallenges.push({
      challengeId: randomUUID(),
      email: input.email.trim().toLowerCase(),
      purpose: input.purpose,
      codeHash: input.codeHash,
      attempts: 0,
      expiresAt: input.expiresAt,
      consumedAt: null,
      createdAt: new Date().toISOString(),
    });
  }

  async getLatestOtpChallenge(
    email: string,
    purpose: 'signup_verify' | 'password_reset' | 'step_up',
  ): Promise<StoredOtpChallenge | null> {
    const clean = email.trim().toLowerCase();
    for (let i = this.otpChallenges.length - 1; i >= 0; i--) {
      const c = this.otpChallenges[i]!;
      if (c.email === clean && c.purpose === purpose && !c.consumedAt) {
        return { ...c };
      }
    }
    return null;
  }

  async incrementOtpAttempts(challengeId: string): Promise<number> {
    const c = this.otpChallenges.find((x) => x.challengeId === challengeId);
    if (!c) return 0;
    c.attempts++;
    return c.attempts;
  }

  async consumeOtpChallenge(challengeId: string): Promise<void> {
    const c = this.otpChallenges.find((x) => x.challengeId === challengeId);
    if (c) c.consumedAt = new Date().toISOString();
  }

  async createTwoFactorChallenge(input: {
    userId: string;
    tokenHash: string;
    rememberMe: boolean;
    expiresAt: string;
  }): Promise<void> {
    const challenge: StoredTwoFactorChallenge = {
      challengeId: randomUUID(),
      userId: input.userId,
      tokenHash: input.tokenHash,
      rememberMe: input.rememberMe,
      attempts: 0,
      expiresAt: input.expiresAt,
      consumedAt: null,
      createdAt: new Date().toISOString(),
    };
    this.twoFactorChallenges.set(input.tokenHash, challenge);
  }

  async findTwoFactorChallengeByTokenHash(tokenHash: string): Promise<StoredTwoFactorChallenge | null> {
    const c = this.twoFactorChallenges.get(tokenHash);
    return c ? { ...c } : null;
  }

  async incrementTwoFactorAttempts(challengeId: string): Promise<number> {
    for (const c of this.twoFactorChallenges.values()) {
      if (c.challengeId === challengeId) {
        c.attempts += 1;
        return c.attempts;
      }
    }
    return 0;
  }

  async consumeTwoFactorChallenge(challengeId: string): Promise<void> {
    for (const c of this.twoFactorChallenges.values()) {
      if (c.challengeId === challengeId && !c.consumedAt) {
        c.consumedAt = new Date().toISOString();
      }
    }
  }

  async createQuote(input: NewQuoteInput): Promise<QuoteDto> {
    const quote: QuoteDto = {
      quoteId: randomUUID(),
      tenantId: input.tenantId,
      domainName: input.domainALabel,
      displayName: input.domainULabel,
      tld: input.tld,
      operation: input.operation,
      years: input.years,
      unitPriceMinor: input.unitPriceMinor,
      renewalMinor: input.renewalMinor,
      totalMinor: input.totalMinor,
      addons: input.addons ?? [],
      addonsTotalMinor: input.addonsTotalMinor ?? 0,
      wholesaleUnitMinor: input.wholesaleUnitMinor ?? null,
      commissionBps: input.commissionBps ?? null,
      currency: input.currency,
      premium: input.premium,
      sponsorId: input.sponsorId,
      expiresAt: input.expiresAt,
      consumedAt: null,
      createdAt: new Date().toISOString(),
      intro: input.intro ?? null,
    };
    this.quotes.set(quote.quoteId, quote);
    return { ...quote };
  }

  async setQuoteRegistryData(tenantId: string, quoteId: string, data: RegistryData): Promise<QuoteDto | null> {
    const q = this.quotes.get(quoteId);
    if (!q || q.tenantId !== tenantId || q.consumedAt || Date.parse(q.expiresAt) <= Date.now()) return null;
    q.registryData = { ...data };
    return { ...q };
  }

  async getQuote(tenantId: string, quoteId: string): Promise<QuoteDto | null> {
    const q = this.quotes.get(quoteId);
    return q && q.tenantId === tenantId ? { ...q } : null;
  }

  async consumeQuote(tenantId: string, quoteId: string): Promise<QuoteDto | null> {
    const q = this.quotes.get(quoteId);
    if (!q || q.tenantId !== tenantId) return null;
    if (q.consumedAt || new Date(q.expiresAt).getTime() <= Date.now()) return null;
    q.consumedAt = new Date().toISOString();
    return { ...q };
  }

  async findOrderByKey(tenantId: string, idempotencyKey: string): Promise<OrderDto | null> {
    for (const o of this.orders.values()) {
      if (o.tenantId === tenantId && o.idempotencyKey === idempotencyKey) {
        return stripOrderKey(o);
      }
    }
    return null;
  }

  async createOrder(input: NewOrderInput): Promise<{ order: OrderDto; created: boolean }> {
    const existing = await this.findOrderByKey(input.tenantId, input.idempotencyKey);
    if (existing) return { order: existing, created: false };
    const now = new Date().toISOString();
    const order: OrderDto & { idempotencyKey: string; stripePaymentMethodId?: string | null } = {
      orderId: randomUUID(),
      tenantId: input.tenantId,
      quoteId: input.quoteId,
      domainName: input.domainName,
      years: input.years,
      totalMinor: input.totalMinor,
      addonsTotalMinor: input.addonsTotalMinor ?? 0,
      couponCode: input.couponCode ?? null,
      discountMinor: input.discountMinor ?? 0,
      taxMinor: input.taxMinor ?? 0,
      tax: (input.tax ?? null) as OrderTaxDto | null,
      wholesaleTotalMinor: input.wholesaleTotalMinor ?? null,
      commissionBps: input.commissionBps ?? null,
      currency: input.currency,
      autoRenew: input.autoRenew,
      paymentState: input.paymentState,
      fulfillmentState: input.fulfillmentState,
      operationId: null,
      domainId: null,
      orderType: this.quotes.get(input.quoteId)?.operation,
      stripePaymentIntentId: input.stripePaymentIntentId ?? null,
      stripePaymentMethodId: input.stripePaymentMethodId ?? null,
      fraudHold: Boolean(input.fraudHold),
      consentVersion: input.consentVersion,
      acceptedAt: now,
      createdAt: now,
      updatedAt: now,
      idempotencyKey: input.idempotencyKey,
    };
    this.orders.set(order.orderId, order);
    return { order: stripOrderKey(order), created: true };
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
    const o = this.orders.get(orderId);
    if (!o || o.tenantId !== tenantId) return null;
    if (patch.expectPaymentState !== undefined && o.paymentState !== patch.expectPaymentState) return null;
    if (patch.expectRefundedMinor !== undefined && (o.refundedMinor ?? 0) !== patch.expectRefundedMinor) return null;
    if (patch.refundedMinor !== undefined) o.refundedMinor = patch.refundedMinor;
    if (patch.fraudHold !== undefined) o.fraudHold = patch.fraudHold;
    if (patch.paymentState !== undefined) o.paymentState = patch.paymentState;
    if (patch.fulfillmentState !== undefined) o.fulfillmentState = patch.fulfillmentState;
    if (patch.operationId !== undefined) o.operationId = patch.operationId;
    if (patch.domainId !== undefined) o.domainId = patch.domainId;
    if (patch.stripePaymentIntentId !== undefined) o.stripePaymentIntentId = patch.stripePaymentIntentId;
    if (patch.stripePaymentMethodId !== undefined) o.stripePaymentMethodId = patch.stripePaymentMethodId;
    o.updatedAt = new Date().toISOString();
    return stripOrderKey(o);
  }

  async listOrders(tenantId: string): Promise<OrderDto[]> {
    return [...this.orders.values()]
      .filter((o) => o.tenantId === tenantId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(stripOrderKey);
  }

  async getOrder(tenantId: string, orderId: string): Promise<OrderDto | null> {
    const o = this.orders.get(orderId);
    return o && o.tenantId === tenantId ? stripOrderKey(o) : null;
  }

  async findOrderByOperation(tenantId: string, operationId: string): Promise<OrderDto | null> {
    for (const o of this.orders.values()) {
      if (o.tenantId === tenantId && o.operationId === operationId) return stripOrderKey(o);
    }
    return null;
  }

  async findOrdersByPaymentIntent(paymentIntentId: string): Promise<OrderDto[]> {
    const out: OrderDto[] = [];
    for (const o of this.orders.values()) {
      if (o.stripePaymentIntentId === paymentIntentId) out.push(stripOrderKey(o));
    }
    return out;
  }

  async forgetStripeWebhookEvent(eventId: string): Promise<void> {
    this.webhookEvents.delete(eventId);
  }

  async recordStripeWebhookEvent(eventId: string, _eventType: string): Promise<boolean> {
    if (this.webhookEvents.has(eventId)) return false;
    this.webhookEvents.add(eventId);
    return true;
  }

  async createNotification(input: NewNotificationInput): Promise<NotificationDto> {
    const n: NotificationDto = {
      notificationId: randomUUID(),
      tenantId: input.tenantId,
      category: input.category,
      title: input.title,
      detail: input.detail,
      targetRoute: input.targetRoute,
      actionRequired: Boolean(input.actionRequired),
      readAt: null,
      createdAt: new Date().toISOString(),
    };
    this.notifications.set(n.notificationId, n);
    return { ...n };
  }

  async listNotifications(tenantId: string): Promise<NotificationDto[]> {
    return [...this.notifications.values()]
      .filter((n) => n.tenantId === tenantId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((n) => ({ ...n }));
  }

  async markNotificationRead(tenantId: string, notificationId: string): Promise<NotificationDto | null> {
    const n = this.notifications.get(notificationId);
    if (!n || n.tenantId !== tenantId) return null;
    if (!n.readAt) n.readAt = new Date().toISOString();
    return { ...n };
  }

  async markAllNotificationsRead(tenantId: string): Promise<void> {
    const now = new Date().toISOString();
    for (const n of this.notifications.values()) {
      if (n.tenantId === tenantId && !n.readAt) n.readAt = now;
    }
  }

  async listPricingRules(): Promise<TldPricingRuleDto[]> {
    return [...this.pricingRules.values()]
      .sort((a, b) => (a.tld === '*' ? -1 : b.tld === '*' ? 1 : a.tld.localeCompare(b.tld)))
      .map((r) => ({ ...r }));
  }

  private introOffers = new Map<string, IntroOfferDto>();
  private paymentTaxes = new Map<string, PaymentTaxRecord>();
  private defaultPaymentMethods = new Map<string, string>();
  private invoices: InvoiceDto[] = [];
  private invoiceCounters = new Map<string, number>();

  async issueInvoice(input: NewInvoiceInput): Promise<InvoiceDto> {
    const mailChargeId = input.mailChargeId ?? null;
    const zalfieChargeId = input.zalfieChargeId ?? null;
    type Stored = InvoiceDto & { tenantId: string; zalfieChargeId?: string | null };
    const existing = this.invoices.find((i) =>
      i.kind === input.kind &&
      (zalfieChargeId
        ? (i as Stored).zalfieChargeId === zalfieChargeId
        : mailChargeId
          ? i.mailChargeId === mailChargeId
          : i.orderId === input.orderId && !(i as Stored).zalfieChargeId),
    );
    if (existing) {
      const { tenantId: _t, zalfieChargeId: _z, ...rest } = existing as Stored;
      return structuredClone(rest);
    }
    const now = new Date();
    const year = now.getUTCFullYear();
    const key = `${input.kind}:${year}`;
    const next = (this.invoiceCounters.get(key) ?? 0) + 1;
    this.invoiceCounters.set(key, next);
    const inv: InvoiceDto = {
      invoiceId: randomUUID(),
      orderId: mailChargeId || zalfieChargeId ? null : input.orderId,
      mailChargeId,
      kind: input.kind,
      number: formatInvoiceNumber(input.kind, year, next),
      issuedAt: now.toISOString(),
      currency: input.currency,
      subtotalMinor: input.subtotalMinor,
      taxMinor: input.taxMinor,
      totalMinor: input.totalMinor,
      snapshot: structuredClone(input.snapshot),
    };
    this.invoices.push({ ...inv, tenantId: input.tenantId, zalfieChargeId } as Stored);
    return structuredClone(inv);
  }

  async getZalfieChargeInvoice(tenantId: string, zalfieChargeId: string, kind: InvoiceKind): Promise<InvoiceDto | null> {
    type Stored = InvoiceDto & { tenantId: string; zalfieChargeId?: string | null };
    const inv = this.invoices.find((i) => (i as Stored).zalfieChargeId === zalfieChargeId && i.kind === kind && (i as Stored).tenantId === tenantId);
    if (!inv) return null;
    const { tenantId: _t, zalfieChargeId: _z, ...rest } = inv as Stored;
    return structuredClone(rest);
  }

  async listInvoicesForZalfieCharges(ids: string[]): Promise<Array<InvoiceDto & { zalfieChargeId: string }>> {
    type Stored = InvoiceDto & { tenantId: string; zalfieChargeId?: string | null };
    return this.invoices
      .filter((i) => (i as Stored).zalfieChargeId && ids.includes((i as Stored).zalfieChargeId!))
      .map((i) => {
        const { tenantId: _t, zalfieChargeId, ...rest } = i as Stored;
        return structuredClone({ ...rest, zalfieChargeId: zalfieChargeId! });
      });
  }

  async getInvoice(tenantId: string, orderId: string, kind: InvoiceKind): Promise<InvoiceDto | null> {
    const inv = this.invoices.find(
      (i) => i.orderId === orderId && i.kind === kind && (i as InvoiceDto & { tenantId: string }).tenantId === tenantId,
    );
    if (!inv) return null;
    const { tenantId: _t, ...rest } = inv as InvoiceDto & { tenantId: string };
    return structuredClone(rest);
  }

  async getMailChargeInvoice(tenantId: string, mailChargeId: string, kind: InvoiceKind): Promise<InvoiceDto | null> {
    const inv = this.invoices.find(
      (i) => i.mailChargeId === mailChargeId && i.kind === kind && (i as InvoiceDto & { tenantId: string }).tenantId === tenantId,
    );
    if (!inv) return null;
    const { tenantId: _t, ...rest } = inv as InvoiceDto & { tenantId: string };
    return structuredClone(rest);
  }

  async listInvoicesForMailCharges(ids: string[]): Promise<InvoiceDto[]> {
    return this.invoices
      .filter((i) => i.mailChargeId !== null && ids.includes(i.mailChargeId))
      .map((i) => {
        const { tenantId: _t, ...rest } = i as InvoiceDto & { tenantId: string };
        return structuredClone(rest);
      });
  }

  async listInvoicesForOrders(orderIds: string[]): Promise<InvoiceDto[]> {
    return this.invoices
      .filter((i) => i.orderId !== null && orderIds.includes(i.orderId))
      .map((i) => {
        const { tenantId: _t, ...rest } = i as InvoiceDto & { tenantId: string };
        return structuredClone(rest);
      });
  }

  async getDefaultPaymentMethod(tenantId: string): Promise<string | null> {
    return this.defaultPaymentMethods.get(tenantId) ?? null;
  }

  async setDefaultPaymentMethod(tenantId: string, paymentMethodId: string | null): Promise<void> {
    if (paymentMethodId) this.defaultPaymentMethods.set(tenantId, paymentMethodId);
    else this.defaultPaymentMethods.delete(tenantId);
  }

  async savePaymentTax(record: PaymentTaxRecord): Promise<void> {
    this.paymentTaxes.set(record.paymentIntentId, structuredClone(record));
  }

  async getPaymentTax(paymentIntentId: string): Promise<PaymentTaxRecord | null> {
    const r = this.paymentTaxes.get(paymentIntentId);
    return r ? structuredClone(r) : null;
  }

  async setPaymentTaxTransaction(paymentIntentId: string, transactionId: string): Promise<void> {
    const r = this.paymentTaxes.get(paymentIntentId);
    if (r) r.transactionId = transactionId;
  }

  async listIntroOffers(): Promise<IntroOfferDto[]> {
    return [...this.introOffers.values()].sort((a, b) => a.tld.localeCompare(b.tld)).map((o) => ({ ...o }));
  }

  async getIntroOffer(tld: string): Promise<IntroOfferDto | null> {
    const o = this.introOffers.get(tld);
    return o ? { ...o } : null;
  }

  async upsertIntroOffer(tld: string, input: UpsertIntroOfferInput, updatedBy: string): Promise<IntroOfferDto> {
    const offer: IntroOfferDto = { tld, ...input, updatedBy, updatedAt: new Date().toISOString() };
    this.introOffers.set(tld, offer);
    return { ...offer };
  }

  async deleteIntroOffer(tld: string): Promise<boolean> {
    return this.introOffers.delete(tld);
  }

  async countIntroRedemptions(tenantId: string, tld: string): Promise<number> {
    return [...this.quotes.values()].filter(
      (q) => q.tenantId === tenantId && q.tld === tld && q.consumedAt && q.intro?.applied,
    ).length;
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
    const rule: TldPricingRuleDto = {
      tld,
      commissionBps: input.commissionBps,
      minMarginMinor: input.minMarginMinor,
      transferPriceMinor: input.transferPriceMinor ?? null,
      roundingMode: input.roundingMode,
      active: input.active,
      updatedAt: new Date().toISOString(),
    };
    this.pricingRules.set(tld, rule);
    return { ...rule };
  }

  readonly addonRules = new Map<AddonKey, AddonPricingRuleRecord>(
    DEFAULT_ADDON_RULES.map((r) => [r.addonKey, { ...r }]),
  );
  readonly orderAddons = new Map<string, OrderAddonDto & { tenantId: string; externalRef: string | null }>();

  async listAddonPricingRules(): Promise<AddonPricingRuleRecord[]> {
    return [...this.addonRules.values()]
      .sort((a, b) => a.category.localeCompare(b.category) || a.addonKey.localeCompare(b.addonKey))
      .map((r) => ({ ...r }));
  }

  async updateAddonPricingRule(
    addonKey: AddonKey,
    patch: UpdateAddonPricingRuleInput,
    _updatedBy: string,
  ): Promise<AddonPricingRuleRecord | null> {
    const rule = this.addonRules.get(addonKey);
    if (!rule) return null;
    if (patch.wholesaleMinor !== undefined) rule.wholesaleMinor = patch.wholesaleMinor;
    rule.commissionBps = patch.commissionBps;
    rule.minMarginMinor = patch.minMarginMinor;
    rule.roundingMode = patch.roundingMode;
    rule.active = patch.active;
    rule.updatedAt = new Date().toISOString();
    return { ...rule };
  }

  async setQuoteAddons(
    tenantId: string,
    quoteId: string,
    addons: QuoteAddonLineDto[],
    addonsTotalMinor: number,
    totalMinor: number,
  ): Promise<QuoteDto | null> {
    const q = this.quotes.get(quoteId);
    if (!q || q.tenantId !== tenantId || q.consumedAt || new Date(q.expiresAt).getTime() <= Date.now()) return null;
    q.addons = addons.map((a) => ({ ...a }));
    q.addonsTotalMinor = addonsTotalMinor;
    q.totalMinor = totalMinor;
    return { ...q, addons: q.addons.map((a) => ({ ...a })) };
  }

  async createOrderAddons(rows: NewOrderAddonInput[]): Promise<OrderAddonDto[]> {
    const out: OrderAddonDto[] = [];
    for (const row of rows) {
      const existing = [...this.orderAddons.values()].find(
        (a) => a.orderId === row.orderId && a.addonKey === row.addonKey,
      );
      if (existing) {
        out.push(stripAddon(existing));
        continue;
      }
      const now = new Date().toISOString();
      const rec = {
        orderAddonId: randomUUID(),
        orderId: row.orderId,
        tenantId: row.tenantId,
        domainId: row.domainId,
        domainName: row.domainALabel,
        addonKey: row.addonKey,
        displayName: row.displayName,
        category: row.category,
        status: 'PENDING' as const,
        retailMinor: row.retailMinor,
        currency: row.currency,
        failureReason: null,
        externalRef: null,
        createdAt: now,
        updatedAt: now,
      };
      this.orderAddons.set(rec.orderAddonId, rec);
      out.push(stripAddon(rec));
    }
    return out;
  }

  async listOrderAddons(tenantId: string, orderId: string): Promise<OrderAddonDto[]> {
    return [...this.orderAddons.values()]
      .filter((a) => a.tenantId === tenantId && a.orderId === orderId)
      .map(stripAddon);
  }

  async listDomainAddons(tenantId: string, domainId: string): Promise<OrderAddonDto[]> {
    return [...this.orderAddons.values()]
      .filter((a) => a.tenantId === tenantId && a.domainId === domainId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(stripAddon);
  }

  async updateOrderAddon(tenantId: string, orderAddonId: string, patch: OrderAddonPatch): Promise<OrderAddonDto | null> {
    const a = this.orderAddons.get(orderAddonId);
    if (!a || a.tenantId !== tenantId) return null;
    if (patch.status !== undefined) a.status = patch.status;
    if (patch.domainId !== undefined) a.domainId = patch.domainId;
    if (patch.externalRef !== undefined && patch.externalRef !== null) a.externalRef = patch.externalRef;
    if (patch.failureReason !== undefined) a.failureReason = patch.failureReason;
    a.updatedAt = new Date().toISOString();
    return stripAddon(a);
  }

  async findOrderByIdAdmin(orderId: string): Promise<OrderDto | null> {
    const o = this.orders.get(orderId);
    return o ? stripOrderKey(o) : null;
  }

  async listAllOrders(limit = 100): Promise<OrderDto[]> {
    return [...this.orders.values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map(stripOrderKey);
  }

  async listAllDomains(limit = 100): Promise<DomainRecord[]> {
    return [...this.domains.values()]
      .sort((a, b) => a.nameALabel.localeCompare(b.nameALabel))
      .slice(0, limit)
      .map((d) => ({ ...d }));
  }

  async countAdmins(): Promise<number> {
    return [...this.users.values()].filter((u) => u.role === 'admin').length;
  }

  async searchCustomers(query: string, limit = 25): Promise<AuthUser[]> {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    const digits = q.replace(/\D/g, '');
    const phoneHit = (p?: string | null) => digits.length >= 2 && (p ?? '').replace(/\D/g, '').includes(digits);
    return [...this.users.values()]
      .filter(
        (u) =>
          u.email.toLowerCase().includes(q) ||
          u.displayName.toLowerCase().includes(q) ||
          `${u.firstName ?? ''} ${u.lastName ?? ''}`.toLowerCase().includes(q) ||
          (u.username ?? '').toLowerCase().includes(q) ||
          (u.companyName ?? '').toLowerCase().includes(q) ||
          u.tenantId.toLowerCase().includes(q) ||
          (u.customerId ?? '').includes(q) ||
          phoneHit(u.phone) ||
          phoneHit(u.secondaryPhone),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((u) => {
        const { passwordHash: _pw, stripeCustomerId: _sc, registrarContactHandle: _rch, totpSecret, updatedAt: _u, ...rest } = u;
        return { ...rest, totpConfigured: Boolean(totpSecret) } as unknown as AuthUser;
      });
  }

  async listAllCustomers(limit = 100): Promise<AuthUser[]> {
    return [...this.users.values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((u) => {
        const {
          passwordHash: _pw,
          stripeCustomerId: _sc,
          registrarContactHandle: _rch,
          totpSecret,
          updatedAt: _u,
          ...rest
        } = u;
        return { ...rest, totpConfigured: Boolean(totpSecret), role: u.role ?? 'customer' };
      });
  }

  async findOpenOperationByName(aLabel: string): Promise<Operation | null> {
    const hit = [...this.operations.values()].find(
      (op) => op.nameALabel === aLabel && (op.action === 'register' || op.action === 'transfer') && OPEN_STATES.includes(op.state),
    );
    return hit ? { ...hit } : null;
  }

  async getOperationById(operationId: string): Promise<Operation | null> {
    const op = this.operations.get(operationId);
    return op ? { ...op } : null;
  }

  readonly adminCustomerNotes: Array<AdminCustomerNote> = [];

  async addAdminCustomerNote(input: { userId: string; authorUserId: string; authorEmail: string; note: string }): Promise<AdminCustomerNote> {
    const entry: AdminCustomerNote = {
      noteId: randomUUID(),
      userId: input.userId,
      authorEmail: input.authorEmail,
      note: input.note,
      createdAt: new Date().toISOString(),
    };
    this.adminCustomerNotes.unshift(entry);
    return { ...entry };
  }

  async listAdminCustomerNotes(userId: string, limit = 100): Promise<AdminCustomerNote[]> {
    return this.adminCustomerNotes.filter((n) => n.userId === userId).slice(0, limit).map((n) => ({ ...n }));
  }

  async setUserTaxExempt(userId: string, exemption: { reason: string; by: string } | null): Promise<StoredUser> {
    const user = this.users.get(userId);
    if (!user) throw new Error(`Unknown user ${userId}`);
    user.taxExempt = Boolean(exemption);
    user.taxExemptReason = exemption?.reason ?? null;
    user.taxExemptBy = exemption?.by ?? null;
    user.updatedAt = new Date().toISOString();
    return { ...user };
  }

  readonly accountCredits: AccountCreditEntry[] = [];
  async addAccountCredit(input: { userId: string; amountMinor: number; currency: string; reason: string; actorEmail: string }): Promise<AccountCreditEntry> {
    const entry: AccountCreditEntry = { creditId: randomUUID(), ...input, currency: input.currency.toUpperCase(), createdAt: new Date().toISOString() };
    this.accountCredits.unshift(entry);
    return { ...entry };
  }
  async listAccountCredits(userId: string, limit = 100): Promise<AccountCreditEntry[]> {
    return this.accountCredits.filter((c) => c.userId === userId).slice(0, limit).map((c) => ({ ...c }));
  }
  async getAccountCreditBalances(userId: string): Promise<Array<{ currency: string; balanceMinor: number }>> {
    const sums = new Map<string, number>();
    for (const c of this.accountCredits) if (c.userId === userId) sums.set(c.currency, (sums.get(c.currency) ?? 0) + c.amountMinor);
    return [...sums.entries()].map(([currency, balanceMinor]) => ({ currency, balanceMinor }));
  }

  readonly blocklist: BlocklistEntry[] = [];
  async addBlocklistEntry(input: { kind: BlocklistKind; value: string; reason: string; createdBy: string }): Promise<BlocklistEntry> {
    const existing = this.blocklist.find((e) => e.kind === input.kind && e.value === input.value);
    if (existing) return { ...existing };
    const entry: BlocklistEntry = { entryId: randomUUID(), ...input, createdAt: new Date().toISOString() };
    this.blocklist.unshift(entry);
    return { ...entry };
  }
  async listBlocklist(): Promise<BlocklistEntry[]> {
    return this.blocklist.map((e) => ({ ...e }));
  }
  async removeBlocklistEntry(entryId: string): Promise<BlocklistEntry | null> {
    const i = this.blocklist.findIndex((e) => e.entryId === entryId);
    if (i < 0) return null;
    return { ...this.blocklist.splice(i, 1)[0]! };
  }

  readonly fraudReviews = new Map<string, FraudReviewRecord>();
  async createFraudReview(input: Omit<FraudReviewRecord, 'reviewId' | 'status' | 'decidedBy' | 'decisionReason' | 'decidedAt' | 'createdAt'>): Promise<FraudReviewRecord> {
    const rec: FraudReviewRecord = { ...input, reviewId: randomUUID(), status: 'PENDING', decidedBy: null, decisionReason: null, decidedAt: null, createdAt: new Date().toISOString() };
    this.fraudReviews.set(rec.reviewId, rec);
    return { ...rec };
  }
  async getFraudReview(reviewId: string): Promise<FraudReviewRecord | null> {
    const r = this.fraudReviews.get(reviewId);
    return r ? { ...r } : null;
  }
  async listFraudReviews(status?: FraudReviewStatus, limit = 200): Promise<FraudReviewRecord[]> {
    return [...this.fraudReviews.values()]
      .filter((r) => !status || r.status === status)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }
  async decideFraudReview(reviewId: string, decision: { status: Exclude<FraudReviewStatus, 'PENDING'>; decidedBy: string; reason: string }): Promise<FraudReviewRecord | null> {
    const r = this.fraudReviews.get(reviewId);
    if (!r || r.status !== 'PENDING') return null;
    r.status = decision.status;
    r.decidedBy = decision.decidedBy;
    r.decisionReason = decision.reason;
    r.decidedAt = new Date().toISOString();
    return { ...r };
  }

  readonly paymentDisputes = new Map<string, PaymentDisputeRecord>();
  async upsertPaymentDispute(input: Omit<PaymentDisputeRecord, 'openedAt' | 'updatedAt'>): Promise<PaymentDisputeRecord> {
    const now = new Date().toISOString();
    const existing = this.paymentDisputes.get(input.disputeId);
    const rec: PaymentDisputeRecord = { ...input, openedAt: existing?.openedAt ?? now, updatedAt: now };
    this.paymentDisputes.set(input.disputeId, rec);
    return { ...rec };
  }
  async listPaymentDisputes(limit = 200): Promise<PaymentDisputeRecord[]> {
    return [...this.paymentDisputes.values()].sort((a, b) => b.openedAt.localeCompare(a.openedAt)).slice(0, limit).map((d) => ({ ...d }));
  }

  async createAuditLog(input: {
    actorUserId: string;
    actorEmail: string;
    action: string;
    target: string;
    detail: Record<string, unknown>;
  }): Promise<AdminAuditLogDto> {
    const entry: AdminAuditLogDto = {
      auditId: randomUUID(),
      actorUserId: input.actorUserId,
      actorEmail: input.actorEmail,
      action: input.action,
      target: input.target,
      detail: { ...input.detail },
      createdAt: new Date().toISOString(),
    };
    this.auditLogs.unshift(entry);
    return { ...entry };
  }

  async listAuditLogs(limit = 100): Promise<AdminAuditLogDto[]> {
    return this.auditLogs.slice(0, limit).map((a) => ({ ...a, detail: { ...a.detail } }));
  }

  private termsAcceptances: TermsAcceptance[] = [];

  async recordTermsAcceptance(input: Omit<TermsAcceptance, 'acceptedAt'>): Promise<void> {
    if (this.termsAcceptances.some((t) => t.orderId === input.orderId && t.termsVersion === input.termsVersion)) return;
    this.termsAcceptances.push({ ...input, acceptedAt: new Date().toISOString() });
  }

  async listTermsAcceptances(orderId: string): Promise<TermsAcceptance[]> {
    return this.termsAcceptances.filter((t) => t.orderId === orderId).map((t) => ({ ...t }));
  }

  async getEmailPreferences(userId: string): Promise<EmailPreferencesDto> {
    const existing = this.emailPreferences.get(userId);
    if (existing) return { ...existing };
    return {
      mandatorySecurityAndBilling: true,
      domainRegistrationOn: true,
      dnsAndSslAlertsOn: true,
      productUpdatesOn: false,
      loginAlertsOn: true,
      updatedAt: new Date(0).toISOString(),
    };
  }

  async upsertEmailPreferences(
    userId: string,
    input: UpdateEmailPreferencesInput,
  ): Promise<EmailPreferencesDto> {
    const pref: EmailPreferencesDto = {
      mandatorySecurityAndBilling: true,
      domainRegistrationOn: input.domainRegistrationOn,
      dnsAndSslAlertsOn: input.dnsAndSslAlertsOn,
      productUpdatesOn: input.productUpdatesOn,
      loginAlertsOn: input.loginAlertsOn ?? true,
      updatedAt: new Date().toISOString(),
    };
    this.emailPreferences.set(userId, pref);
    return { ...pref };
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
    this.emailDeliveryLogs.unshift({
      deliveryId: randomUUID(),
      userId: input.userId ?? null,
      recipient: input.recipient,
      eventKey: input.eventKey,
      subject: input.subject,
      status: input.status,
      providerId: input.providerId ?? null,
      errorMessage: input.errorMessage ?? null,
      createdAt: new Date().toISOString(),
    });
  }

  async listEmailDeliveries(userId: string, limit = 50): Promise<EmailDeliveryHistoryItemDto[]> {
    return this.emailDeliveryLogs
      .filter((d) => d.userId === userId)
      .slice(0, limit)
      .map((d) => ({
        deliveryId: d.deliveryId,
        recipient: d.recipient,
        eventKey: d.eventKey,
        subject: d.subject,
        status: d.status,
        createdAt: d.createdAt,
      }));
  }

  async deleteEmailDelivery(userId: string, deliveryId: string): Promise<boolean> {
    const idx = this.emailDeliveryLogs.findIndex(
      (d) => d.userId === userId && d.deliveryId === deliveryId,
    );
    if (idx === -1) return false;
    this.emailDeliveryLogs.splice(idx, 1);
    return true;
  }

  async clearEmailDeliveries(userId: string): Promise<number> {
    let removed = 0;
    for (let i = this.emailDeliveryLogs.length - 1; i >= 0; i--) {
      if (this.emailDeliveryLogs[i]!.userId === userId) {
        this.emailDeliveryLogs.splice(i, 1);
        removed++;
      }
    }
    return removed;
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
    const item: EmailOutboxItem = {
      outboxId: randomUUID(),
      userId: input.userId ?? null,
      recipient: input.recipient,
      eventKey: input.eventKey,
      subject: input.subject,
      html: input.html,
      text: input.text,
      status: 'PENDING',
      attempts: 1,
      maxAttempts: input.maxAttempts ?? 5,
      nextAttemptAt: input.nextAttemptAt ?? new Date().toISOString(),
      lastError: input.lastError ?? null,
    };
    this.emailOutbox.push(item);
    return { ...item };
  }

  async listDueEmailOutbox(nowIso: string, limit = 25): Promise<EmailOutboxItem[]> {
    return this.emailOutbox
      .filter((i) => i.status === 'PENDING' && i.nextAttemptAt <= nowIso)
      .slice(0, limit)
      .map((i) => ({ ...i }));
  }

  async markEmailOutboxSent(outboxId: string): Promise<void> {
    const item = this.emailOutbox.find((i) => i.outboxId === outboxId);
    if (item) item.status = 'SENT';
  }

  async rescheduleEmailOutbox(input: {
    outboxId: string;
    attempts: number;
    nextAttemptAt: string;
    lastError: string;
    deadLetter: boolean;
  }): Promise<void> {
    const item = this.emailOutbox.find((i) => i.outboxId === input.outboxId);
    if (!item) return;
    item.attempts = input.attempts;
    item.nextAttemptAt = input.nextAttemptAt;
    item.lastError = input.lastError;
    if (input.deadLetter) item.status = 'DEAD_LETTER';
  }

  async findOwnerEmailByTenant(
    tenantId: string,
  ): Promise<{ userId: string; email: string; displayName: string } | null> {
    for (const u of this.users.values()) {
      if (u.tenantId === tenantId) {
        return { userId: u.userId, email: u.email, displayName: u.displayName };
      }
    }
    return null;
  }

  async createSupportTicket(
    tenantId: string,
    userId: string,
    input: CreateSupportTicketInput,
  ): Promise<SupportTicketDto> {
    const ticketId = randomUUID();
    const customerId = this.users.get(userId)?.customerId ?? tenantId;
    const reference = `#${customerId}-${this.nextCustomerSeq(customerId)}`;
    const now = new Date().toISOString();
    const ticket: SupportTicketDto & { tenantId: string; userId: string } = {
      ticketId,
      tenantId,
      userId,
      reference,
      category: input.category,
      domainName: input.domainName?.trim() || null,
      subject: input.subject.trim(),
      message: input.message.trim(),
      status: 'OPEN',
      timeline: [{ status: 'OPEN', label: 'Ticket raised', timestamp: now }],
      createdAt: now,
    };
    this.supportTickets.unshift(ticket);
    const { tenantId: _t, userId: _ignored, ...dto } = ticket;
    return dto;
  }

  async listSupportTickets(userId: string): Promise<SupportTicketDto[]> {
    return this.supportTickets
      .filter((t) => t.userId === userId)
      .map(({ tenantId: _t, userId: _ignored, ...dto }) => ({ ...dto }));
  }

  async listAllSupportTickets(limit = 100): Promise<SupportTicketDto[]> {
    return this.supportTickets
      .slice(0, limit)
      .map(({ tenantId: _t, userId: _ignored, ...dto }) => ({ ...dto }));
  }

  async addSupportTicketReply(
    ticketId: string,
    message: string,
  ): Promise<(SupportTicketDto & { tenantId: string; userId: string }) | null> {
    const ticket = this.supportTickets.find((t) => t.ticketId === ticketId);
    if (!ticket) return null;
    if (ticket.status === 'OPEN') ticket.status = 'IN_PROGRESS';
    ticket.adminNote = message.trim();
    ticket.timeline = [
      ...(ticket.timeline ?? []),
      { status: 'REPLY', label: 'Reply from support', note: message.trim(), timestamp: new Date().toISOString() },
    ];
    return { ...ticket };
  }

  async updateSupportTicketStatus(
    ticketId: string,
    status: SupportTicketDto['status'],
    note?: string,
  ): Promise<(SupportTicketDto & { tenantId: string; userId: string }) | null> {
    const ticket = this.supportTickets.find((t) => t.ticketId === ticketId);
    if (!ticket) return null;
    ticket.status = status;
    if (note?.trim()) {
      ticket.adminNote = note.trim();
    }
    const label =
      status === 'IN_PROGRESS' ? 'Review started' : status === 'RESOLVED' ? 'Resolved' : 'Reopened';
    ticket.timeline = [
      ...(ticket.timeline ?? []),
      {
        status,
        label,
        note: note?.trim() || null,
        timestamp: new Date().toISOString(),
      },
    ];
    return { ...ticket };
  }

  readonly abuseReports: AbuseReportDto[] = [];

  /** Support tickets and abuse reports of one customer share a single 1, 2, 3... sequence. */
  private nextCustomerSeq(customerId: string): number {
    const prefix = `#${customerId}-`;
    const nums = [
      ...this.supportTickets.map((t) => t.reference),
      ...this.abuseReports.map((r) => r.reference),
    ]
      .filter((ref) => ref.startsWith(prefix))
      .map((ref) => /-(\d+)$/.exec(ref)?.[1])
      .filter((n): n is string => Boolean(n))
      .map(Number);
    return (nums.length ? Math.max(...nums) : 0) + 1;
  }

  async createAbuseReport(
    input: Omit<CreateAbuseReportInput, 'website'> & {
      domainManaged: boolean;
      reporterIp: string | null;
      customerId?: string | null;
    },
  ): Promise<AbuseReportDto> {
    const now = new Date().toISOString();
    const tenant = input.customerId || 'ABU';
    const report: AbuseReportDto = {
      reportId: randomUUID(),
      reference: `#${tenant}-${this.nextCustomerSeq(tenant)}`,
      category: input.category,
      domainName: input.domainName,
      evidenceUrls: [...(input.evidenceUrls ?? [])],
      description: input.description,
      reporterName: input.reporterName?.trim() || null,
      reporterEmail: input.reporterEmail,
      reporterType: input.reporterType ?? 'public',
      domainManaged: input.domainManaged,
      status: 'OPEN',
      adminNote: null,
      timeline: [{ status: 'OPEN', label: 'Report raised', timestamp: now }],
      createdAt: now,
      updatedAt: now,
    };
    this.abuseReports.unshift(report);
    return structuredClone(report);
  }

  async listAbuseReports(limit = 100): Promise<AbuseReportDto[]> {
    return this.abuseReports.slice(0, limit).map((r) => structuredClone(r));
  }

  async listAbuseReportsByReporterEmail(email: string, limit = 100): Promise<AbuseReportDto[]> {
    const normalized = email.trim().toLowerCase();
    return this.abuseReports
      .filter((r) => r.reporterEmail.trim().toLowerCase() === normalized)
      .slice(0, limit)
      .map((r) => structuredClone(r));
  }

  async updateAbuseReport(reportId: string, status: AbuseReportStatus, adminNote?: string | null): Promise<AbuseReportDto | null> {
    const r = this.abuseReports.find((x) => x.reportId === reportId);
    if (!r) return null;
    r.status = status;
    if (adminNote !== undefined) r.adminNote = adminNote;
    const now = new Date().toISOString();
    r.updatedAt = now;
    const label =
      status === 'IN_PROGRESS'
        ? 'Review started'
        : status === 'ACTIONED'
          ? 'Actioned'
          : status === 'REJECTED'
            ? 'Rejected'
            : 'Reopened';
    r.timeline = [
      ...(r.timeline ?? []),
      {
        status,
        label,
        note: adminNote?.trim() || null,
        timestamp: now,
      },
    ];
    return structuredClone(r);
  }

  async listCoupons(): Promise<CouponDto[]> {
    return [...this.coupons.values()]
      .map((c) => ({ ...c }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getCouponByCode(code: string): Promise<CouponDto | null> {
    const normalized = code.trim().toUpperCase();
    for (const c of this.coupons.values()) {
      if (c.code === normalized) return { ...c };
    }
    return null;
  }

  async createCoupon(input: CreateCouponInput & { createdByUserId?: string | null }): Promise<CouponDto> {
    const normalized = input.code.trim().toUpperCase();
    if (await this.getCouponByCode(normalized)) {
      throw new Error(`Coupon ${normalized} already exists`);
    }
    const now = new Date().toISOString();
    const coupon: CouponDto = {
      couponId: randomUUID(),
      code: normalized,
      discountType: input.discountType,
      discountValue: input.discountValue,
      currency: input.discountType === 'FIXED' ? (input.currency ?? 'USD').toUpperCase() : null,
      minOrderMinor: input.minOrderMinor ?? 0,
      maxDiscountMinor: input.discountType === 'PERCENT' ? (input.maxDiscountMinor ?? null) : null,
      maxRedemptions: input.maxRedemptions ?? null,
      redemptionCount: 0,
      expiresAt: input.expiresAt ?? null,
      active: input.active ?? true,
      createdAt: now,
      updatedAt: now,
    };
    this.coupons.set(coupon.couponId, coupon);
    return { ...coupon };
  }

  async updateCoupon(couponId: string, patch: UpdateCouponInput): Promise<CouponDto | null> {
    const existing = this.coupons.get(couponId);
    if (!existing) return null;
    if (patch.active !== undefined) existing.active = patch.active;
    if (patch.maxDiscountMinor !== undefined) existing.maxDiscountMinor = patch.maxDiscountMinor;
    if (patch.maxRedemptions !== undefined) existing.maxRedemptions = patch.maxRedemptions;
    if (patch.expiresAt !== undefined) existing.expiresAt = patch.expiresAt;
    existing.updatedAt = new Date().toISOString();
    return { ...existing };
  }

  async incrementCouponRedemption(code: string): Promise<boolean> {
    const normalized = code.trim().toUpperCase();
    for (const c of this.coupons.values()) {
      if (c.code !== normalized) continue;
      if (!c.active) return false;
      if (c.maxRedemptions !== null && c.redemptionCount >= c.maxRedemptions) return false;
      c.redemptionCount += 1;
      c.updatedAt = new Date().toISOString();
      return true;
    }
    return false;
  }

  async decrementCouponRedemption(code: string): Promise<void> {
    const normalized = code.trim().toUpperCase();
    for (const c of this.coupons.values()) {
      if (c.code !== normalized) continue;
      c.redemptionCount = Math.max(0, c.redemptionCount - 1);
      c.updatedAt = new Date().toISOString();
      return;
    }
  }

  async getSiteTicker(): Promise<SiteTickerDto> {
    return { ...this.siteTicker, messages: [...this.siteTicker.messages] };
  }

  async upsertSiteTicker(input: UpdateSiteTickerInput): Promise<SiteTickerDto> {
    const messages = (input.messages ?? (input.message ? [input.message] : []))
      .map((m) => m.trim())
      .filter(Boolean);
    this.siteTicker = {
      enabled: input.enabled,
      message: messages[0] ?? '',
      messages,
      expiresAt: input.expiresAt ?? null,
      updatedAt: new Date().toISOString(),
    };
    return { ...this.siteTicker, messages: [...this.siteTicker.messages] };
  }

  async getAdminReports(days = 30): Promise<AdminReportsDto> {
    const windowDays = Math.max(1, Math.min(365, Math.round(days)));
    const cutoffMs = Date.now() - windowDays * 24 * 60 * 60 * 1000;
    const allOrders = [...this.orders.values()];
    const allDomains = [...this.domains.values()];

    let totalRevenueMinor = 0;
    let totalWholesaleMinor = 0;
    let capturedOrdersCount = 0;
    let refundedOrdersCount = 0;
    let renewalOrdersCount = 0;
    let renewalRevenueMinor = 0;

    const byDate = new Map<string, AdminReportRevenuePointDto>();
    const byTld = new Map<string, AdminReportTopTldDto>();
    const ensureTld = (tld: string) => {
      let row = byTld.get(tld);
      if (!row) {
        row = { tld, domainCount: 0, ordersCount: 0, revenueMinor: 0, marginMinor: 0 };
        byTld.set(tld, row);
      }
      return row;
    };

    for (const o of allOrders) {
      if (o.paymentState === 'REFUNDED') refundedOrdersCount++;
      if (o.paymentState !== 'CAPTURED') continue;
      capturedOrdersCount++;
      const wholesale = o.wholesaleTotalMinor ?? 0;
      const margin = o.totalMinor - wholesale;
      totalRevenueMinor += o.totalMinor;
      totalWholesaleMinor += wholesale;

      if (o.orderType === 'RENEW') {
        renewalOrdersCount++;
        renewalRevenueMinor += o.totalMinor;
      }

      const createdMs = new Date(o.createdAt).getTime();
      if (createdMs >= cutoffMs) {
        const day = o.createdAt.slice(0, 10);
        const point = byDate.get(day) ?? {
          date: day,
          revenueMinor: 0,
          wholesaleMinor: 0,
          marginMinor: 0,
          ordersCount: 0,
        };
        point.revenueMinor += o.totalMinor;
        point.wholesaleMinor += wholesale;
        point.marginMinor += margin;
        point.ordersCount += 1;
        byDate.set(day, point);
      }

      const dotIdx = o.domainName.indexOf('.');
      const tld = dotIdx >= 0 ? o.domainName.slice(dotIdx).toLowerCase() : o.domainName.toLowerCase();
      const tRow = ensureTld(tld);
      tRow.ordersCount += 1;
      tRow.revenueMinor += o.totalMinor;
      tRow.marginMinor += margin;
    }

    let activeDomains = 0;
    let expiredDomains = 0;
    let autoRenewEnabledCount = 0;
    for (const d of allDomains) {
      if (d.lifecycleState === 'ACTIVE') {
        activeDomains++;
        if (d.autoRenew) autoRenewEnabledCount++;
        const dotIdx = d.nameALabel.indexOf('.');
        const tld = dotIdx >= 0 ? d.nameALabel.slice(dotIdx).toLowerCase() : d.nameALabel.toLowerCase();
        ensureTld(tld).domainCount += 1;
      } else if (d.lifecycleState === 'EXPIRED') {
        expiredDomains++;
      }
    }

    const autoRenewRatePct =
      activeDomains > 0 ? Math.round((autoRenewEnabledCount / activeDomains) * 1000) / 10 : 0;
    const retainedDenom = activeDomains + expiredDomains;
    const retainedRatePct =
      retainedDenom > 0 ? Math.round((activeDomains / retainedDenom) * 1000) / 10 : 100;

    return {
      days: windowDays,
      currency: 'USD',
      summary: {
        totalRevenueMinor,
        totalWholesaleMinor,
        totalMarginMinor: totalRevenueMinor - totalWholesaleMinor,
        capturedOrdersCount,
        refundedOrdersCount,
      },
      renewalStats: {
        activeDomains,
        expiredDomains,
        autoRenewEnabledCount,
        autoRenewRatePct,
        retainedRatePct,
        renewalOrdersCount,
        renewalRevenueMinor,
      },
      revenueOverTime: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
      topTlds: [...byTld.values()]
        .sort((a, b) => b.revenueMinor - a.revenueMinor || b.domainCount - a.domainCount)
        .slice(0, 10),
    };
  }

  private mustGet(operationId: string, expectedVersion: number): Operation {
    const op = this.operations.get(operationId);
    if (!op || op.version !== expectedVersion) {
      throw new Error(`Operation ${operationId} was changed concurrently`);
    }
    return op;
  }

  async listChatbotMessages(userId: string, limit = 30): Promise<ChatbotHistoryMessage[]> {
    const list = this.chatbotMessages.get(userId) ?? [];
    return list.slice(-limit).map((m) => ({ ...m }));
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
    const existing = this.chatbotMessages.get(userId) ?? [];
    const now = new Date().toISOString();
    for (const e of entries) {
      existing.push({
        id: e.id,
        role: e.role,
        text: e.text,
        ...(e.action !== undefined ? { action: e.action } : {}),
        ...(e.feedback ? { feedback: e.feedback } : {}),
        createdAt: now,
      });
    }
    this.chatbotMessages.set(userId, existing.slice(-60));
  }

  async updateChatbotFeedback(userId: string, messageId: string, feedback: 'up' | 'down' | null): Promise<void> {
    const list = this.chatbotMessages.get(userId);
    if (!list) return;
    const item = list.find((m) => m.id === messageId);
    if (item) {
      if (feedback) item.feedback = feedback;
      else delete item.feedback;
    }
  }

  async clearChatbotMessages(userId: string): Promise<void> {
    this.chatbotMessages.delete(userId);
  }
}

function stripOrderKey(
  o: OrderDto & { idempotencyKey: string; stripePaymentMethodId?: string | null },
): OrderDto {
  const { idempotencyKey: _ignored, stripePaymentMethodId: _pm, ...rest } = o;
  return { ...rest };
}

function stripAddon(a: OrderAddonDto & { tenantId: string; externalRef: string | null }): OrderAddonDto {
  const { tenantId: _t, externalRef: _e, ...rest } = a;
  return { ...rest };
}
