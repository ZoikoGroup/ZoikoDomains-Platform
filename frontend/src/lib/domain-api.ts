import type {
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

async function apiFetch<T>(path: string, init: RequestInit = {}, fallbackError = 'Request failed'): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, fallbackError));
  }
  return (await res.json()) as T;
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

export async function listOrders(): Promise<OrderDto[]> {
  const data = await apiFetch<{ orders: OrderDto[] }>('/orders', {}, 'Unable to load orders');
  return data.orders;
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

export async function listManagedDomains(): Promise<ManagedDomainDto[]> {
  const data = await apiFetch<{ domains: ManagedDomainDto[] }>(
    '/domains',
    {},
    'Unable to load registered domains',
  );
  return data.domains;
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
  return data.domain;
}

export async function listOperations(): Promise<OperationDto[]> {
  const data = await apiFetch<{ operations: OperationDto[] }>(
    '/operations',
    {},
    'Unable to load operations',
  );
  return data.operations;
}

export async function reconcileOperation(operationId: string): Promise<OperationDto> {
  return apiFetch<OperationDto>(
    `/operations/${encodeURIComponent(operationId)}/reconcile`,
    { method: 'POST' },
    'Unable to reconcile operation',
  );
}

export async function listNotifications(): Promise<NotificationDto[]> {
  const data = await apiFetch<{ notifications: NotificationDto[] }>(
    '/notifications',
    {},
    'Unable to load notifications',
  );
  return data.notifications;
}

export async function markNotificationRead(notificationId: string): Promise<NotificationDto> {
  const data = await apiFetch<{ notification: NotificationDto }>(
    `/notifications/${encodeURIComponent(notificationId)}/read`,
    { method: 'POST' },
    'Unable to update notification',
  );
  return data.notification;
}

export async function markAllNotificationsRead(): Promise<void> {
  await apiFetch<{ ok: boolean }>(
    '/notifications/read-all',
    { method: 'POST' },
    'Unable to mark notifications read',
  );
}

export async function listSupportTickets(): Promise<SupportTicketDto[]> {
  const data = await apiFetch<{ tickets: SupportTicketDto[] }>(
    '/support/tickets',
    {},
    'Unable to load support requests',
  );
  return data.tickets;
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
