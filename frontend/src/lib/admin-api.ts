import type {
  AddonKey,
  AddonPricingRuleDto,
  UpdateAddonPricingRuleInput,
  AdminAuditLogDto,
  AbuseReportDto,
  AdminReportsDto,
  AuthUser,
  CouponDto,
  CreateCouponInput,
  OrderDto,
  PricingRoundingMode,
  SupportTicketDto,
  SiteTickerDto,
  TldPricingRuleDto,
  UpdateCouponInput,
  UpdateSiteTickerInput,
  IntroOfferDto,
  UpsertIntroOfferInput,
} from '@zoiko/shared';
import type { ManagedDomainDto, OperationDto } from './domain-api';

export interface AdminOverviewDto {
  resellerStats: {
    connected: boolean;
    totalDomains: number;
    activeDomains: number;
    totalCustomers: number;
  };
  summary: {
    totalCustomers: number;
    totalDomains: number;
    totalOrders: number;
    capturedRevenueMinor: number;
    totalWholesaleMinor: number;
    totalMarginMinor: number;
  };
  payments?: {
    stripeConfigured: boolean;
    webhookConfigured: boolean;
    webhookUrl: string;
    webhookEvents: string[];
    awaitingSettlement: number;
    refundedOrders: number;
    pendingTransfers: number;
  };
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL
  ? `${process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '')}/v1`
  : '/api/v1';

async function adminFetch<T>(path: string, init: RequestInit = {}, fallback = 'Admin request failed'): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    cache: 'no-store',
  });
  if (!res.ok) {
    let message = fallback;
    try {
      const body = (await res.json()) as { detail?: string; message?: string };
      message = body.detail ?? body.message ?? fallback;
    } catch {
      // keep fallback
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export async function adminSignIn(
  email: string,
  password: string,
  rememberMe = false,
): Promise<
  | { requiresTwoFactor: true; challengeToken: string }
  | { requiresTwoFactor?: false; user: AuthUser }
> {
  return adminFetch<
    | { requiresTwoFactor: true; challengeToken: string }
    | { requiresTwoFactor?: false; user: AuthUser }
  >(
    '/admin/auth/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, rememberMe }),
    },
    'Invalid administrator credentials',
  );
}

export async function verifyAdminTwoFactor(
  challengeToken: string,
  code: string,
): Promise<AuthUser> {
  const data = await adminFetch<{ user: AuthUser }>(
    '/admin/auth/login/verify-2fa',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeToken, code: code.trim() }),
    },
    'Invalid 6-digit authenticator code',
  );
  return data.user;
}

export async function adminSelfSignup(input: {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
}): Promise<AuthUser> {
  const data = await adminFetch<{ user: AuthUser }>(
    '/admin/auth/signup',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'Unable to create administrator account',
  );
  return data.user;
}

export async function fetchAdminOverview(): Promise<AdminOverviewDto> {
  return adminFetch<AdminOverviewDto>('/admin/overview', {}, 'Unable to load admin overview');
}

export async function fetchAdminPricingRules(): Promise<TldPricingRuleDto[]> {
  const data = await adminFetch<{ rules: TldPricingRuleDto[] }>('/admin/pricing', {}, 'Unable to load pricing rules');
  return data.rules;
}

export async function updateAdminPricingRule(
  tld: string,
  input: {
    commissionBps: number;
    minMarginMinor: number;
    roundingMode: PricingRoundingMode;
    active: boolean;
  },
): Promise<TldPricingRuleDto> {
  const encodedTld = encodeURIComponent(tld);
  const data = await adminFetch<{ rule: TldPricingRuleDto }>(
    `/admin/pricing/${encodedTld}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'Unable to update pricing rule',
  );
  return data.rule;
}

export async function fetchAdminAddonPricing(): Promise<AddonPricingRuleDto[]> {
  const data = await adminFetch<{ rules: AddonPricingRuleDto[] }>(
    '/admin/addon-pricing',
    {},
    'Unable to load add-on pricing',
  );
  return data.rules;
}

export async function updateAdminAddonPricing(
  addonKey: AddonKey,
  input: UpdateAddonPricingRuleInput,
): Promise<AddonPricingRuleDto> {
  const data = await adminFetch<{ rule: AddonPricingRuleDto }>(
    `/admin/addon-pricing/${encodeURIComponent(addonKey)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'Unable to update add-on pricing',
  );
  return data.rule;
}

export async function fetchAdminOrders(): Promise<OrderDto[]> {
  const data = await adminFetch<{ orders: OrderDto[] }>('/admin/orders', {}, 'Unable to load orders');
  return data.orders;
}

/** `override` is required to refund a domain the customer actually received (logged as such). */
export async function refundAdminOrder(orderId: string, reason: string, override = false): Promise<OrderDto> {
  const data = await adminFetch<{ order: OrderDto }>(
    `/admin/orders/${encodeURIComponent(orderId)}/refund`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason, ...(override ? { override: true } : {}) }) },
    'Unable to refund order',
  );
  return data.order;
}

export interface ReconciliationIssue {
  kind: 'CHARGED_NOT_DELIVERED' | 'DELIVERED_NOT_CHARGED' | 'REFUND_NOT_AT_STRIPE' | 'AUTH_HOLD_EXPIRING' | 'AT_REGISTRAR_NOT_IN_APP' | 'IN_APP_NOT_AT_REGISTRAR' | 'EXPIRY_MISMATCH';
  severity: 'high' | 'medium';
  subject: string;
  detail: string;
  orderId?: string;
  domainId?: string;
}

export interface ReconciliationReport {
  checkedAt: string;
  registrarChecked: boolean;
  registrarError: string | null;
  issues: ReconciliationIssue[];
}

export async function fetchReconciliation(): Promise<ReconciliationReport> {
  return adminFetch<ReconciliationReport>('/admin/reconciliation', {}, 'Unable to run reconciliation');
}

export async function fetchAdminCustomers(): Promise<AuthUser[]> {
  const data = await adminFetch<{ customers: AuthUser[] }>('/admin/customers', {}, 'Unable to load customers');
  return data.customers;
}

export type AdminCustomer = AuthUser & {
  createdAt?: string;
  suspendedAt?: string | null;
  suspendedReason?: string | null;
  suspendedBy?: string | null;
};

export interface AdminCustomerDetail {
  customer: AdminCustomer;
  domains: ManagedDomainDto[];
  orders: OrderDto[];
  tickets: SupportTicketDto[];
  abuseReports: AbuseReportDto[];
  notes: AdminCustomerNote[];
}

export interface AdminCustomerNote {
  noteId: string;
  userId: string;
  authorEmail: string;
  note: string;
  createdAt: string;
}

/** Find customers by name, email, mobile number or customer id. */
export async function searchAdminCustomers(query: string): Promise<AdminCustomer[]> {
  const data = await adminFetch<{ customers: AdminCustomer[] }>(
    `/admin/customers/search?q=${encodeURIComponent(query.trim())}`,
    {},
    'Unable to search customers',
  );
  return data.customers;
}

export async function fetchAdminCustomerDetail(userId: string): Promise<AdminCustomerDetail> {
  return adminFetch<AdminCustomerDetail>(
    `/admin/customers/${encodeURIComponent(userId)}`,
    {},
    'Unable to load customer details',
  );
}

function postJson(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

export async function adminSetDomainLock(userId: string, domainId: string, locked: boolean, reason: string): Promise<ManagedDomainDto> {
  const data = await adminFetch<{ domain: ManagedDomainDto }>(
    `/admin/customers/${encodeURIComponent(userId)}/domains/${encodeURIComponent(domainId)}/lock`,
    postJson({ locked, reason }),
    'Unable to change the transfer lock',
  );
  return data.domain;
}

export async function adminSetDomainNameservers(
  userId: string,
  domainId: string,
  input: { mode: 'ZOIKO_DEFAULT' | 'CUSTOM'; nameservers?: string[] },
  reason: string,
): Promise<ManagedDomainDto> {
  const data = await adminFetch<{ domain: ManagedDomainDto }>(
    `/admin/customers/${encodeURIComponent(userId)}/domains/${encodeURIComponent(domainId)}/nameservers`,
    postJson({ ...input, reason }),
    'Unable to change nameservers',
  );
  return data.domain;
}

export async function adminExtendDomain(userId: string, domainId: string, years: number, reason: string): Promise<ManagedDomainDto> {
  const data = await adminFetch<{ domain: ManagedDomainDto }>(
    `/admin/customers/${encodeURIComponent(userId)}/domains/${encodeURIComponent(domainId)}/extend`,
    postJson({ years, reason }),
    'Unable to extend the domain',
  );
  return data.domain;
}

export type AdminAccountAction = 'suspend' | 'reactivate' | 'sign-out-everywhere';

export async function adminAccountAction(
  userId: string,
  action: AdminAccountAction,
  reason: string,
): Promise<{ suspendedAt: string | null; suspendedReason: string | null }> {
  return adminFetch(
    `/admin/customers/${encodeURIComponent(userId)}/${action}`,
    postJson({ reason }),
    'Unable to complete this action',
  );
}

export async function adminAddCustomerNote(userId: string, note: string): Promise<AdminCustomerNote> {
  const data = await adminFetch<{ note: AdminCustomerNote }>(
    `/admin/customers/${encodeURIComponent(userId)}/notes`,
    postJson({ note }),
    'Unable to save the note',
  );
  return data.note;
}

export async function downloadAdminCustomerPdf(userId: string, customerId?: string): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/customers/${encodeURIComponent(userId)}/export.pdf`, {
    credentials: 'include',
    cache: 'no-store',
  });
  if (!res.ok) throw new Error('Unable to export customer details');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = `customer-${customerId ?? userId}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function fetchAdminDomains(): Promise<ManagedDomainDto[]> {
  const data = await adminFetch<{ domains: ManagedDomainDto[] }>('/admin/domains', {}, 'Unable to load domains');
  return data.domains;
}

export async function reconcileAdminOperation(operationId: string): Promise<OperationDto> {
  return adminFetch<OperationDto>(
    `/admin/operations/${encodeURIComponent(operationId)}/reconcile`,
    { method: 'POST' },
    'Unable to reconcile operation',
  );
}

export async function fetchAdminAuditLogs(): Promise<AdminAuditLogDto[]> {
  const data = await adminFetch<{ logs: AdminAuditLogDto[] }>('/admin/audit-logs', {}, 'Unable to load audit logs');
  return data.logs;
}

export async function fetchAdminCoupons(): Promise<CouponDto[]> {
  const data = await adminFetch<{ coupons: CouponDto[] }>('/admin/coupons', {}, 'Unable to load coupons');
  return data.coupons;
}

export async function createAdminCoupon(input: CreateCouponInput): Promise<CouponDto> {
  const data = await adminFetch<{ coupon: CouponDto }>(
    '/admin/coupons',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'Unable to create coupon',
  );
  return data.coupon;
}

export async function updateAdminCoupon(couponId: string, patch: UpdateCouponInput): Promise<CouponDto> {
  const data = await adminFetch<{ coupon: CouponDto }>(
    `/admin/coupons/${encodeURIComponent(couponId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    },
    'Unable to update coupon',
  );
  return data.coupon;
}

export async function fetchAdminTicker(): Promise<SiteTickerDto> {
  const data = await adminFetch<{ ticker: SiteTickerDto }>('/admin/ticker', {}, 'Unable to load ticker settings');
  return data.ticker;
}

export async function updateAdminTicker(input: UpdateSiteTickerInput): Promise<SiteTickerDto> {
  const data = await adminFetch<{ ticker: SiteTickerDto }>(
    '/admin/ticker',
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'Unable to save ticker settings',
  );
  return data.ticker;
}

export async function deleteAdminTicker(): Promise<SiteTickerDto> {
  const data = await adminFetch<{ ticker: SiteTickerDto }>(
    '/admin/ticker',
    { method: 'DELETE' },
    'Unable to delete ticker',
  );
  return data.ticker;
}

export async function fetchAdminReports(days = 30): Promise<AdminReportsDto> {
  return adminFetch<AdminReportsDto>(`/admin/reports?days=${days}`, {}, 'Unable to load reports');
}

export interface IntroOfferPreviewDto {
  tld: string;
  currency: string;
  wholesaleUnitMinor: number;
  retailUnitMinor: number;
  /** Shortest term that stays above cost; null = no term up to 10 years does. */
  requiredYears: number | null;
  terms: Array<{ years: number; chargeMinor: number; floorMinor: number; marginMinor: number }>;
}

export async function fetchIntroOffers(): Promise<IntroOfferDto[]> {
  const data = await adminFetch<{ offers: IntroOfferDto[] }>('/admin/intro-offers', {}, 'Unable to load intro offers');
  return data.offers;
}

export async function previewIntroOffer(tld: string, firstYearMinor: number, minYears: number): Promise<IntroOfferPreviewDto> {
  const qs = new URLSearchParams({ firstYearMinor: String(firstYearMinor), minYears: String(minYears) });
  return adminFetch<IntroOfferPreviewDto>(
    `/admin/intro-offers/${encodeURIComponent(tld)}/preview?${qs.toString()}`,
    {},
    'Unable to preview intro offer',
  );
}

export async function saveIntroOffer(tld: string, input: Partial<UpsertIntroOfferInput> & { firstYearMinor: number }): Promise<IntroOfferDto> {
  const data = await adminFetch<{ offer: IntroOfferDto }>(
    `/admin/intro-offers/${encodeURIComponent(tld)}`,
    { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) },
    'Unable to save intro offer',
  );
  return data.offer;
}

export async function deleteIntroOffer(tld: string): Promise<void> {
  await adminFetch<{ deleted: boolean }>(
    `/admin/intro-offers/${encodeURIComponent(tld)}`,
    { method: 'DELETE' },
    'Unable to delete intro offer',
  );
}

export async function fetchAbuseReports(): Promise<import('@zoiko/shared').AbuseReportDto[]> {
  const data = await adminFetch<{ reports: import('@zoiko/shared').AbuseReportDto[] }>('/admin/abuse-reports', {}, 'Unable to load abuse reports');
  return data.reports;
}

export async function updateAbuseReport(
  reportId: string,
  status: import('@zoiko/shared').AbuseReportStatus,
  adminNote?: string,
): Promise<import('@zoiko/shared').AbuseReportDto> {
  const data = await adminFetch<{ report: import('@zoiko/shared').AbuseReportDto }>(
    `/admin/abuse-reports/${encodeURIComponent(reportId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(adminNote === undefined ? { status } : { status, adminNote: adminNote.trim() || null }),
    },
    'Unable to update abuse report',
  );
  return data.report;
}

export interface MonitoringComponentDto {
  id: string;
  name: string;
  status: 'operational' | 'degraded' | 'outage';
  latencyMs: number | null;
  detail: string;
  checkedAt: string;
}

export interface TrackedErrorDto {
  errorId: string;
  fingerprint: string;
  source: 'backend' | 'frontend';
  route: string;
  message: string;
  statusCode: number | null;
  stackPreview: string | null;
  count: number;
  resolved: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface AlertDispatchDto {
  alertId: string;
  kind: 'uptime' | 'recovery' | 'error';
  title: string;
  detail: string;
  channel: 'webhook' | 'email' | 'log';
  delivered: boolean;
  createdAt: string;
}

export interface MonitoringSnapshotDto {
  overall: 'operational' | 'degraded' | 'outage';
  lastCheckedAt: string | null;
  components: MonitoringComponentDto[];
  errors: TrackedErrorDto[];
  alerts: AlertDispatchDto[];
  config: {
    webhookConfigured: boolean;
    alertEmailConfigured: boolean;
    intervalSeconds: number;
  };
}

export async function fetchAdminMonitoring(): Promise<MonitoringSnapshotDto> {
  return adminFetch<MonitoringSnapshotDto>('/admin/monitoring', {}, 'Unable to load monitoring status');
}

export async function runAdminMonitoringProbe(): Promise<MonitoringSnapshotDto> {
  return adminFetch<MonitoringSnapshotDto>(
    '/admin/monitoring/probe',
    { method: 'POST' },
    'Unable to run uptime check',
  );
}

export async function resolveAdminTrackedError(errorId: string): Promise<TrackedErrorDto> {
  const data = await adminFetch<{ error: TrackedErrorDto }>(
    `/admin/monitoring/errors/${encodeURIComponent(errorId)}/resolve`,
    { method: 'POST' },
    'Unable to resolve error',
  );
  return data.error;
}

/** One inbound transfer (any customer) as listed in the admin Transfers tab. */
export interface AdminTransferDto {
  orderId: string;
  tenantId: string;
  domainName: string;
  customerEmail: string | null;
  method: 'AUTH_CODE' | 'IPS_TAG';
  ipsTag: string | null;
  timeoutDays: number;
  paymentState: OrderDto['paymentState'];
  fulfillmentState: OrderDto['fulfillmentState'];
  totalMinor: number;
  currency: string;
  operationId: string | null;
  operationState: string | null;
  reason: string | null;
  domainId: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function fetchAdminTransfers(): Promise<AdminTransferDto[]> {
  const data = await adminFetch<{ transfers: AdminTransferDto[] }>('/admin/transfers', {}, 'Unable to load transfers');
  return data.transfers;
}

export async function recheckAdminTransfer(
  orderId: string,
): Promise<{ operationState: string; reason: string | null; domainId: string | null }> {
  return adminFetch(`/admin/transfers/${orderId}/recheck`, { method: 'POST' }, 'Unable to re-check transfer');
}

/** Attach a domain already in our registrar account (tag changed before ordering) to a customer. */
export async function attachAdminDomain(
  domainName: string,
  customerEmail: string,
): Promise<{ domainName: string; domainId: string | null; state: string }> {
  return adminFetch(
    '/admin/domains/attach',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ domainName, customerEmail }) },
    'Unable to attach domain',
  );
}

// ---------------------------------------------------------------------------
// Zoiko Mail: plans and prices
// ---------------------------------------------------------------------------

export async function fetchMailPlansAdmin(): Promise<import('@zoiko/shared').MailPlanAdminDto[]> {
  const data = await adminFetch<{ plans: import('@zoiko/shared').MailPlanAdminDto[] }>(
    '/admin/mail/plans',
    {},
    'Unable to load email plans',
  );
  return data.plans;
}

export async function saveMailPlanAdmin(
  code: string,
  input: Omit<import('@zoiko/shared').UpsertMailPlanInput, 'code'>,
): Promise<import('@zoiko/shared').MailPlanAdminDto> {
  const data = await adminFetch<{ plan: import('@zoiko/shared').MailPlanAdminDto }>(
    `/admin/mail/plans/${encodeURIComponent(code)}`,
    { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) },
    'Unable to save email plan',
  );
  return data.plan;
}

// ---------------------------------------------------------------------------
// Zoiko Mail: own domains (registered at other registrars)
// ---------------------------------------------------------------------------

type AdminOwnDomain = import('@zoiko/shared').AdminExternalDomainDto;

export async function fetchOwnDomainsAdmin(): Promise<AdminOwnDomain[]> {
  const data = await adminFetch<{ domains: AdminOwnDomain[] }>('/admin/mail/own-domains', {}, 'Unable to load own domains');
  return data.domains;
}

export async function setOwnDomainActivationCodeAdmin(id: string, code: string): Promise<AdminOwnDomain> {
  const data = await adminFetch<{ domain: AdminOwnDomain }>(
    `/admin/mail/own-domains/${encodeURIComponent(id)}/activation-code`,
    { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) },
    'Unable to save the code',
  );
  return data.domain;
}

export async function activateOwnDomainAdmin(id: string): Promise<AdminOwnDomain> {
  const data = await adminFetch<{ domain: AdminOwnDomain }>(
    `/admin/mail/own-domains/${encodeURIComponent(id)}/activate`,
    { method: 'POST' },
    'Unable to activate email for this domain',
  );
  return data.domain;
}

export async function closeOwnDomainAdmin(id: string, reason: string): Promise<void> {
  await adminFetch<{ closed: boolean }>(
    `/admin/mail/own-domains/${encodeURIComponent(id)}/close`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) },
    'Unable to close this request',
  );
}

// ---------------------------------------------------------------------------
// Customer Support Tickets
// ---------------------------------------------------------------------------

export async function fetchAdminSupportTickets(): Promise<import('@zoiko/shared').SupportTicketDto[]> {
  const data = await adminFetch<{ tickets: import('@zoiko/shared').SupportTicketDto[] }>(
    '/admin/support/tickets',
    {},
    'Unable to load support tickets',
  );
  return data.tickets;
}

export async function replyToAdminSupportTicket(
  ticketId: string,
  message: string,
): Promise<import('@zoiko/shared').SupportTicketDto> {
  const data = await adminFetch<{ ticket: import('@zoiko/shared').SupportTicketDto }>(
    `/admin/support/tickets/${encodeURIComponent(ticketId)}/reply`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message }),
    },
    'Unable to send reply',
  );
  return data.ticket;
}

export async function updateAdminSupportTicketStatus(
  ticketId: string,
  status: import('@zoiko/shared').SupportTicketDto['status'],
  note?: string,
): Promise<import('@zoiko/shared').SupportTicketDto> {
  const data = await adminFetch<{ ticket: import('@zoiko/shared').SupportTicketDto }>(
    `/admin/support/tickets/${encodeURIComponent(ticketId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, ...(note?.trim() ? { note: note.trim() } : {}) }),
    },
    'Unable to update support ticket',
  );
  return data.ticket;
}

export async function disableAdminCustomerTwoFactor(
  userId: string,
): Promise<import('@zoiko/shared').AuthUser> {
  const data = await adminFetch<{ customer: import('@zoiko/shared').AuthUser }>(
    `/admin/customers/${encodeURIComponent(userId)}/2fa/disable`,
    { method: 'POST' },
    'Unable to turn off 2FA for customer',
  );
  return data.customer;
}

/** Live cross-check of one transfer: our records vs the registrar vs Stripe. */
export interface TransferVerification {
  verdict: 'CONSISTENT' | 'IN_PROGRESS' | 'MISMATCH' | 'INCOMPLETE';
  summary: string;
  checks: Array<{ id: string; label: string; result: 'PASS' | 'FAIL' | 'WARN' | 'UNKNOWN'; detail: string }>;
  actions: Array<'COMPLETE_REFUND' | 'RECHECK'>;
  checkedAt: string;
  consent: Array<{ userEmail: string; termsVersion: string; ipAddress: string | null; userAgent: string | null; acceptedAt: string }>;
  sources: {
    ours: { operationState: string | null; paymentState: string; fulfillmentState: string; domainInAccount: boolean };
    registrar: { status: string; rawStatus: string | null; expiresAt: string | null } | null;
    stripe: { status: string; currency: string; amountAuthorizedMinor: number; amountCapturedMinor: number; amountRefundedMinor: number } | null;
  };
}

export function verifyAdminTransfer(orderId: string): Promise<TransferVerification> {
  return adminFetch<TransferVerification>(`/admin/transfers/${encodeURIComponent(orderId)}/verify`, {}, 'Unable to verify transfer');
}

/** Finish a refund recorded in our system that never reached Stripe (safe: cannot refund twice). */
export function completeAdminRefund(orderId: string): Promise<{ ok: boolean; amountMinor: number }> {
  return adminFetch(
    `/admin/orders/${encodeURIComponent(orderId)}/complete-refund`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
    'Unable to complete the refund',
  );
}

/** Download the dispute evidence pack (JSON) for an order. Logged in the audit trail. */
export async function downloadAdminEvidence(orderId: string, domainName: string): Promise<void> {
  const pack = await adminFetch<unknown>(`/admin/orders/${encodeURIComponent(orderId)}/evidence`, {}, 'Unable to build evidence');
  const url = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `evidence-${domainName}-${orderId.slice(0, 8)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export interface AdminAccountRow {
  userId: string;
  email: string;
  displayName: string;
  adminRole: 'super_admin' | 'support' | 'finance';
  createdAt: string;
}

export async function fetchAdminAccounts(): Promise<AdminAccountRow[]> {
  const data = await adminFetch<{ admins: AdminAccountRow[] }>('/admin/admins', {}, 'Unable to load administrators');
  return data.admins;
}

export async function setAdminAccountRole(userId: string, adminRole: AdminAccountRow['adminRole']): Promise<void> {
  await adminFetch(
    `/admin/admins/${encodeURIComponent(userId)}/role`,
    { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ adminRole }) },
    'Unable to change the role',
  );
}
