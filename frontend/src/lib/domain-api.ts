import type {
  AbuseReportDto,
  TransferCheckDto,
  AddonAvailabilityDto,
  AddonCatalogItemDto,
  AddonKey,
  OrderAddonDto,
  BatchCheckoutRequest,
  CouponValidationResultDto,
  CreateOrderRequest,
  CreatePaymentIntentRequest,
  CreateQuoteRequest,
  CreateSupportTicketInput,
  DomainExtension,
  NotificationDto,
  OrderDto,
  QuoteDto,
  SupportTicketDto,
  TaxSummaryDto,
  SavedCardDto,
  StarterIntake,
  StarterPageCategory,
  StarterPageCategoryInfo,
  StarterPageContent,
  StarterPageDto,
  SiteConnectionDto,
} from '@zoiko/shared';

export interface MoneyDto {
  amountMinor: number;
  currency: string;
}

export interface AvailabilityResultDto {
  domainName: string;
  displayName?: string;
  available: boolean;
  premium: boolean;
  checkFailed?: boolean;
  purchasePrice?: MoneyDto;
  renewalPrice?: MoneyDto;
}

export interface OperationDto {
  id: string;
  action: 'register' | 'renew' | 'transfer';
  domainName: string;
  domainId: string | null;
  state: string;
  reason: string | null;
  years: number;
  price: MoneyDto;
  nextAction: 'RECONCILE' | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface ManagedDomainDto {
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
}

export interface CatalogExtensionDto extends DomainExtension {
  sponsorId: string;
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL
  ? `${process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '')}/v1`
  : '/api/v1';

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { detail?: string; message?: string };
    return body.detail ?? body.message ?? fallback;
  } catch {
    return fallback;
  }
}

/** An API error that keeps the HTTP status and the error code, so a screen can react to a specific one. */
export class ApiRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/** True when a save was refused because the website was changed in another tab or on another device. */
export function isDraftChangedError(err: unknown): boolean {
  return err instanceof ApiRequestError && err.status === 409 && err.code === 'DRAFT_CHANGED';
}

/**
 * The draft version this tab last saw, per domain. Every website response that carries a page updates
 * it, and a save sends it back, so a tab that missed another tab's changes is refused instead of
 * silently replacing them.
 */
const knownDraftVersion = new Map<string, number>();

async function apiFetch<T>(path: string, init: RequestInit = {}, fallbackError = 'Request failed'): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    cache: 'no-store',
  });
  if (!res.ok) {
    let code: string | null = null;
    try {
      code = ((await res.clone().json()) as { title?: string }).title ?? null;
    } catch {
      code = null;
    }
    throw new ApiRequestError(await readErrorMessage(res, fallbackError), res.status, code);
  }
  const data = (await res.json()) as T;
  const starter = path.match(/^\/domains\/([^/]+)\/starter-page/);
  const version = (data as { page?: { draftVersion?: number } | null } | null)?.page?.draftVersion;
  if (starter && typeof version === 'number') knownDraftVersion.set(decodeURIComponent(starter[1]!), version);
  return data;
}

/**
 * Simple client cache for a GET list endpoint: a short TTL plus in-flight de-duplication, so
 * revisiting a page within the window reuses the last result instead of refetching. `peek` returns
 * the fresh value synchronously (or null) so a page can seed its initial state and skip the loading
 * skeleton on a quick revisit. `invalidate` clears it after a mutation.
 */
function makeCachedList<T>(fetcher: () => Promise<T>, ttlMs = 15_000) {
  let cached: { data: T; at: number } | null = null;
  let inFlight: Promise<T> | null = null;
  return {
    get(forceRefresh = false): Promise<T> {
      if (!forceRefresh && cached && Date.now() - cached.at < ttlMs) return Promise.resolve(cached.data);
      if (inFlight) return inFlight;
      inFlight = fetcher()
        .then((data) => {
          cached = { data, at: Date.now() };
          return data;
        })
        .finally(() => {
          inFlight = null;
        });
      return inFlight;
    },
    peek(): T | null {
      return cached && Date.now() - cached.at < ttlMs ? cached.data : null;
    },
    invalidate(): void {
      cached = null;
    },
  };
}

let cachedCatalog: { rows: CatalogExtensionDto[]; expiresAt: number } | null = null;

export async function fetchCatalogTlds(): Promise<CatalogExtensionDto[]> {
  if (cachedCatalog && cachedCatalog.expiresAt > Date.now()) {
    return cachedCatalog.rows;
  }
  const data = await apiFetch<{ extensions: CatalogExtensionDto[] }>(
    '/catalog/tlds',
    {},
    'Unable to load TLD catalog',
  );
  cachedCatalog = { rows: data.extensions, expiresAt: Date.now() + 60_000 };
  return data.extensions;
}

export async function checkDomainAvailability(
  names: string[],
): Promise<{ results: AvailabilityResultDto[]; checkedAt: string }> {
  const query = encodeURIComponent(names.join(','));
  return apiFetch<{ results: AvailabilityResultDto[]; checkedAt: string }>(
    `/domains/availability?names=${query}`,
    {},
    'Unable to check domain availability',
  );
}

export async function createQuote(input: CreateQuoteRequest): Promise<QuoteDto> {
  const data = await apiFetch<{ quote: QuoteDto }>(
    '/quotes',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'Unable to create price quote',
  );
  return data.quote;
}

let cachedAddons: { rows: AddonCatalogItemDto[]; expiresAt: number } | null = null;
const availabilityCache = new Map<string, Promise<AddonAvailabilityDto>>();

/** Add-ons that cannot be used with this domain (e.g. WHOIS privacy on .us). Cached per domain. */
export function fetchAddonAvailability(domainName: string): Promise<AddonAvailabilityDto> {
  const key = domainName.trim().toLowerCase();
  let pending = availabilityCache.get(key);
  if (!pending) {
    pending = apiFetch<{ availability: AddonAvailabilityDto[] }>(
      `/catalog/addon-availability?domains=${encodeURIComponent(key)}`,
      {},
      'Unable to check add-on availability',
    ).then((d) => d.availability[0] ?? { domainName: key, tld: '', unavailable: [] });
    // Do not cache failures: the next render retries.
    pending.catch(() => availabilityCache.delete(key));
    availabilityCache.set(key, pending);
  }
  return pending;
}

/** Active add-on services with retail prices (USD). */
export async function fetchAddonCatalog(): Promise<AddonCatalogItemDto[]> {
  if (cachedAddons && cachedAddons.expiresAt > Date.now()) return cachedAddons.rows;
  const data = await apiFetch<{ addons: AddonCatalogItemDto[] }>('/catalog/addons', {}, 'Unable to load add-ons');
  cachedAddons = { rows: data.addons, expiresAt: Date.now() + 60_000 };
  return data.addons;
}

/** Re-price an open quote with a new add-on selection (server is the source of truth). */
export async function setQuoteAddons(quoteId: string, selectedAddons: AddonKey[]): Promise<QuoteDto> {
  const data = await apiFetch<{ quote: QuoteDto }>(
    `/quotes/${encodeURIComponent(quoteId)}/addons`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ selectedAddons }),
    },
    'Unable to update add-ons',
  );
  return data.quote;
}

export async function listDomainAddons(domainId: string): Promise<OrderAddonDto[]> {
  const data = await apiFetch<{ addons: OrderAddonDto[] }>(
    `/domains/${encodeURIComponent(domainId)}/addons`,
    {},
    'Unable to load add-ons',
  );
  return data.addons;
}

export async function getQuote(quoteId: string): Promise<QuoteDto> {
  const data = await apiFetch<{ quote: QuoteDto }>(
    `/quotes/${encodeURIComponent(quoteId)}`,
    {},
    'Quote not found',
  );
  return data.quote;
}

export async function getPaymentConfig(): Promise<{
  configured: boolean;
  publishableKey: string | null;
}> {
  return apiFetch<{ configured: boolean; publishableKey: string | null }>(
    '/payments/config',
    {},
    'Unable to load payment configuration',
  );
}

export async function validateCoupon(input: {
  code?: string;
  codes?: string[];
  quoteIds?: string[];
  totalMinor?: number;
  currency?: string;
}): Promise<CouponValidationResultDto> {
  const data = await apiFetch<{ coupon: CouponValidationResultDto }>(
    '/coupons/validate',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'Invalid or inapplicable coupon code',
  );
  return data.coupon;
}

export async function createPaymentIntent(input: CreatePaymentIntentRequest): Promise<{
  paymentIntentId: string;
  clientSecret: string;
  amountMinor: number;
  currency: string;
  discountMinor?: number;
  couponCode?: string | null;
  subtotalMinor?: number;
  taxMinor?: number;
  tax?: TaxSummaryDto;
}> {
  return apiFetch(
    '/payments/intent',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'Unable to initialize card payment',
  );
}

export async function checkoutBatch(
  input: BatchCheckoutRequest,
  idempotencyKey = `chk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
): Promise<{ orders: OrderDto[]; operations: OperationDto[] }> {
  return apiFetch<{ orders: OrderDto[]; operations: OperationDto[] }>(
    '/orders/checkout',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(input),
    },
    'Unable to complete checkout',
  );
}

export async function createOrderFromQuote(
  input: CreateOrderRequest,
  idempotencyKey = `ord-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
): Promise<{ order: OrderDto; operation: OperationDto | null; addons: OrderAddonDto[]; replayed: boolean }> {
  return apiFetch<{ order: OrderDto; operation: OperationDto | null; addons: OrderAddonDto[]; replayed: boolean }>(
    '/orders',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(input),
    },
    'Unable to complete order',
  );
}

let cachedOrders: { data: OrderDto[]; at: number } | null = null;
let inFlightOrders: Promise<OrderDto[]> | null = null;

/** The fresh cached orders, or null — lets a page seed initial state and skip the loading skeleton. */
export function peekOrders(): OrderDto[] | null {
  return cachedOrders && Date.now() - cachedOrders.at < 15_000 ? cachedOrders.data : null;
}

export async function listOrders(forceRefresh = false): Promise<OrderDto[]> {
  if (!forceRefresh && cachedOrders && Date.now() - cachedOrders.at < 15_000) {
    return cachedOrders.data;
  }
  if (inFlightOrders) return inFlightOrders;
  inFlightOrders = apiFetch<{ orders: OrderDto[] }>('/orders', {}, 'Unable to load orders')
    .then((data) => {
      cachedOrders = { data: data.orders, at: Date.now() };
      return data.orders;
    })
    .finally(() => {
      inFlightOrders = null;
    });
  return inFlightOrders;
}

export interface StripeReceiptDto {
  receiptNumber: string | null;
  receiptUrl: string | null;
  chargeId: string | null;
  paymentIntentId: string;
  cardBrand: string | null;
  cardLast4: string | null;
}

/** Our legal name, address and tax registrations, printed on invoices. */
export interface InvoiceSellerDto {
  legalName: string;
  address: string | null;
  taxIds: string[];
}

export async function getOrder(orderId: string): Promise<{
  order: OrderDto;
  operation: OperationDto | null;
  stripeReceipt?: StripeReceiptDto | null;
  seller?: InvoiceSellerDto | null;
  invoice?: { number: string; issuedAt: string } | null;
  creditNote?: { number: string; issuedAt: string } | null;
}> {
  return apiFetch<{
    order: OrderDto;
    operation: OperationDto | null;
    stripeReceipt?: StripeReceiptDto | null;
    seller?: InvoiceSellerDto | null;
    invoice?: { number: string; issuedAt: string } | null;
    creditNote?: { number: string; issuedAt: string } | null;
  }>(
    `/orders/${encodeURIComponent(orderId)}`,
    {},
    'Order not found',
  );
}

let cachedManagedDomains: ManagedDomainDto[] | null = null;
let cachedManagedDomainsAt = 0;
let inFlightManagedDomains: Promise<ManagedDomainDto[]> | null = null;
const MANAGED_DOMAINS_TTL_MS = 15_000;

export function invalidateManagedDomainsCache(): void {
  cachedManagedDomains = null;
  cachedManagedDomainsAt = 0;
}

/** The fresh cached domains, or null — lets a page seed initial state and skip the loading skeleton. */
export function peekManagedDomains(): ManagedDomainDto[] | null {
  return cachedManagedDomains && Date.now() - cachedManagedDomainsAt < MANAGED_DOMAINS_TTL_MS
    ? cachedManagedDomains
    : null;
}

export async function listManagedDomains(forceRefresh = false): Promise<ManagedDomainDto[]> {
  if (
    !forceRefresh &&
    cachedManagedDomains &&
    Date.now() - cachedManagedDomainsAt < MANAGED_DOMAINS_TTL_MS
  ) {
    return cachedManagedDomains;
  }
  if (inFlightManagedDomains) {
    return inFlightManagedDomains;
  }
  inFlightManagedDomains = apiFetch<{ domains: ManagedDomainDto[] }>(
    '/domains',
    {},
    'Unable to load registered domains',
  )
    .then((data) => {
      cachedManagedDomains = data.domains;
      cachedManagedDomainsAt = Date.now();
      return data.domains;
    })
    .finally(() => {
      inFlightManagedDomains = null;
    });
  return inFlightManagedDomains;
}

export async function getManagedDomain(domainId: string): Promise<ManagedDomainDto> {
  const data = await apiFetch<{ domain: ManagedDomainDto }>(
    `/domains/${encodeURIComponent(domainId)}`,
    {},
    'Domain not found',
  );
  return data.domain;
}

export async function updateDomainSettings(
  domainId: string,
  patch: {
    autoRenew?: boolean;
    registrarLock?: boolean;
    dnssecEnabled?: boolean;
    privacyEnabled?: boolean;
  },
): Promise<ManagedDomainDto> {
  const data = await apiFetch<{ domain: ManagedDomainDto }>(
    `/domains/${encodeURIComponent(domainId)}/settings`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    },
    'Unable to update domain settings',
  );
  invalidateManagedDomainsCache();
  return data.domain;
}

export interface BulkDomainSettingsResult {
  results: Array<{ domainId: string; status: 'UPDATED' | 'FAILED'; error?: string }>;
  updated: ManagedDomainDto[];
}

/** Apply one settings change to several of the caller's domains at once. */
export async function bulkUpdateDomainSettings(
  domainIds: string[],
  patch: {
    autoRenew?: boolean;
    registrarLock?: boolean;
    dnssecEnabled?: boolean;
    privacyEnabled?: boolean;
  },
): Promise<BulkDomainSettingsResult> {
  const data = await apiFetch<BulkDomainSettingsResult>(
    '/domains/bulk-settings',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domainIds, patch }),
    },
    'Unable to update domains',
  );
  invalidateManagedDomainsCache();
  return data;
}

let cachedOperations: { data: OperationDto[]; at: number } | null = null;
let inFlightOperations: Promise<OperationDto[]> | null = null;

export async function listOperations(forceRefresh = false): Promise<OperationDto[]> {
  if (!forceRefresh && cachedOperations && Date.now() - cachedOperations.at < 15_000) {
    return cachedOperations.data;
  }
  if (inFlightOperations) return inFlightOperations;
  inFlightOperations = apiFetch<{ operations: OperationDto[] }>(
    '/operations',
    {},
    'Unable to load operations',
  )
    .then((data) => {
      cachedOperations = { data: data.operations, at: Date.now() };
      return data.operations;
    })
    .finally(() => {
      inFlightOperations = null;
    });
  return inFlightOperations;
}

export async function reconcileOperation(operationId: string): Promise<OperationDto> {
  const res = await apiFetch<OperationDto>(
    `/operations/${encodeURIComponent(operationId)}/reconcile`,
    { method: 'POST' },
    'Unable to reconcile operation',
  );
  cachedOperations = null;
  return res;
}

let cachedNotifications: { data: NotificationDto[]; at: number } | null = null;
let inFlightNotifications: Promise<NotificationDto[]> | null = null;

export async function listNotifications(forceRefresh = false): Promise<NotificationDto[]> {
  if (!forceRefresh && cachedNotifications && Date.now() - cachedNotifications.at < 15_000) {
    return cachedNotifications.data;
  }
  if (inFlightNotifications) return inFlightNotifications;
  inFlightNotifications = apiFetch<{ notifications: NotificationDto[] }>(
    '/notifications',
    {},
    'Unable to load notifications',
  )
    .then((data) => {
      cachedNotifications = { data: data.notifications, at: Date.now() };
      return data.notifications;
    })
    .finally(() => {
      inFlightNotifications = null;
    });
  return inFlightNotifications;
}

export async function markNotificationRead(notificationId: string): Promise<NotificationDto> {
  const data = await apiFetch<{ notification: NotificationDto }>(
    `/notifications/${encodeURIComponent(notificationId)}/read`,
    { method: 'POST' },
    'Unable to update notification',
  );
  cachedNotifications = null;
  return data.notification;
}

export async function markAllNotificationsRead(): Promise<void> {
  await apiFetch<{ ok: boolean }>(
    '/notifications/read-all',
    { method: 'POST' },
    'Unable to mark notifications read',
  );
}

const supportTicketsCache = makeCachedList(async () => {
  const data = await apiFetch<{ tickets: SupportTicketDto[] }>(
    '/support/tickets',
    {},
    'Unable to load support requests',
  );
  return data.tickets;
});

export function invalidateSupportTicketsCache(): void {
  supportTicketsCache.invalidate();
}

export async function listSupportTickets(forceRefresh = false): Promise<SupportTicketDto[]> {
  return supportTicketsCache.get(forceRefresh);
}

const abuseReportsCache = makeCachedList(async () => {
  const data = await apiFetch<{ reports: AbuseReportDto[] }>(
    '/support/abuse-reports',
    {},
    'Unable to load abuse reports',
  );
  return data.reports;
});

export function invalidateMyAbuseReportsCache(): void {
  abuseReportsCache.invalidate();
}

export async function listMyAbuseReports(forceRefresh = false): Promise<AbuseReportDto[]> {
  return abuseReportsCache.get(forceRefresh);
}

export async function createSupportTicket(input: CreateSupportTicketInput): Promise<SupportTicketDto> {
  const data = await apiFetch<{ ticket: SupportTicketDto }>(
    '/support/tickets',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'Unable to submit support request',
  );
  return data.ticket;
}

// --- Saved cards (Billing > Payment methods) ---
export async function listSavedCards(): Promise<SavedCardDto[]> {
  return (await apiFetch<{ cards: SavedCardDto[] }>('/billing/payment-methods', {}, 'Unable to load saved cards')).cards;
}

export async function startAddCard(): Promise<{ clientSecret: string }> {
  return apiFetch<{ clientSecret: string }>('/billing/payment-methods/setup', { method: 'POST' }, 'Unable to start adding a card');
}

export async function setDefaultCard(paymentMethodId: string): Promise<SavedCardDto[]> {
  return (
    await apiFetch<{ cards: SavedCardDto[] }>(
      `/billing/payment-methods/${encodeURIComponent(paymentMethodId)}/default`,
      { method: 'POST' },
      'Unable to change the auto-renew card',
    )
  ).cards;
}

export async function removeSavedCard(paymentMethodId: string): Promise<SavedCardDto[]> {
  return (
    await apiFetch<{ cards: SavedCardDto[] }>(
      `/billing/payment-methods/${encodeURIComponent(paymentMethodId)}`,
      { method: 'DELETE' },
      'Unable to remove card',
    )
  ).cards;
}

/** Save .us / .ca / .eu registry answers on a quote; the server checks eligibility. */
export async function setQuoteRegistryData(quoteId: string, data: import('@zoiko/shared').RegistryData): Promise<QuoteDto> {
  const res = await apiFetch<{ quote: QuoteDto }>(
    `/quotes/${encodeURIComponent(quoteId)}/registry-data`,
    { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) },
    'Unable to save registry details',
  );
  return res.quote;
}

/** Pre-payment transfer check: registered, unlocked, outside the 60-day rule. */
export async function checkTransfer(domainName: string, signal?: AbortSignal): Promise<TransferCheckDto> {
  const data = await apiFetch<{ check: TransferCheckDto }>(
    `/domains/transfer-check?domain=${encodeURIComponent(domainName)}`,
    { signal },
    'Unable to check this domain',
  );
  return data.check;
}

export interface StarterPageStateResponse {
  page: StarterPageDto | null;
  previewHtml: string | null;
  publishedHtml: string | null;
  connection: SiteConnectionDto | null;
  expiryNotice: string;
  categories: StarterPageCategoryInfo[];
}

export interface StarterPageGenerateResponse {
  page: StarterPageDto;
  previewHtml: string | null;
  publishedHtml: string | null;
  source: 'ai' | 'template' | 'unchanged';
  message?: string;
  /** Where the editor should take the customer next. */
  focus?: string;
  usedToday: number;
  dailyLimit: number;
}

export async function getStarterPage(domainId: string): Promise<StarterPageStateResponse> {
  return apiFetch<StarterPageStateResponse>(
    `/domains/${encodeURIComponent(domainId)}/starter-page`,
    {},
    'Unable to load starter website',
  );
}

export async function generateStarterPage(
  domainId: string,
  input: {
    category: StarterPageCategory;
    siteTitle: string;
    description?: string;
    colorPreference?: string;
    /** Answers to the guided questions, sent with the first build only. */
    intake?: StarterIntake;
    instruction?: string;
    /** The change is for this separate page (for example /about) instead of the home page. */
    targetPage?: string;
    /** The style key of the selected element, so a short message such as "center" is about it. */
    selected?: string;
    recentChat?: Array<{ role: 'user' | 'assistant'; text: string }>;
    /** Credits (when switched on): one key per user action, and the most the customer was shown and agreed to. */
    idempotencyKey?: string;
    confirmedMaxUnits?: number;
  },
): Promise<StarterPageGenerateResponse> {
  return apiFetch<StarterPageGenerateResponse>(
    `/domains/${encodeURIComponent(domainId)}/starter-page/generate`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) },
    'Unable to generate starter website',
  );
}

export async function saveStarterPageDraft(
  domainId: string,
  content: StarterPageContent,
): Promise<{ page: StarterPageDto; previewHtml: string | null; publishedHtml: string | null }> {
  const version = knownDraftVersion.get(domainId);
  return apiFetch<{ page: StarterPageDto; previewHtml: string | null; publishedHtml: string | null }>(
    `/domains/${encodeURIComponent(domainId)}/starter-page`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...(version === undefined ? {} : { 'If-Match': String(version) }) },
      body: JSON.stringify(content),
    },
    'Unable to save draft',
  );
}

/** Every page of the draft rendered as a visitor sees it, keyed by address ("/" is the home page). */
export async function previewStarterPages(domainId: string, content: StarterPageContent): Promise<Record<string, string>> {
  const res = await apiFetch<{ pages: Record<string, string> }>(
    `/domains/${encodeURIComponent(domainId)}/starter-page/preview-pages`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(content) },
    'Unable to build the preview',
  );
  return res.pages;
}

export interface StarterProjectDto {
  projectId: string;
  domainId: string | null;
  siteTitle: string;
  live: boolean;
  updatedAt: string;
}

/** Every website project of the account, drafts without a domain included. */
export async function listStarterProjects(): Promise<StarterProjectDto[]> {
  const res = await apiFetch<{ projects: StarterProjectDto[] }>('/starter-projects', {}, 'Unable to load your projects');
  return res.projects;
}

/** Publishes a project. A draft with no domain yet needs `attachDomainId`: the domain it will go on. */
export async function publishStarterPage(
  domainId: string,
  replaceExisting = false,
  acceptRules = false,
  attachDomainId?: string,
): Promise<{ page: StarterPageDto; connection: SiteConnectionDto; previewHtml: string | null; publishedHtml: string | null }> {
  return apiFetch<{ page: StarterPageDto; connection: SiteConnectionDto; previewHtml: string | null; publishedHtml: string | null }>(
    `/domains/${encodeURIComponent(domainId)}/starter-page/publish`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ replaceExisting, acceptRules, ...(attachDomainId ? { domainId: attachDomainId } : {}) }) },
    'Unable to publish starter website',
  );
}

export async function restorePreviousStarterPage(
  domainId: string,
  replaceExisting = false,
): Promise<{ page: StarterPageDto; connection: SiteConnectionDto; previewHtml: string | null; publishedHtml: string | null }> {
  return apiFetch<{ page: StarterPageDto; connection: SiteConnectionDto; previewHtml: string | null; publishedHtml: string | null }>(
    `/domains/${encodeURIComponent(domainId)}/starter-page/restore-previous`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ replaceExisting }) },
    'Unable to restore the previous version',
  );
}

export async function unpublishStarterPage(
  domainId: string,
): Promise<{ page: StarterPageDto | null; previewHtml: string | null; publishedHtml: string | null }> {
  return apiFetch<{ page: StarterPageDto | null; previewHtml: string | null; publishedHtml: string | null }>(
    `/domains/${encodeURIComponent(domainId)}/starter-page/unpublish`,
    { method: 'POST' },
    'Unable to unpublish starter website',
  );
}

export async function discardStarterPageChanges(
  domainId: string,
): Promise<{ page: StarterPageDto; previewHtml: string | null; publishedHtml: string | null }> {
  return apiFetch<{ page: StarterPageDto; previewHtml: string | null; publishedHtml: string | null }>(
    `/domains/${encodeURIComponent(domainId)}/starter-page/discard`,
    { method: 'POST' },
    'Unable to discard changes',
  );
}

export async function deleteStarterPage(domainId: string): Promise<{ deleted: boolean }> {
  return apiFetch<{ deleted: boolean }>(
    `/domains/${encodeURIComponent(domainId)}/starter-page`,
    { method: 'DELETE' },
    'Unable to delete starter website',
  );
}


export async function pushDomainToCustomer(
  domainId: string,
  input: { targetIdentifier: string; updateRegistrantDetails?: boolean },
): Promise<{
  domain: unknown;
  recipientCustomerId: string;
  recipientEmail: string;
  transferLockUntil: string | null;
}> {
  return apiFetch(`/domains/${encodeURIComponent(domainId)}/push`, {
    method: 'POST',
    body: JSON.stringify(input),
  });

}

export interface InternalTransferDto {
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

export async function requestInternalTransfer(
  domainId: string,
  input: {
    targetIdentifier: string;
    updateRegistrantDetails?: boolean;
    acceptedTerms: boolean;
    deleteEmailAcknowledged?: boolean;
  },
): Promise<InternalTransferDto> {
  return apiFetch(`/domains/${encodeURIComponent(domainId)}/internal-transfer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

/** Email on a domain the sender owns — shown so they know it will be deleted on transfer. */
export async function getDomainMailSummary(
  domainId: string,
): Promise<{ hasEmail: boolean; mailboxCount: number }> {
  return apiFetch(`/domains/${encodeURIComponent(domainId)}/mail-summary`);
}

const internalTransfersCache = makeCachedList<InternalTransferDto[]>(() =>
  apiFetch('/internal-transfers'),
);

export function invalidateInternalTransfersCache(): void {
  internalTransfersCache.invalidate();
}

export async function listInternalTransfers(forceRefresh = false): Promise<InternalTransferDto[]> {
  return internalTransfersCache.get(forceRefresh);
}

export interface InternalTransferRecipientDto {
  customerId: string;
  maskedName: string;
}

/** Verify a recipient Customer ID before sending an internal transfer; returns a masked name. */
export async function lookupInternalTransferRecipient(
  customerId: string,
  signal?: AbortSignal,
): Promise<InternalTransferRecipientDto> {
  return apiFetch(`/internal-transfers/lookup?customerId=${encodeURIComponent(customerId)}`, { signal });
}

export async function acceptInternalTransfer(id: string): Promise<{ transfer: InternalTransferDto; domain: unknown }> {
  return apiFetch(`/internal-transfers/${encodeURIComponent(id)}/accept`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ acceptedTerms: true }),
  });
}

export async function declineInternalTransfer(id: string): Promise<InternalTransferDto> {
  return apiFetch(`/internal-transfers/${encodeURIComponent(id)}/decline`, { method: 'POST' });

}

export async function cancelInternalTransfer(id: string): Promise<InternalTransferDto> {
  return apiFetch(`/internal-transfers/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
}

export interface StarterShareDto {
  url: string;
  qr: string;
  expiresAt: string;
  days: number;
}

/** Makes a link (and QR code) that shows the saved draft to anyone, for a few days. */
export async function createStarterShare(domainId: string): Promise<StarterShareDto> {
  return apiFetch<StarterShareDto>(
    `/domains/${encodeURIComponent(domainId)}/starter-page/share`,
    { method: 'POST' },
    'Unable to make a preview link',
  );
}

/** Public: the pages behind a shared preview link. */
export async function getSharedPreview(token: string): Promise<{ title: string; pages: Record<string, string>; expiresAt: string }> {
  return apiFetch<{ title: string; pages: Record<string, string>; expiresAt: string }>(
    `/shared-preview/${encodeURIComponent(token)}`,
    {},
    'This preview link has expired',
  );
}

export type StarterImageSlot = 'hero' | 'gallery' | 'card' | 'background';

export interface DrawnStarterImage {
  dataUrl: string;
  alt: string;
}

export interface StarterImageDrawResponse {
  images: DrawnStarterImage[];
  used: number;
  dailyLimit: number;
  /** Why nothing was drawn, when that is the case. */
  stop?: 'NOT_CONFIGURED' | 'DAILY_LIMIT' | 'MONTHLY_CAP' | 'BAD_IDEA' | 'FAILED';
  message?: string;
}

/** Draws pictures for one slot from the customer's own idea. Nothing is saved. */
export async function drawStarterImages(
  domainId: string,
  input: { slot: StarterImageSlot; idea?: string; count?: number; subject?: string },
): Promise<StarterImageDrawResponse> {
  return apiFetch<StarterImageDrawResponse>(
    `/domains/${encodeURIComponent(domainId)}/starter-page/image`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) },
    'Unable to draw the picture',
  );
}

/** Fills every empty picture spot on the site (home page and other pages) and saves the draft. */
export async function fillStarterImages(
  domainId: string,
  input: { scope?: StarterImageSlot[]; idea?: string; max?: number },
): Promise<{
  page: StarterPageDto;
  previewHtml: string | null;
  publishedHtml: string | null;
  made: number;
  failed: number;
  used: number;
  dailyLimit: number;
  message: string;
  stop?: StarterImageDrawResponse['stop'];
}> {
  return apiFetch(
    `/domains/${encodeURIComponent(domainId)}/starter-page/images/fill`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) },
    'Unable to draw the pictures',
  );
}

export async function getStarterImageStatus(domainId: string): Promise<{ used: number; dailyLimit: number; enabled: boolean }> {
  return apiFetch(`/domains/${encodeURIComponent(domainId)}/starter-page/image/status`, {}, 'Unable to check the picture allowance');
}
