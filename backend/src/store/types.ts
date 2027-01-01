import type { AddonPricingRuleRecord } from '../domain/addons.js';
import type {
  BulkItemStatus,
  BulkJobDto,
  BulkJobItemDto,
  BulkJobKind,
  BulkJobStatus,
  AddonKey,
  AdminAuditLogDto,
  AdminReportsDto,
  OrderAddonDto,
  OrderAddonStatus,
  QuoteAddonLineDto,
  UpdateAddonPricingRuleInput,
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
  StarterPageContent,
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
  TaxSummaryDto,
  QuoteIntroDto,
  UpsertIntroOfferInput,
  UpdateCouponInput,
  UpdateEmailPreferencesInput,
  UpdateSiteTickerInput,
} from '@zoiko/shared';

export type OperationState =
  | 'ACCEPTED'
  | 'QUEUED'
  | 'SUBMITTING'
  | 'PENDING_EXTERNAL'
  | 'UNKNOWN_OUTCOME'
  | 'CONFIRMED'
  | 'REJECTED'
  | 'REVIEW_REQUIRED'
  | 'CANCELED';

export type OperationAction = 'register' | 'renew' | 'transfer' | 'restore';

export interface Operation {
  operationId: string;
  tenantId: string;
  idempotencyKey: string;
  requestHash: string;
  action: OperationAction;
  nameALabel: string;
  domainId: string | null;
  accountId: string;
  state: OperationState;
  years: number;
  priceMinor: number;
  currency: string;
  /** Customer's auto-renew preference to apply when the operation completes. */
  autoRenew: boolean;
  externalRef: string | null;
  reason: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface NewOperation {
  tenantId: string;
  idempotencyKey: string;
  requestHash: string;
  action: OperationAction;
  nameALabel: string;
  domainId?: string | null;
  accountId: string;
  state: OperationState;
  years: number;
  priceMinor: number;
  currency: string;
  autoRenew?: boolean;
}

export interface DomainRecord {
  domainId: string;
  tenantId: string;
  nameALabel: string;
  nameULabel: string;
  lifecycleState: string;
  expiresAt: string | null;
  sponsorId: string | null;
  accountId: string | null;
  epoch: number | null;
  autoRenew: boolean;
  registrarLock: boolean;
  transferLockUntil?: string | null;
  dnssecEnabled: boolean;
  privacyEnabled: boolean;
  nameservers?: string[];
  contacts?: DomainContactsDto;
  dnssecDsRecords?: DnssecDsRecordDto[];
  holdType?: DomainHoldType | null;
  holdReason?: string | null;
  holdBy?: string | null;
  holdAt?: string | null;
  lastWdrpSentAt?: string | null;
}

export interface ConfirmRegistration {
  operationId: string;
  tenantId: string;
  nameALabel: string;
  nameULabel: string;
  accountId: string;
  sponsorId: string;
  externalRef: string;
  expiresAt?: string;
  source: string;
  autoRenew?: boolean;
}

export interface ConfirmRenewal {
  operationId: string;
  domainId: string;
  externalRef: string;
  expiresAt?: string;
}

export interface RegistrarAccountRecord {
  accountId: string;
  providerId: string;
  sponsorId: string;
  mode: 'WHOLESALE' | 'DIRECT' | 'SYNTHETIC';
  environment: 'SANDBOX' | 'PRODUCTION' | 'TEST';
}

export interface StoredUser extends AuthUser {
  passwordHash: string;
  role: 'customer' | 'admin';
  stripeCustomerId?: string | null;
  registrarContactHandle?: string | null;
  totpSecret?: string | null;
  /** Set while an admin has suspended the account (sign-in and sessions are blocked). */
  suspendedAt?: string | null;
  suspendedReason?: string | null;
  suspendedBy?: string | null;
  /** Set by an admin; the customer is not charged tax. Needs a tax ID on file and a written reason. */
  taxExempt?: boolean;
  taxExemptReason?: string | null;
  taxExemptBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateUserInput {
  tenantId: string;
  customerId: string;
  email: string;
  passwordHash: string;
  displayName: string;
  firstName?: string;
  lastName?: string;
  accountType?: 'personal' | 'business';
  companyName?: string;
  country?: string;
  phone?: string;
  secondaryPhone?: string | null;
  defaultCurrency?: string;
  addressLine1?: string;
  city?: string;
  stateRegion?: string;
  postalCode?: string;
  emailVerified?: boolean;
  onboardingCompleted?: boolean;
  twoFactorEnabled?: boolean;
  twoFactorMethod?: 'authenticator' | 'email';
  role?: 'customer' | 'admin';
}

export interface UpdateUserPatch {
  /** null clears it (personal accounts). */
  taxId?: string | null;
  passwordHash?: string;
  tenantId?: string;
  customerId?: string;
  displayName?: string;
  firstName?: string;
  lastName?: string;
  accountType?: 'personal' | 'business';
  companyName?: string;
  country?: string;
  phone?: string;
  secondaryPhone?: string | null;
  defaultCurrency?: string;
  addressLine1?: string;
  city?: string;
  stateRegion?: string;
  postalCode?: string;
  emailVerified?: boolean;
  onboardingCompleted?: boolean;
  twoFactorEnabled?: boolean;
  twoFactorMethod?: 'authenticator' | 'email' | null;
  role?: 'customer' | 'admin';
  stripeCustomerId?: string | null;
  registrarContactHandle?: string | null;
  totpSecret?: string | null;
  username?: string | null;
  passwordUpdatedAt?: string | null;
}

export interface StoredTwoFactorChallenge {
  challengeId: string;
  userId: string;
  tokenHash: string;
  rememberMe: boolean;
  attempts: number;
  expiresAt: string;
  consumedAt: string | null;
  createdAt: string;
}

export interface StoredOtpChallenge {
  challengeId: string;
  email: string;
  purpose: 'signup_verify' | 'password_reset' | 'step_up';
  codeHash: string;
  attempts: number;
  expiresAt: string;
  consumedAt: string | null;
  createdAt: string;
}

/** ZD-ABU-7K2Q9X: unguessable reference given to the reporter. */
export function abuseReference(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `ZD-ABU-${Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')}`;
}

/** INV-2026-000042 / CN-2026-000003 */
export function formatInvoiceNumber(kind: InvoiceKind, year: number, n: number): string {
  return `${kind === 'INVOICE' ? 'INV' : 'CN'}-${year}-${String(n).padStart(6, '0')}`;
}

export interface NewInvoiceInput {
  tenantId: string;
  /** Exactly one of orderId / mailChargeId / zalfieChargeId is set. */
  orderId: string | null;
  mailChargeId?: string | null;
  zalfieChargeId?: string | null;
  kind: InvoiceKind;
  currency: string;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  snapshot: InvoiceSnapshot;
}

/** The tax calculated for one card authorization, split per quote. */
export interface PaymentTaxRecord {
  paymentIntentId: string;
  tenantId: string;
  calculationId: string | null;
  currency: string;
  subtotalMinor: number;
  taxMinor: number;
  perQuote: Record<string, { netMinor: number; taxMinor: number }>;
  summary: TaxSummaryDto & { customerCountry: string | null };
  transactionId: string | null;
}

export interface NewQuoteInput {
  tenantId: string;
  userId: string;
  domainALabel: string;
  domainULabel: string;
  tld: string;
  operation: 'REGISTER' | 'RENEW' | 'ADDON' | 'TRANSFER' | 'RESTORE';
  years: number;
  unitPriceMinor: number;
  renewalMinor: number;
  totalMinor: number;
  addons?: QuoteAddonLineDto[];
  addonsTotalMinor?: number;
  wholesaleUnitMinor?: number | null;
  commissionBps?: number | null;
  currency: string;
  premium: boolean;
  sponsorId: string;
  quoteHash: string;
  expiresAt: string;
  intro?: QuoteIntroDto | null;
}

export interface NewOrderInput {
  /** Hold for fraud review: set when the checkout tripped a risk rule. */
  fraudHold?: boolean;
  tenantId: string;
  userId: string;
  quoteId: string;
  idempotencyKey: string;
  domainName: string;
  years: number;
  totalMinor: number;
  addonsTotalMinor?: number;
  wholesaleTotalMinor?: number | null;
  commissionBps?: number | null;
  currency: string;
  autoRenew: boolean;
  paymentState: OrderPaymentState;
  fulfillmentState: OrderFulfillmentState;
  consentVersion: string;
  stripePaymentIntentId?: string | null;
  stripePaymentMethodId?: string | null;
  couponCode?: string | null;
  discountMinor?: number;
  taxMinor?: number;
  tax?: OrderTaxDto | null;
}

export interface NewNotificationInput {
  tenantId: string;
  category: NotificationDto['category'];
  title: string;
  detail: string;
  targetRoute: string;
  actionRequired?: boolean;
}

/** Raised when another unresolved registration for the same name already exists. */
export class OpenOperationConflict extends Error {}

export interface NewOrderAddonInput {
  orderId: string;
  tenantId: string;
  domainId: string | null;
  domainALabel: string;
  addonKey: AddonKey;
  displayName: string;
  category: QuoteAddonLineDto['category'];
  wholesaleMinor: number;
  retailMinor: number;
  currency: string;
}

export interface OrderAddonPatch {
  status?: OrderAddonStatus;
  domainId?: string | null;
  externalRef?: string | null;
  failureReason?: string | null;
}

/** SSL certificate including the registrar reference (never sent to customers). */
export type AutoRenewOutcome =
  | 'RENEWED'
  | 'PENDING'
  | 'PAYMENT_FAILED'
  | 'NO_PAYMENT_METHOD'
  | 'REGISTRAR_FAILED'
  | 'ERROR';

export interface AutoRenewAttempt {
  domainId: string;
  tenantId: string;
  expiresAt: string;
  outcome: AutoRenewOutcome;
  detail: string | null;
  orderId: string | null;
  attemptedAt: string;
}

/** A domain's starter website: the owner's draft and the version visitors see. */
export interface StarterPageRecord {
  /** The project's own id (the same as `domainId` for sites made before projects existed). */
  projectId: string;
  /** Null while the project is only a draft; set when it is attached to a domain at publish. */
  domainId: string | null;
  tenantId: string;
  draft: StarterPageContent;
  /** Null until first published, and again after unpublishing. */
  published: StarterPageContent | null;
  publishedAt: string | null;
  /** Set by an admin after an abuse report: the page is not served and cannot be published. */
  suspendedAt: string | null;
  suspendedBy: string | null;
  suspendedReason: string | null;
  /** The version that was live before `published` (or before the page was taken offline). */
  previousPublished: StarterPageContent | null;
  previousPublishedAt: string | null;
  rulesAcceptedAt: string | null;
  rulesVersion: string | null;
  /** Goes up on every change to the draft. */
  draftVersion: number;
  draftUpdatedAt: string;
  updatedAt: string;
}

/** One line of the project list. */
export interface StarterProjectRow {
  projectId: string;
  domainId: string | null;
  siteTitle: string;
  live: boolean;
  updatedAt: string;
}

/** A website whose domain is not active, for clean-up. */
export interface StarterPageLifecycleRow {
  domainId: string;
  tenantId: string;
  nameALabel: string;
  lifecycleState: string;
  expiresAt: string | null;
}

/** One row of the admin website list. */
export interface AdminStarterPageRow {
  domainId: string;
  tenantId: string;
  domainName: string;
  status: 'LIVE' | 'DRAFT' | 'SUSPENDED';
  siteTitle: string;
  headline: string;
  publishedAt: string | null;
  suspendedAt: string | null;
  suspendedBy: string | null;
  suspendedReason: string | null;
  updatedAt: string;
}

/** One background lifecycle pass (scheduled, or run by an admin). */
export interface JobRunRecord {
  runId: string;
  trigger: 'scheduled' | 'manual';
  /** Steps that ran; empty = the full pass. */
  steps: string[];
  startedBy: string | null;
  startedAt: string;
  durationMs: number;
  status: 'OK' | 'ERRORS' | 'FAILED';
  summary: Record<string, unknown>;
  errors: string[];
}

/** One recorded registrar API call (see registrar_api_log). */
export interface RegistrarCallRecord {
  logId: string;
  at: string;
  accountId: string;
  method: string;
  operation: string;
  status: number | null;
  ok: boolean;
  durationMs: number;
  error: string | null;
}

export interface RegistrarCallStats {
  total: number;
  failed: number;
  avgMs: number;
  p95Ms: number;
  maxMs: number;
  byOperation: Array<{ operation: string; total: number; failed: number; avgMs: number }>;
}

/** An auto-renew attempt with the domain it was for. */
export interface AutoRenewAttemptRow extends AutoRenewAttempt {
  domainName: string;
  /** The domain's expiry now; a later date than expiresAt means it was renewed since. */
  domainExpiresAt: string | null;
  domainAutoRenew: boolean;
}

export interface EmailOutboxItem {
  outboxId: string;
  userId: string | null;
  recipient: string;
  eventKey: string;
  subject: string;
  html: string;
  text: string;
  status: 'PENDING' | 'SENT' | 'DEAD_LETTER';
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string;
  lastError: string | null;
}

/** One line in a customer's account-credit ledger (positive = credit given, negative = used or removed). */
export interface AccountCreditEntry {
  creditId: string;
  userId: string;
  amountMinor: number;
  currency: string;
  reason: string;
  actorEmail: string;
  createdAt: string;
}

export type BlocklistKind = 'email' | 'email_domain' | 'ip' | 'domain';

export interface BlocklistEntry {
  entryId: string;
  kind: BlocklistKind;
  value: string;
  reason: string;
  createdBy: string;
  createdAt: string;
}

export type FraudReviewStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';

/** A checkout held for an admin's decision. */
export interface FraudReviewRecord {
  reviewId: string;
  tenantId: string;
  userId: string | null;
  orderIds: string[];
  paymentIntentId: string | null;
  reasons: string[];
  totalMinor: number;
  currency: string;
  clientIp: string | null;
  status: FraudReviewStatus;
  decidedBy: string | null;
  decisionReason: string | null;
  decidedAt: string | null;
  createdAt: string;
}

/** A chargeback reported by Stripe. */
export interface PaymentDisputeRecord {
  disputeId: string;
  tenantId: string;
  orderId: string | null;
  paymentIntentId: string | null;
  amountMinor: number;
  currency: string;
  reason: string | null;
  status: string;
  evidenceDueBy: string | null;
  openedAt: string;
  updatedAt: string;
}

/** Internal admin note about a customer. */
export interface AdminCustomerNote {
  noteId: string;
  userId: string;
  authorEmail: string;
  note: string;
  createdAt: string;
}

export interface InternalTransferRecord {
  id: string;
  domainId: string;
  domainName: string;
  fromTenantId: string;
  toTenantId: string;
  recipientCustomerId: string;
  recipientEmail: string;
  updateRegistrantDetails: boolean;
  acceptedTerms: boolean;
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'CANCELLED';
  createdAt: string;
  resolvedAt: string | null;
}

export interface Store {
  ensureAccount(acc: RegistrarAccountRecord): Promise<void>;
  findOperationByKey(tenantId: string, key: string): Promise<Operation | null>;
  createOperation(op: NewOperation): Promise<{ op: Operation; created: boolean }>;
  getOperation(tenantId: string, operationId: string): Promise<Operation | null>;
  listOperations(tenantId: string): Promise<Operation[]>;
  /** Cross-tenant scan for background jobs: operations in `states` not touched since `updatedBefore`. */
  listStaleOperations(input: {
    states: OperationState[];
    updatedBefore: string;
    limit: number;
  }): Promise<Operation[]>;
  /** ACTIVE domains (all tenants) with a known expiry before `before`, soonest first. */
  listDomainsExpiringBefore(before: string, limit: number): Promise<DomainRecord[]>;
  /** Atomically claim a reminder slot. Returns false if it was already claimed. */
  claimExpiryReminder(domainId: string, expiresAt: string, daysBefore: number): Promise<boolean>;
  /** null = never decided. */
  getParking(tenantId: string, domainId: string): Promise<boolean | null>;
  setParking(tenantId: string, domainId: string, enabled: boolean): Promise<void>;

  // Starter website: edits go to `draft`; visitors only ever see `published`.
  getStarterPage(tenantId: string, domainId: string): Promise<StarterPageRecord | null>;
  /**
   * Create or replace the draft. Null when the tenant does not own the domain. Never touches `published`.
   * With `expectedVersion`, the save only happens if the draft is still at that version; otherwise 'CONFLICT'.
   */
  saveStarterDraft(
    tenantId: string,
    domainId: string,
    content: StarterPageContent,
    expectedVersion?: number,
  ): Promise<StarterPageRecord | null | 'CONFLICT'>;
  /** Copy the draft to `published` in one statement. Null when there is no page. */
  publishStarterPage(
    tenantId: string,
    domainId: string,
    opts?: { rulesVersion?: string; keepPrevious?: boolean },
  ): Promise<StarterPageRecord | null>;
  /** Swap the live version with the previous one. Null when there is no page or no previous version. */
  restorePreviousStarterPage(tenantId: string, domainId: string): Promise<StarterPageRecord | null>;
  /** Take the page offline but keep the draft (the live version becomes the previous one). Null when there is no page. */
  unpublishStarterPage(tenantId: string, domainId: string): Promise<StarterPageRecord | null>;
  /** Replace the draft with the live version. Null when nothing is published. */
  revertStarterDraft(tenantId: string, domainId: string): Promise<StarterPageRecord | null>;
  deleteStarterPage(tenantId: string, domainId: string): Promise<boolean>;
  /** Account erasure: removes every website draft and published page of the tenant, plus its AI usage counts. Returns the domains that had a page. */
  eraseStarterDataForTenant(tenantId: string): Promise<{ domainIds: string[]; usageRowsRemoved: number }>;
  /** Admin: any tenant's page by domain. */
  getStarterPageByDomain(domainId: string): Promise<StarterPageRecord | null>;
  /** Every project of the account (drafts without a domain included), newest first. */
  listStarterProjects(tenantId: string): Promise<StarterProjectRow[]>;
  /** Attach a draft project to a domain of the same account. Returns null when the domain is already used by another project or is not theirs. */
  attachStarterProject(tenantId: string, projectId: string, domainId: string): Promise<StarterPageRecord | null>;
  /** Take a project off its domain again (used when publishing fails right after attaching). */
  detachStarterProject(tenantId: string, projectId: string): Promise<void>;
  /** Makes the project's one live share link (replacing an older one) and drops expired links. */
  createStarterShareLink(tenantId: string, projectId: string, code: string, expiresAt: Date): Promise<void>;
  /** A share link that has not expired, or null. */
  getStarterShareLink(code: string): Promise<{ tenantId: string; projectId: string; expiresAt: Date } | null>;
  /** Admin: suspend (with who and why) or restore (null). Null when there is no page. */
  setStarterPageSuspension(domainId: string, suspension: { by: string; reason: string } | null): Promise<StarterPageRecord | null>;
  /** Websites on domains that are not active (expired, transferred away, released). */
  listStarterPagesOnInactiveDomains(): Promise<StarterPageLifecycleRow[]>;
  /** Count one AI drafting request for today, unless the customer is already at `dailyLimit`. */
  reserveWebsiteAiGeneration(tenantId: string, day: string, dailyLimit: number): Promise<{ ok: boolean; used: number }>;
  /** Give a reserved request back (the AI could not be used), never below zero. */
  releaseWebsiteAiGeneration(tenantId: string, day: string): Promise<void>;
  /** Add the estimated cost (millionths of a US dollar) of a request that reached the AI provider. */
  addWebsiteAiCost(tenantId: string, day: string, costMicros: number): Promise<void>;
  getWebsiteAiUsed(tenantId: string, day: string): Promise<number>;
  /** Count `count` AI pictures for today, all or none, unless that would pass `dailyLimit`. */
  reserveWebsiteAiImages(tenantId: string, day: string, count: number, dailyLimit: number): Promise<{ ok: boolean; used: number }>;
  /** Give back pictures that were reserved but not drawn, never below zero. */
  releaseWebsiteAiImages(tenantId: string, day: string, count: number): Promise<void>;
  getWebsiteAiImagesUsed(tenantId: string, day: string): Promise<number>;
  /** Estimated spend over a whole month ('YYYY-MM'), all customers. */
  websiteAiMonthSpendMicros(month: string): Promise<number>;
  /** Admin: every customer's websites, newest change first. */
  listStarterPagesForAdmin(q: { status?: AdminStarterPageRow['status']; search?: string; limit: number }): Promise<AdminStarterPageRow[]>;
  /** Active or not, any tenant: used by the public forwarding server. */
  findDomainByName(aLabel: string): Promise<DomainRecord | null>;
  createBulkJob(input: NewBulkJobInput): Promise<BulkJobDto>;
  updateBulkJobItems(tenantId: string, jobId: string, updates: BulkJobItemUpdate[]): Promise<void>;
  getBulkJob(tenantId: string, jobId: string): Promise<BulkJobDto | null>;
  listBulkJobs(tenantId: string, limit: number): Promise<BulkJobDto[]>;
  /** Claim a registrant-verification reminder slot; false if already sent. */
  claimVerificationReminder(domainId: string, key: string): Promise<boolean>;
  /** Undo a claim when the reminder could not be delivered, so the next run retries it. */
  releaseExpiryReminder(domainId: string, expiresAt: string, daysBefore: number): Promise<void>;
  recordAutoRenewAttempt(input: Omit<AutoRenewAttempt, 'attemptedAt'>): Promise<void>;
  /** Cross-tenant: attempts since a date, newest first (admin Jobs tab). */
  listRecentAutoRenewAttempts(since: string, limit: number): Promise<AutoRenewAttemptRow[]>;
  recordRegistrarCalls(entries: Array<Omit<RegistrarCallRecord, 'logId'>>): Promise<void>;
  listRegistrarCalls(opts: { failedOnly?: boolean; minDurationMs?: number; limit: number }): Promise<RegistrarCallRecord[]>;
  registrarCallStats(since: string): Promise<RegistrarCallStats>;
  pruneRegistrarCalls(before: string): Promise<number>;
  getRegistrarSetting<T>(key: string): Promise<T | null>;
  setRegistrarSetting(key: string, value: unknown, updatedBy: string | null): Promise<void>;
  recordJobRun(input: Omit<JobRunRecord, 'runId'>): Promise<JobRunRecord>;
  listJobRuns(limit: number): Promise<JobRunRecord[]>;
  /** Deletes runs older than the date; returns how many. */
  pruneJobRuns(before: string): Promise<number>;
  listAutoRenewAttempts(domainId: string, expiresAt: string): Promise<AutoRenewAttempt[]>;
  /** Most recent card on this tenant's paid orders (candidate for off-session renewals). */
  findReusablePaymentMethod(tenantId: string): Promise<string | null>;
  updateOperation(
    operationId: string,
    expectedVersion: number,
    patch: { state: OperationState; reason?: string | null; externalRef?: string | null },
  ): Promise<Operation>;
  confirmRegistration(c: ConfirmRegistration, expectedVersion: number): Promise<Operation>;
  confirmRenewal(c: ConfirmRenewal, expectedVersion: number): Promise<Operation>;
  listDomains(tenantId: string): Promise<DomainRecord[]>;
  reassignDomainTenant(domainId: string, newTenantId: string, transferLockUntil?: string | null): Promise<DomainRecord | null>;
  createInternalTransfer(input: {
    domainId: string;
    domainName: string;
    fromTenantId: string;
    toTenantId: string;
    recipientCustomerId: string;
    recipientEmail: string;
    updateRegistrantDetails: boolean;
    acceptedTerms: boolean;
  }): Promise<InternalTransferRecord>;
  listInternalTransfers(tenantId: string): Promise<InternalTransferRecord[]>;
  getInternalTransfer(id: string): Promise<InternalTransferRecord | null>;
  /** Resolve only if still PENDING (conditional) — returns null if already resolved by a concurrent action. */
  resolveInternalTransfer(id: string, status: 'ACCEPTED' | 'DECLINED' | 'CANCELLED'): Promise<InternalTransferRecord | null>;
  /** Atomically claim a PENDING transfer for acceptance (sets ACCEPTED); null if already resolved. */
  claimInternalTransfer(id: string): Promise<InternalTransferRecord | null>;
  /** Release a claimed (ACCEPTED) transfer back to PENDING if the accept could not complete. */
  releaseInternalTransfer(id: string): Promise<InternalTransferRecord | null>;
  /** The open (PENDING) internal transfer for a domain, if any — used to block duplicates. */
  findPendingInternalTransferByDomain(domainId: string): Promise<InternalTransferRecord | null>;
  getDomain(tenantId: string, domainId: string): Promise<DomainRecord | null>;
  updateDomainSettings(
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
  ): Promise<DomainRecord | null>;

  // DNS records, child NS, redirects, SSL, history & immutable activity logs
  listDnsRecords(tenantId: string, domainId: string): Promise<DnsRecordDto[]>;
  createDnsRecord(input: {
    tenantId: string;
    domainId: string;
    type: DnsRecordType;
    name: string;
    value: string;
    ttl: number;
    priority: number | null;
  }): Promise<DnsRecordDto>;
  updateDnsRecord(
    tenantId: string,
    domainId: string,
    recordId: string,
    patch: Partial<{ type: DnsRecordType; name: string; value: string; ttl: number; priority: number | null }>,
  ): Promise<DnsRecordDto | null>;
  deleteDnsRecord(tenantId: string, domainId: string, recordId: string): Promise<boolean>;
  replaceDnsRecords(
    tenantId: string,
    domainId: string,
    records: Array<{ type: DnsRecordType; name: string; value: string; ttl: number; priority: number | null }>,
  ): Promise<DnsRecordDto[]>;

  listChildNameservers(tenantId: string, domainId: string): Promise<ChildNameserverDto[]>;
  upsertChildNameserver(input: {
    tenantId: string;
    domainId: string;
    hostname: string;
    ipAddresses: string[];
  }): Promise<ChildNameserverDto>;
  deleteChildNameserver(tenantId: string, domainId: string, childNsId: string): Promise<ChildNameserverDto | null>;

  listRedirects(tenantId: string, domainId: string): Promise<DomainRedirectDto[]>;
  findRedirectForHost(domainALabel: string, sourceHost: string): Promise<DomainRedirectDto | null>;
  upsertRedirect(input: {
    tenantId: string;
    domainId: string;
    sourceHost: string;
    targetUrl: string;
    redirectType: 301 | 302;
    forwardPath: boolean;
  }): Promise<DomainRedirectDto>;
  deleteRedirect(tenantId: string, domainId: string, redirectId: string): Promise<boolean>;


  createDnsHistory(input: {
    tenantId: string;
    domainId: string;
    actorUserId: string;
    actorEmail: string;
    changeType: string;
    summary: string;
    snapshot: DnsRecordDto[];
  }): Promise<DnsHistoryEntryDto>;
  listDnsHistory(tenantId: string, domainId: string, limit?: number): Promise<DnsHistoryEntryDto[]>;
  getDnsHistoryEntry(tenantId: string, domainId: string, historyId: string): Promise<DnsHistoryEntryDto | null>;

  createDomainActivityLog(input: {
    tenantId: string;
    domainId: string;
    actorUserId: string;
    actorEmail: string;
    category: DomainActivityCategory;
    action: string;
    summary: string;
    detail?: Record<string, unknown>;
  }): Promise<DomainActivityLogDto>;
  listDomainActivityLogs(tenantId: string, domainId: string, limit?: number): Promise<DomainActivityLogDto[]>;

  // Auth, sessions & OTP
  findUserByEmail(email: string): Promise<StoredUser | null>;
  findUserById(userId: string): Promise<StoredUser | null>;
  findUserByCustomerId(customerId: string): Promise<StoredUser | null>;
  findUserByUsername(username: string): Promise<StoredUser | null>;
  listOAuthConnections(userId: string): Promise<OAuthConnectionDto[]>;
  upsertOAuthConnection(input: {
    userId: string;
    provider: SocialProvider;
    providerUserId: string;
    providerEmail: string;
    displayName?: string | null;
  }): Promise<OAuthConnectionDto>;
  revokeOAuthConnection(userId: string, connectionId: string): Promise<boolean>;
  createUser(input: CreateUserInput): Promise<StoredUser>;
  updateUser(userId: string, patch: UpdateUserPatch): Promise<StoredUser>;
  createSession(
    userId: string,
    tokenHash: string,
    expiresAt: string,
    meta?: { deviceName?: string; userAgent?: string; ipAddress?: string; location?: string },
  ): Promise<void>;
  findSessionByTokenHash(
    tokenHash: string,
  ): Promise<{ sessionId: string; user: StoredUser; expiresAt: string } | null>;
  listActiveUserSessions(userId: string): Promise<
    Array<{
      sessionId: string;
      tokenHash: string;
      deviceName: string | null;
      ipAddress: string | null;
      location: string | null;
      createdAt: string;
      expiresAt: string;
    }>
  >;
  revokeSessionByTokenHash(tokenHash: string): Promise<void>;
  /** Pushes a live session's expiry later (never earlier). */
  extendSessionExpiry(tokenHash: string, expiresAt: string): Promise<void>;
  revokeUserSessionById(userId: string, sessionId: string): Promise<boolean>;
  revokeAllUserSessions(userId: string, exceptTokenHash?: string): Promise<void>;
  /** All administrator accounts (newest first). */
  listAdminUsers(): Promise<StoredUser[]>;
  setAdminRole(userId: string, adminRole: 'super_admin' | 'support' | 'finance'): Promise<StoredUser>;
  /** Turn an admin back into a normal customer: role -> 'customer' and admin_role cleared. */
  revokeAdmin(userId: string): Promise<StoredUser>;
  /** Suspends (reason + admin) or reactivates (null) an account. Suspension also ends every session. */
  setUserSuspension(userId: string, suspension: { reason: string; by: string } | null): Promise<StoredUser>;
  createOtpChallenge(input: {
    email: string;
    purpose: 'signup_verify' | 'password_reset' | 'step_up';
    codeHash: string;
    expiresAt: string;
  }): Promise<void>;
  getLatestOtpChallenge(
    email: string,
    purpose: 'signup_verify' | 'password_reset' | 'step_up',
  ): Promise<StoredOtpChallenge | null>;
  incrementOtpAttempts(challengeId: string): Promise<number>;
  consumeOtpChallenge(challengeId: string): Promise<void>;
  createTwoFactorChallenge(input: {
    userId: string;
    tokenHash: string;
    rememberMe: boolean;
    expiresAt: string;
  }): Promise<void>;
  findTwoFactorChallengeByTokenHash(tokenHash: string): Promise<StoredTwoFactorChallenge | null>;
  incrementTwoFactorAttempts(challengeId: string): Promise<number>;
  consumeTwoFactorChallenge(challengeId: string): Promise<void>;

  // Quotes & orders
  createQuote(input: NewQuoteInput): Promise<QuoteDto>;
  getQuote(tenantId: string, quoteId: string): Promise<QuoteDto | null>;
  /** Save registry answers on an open (unconsumed, unexpired) quote. */
  setQuoteRegistryData(tenantId: string, quoteId: string, data: RegistryData): Promise<QuoteDto | null>;
  consumeQuote(tenantId: string, quoteId: string): Promise<QuoteDto | null>;
  findOrderByKey(tenantId: string, idempotencyKey: string): Promise<OrderDto | null>;
  createOrder(input: NewOrderInput): Promise<{ order: OrderDto; created: boolean }>;
  updateOrder(
    tenantId: string,
    orderId: string,
    patch: {
      paymentState?: OrderPaymentState;
      fulfillmentState?: OrderFulfillmentState;
      operationId?: string | null;
      domainId?: string | null;
      stripePaymentIntentId?: string | null;
      stripePaymentMethodId?: string | null;
      /** Total refunded so far (price + tax). */
      refundedMinor?: number;
      fraudHold?: boolean;
      /** Compare-and-set: only update when the order is still in this payment state. */
      expectPaymentState?: OrderPaymentState;
      /** Compare-and-set: only update when refundedMinor still has this value (guards parallel partial refunds). */
      expectRefundedMinor?: number;
    },
  ): Promise<OrderDto | null>;
  listOrders(tenantId: string): Promise<OrderDto[]>;
  getOrder(tenantId: string, orderId: string): Promise<OrderDto | null>;
  findOrderByOperation(tenantId: string, operationId: string): Promise<OrderDto | null>;
  findOrdersByPaymentIntent(paymentIntentId: string): Promise<OrderDto[]>;
  recordStripeWebhookEvent(eventId: string, eventType: string): Promise<boolean>;
  forgetStripeWebhookEvent(eventId: string): Promise<void>;

  // Admin: pricing, oversight & audit log
  listPricingRules(): Promise<TldPricingRuleDto[]>;
  listIntroOffers(): Promise<IntroOfferDto[]>;
  savePaymentTax(record: PaymentTaxRecord): Promise<void>;
  /**
   * Issue the invoice / credit note for an order with the next gap-free number for its year.
   * Idempotent: returns the existing document when one was already issued.
   */
  issueInvoice(input: NewInvoiceInput): Promise<InvoiceDto>;
  getInvoice(tenantId: string, orderId: string, kind: InvoiceKind): Promise<InvoiceDto | null>;
  listInvoicesForOrders(orderIds: string[]): Promise<InvoiceDto[]>;
  getMailChargeInvoice(tenantId: string, mailChargeId: string, kind: InvoiceKind): Promise<InvoiceDto | null>;
  getZalfieChargeInvoice(tenantId: string, zalfieChargeId: string, kind: InvoiceKind): Promise<InvoiceDto | null>;
  /** Invoice numbers for a set of Zalfie charges, keyed by charge. */
  listInvoicesForZalfieCharges(zalfieChargeIds: string[]): Promise<Array<InvoiceDto & { zalfieChargeId: string }>>;
  listInvoicesForMailCharges(mailChargeIds: string[]): Promise<InvoiceDto[]>;
  /** Card chosen for automatic renewals (a Stripe PaymentMethod ID), or null. */
  getDefaultPaymentMethod(tenantId: string): Promise<string | null>;
  setDefaultPaymentMethod(tenantId: string, paymentMethodId: string | null): Promise<void>;
  getPaymentTax(paymentIntentId: string): Promise<PaymentTaxRecord | null>;
  setPaymentTaxTransaction(paymentIntentId: string, transactionId: string): Promise<void>;
  getIntroOffer(tld: string): Promise<IntroOfferDto | null>;
  upsertIntroOffer(tld: string, input: UpsertIntroOfferInput, updatedBy: string): Promise<IntroOfferDto>;
  deleteIntroOffer(tld: string): Promise<boolean>;
  /** Consumed quotes in this workspace for `tld` that had the intro price applied. */
  countIntroRedemptions(tenantId: string, tld: string): Promise<number>;
  listAddonPricingRules(): Promise<AddonPricingRuleRecord[]>;
  updateAddonPricingRule(
    addonKey: AddonKey,
    patch: UpdateAddonPricingRuleInput,
    updatedBy: string,
  ): Promise<AddonPricingRuleRecord | null>;
  /** Record a registrar-fetched wholesale price (REGISTRAR-sourced rules only). */
  /** Replace a quote's add-on lines and total; only while the quote is unconsumed and unexpired. */
  setQuoteAddons(
    tenantId: string,
    quoteId: string,
    addons: QuoteAddonLineDto[],
    addonsTotalMinor: number,
    totalMinor: number,
  ): Promise<QuoteDto | null>;
  createOrderAddons(rows: NewOrderAddonInput[]): Promise<OrderAddonDto[]>;
  listOrderAddons(tenantId: string, orderId: string): Promise<OrderAddonDto[]>;
  listDomainAddons(tenantId: string, domainId: string): Promise<OrderAddonDto[]>;
  updateOrderAddon(tenantId: string, orderAddonId: string, patch: OrderAddonPatch): Promise<OrderAddonDto | null>;
  upsertPricingRule(input: {
    tld: string;
    commissionBps: number;
    minMarginMinor: number;
    transferPriceMinor?: number | null;
    roundingMode: PricingRoundingMode;
    active: boolean;
    updatedBy: string;
  }): Promise<TldPricingRuleDto>;
  listAllOrders(limit?: number): Promise<OrderDto[]>;
  findOrderByIdAdmin(orderId: string): Promise<OrderDto | null>;
  listAllDomains(limit?: number): Promise<DomainRecord[]>;
  /** Admin lookup: matches name, email, username, customer id, tenant id or phone number (digits, any format). */
  searchCustomers(query: string, limit?: number): Promise<AuthUser[]>;
  listAllCustomers(limit?: number): Promise<AuthUser[]>;
  countAdmins(): Promise<number>;
  addAdminCustomerNote(input: { userId: string; authorUserId: string; authorEmail: string; note: string }): Promise<AdminCustomerNote>;
  listAdminCustomerNotes(userId: string, limit?: number): Promise<AdminCustomerNote[]>;
  /** Tax exemption (admin-set). Pass null to remove it. */
  setUserTaxExempt(userId: string, exemption: { reason: string; by: string } | null): Promise<StoredUser>;
  addAccountCredit(input: { userId: string; amountMinor: number; currency: string; reason: string; actorEmail: string }): Promise<AccountCreditEntry>;
  listAccountCredits(userId: string, limit?: number): Promise<AccountCreditEntry[]>;
  /** Sum of the ledger per currency. */
  getAccountCreditBalances(userId: string): Promise<Array<{ currency: string; balanceMinor: number }>>;
  upsertPaymentDispute(input: Omit<PaymentDisputeRecord, 'openedAt' | 'updatedAt'>): Promise<PaymentDisputeRecord>;
  listPaymentDisputes(limit?: number): Promise<PaymentDisputeRecord[]>;
  addBlocklistEntry(input: { kind: BlocklistKind; value: string; reason: string; createdBy: string }): Promise<BlocklistEntry>;
  listBlocklist(): Promise<BlocklistEntry[]>;
  removeBlocklistEntry(entryId: string): Promise<BlocklistEntry | null>;
  createFraudReview(input: Omit<FraudReviewRecord, 'reviewId' | 'status' | 'decidedBy' | 'decisionReason' | 'decidedAt' | 'createdAt'>): Promise<FraudReviewRecord>;
  getFraudReview(reviewId: string): Promise<FraudReviewRecord | null>;
  listFraudReviews(status?: FraudReviewStatus, limit?: number): Promise<FraudReviewRecord[]>;
  /** Compare-and-set: only decides a review that is still PENDING. Returns null when it was already decided. */
  decideFraudReview(reviewId: string, decision: { status: Exclude<FraudReviewStatus, 'PENDING'>; decidedBy: string; reason: string }): Promise<FraudReviewRecord | null>;
  getOperationById(operationId: string): Promise<Operation | null>;
  /** A registration or transfer for this name that has not finished yet (any workspace). */
  findOpenOperationByName(aLabel: string): Promise<Operation | null>;
  createAuditLog(input: {
    actorUserId: string;
    actorEmail: string;
    action: string;
    target: string;
    detail: Record<string, unknown>;
  }): Promise<AdminAuditLogDto>;
  listAuditLogs(limit?: number): Promise<AdminAuditLogDto[]>;
  /** Append-only consent evidence for an order (idempotent per order + terms version). */
  recordTermsAcceptance(input: Omit<TermsAcceptance, 'acceptedAt'>): Promise<void>;
  listTermsAcceptances(orderId: string): Promise<TermsAcceptance[]>;

  // Notifications
  createNotification(input: NewNotificationInput): Promise<NotificationDto>;
  listNotifications(tenantId: string): Promise<NotificationDto[]>;
  markNotificationRead(tenantId: string, notificationId: string): Promise<NotificationDto | null>;
  markAllNotificationsRead(tenantId: string): Promise<void>;

  // Email preferences & delivery logs
  getEmailPreferences(userId: string): Promise<EmailPreferencesDto>;
  upsertEmailPreferences(userId: string, input: UpdateEmailPreferencesInput): Promise<EmailPreferencesDto>;
  recordEmailDelivery(input: {
    userId?: string | null;
    recipient: string;
    eventKey: string;
    subject: string;
    status: 'SENT' | 'SKIPPED_OPT_OUT' | 'DEV_NOOP' | 'FAILED';
    providerId?: string | null;
    errorMessage?: string | null;
  }): Promise<void>;
  listEmailDeliveries(userId: string, limit?: number): Promise<EmailDeliveryHistoryItemDto[]>;
  deleteEmailDelivery(userId: string, deliveryId: string): Promise<boolean>;
  clearEmailDeliveries(userId: string): Promise<number>;
  enqueueEmailOutbox(input: {
    userId?: string | null;
    recipient: string;
    eventKey: string;
    subject: string;
    html: string;
    text: string;
    lastError?: string | null;
    nextAttemptAt?: string;
    maxAttempts?: number;
  }): Promise<EmailOutboxItem>;
  listDueEmailOutbox(nowIso: string, limit?: number): Promise<EmailOutboxItem[]>;
  markEmailOutboxSent(outboxId: string): Promise<void>;
  rescheduleEmailOutbox(input: {
    outboxId: string;
    attempts: number;
    nextAttemptAt: string;
    lastError: string;
    deadLetter: boolean;
  }): Promise<void>;
  findOwnerEmailByTenant(tenantId: string): Promise<{ userId: string; email: string; displayName: string } | null>;

  // Support tickets
  createSupportTicket(
    tenantId: string,
    userId: string,
    input: CreateSupportTicketInput,
  ): Promise<SupportTicketDto>;
  listSupportTickets(userId: string): Promise<SupportTicketDto[]>;
  listAllSupportTickets(limit?: number): Promise<SupportTicketDto[]>;
  /** Adds a support reply to the ticket's activity log (moves an OPEN ticket to IN_PROGRESS). */
  addSupportTicketReply(
    ticketId: string,
    message: string,
  ): Promise<(SupportTicketDto & { tenantId: string; userId: string }) | null>;
  updateSupportTicketStatus(
    ticketId: string,
    status: SupportTicketDto['status'],
    note?: string,
  ): Promise<(SupportTicketDto & { tenantId: string; userId: string }) | null>;

  // Public abuse reports
  createAbuseReport(
    input: Omit<CreateAbuseReportInput, 'website'> & {
      domainManaged: boolean;
      reporterIp: string | null;
      /** Signed-in reporter's customer id; anonymous reports are numbered under ABU. */
      customerId?: string | null;
    },
  ): Promise<AbuseReportDto>;
  listAbuseReports(limit?: number): Promise<AbuseReportDto[]>;
  listAbuseReportsByReporterEmail(email: string, limit?: number): Promise<AbuseReportDto[]>;
  updateAbuseReport(reportId: string, status: AbuseReportStatus, adminNote?: string | null): Promise<AbuseReportDto | null>;

  // Coupons
  listCoupons(): Promise<CouponDto[]>;
  getCouponByCode(code: string): Promise<CouponDto | null>;
  createCoupon(input: CreateCouponInput & { createdByUserId?: string | null }): Promise<CouponDto>;
  updateCoupon(couponId: string, patch: UpdateCouponInput): Promise<CouponDto | null>;
  incrementCouponRedemption(code: string): Promise<boolean>;
  /** Give back a redemption slot claimed by incrementCouponRedemption when the order did not complete. */
  decrementCouponRedemption(code: string): Promise<void>;

  // Site ticker
  getSiteTicker(): Promise<SiteTickerDto>;
  upsertSiteTicker(input: UpdateSiteTickerInput): Promise<SiteTickerDto>;

  // Admin reports
  getAdminReports(days?: number): Promise<AdminReportsDto>;

  // Saved chatbot history
  listChatbotMessages(userId: string, limit?: number): Promise<ChatbotHistoryMessage[]>;
  appendChatbotMessages(
    userId: string,
    entries: Array<{
      id: string;
      role: 'user' | 'assistant';
      text: string;
      action?: unknown;
      feedback?: 'up' | 'down';
    }>,
  ): Promise<void>;
  updateChatbotFeedback(userId: string, messageId: string, feedback: 'up' | 'down' | null): Promise<void>;
  clearChatbotMessages(userId: string): Promise<void>;
}

export interface ChatbotHistoryMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  action?: unknown;
  feedback?: 'up' | 'down';
  createdAt: string;
}

export interface NewBulkJobInput {
  tenantId: string;
  userId: string;
  actorEmail: string;
  kind: BulkJobKind;
  summary: string;
  items: Array<Omit<BulkJobItemDto, 'seq'>>;
}

export interface BulkJobItemUpdate {
  seq: number;
  status?: BulkItemStatus;
  detail?: string;
  orderId?: string | null;
}

/** Counts and overall status are always derived from the items, never stored twice. */
export function summarizeBulkJob(
  base: Omit<BulkJobDto, 'status' | 'total' | 'succeeded' | 'failed' | 'skipped' | 'pending'>,
  items: BulkJobItemDto[],
  includeItems: boolean,
): BulkJobDto {
  const count = (st: BulkItemStatus) => items.filter((i) => i.status === st).length;
  const succeeded = count('SUCCEEDED');
  const failed = count('FAILED');
  const skipped = count('SKIPPED');
  const pending = count('PENDING');
  const status: BulkJobStatus =
    pending > 0 ? 'RUNNING' : failed === 0 ? 'COMPLETED' : succeeded + skipped === 0 ? 'FAILED' : 'PARTIAL';
  return {
    ...base,
    status,
    total: items.length,
    succeeded,
    failed,
    skipped,
    pending,
    ...(includeItems ? { items: [...items].sort((a, b) => a.seq - b.seq) } : {}),
  };
}

export interface TermsAcceptance {
  orderId: string;
  tenantId: string;
  userId: string;
  userEmail: string;
  termsVersion: string;
  ipAddress: string | null;
  userAgent: string | null;
  acceptedAt: string;
}
