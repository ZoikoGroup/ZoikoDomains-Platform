// Zalfie (website builder plans and credits) API client. Same-origin /api/v1 proxy, cookie session.
import type {
  AdminZalfieChargeDto,
  ZalfieBlock,
  ZalfieChangeRequest,
  ZalfieCreditCost,
  ZalfieDispute,
  ZalfieFlag,
  ZalfieFlagStatus,
  ZalfieReport,
  ZalfieTrialControlState,
  ZalfieBillingQuote,
  ZalfieBillingTerm,
  ZalfieBillingView,
  ZalfieCatalogDto,
  ZalfieChargeDto,
  ZalfieCreditQuote,
  ZalfieEntitlementView,
  ZalfieSku,
} from './zalfie-types';

const API_BASE = process.env.NEXT_PUBLIC_API_URL
  ? `${process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '')}/v1`
  : '/api/v1';

/** An API error with the problem code (e.g. INSUFFICIENT_CREDITS) so screens can react to it. */
export class ZalfieApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ZalfieApiError';
  }
}

export function errorCode(err: unknown): string | null {
  return err instanceof ZalfieApiError ? err.code : null;
}

async function call<T>(path: string, init: RequestInit = {}, fallback = 'Request failed'): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: init.body ? { 'Content-Type': 'application/json', ...(init.headers ?? {}) } : init.headers,
    credentials: 'include',
    cache: 'no-store',
  });
  if (!res.ok) {
    let message = fallback;
    let code: string | null = null;
    let extra: Record<string, unknown> = {};
    try {
      const b = (await res.json()) as Record<string, unknown>;
      const { type: _t, title, status: _s, detail, instance: _i, ...rest } = b;
      message = typeof detail === 'string' && detail ? detail.split('; ')[0]!.replace(/^[\w.]+: /, '') : fallback;
      code = typeof title === 'string' ? title : null;
      extra = rest;
    } catch {
      // keep fallback
    }
    throw new ZalfieApiError(message, res.status, code, extra);
  }
  return (await res.json()) as T;
}

const json = (v: unknown) => JSON.stringify(v);

export interface CheckoutStart {
  charge: ZalfieChargeDto;
  /** Null when the same request was sent twice: the first answer already carried it. */
  clientSecret: string | null;
  replayed: boolean;
}

export const zalfieApi = {
  catalog: () => call<ZalfieCatalogDto>('/zalfie/catalog', {}, 'Unable to load plans'),

  account: (domainId: string) =>
    call<{ entitlement: ZalfieEntitlementView }>(`/zalfie/account?domainId=${encodeURIComponent(domainId)}`, {}, 'Unable to load your plan').then(
      (r) => r.entitlement,
    ),

  /** What an AI action would cost. Nothing is charged. */
  creditQuote: (domainId: string, instruction: string) =>
    call<{ quote: ZalfieCreditQuote }>('/zalfie/quote', { method: 'POST', body: json({ domainId, instruction }) }, 'Unable to price this').then(
      (r) => r.quote,
    ),

  billing: (domainId: string) =>
    call<ZalfieBillingView>(`/zalfie/billing?domainId=${encodeURIComponent(domainId)}`, {}, 'Unable to load billing'),

  quote: (domainId: string, sku: ZalfieSku, term: ZalfieBillingTerm) =>
    call<{ quote: ZalfieBillingQuote }>('/zalfie/billing/quote', { method: 'POST', body: json({ domainId, sku, term }) }, 'Unable to price this plan').then(
      (r) => r.quote,
    ),

  startCheckout: (
    input: { domainId: string; sku: ZalfieSku; term: ZalfieBillingTerm; expectedPriceMinor: number; consent: boolean },
    idempotencyKey: string,
  ) =>
    call<CheckoutStart>(
      '/zalfie/billing/checkout',
      { method: 'POST', body: json(input), headers: { 'Idempotency-Key': idempotencyKey } },
      'Unable to start payment',
    ),

  completeCheckout: (chargeId: string, paymentIntentId: string) =>
    call<{ charge: ZalfieChargeDto; duplicate: boolean }>(
      `/zalfie/billing/checkout/${encodeURIComponent(chargeId)}/complete`,
      { method: 'POST', body: json({ paymentIntentId }) },
      'Unable to confirm payment',
    ),

  cancel: (domainId: string) =>
    call<{ entitlement: ZalfieEntitlementView }>('/zalfie/billing/cancel', { method: 'POST', body: json({ domainId }) }, 'Unable to cancel').then((r) => r.entitlement),
  resume: (domainId: string) =>
    call<{ entitlement: ZalfieEntitlementView }>('/zalfie/billing/resume', { method: 'POST', body: json({ domainId }) }, 'Unable to resume').then((r) => r.entitlement),
  scheduleChange: (domainId: string, sku: ZalfieSku, term: ZalfieBillingTerm) =>
    call<{ entitlement: ZalfieEntitlementView }>('/zalfie/billing/change', { method: 'POST', body: json({ domainId, sku, term }) }, 'Unable to schedule the change').then(
      (r) => r.entitlement,
    ),
  clearScheduledChange: (domainId: string) =>
    call<{ entitlement: ZalfieEntitlementView }>('/zalfie/billing/change/clear', { method: 'POST', body: json({ domainId }) }, 'Unable to cancel the change').then(
      (r) => r.entitlement,
    ),

  invoiceUrl: (chargeId: string, kind: 'invoice' | 'credit-note' = 'invoice') =>
    `${API_BASE}/zalfie/billing/charges/${encodeURIComponent(chargeId)}/invoice.pdf${kind === 'credit-note' ? '?kind=credit-note' : ''}`,
  exportUrl: (domainId: string) => `${API_BASE}/domains/${encodeURIComponent(domainId)}/starter-page/export`,

  // Finance
  adminCharges: (status?: string) =>
    call<{ charges: AdminZalfieChargeDto[] }>(`/admin/zalfie/charges${status ? `?status=${encodeURIComponent(status)}` : ''}`, {}, 'Unable to load payments').then(
      (r) => r.charges,
    ),
  // Controls: free-preview switch, abuse flags and blocks, approvals, credit costs, chargebacks, reports
  adminControls: () => call<{ trials: ZalfieTrialControlState; approvalRequired: boolean }>('/admin/zalfie/controls', {}, 'Unable to load the controls'),
  adminSetPaused: (paused: boolean, reason?: string) =>
    call<{ trials: ZalfieTrialControlState }>('/admin/zalfie/controls/pause', { method: 'PUT', body: json({ paused, reason }) }, 'Unable to change the free-preview switch').then((r) => r.trials),
  adminSetDailyLimit: (limitUsd: number) =>
    call<{ trials: ZalfieTrialControlState }>('/admin/zalfie/controls/daily-limit', { method: 'PUT', body: json({ limitUsd }) }, 'Unable to change the daily limit').then((r) => r.trials),
  adminFlags: (status?: ZalfieFlagStatus) =>
    call<{ flags: ZalfieFlag[] }>(`/admin/zalfie/flags${status ? `?status=${status}` : ''}`, {}, 'Unable to load flags').then((r) => r.flags),
  adminReviewFlag: (flagId: string, status: 'reviewed' | 'dismissed') =>
    call<{ flag: ZalfieFlag }>(`/admin/zalfie/flags/${encodeURIComponent(flagId)}/review`, { method: 'POST', body: json({ status }) }, 'Unable to update the flag').then((r) => r.flag),
  adminBlocks: () => call<{ blocks: ZalfieBlock[] }>('/admin/zalfie/blocks', {}, 'Unable to load blocks').then((r) => r.blocks),
  adminAddBlock: (kind: 'ip_hash' | 'domain', value: string, reason: string) =>
    call<{ block: ZalfieBlock; created: boolean }>('/admin/zalfie/blocks', { method: 'POST', body: json({ kind, value, reason }) }, 'Unable to add the block'),
  adminRemoveBlock: (blockId: string) =>
    call<{ removed: boolean }>(`/admin/zalfie/blocks/${encodeURIComponent(blockId)}`, { method: 'DELETE' }, 'Unable to remove the block'),
  adminCreditCosts: () =>
    call<{ costs: ZalfieCreditCost[]; approvalRequired: boolean }>('/admin/zalfie/credit-costs', {}, 'Unable to load credit costs'),
  /** Returns the request when it must wait for a second admin, or the saved cost when it applied at once. */
  adminSaveCreditCost: (input: { action: string; units: number; description: string; status: ZalfieCreditCost['status'] }) =>
    call<{ cost?: ZalfieCreditCost; pendingApproval?: ZalfieChangeRequest }>('/admin/zalfie/credit-costs', { method: 'PUT', body: json(input) }, 'Unable to save the credit cost'),
  adminApprovals: (status?: ZalfieChangeRequest['status']) =>
    call<{ requests: ZalfieChangeRequest[] }>(`/admin/zalfie/approvals${status ? `?status=${status}` : ''}`, {}, 'Unable to load approvals').then((r) => r.requests),
  adminApprove: (id: string) =>
    call<{ request: ZalfieChangeRequest }>(`/admin/zalfie/approvals/${encodeURIComponent(id)}/approve`, { method: 'POST', body: json({}) }, 'Unable to approve').then((r) => r.request),
  adminReject: (id: string, note?: string) =>
    call<{ request: ZalfieChangeRequest }>(`/admin/zalfie/approvals/${encodeURIComponent(id)}/reject`, { method: 'POST', body: json({ note }) }, 'Unable to reject').then((r) => r.request),
  adminDisputes: () => call<{ disputes: ZalfieDispute[] }>('/admin/zalfie/disputes', {}, 'Unable to load disputes').then((r) => r.disputes),
  adminReport: (months: number) => call<{ report: ZalfieReport }>(`/admin/zalfie/reports?months=${months}`, {}, 'Unable to load the report').then((r) => r.report),
  adminReportCsvUrl: (months: number) => `${API_BASE}/admin/zalfie/reports.csv?months=${months}`,
  adminRefund: (chargeId: string, reason: string) =>
    call<{ charge: ZalfieChargeDto }>(`/admin/zalfie/charges/${encodeURIComponent(chargeId)}/refund`, { method: 'POST', body: json({ reason }) }, 'Unable to refund').then(
      (r) => r.charge,
    ),
};

/** One value per user action. The server uses it so a repeated request is never charged twice. */
export function newRequestKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
