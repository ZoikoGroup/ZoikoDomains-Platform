// Zoiko Mail API client (customer side). Same-origin /api/v1 proxy, cookie session.
import type {
  MailBillingDto,
  MailboxDto,
  MailChargeDto,
  MailDnsCheckDto,
  MailDnsRecordDto,
  MailDomainDto,
  ExternalDomainDto,
  MailForwardDto,
  MailOverviewDto,
  MailPlanDto,
  MailQuoteDto,
  MailQuoteRequest,
  TaxSummaryDto,
} from '@zoiko/shared';

const API_BASE = process.env.NEXT_PUBLIC_API_URL
  ? `${process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '')}/v1`
  : '/api/v1';

/** Error with the API's problem code, so screens can react (e.g. STEP_UP_REQUIRED). */
export class MailApiError extends Error {
  constructor(
    message: string,
    readonly code: string | null,
    readonly status: number,
  ) {
    super(message);
  }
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
    try {
      const body = (await res.json()) as { detail?: string; title?: string; code?: string; type?: string };
      // Validation errors read "field: message; ...": show the first message only.
      message = body.detail?.split('; ')[0]?.replace(/^[\w.]+: /, '') || fallback;
      code = body.title ?? body.code ?? null;
    } catch {
      // keep fallback
    }
    throw new MailApiError(message, code, res.status);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

const body = (v: unknown) => JSON.stringify(v);

/** What happened to the domain's DNS when email was turned on / records applied. */
export interface MailDnsApplyResult {
  domain: MailDomainDto;
  dns: 'APPLIED' | 'EXTERNAL' | 'MX_CONFLICT' | 'NOT_CONFIGURED';
  otherMx: string[];
}

export const mailApi = {
  overview: () => call<{ overview: MailOverviewDto }>('/mail/overview', {}, 'Unable to load email').then((r) => r.overview),
  plans: () => call<{ plans: MailPlanDto[] }>('/mail/plans', {}, 'Unable to load plans').then((r) => r.plans),

  enableDomain: (domainName: string, replaceMx = false) =>
    call<MailDnsApplyResult>('/mail/domains', { method: 'POST', body: body({ domainName, replaceMx }) }, 'Unable to add email to this domain'),
  /** Own domains: registered at another registrar (GoDaddy, Namecheap...). */
  ownDomains: () => call<{ domains: ExternalDomainDto[] }>('/mail/own-domains', {}, 'Unable to load your domains').then((r) => r.domains),
  addOwnDomain: (domainName: string) =>
    call<{ domain: ExternalDomainDto }>('/mail/own-domains', { method: 'POST', body: body({ domainName }) }, 'Unable to add this domain').then(
      (r) => r.domain,
    ),
  ownDomain: (id: string) =>
    call<{ domain: ExternalDomainDto }>(`/mail/own-domains/${encodeURIComponent(id)}`, {}, 'Unable to load this domain').then((r) => r.domain),
  checkOwnDomain: (id: string) =>
    call<{ domain: ExternalDomainDto }>(`/mail/own-domains/${encodeURIComponent(id)}/check`, { method: 'POST' }, 'Unable to check this domain').then(
      (r) => r.domain,
    ),
  removeOwnDomain: (id: string) => call<void>(`/mail/own-domains/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Unable to remove this domain'),
  applyDns: (id: string, replaceMx = false) =>
    call<MailDnsApplyResult>(
      `/mail/domains/${encodeURIComponent(id)}/dns/apply`,
      { method: 'POST', body: body({ replaceMx }) },
      'Unable to set up DNS records',
    ),
  importMailboxes: (id: string) =>
    call<{ imported: string[] }>(
      `/mail/domains/${encodeURIComponent(id)}/import`,
      { method: 'POST' },
      'Unable to look for existing mailboxes',
    ),
  checkDns: (id: string) =>
    call<MailDnsCheckDto & { dnsMode: MailDomainDto['dnsMode'] }>(
      `/mail/domains/${encodeURIComponent(id)}/dns/check`,
      {},
      'Unable to check DNS',
    ),
  domainDns: (id: string) =>
    call<{ records: MailDnsRecordDto[] }>(`/mail/domains/${encodeURIComponent(id)}/dns`, {}, 'Unable to load DNS records').then(
      (r) => r.records,
    ),
  removeDomain: (id: string) => call<void>(`/mail/domains/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Unable to remove email'),

  mailboxes: () => call<{ mailboxes: MailboxDto[] }>('/mail/mailboxes', {}, 'Unable to load mailboxes').then((r) => r.mailboxes),
  createMailbox: (input: { mailDomainId: string; localPart: string; displayName: string; password: string }) =>
    call<{ mailbox: MailboxDto }>('/mail/mailboxes', { method: 'POST', body: body(input) }, 'Unable to create mailbox').then((r) => r.mailbox),
  updateMailbox: (id: string, input: { displayName?: string; suspended?: boolean; recoveryEmail?: string }) =>
    call<{ mailbox: MailboxDto }>(`/mail/mailboxes/${encodeURIComponent(id)}`, { method: 'PATCH', body: body(input) }, 'Unable to update mailbox').then(
      (r) => r.mailbox,
    ),
  setPassword: (id: string, password: string) =>
    call<void>(`/mail/mailboxes/${encodeURIComponent(id)}/password`, { method: 'POST', body: body({ password }) }, 'Unable to change password'),
  /** Sends a 6-digit code to the new recovery email; verifyRecovery saves it. */
  startRecovery: (id: string, email: string) =>
    call<{ email: string; expiresAt: string }>(`/mail/mailboxes/${encodeURIComponent(id)}/recovery-email`, { method: 'POST', body: body({ email }) }, 'Unable to send the code'),
  verifyRecovery: (id: string, code: string) =>
    call<{ mailbox: MailboxDto }>(`/mail/mailboxes/${encodeURIComponent(id)}/recovery-email/verify`, { method: 'POST', body: body({ code }) }, 'Unable to verify the code').then(
      (r) => r.mailbox,
    ),
  webmailTicket: (id: string) =>
    call<{ ticket: string; address: string; passwordKnown: boolean }>(
      `/mail/mailboxes/${encodeURIComponent(id)}/webmail-ticket`,
      { method: 'POST', body: body({}) },
      'Unable to open webmail',
    ),
  /** Turns off a user's webmail two-step verification (lost phone). Needs step-up. */
  resetTwoFactor: (id: string) =>
    call<{ mailbox: MailboxDto }>(`/mail/mailboxes/${encodeURIComponent(id)}/2fa/reset`, { method: 'POST', body: body({}) }, 'Unable to reset two-step verification').then(
      (r) => r.mailbox,
    ),
  /** KEEP_SLOT keeps paying for the seat (someone else can use it); STOP_PAYING drops it from the next renewal. Needs step-up. */
  deleteMailbox: (id: string, mode: 'KEEP_SLOT' | 'STOP_PAYING' = 'KEEP_SLOT') =>
    call<void>(`/mail/mailboxes/${encodeURIComponent(id)}?mode=${mode}`, { method: 'DELETE' }, 'Unable to delete mailbox'),
  /** Cancel just this mailbox at the next renewal (needs step-up), or undo that. */
  setMailboxCancel: (id: string, cancel: boolean) =>
    call<{ mailbox: MailboxDto }>(
      `/mail/mailboxes/${encodeURIComponent(id)}/cancel`,
      cancel ? { method: 'POST', body: body({}) } : { method: 'DELETE' },
      cancel ? 'Unable to cancel mailbox' : 'Unable to keep mailbox',
    ).then((r) => r.mailbox),

  addAlias: (mailboxId: string, localPart: string) =>
    call<{ mailbox: MailboxDto }>(
      `/mail/mailboxes/${encodeURIComponent(mailboxId)}/aliases`,
      { method: 'POST', body: body({ localPart }) },
      'Unable to add alias',
    ).then((r) => r.mailbox),
  removeAlias: (aliasId: string) => call<void>(`/mail/aliases/${encodeURIComponent(aliasId)}`, { method: 'DELETE' }, 'Unable to remove alias'),

  forwards: () => call<{ forwards: MailForwardDto[] }>('/mail/forwards', {}, 'Unable to load forwards').then((r) => r.forwards),
  createForward: (input: { mailDomainId: string; localPart: string; targets: string[] }) =>
    call<{ forward: MailForwardDto }>('/mail/forwards', { method: 'POST', body: body(input) }, 'Unable to create forward').then((r) => r.forward),
  deleteForward: (id: string) => call<void>(`/mail/forwards/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Unable to delete forward'),

  billing: () => call<{ billing: MailBillingDto }>('/mail/billing', {}, 'Unable to load email billing').then((r) => r.billing),
  quote: (input: MailQuoteRequest) =>
    call<{ quote: MailQuoteDto }>('/mail/billing/quote', { method: 'POST', body: body(input) }, 'Unable to price this').then((r) => r.quote),
  startCheckout: (input: MailQuoteRequest) =>
    call<{ charge: MailChargeDto; clientSecret: string; tax: TaxSummaryDto }>(
      '/mail/billing/checkout',
      { method: 'POST', body: body(input) },
      'Unable to start payment',
    ),
  completeCheckout: (chargeId: string) =>
    call<{ charge: MailChargeDto }>(
      `/mail/billing/checkout/${encodeURIComponent(chargeId)}/complete`,
      { method: 'POST' },
      'Unable to complete payment',
    ).then((r) => r.charge),
  updateSubscription: (input: { seats?: number; cancelAtPeriodEnd?: boolean }) =>
    call<{ billing: MailBillingDto }>('/mail/billing/subscription', { method: 'PATCH', body: body(input) }, 'Unable to update plan').then(
      (r) => r.billing,
    ),
  purchaseWithCheckoutCard: (input: MailQuoteRequest & { paymentIntentId: string; domainName?: string }) =>
    call<{ charge: MailChargeDto; domainEnabled: boolean }>(
      '/mail/billing/purchase-with-checkout-card',
      { method: 'POST', body: body(input) },
      'Email could not be charged. Finish buying it on the Email page.',
    ),
  invoiceUrl: (chargeId: string) => `${API_BASE}/mail/billing/charges/${encodeURIComponent(chargeId)}/invoice.pdf`,
};
