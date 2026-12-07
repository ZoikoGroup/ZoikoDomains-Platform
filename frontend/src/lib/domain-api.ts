import type {
  BatchCheckoutRequest,
  CreateOrderRequest,
  CreatePaymentIntentRequest,
  CreateQuoteRequest,
  CreateSupportTicketInput,
  DomainExtension,
  NotificationDto,
  OrderDto,
  QuoteDto,
  SupportTicketDto,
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
  action: 'register' | 'renew';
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

export async function createPaymentIntent(input: CreatePaymentIntentRequest): Promise<{
  paymentIntentId: string;
  clientSecret: string;
  amountMinor: number;
  currency: string;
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
): Promise<{ order: OrderDto; operation: OperationDto; replayed: boolean }> {
  return apiFetch<{ order: OrderDto; operation: OperationDto; replayed: boolean }>(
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

export async function getOrder(
  orderId: string,
): Promise<{ order: OrderDto; operation: OperationDto | null; stripeReceipt?: StripeReceiptDto | null }> {
  return apiFetch<{ order: OrderDto; operation: OperationDto | null; stripeReceipt?: StripeReceiptDto | null }>(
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
