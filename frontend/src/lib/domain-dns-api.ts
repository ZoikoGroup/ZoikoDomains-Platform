import type {
  ChildNameserverDto,
  CreateChildNameserverInput,
  CreateDnsRecordInput,
  CreateRedirectInput,
  DnsHistoryEntryDto,
  DnsMovePreviewDto,
  DnsMoveResultDto,
  DnsVerifyResultDto,
  MoveDnsToZoikoInput,
  DnsRecordDto,
  DomainActivityLogDto,
  DomainContactsDto,
  DomainRedirectDto,
  ForwardingStatusDto,
  DnssecDsRecordDto,
  OrderAddonDto,
  UpdateDnsRecordInput,
  UpdateDnssecInput,
  UpdateDomainContactsInput,
  UpdateNameserversInput,
} from '@zoiko/shared';
import type { ManagedDomainDto } from './domain-api';

export interface ExtendedManagedDomainDto extends ManagedDomainDto {
  nameservers?: string[];
  contacts?: DomainContactsDto;
  dnssecDsRecords?: DnssecDsRecordDto[];
}

export interface DomainManagementBundleDto {
  domain: ExtendedManagedDomainDto;
  contactVerificationStatus?: string;
  records: DnsRecordDto[];
  childNameservers: ChildNameserverDto[];
  redirects: DomainRedirectDto[];
  addons: OrderAddonDto[];
  /** False when the registry for this domain ending forbids WHOIS privacy. */
  privacyAllowed?: boolean;
  privacyUnavailableReason?: string | null;
  dnsHistory: DnsHistoryEntryDto[];
  activityLogs: DomainActivityLogDto[];
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL
  ? `${process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '')}/v1`
  : '/api/v1';

/** API error that keeps the problem code (e.g. DNS_CONFLICT) so callers can react to it. */
export class DnsApiError extends Error {
  constructor(message: string, readonly code: string | null) {
    super(message);
  }
}

async function dnsFetch<T>(path: string, init: RequestInit = {}, fallback = 'Request failed'): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    cache: 'no-store',
  });
  if (!res.ok) {
    let message = fallback;
    let code: string | null = null;
    try {
      const body = (await res.json()) as { detail?: string; message?: string; title?: string };
      message = body.detail ?? body.message ?? fallback;
      code = body.title ?? null;
    } catch {
      // keep fallback
    }
    throw new DnsApiError(message, code);
  }
  return (await res.json()) as T;
}

export function getDomainManagementBundle(domainId: string): Promise<DomainManagementBundleDto> {
  return dnsFetch<DomainManagementBundleDto>(
    `/domains/${encodeURIComponent(domainId)}/management`,
    {},
    'Unable to load domain management console',
  );
}

export interface PendingRegistrantVerification {
  domainId: string;
  domainName: string;
  status: 'PENDING' | 'FAILED';
  deadline: string | null;
}

/** Domains the signed-in customer owns whose ICANN registrant email is not yet verified. */
export async function listPendingRegistrantVerifications(): Promise<PendingRegistrantVerification[]> {
  const data = await dnsFetch<{ pending: PendingRegistrantVerification[] }>(
    '/domains/registrant-verifications',
    {},
    'Unable to load verification status',
  );
  return data.pending ?? [];
}

export interface DomainVerificationStatus {
  /** NOT_REQUIRED = the TLD (e.g. a ccTLD like .uk) does not use ICANN gTLD email verification. */
  status: 'VERIFIED' | 'PENDING' | 'FAILED' | 'UNKNOWN' | 'NOT_REQUIRED';
  deadline: string | null;
  email: string | null;
}

/** Current registrant email-verification status for one domain. Pass refresh to force a fresh registry read. */
export async function getDomainVerificationStatus(
  domainId: string,
  refresh = false,
): Promise<DomainVerificationStatus> {
  return dnsFetch<DomainVerificationStatus>(
    `/domains/${encodeURIComponent(domainId)}/registrant-verification${refresh ? '?refresh=1' : ''}`,
    {},
    'Unable to load verification status',
  );
}

/** Ask the registry to re-send the registrant email-verification link for a domain. */
export async function resendRegistrantVerification(domainId: string): Promise<{ sentTo: string }> {
  return dnsFetch<{ ok: true; sentTo: string }>(
    `/domains/${encodeURIComponent(domainId)}/resend-registrant-verification`,
    { method: 'POST' },
    'Unable to resend the verification email',
  );
}

export async function updateDomainNameservers(
  domainId: string,
  input: UpdateNameserversInput,
): Promise<ExtendedManagedDomainDto> {
  const data = await dnsFetch<{ domain: ExtendedManagedDomainDto }>(
    `/domains/${encodeURIComponent(domainId)}/nameservers`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'Unable to update nameservers',
  );
  return data.domain;
}

export async function updateDomainContacts(
  domainId: string,
  input: UpdateDomainContactsInput,
): Promise<ExtendedManagedDomainDto> {
  const data = await dnsFetch<{ domain: ExtendedManagedDomainDto }>(
    `/domains/${encodeURIComponent(domainId)}/contacts`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'Unable to update domain ownership contacts',
  );
  return data.domain;
}

export async function updateDomainDnssec(
  domainId: string,
  input: UpdateDnssecInput,
): Promise<ExtendedManagedDomainDto> {
  const data = await dnsFetch<{ domain: ExtendedManagedDomainDto }>(
    `/domains/${encodeURIComponent(domainId)}/dnssec`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'Unable to update DNSSEC configuration',
  );
  return data.domain;
}

export async function createDnsRecord(
  domainId: string,
  input: CreateDnsRecordInput,
  isSubdomain = false,
): Promise<DnsRecordDto> {
  const qs = isSubdomain ? '?subdomain=true' : '';
  const data = await dnsFetch<{ record: DnsRecordDto }>(
    `/domains/${encodeURIComponent(domainId)}/dns/records${qs}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'Unable to add DNS record',
  );
  return data.record;
}

export async function updateDnsRecord(
  domainId: string,
  recordId: string,
  patch: UpdateDnsRecordInput,
): Promise<DnsRecordDto> {
  const data = await dnsFetch<{ record: DnsRecordDto }>(
    `/domains/${encodeURIComponent(domainId)}/dns/records/${encodeURIComponent(recordId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    },
    'Unable to update DNS record',
  );
  return data.record;
}

export async function deleteDnsRecord(domainId: string, recordId: string): Promise<void> {
  await dnsFetch<{ ok: boolean }>(
    `/domains/${encodeURIComponent(domainId)}/dns/records/${encodeURIComponent(recordId)}`,
    { method: 'DELETE' },
    'Unable to delete DNS record',
  );
}

export async function resetDnsRecords(domainId: string): Promise<DnsRecordDto[]> {
  const data = await dnsFetch<{ records: DnsRecordDto[] }>(
    `/domains/${encodeURIComponent(domainId)}/dns/reset`,
    { method: 'POST' },
    'Unable to reset DNS records',
  );
  return data.records;
}

export async function restoreDnsHistory(domainId: string, historyId: string): Promise<DnsRecordDto[]> {
  const data = await dnsFetch<{ records: DnsRecordDto[] }>(
    `/domains/${encodeURIComponent(domainId)}/dns/history/${encodeURIComponent(historyId)}/restore`,
    { method: 'POST' },
    'Unable to restore DNS snapshot',
  );
  return data.records;
}

export async function upsertChildNameserver(
  domainId: string,
  input: CreateChildNameserverInput,
): Promise<ChildNameserverDto> {
  const data = await dnsFetch<{ childNameserver: ChildNameserverDto }>(
    `/domains/${encodeURIComponent(domainId)}/child-nameservers`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'Unable to save child nameserver',
  );
  return data.childNameserver;
}

export async function deleteChildNameserver(domainId: string, childNsId: string): Promise<void> {
  await dnsFetch<{ ok: boolean }>(
    `/domains/${encodeURIComponent(domainId)}/child-nameservers/${encodeURIComponent(childNsId)}`,
    { method: 'DELETE' },
    'Unable to remove child nameserver',
  );
}

export async function upsertDomainRedirect(
  domainId: string,
  input: CreateRedirectInput & { replaceExisting?: boolean },
): Promise<DomainRedirectDto> {
  const data = await dnsFetch<{ redirect: DomainRedirectDto }>(
    `/domains/${encodeURIComponent(domainId)}/redirects`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'Unable to save redirect rule',
  );
  return data.redirect;
}

export async function deleteDomainRedirect(domainId: string, redirectId: string): Promise<void> {
  await dnsFetch<{ ok: boolean }>(
    `/domains/${encodeURIComponent(domainId)}/redirects/${encodeURIComponent(redirectId)}`,
    { method: 'DELETE' },
    'Unable to remove redirect rule',
  );
}

export async function getDomainAuthCode(domainId: string): Promise<string> {
  const data = await dnsFetch<{ authCode: string }>(
    `/domains/${encodeURIComponent(domainId)}/auth-code`,
    {},
    'Unable to retrieve authorization code',
  );
  return data.authCode;
}

export interface DomainTransferResult {
  domainName: string;
  /** PENDING: accepted by the registrar, waiting for release. VERIFYING: outcome being confirmed. */
  status: 'PENDING' | 'VERIFYING';
  externalRef: string | null;
  operationId: string;
}

export async function deleteManagedDomain(domainId: string): Promise<ExtendedManagedDomainDto> {
  const data = await dnsFetch<{ domain: ExtendedManagedDomainDto }>(
    `/domains/${encodeURIComponent(domainId)}/delete`,
    { method: 'POST' },
    'Unable to delete domain',
  );
  return data.domain;
}

export async function restoreManagedDomain(domainId: string): Promise<ExtendedManagedDomainDto> {
  const data = await dnsFetch<{ domain: ExtendedManagedDomainDto }>(
    `/domains/${encodeURIComponent(domainId)}/restore`,
    { method: 'POST' },
    'Unable to restore domain',
  );
  return data.domain;
}

export async function getForwardingStatus(domainId: string): Promise<ForwardingStatusDto> {
  const data = await dnsFetch<{ forwarding: ForwardingStatusDto }>(
    `/domains/${encodeURIComponent(domainId)}/forwarding`,
    {},
    'Unable to load forwarding status',
  );
  return data.forwarding;
}

export async function setDomainParking(
  domainId: string,
  enabled: boolean,
  replaceExisting = false,
): Promise<ForwardingStatusDto> {
  const data = await dnsFetch<{ forwarding: ForwardingStatusDto }>(
    `/domains/${encodeURIComponent(domainId)}/parking`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled, replaceExisting }),
    },
    'Unable to update parked page',
  );
  return data.forwarding;
}

/**
 * Run a save that may need to replace existing website DNS records. On DNS_CONFLICT the
 * owner is asked once; confirming retries with replaceExisting. Returns null if declined.
 */
export async function withReplaceConfirmation<T>(run: (replaceExisting: boolean) => Promise<T>): Promise<T | null> {
  try {
    return await run(false);
  } catch (err) {
    if (err instanceof DnsApiError && err.code === 'DNS_CONFLICT') {
      if (!window.confirm(`${err.message}\n\nReplace it? The current website at this address will stop loading.`)) return null;
      return run(true);
    }
    throw err;
  }
}

// ------------------------------------------------------------------ DNS templates

export interface DnsTemplateDto {
  id: string;
  name: string;
  category: 'Email' | 'Website';
  description: string;
  docsUrl: string;
  params: Array<{ key: string; label: string; placeholder: string; required: boolean; defaultValue?: string; help: string }>;
}

export interface DnsTemplateChangeDto {
  action: 'ADD' | 'UPDATE' | 'REMOVE' | 'KEEP';
  type: string;
  name: string;
  value: string;
  priority: number | null;
  previousValue?: string;
  reason: string;
}

export interface DnsTemplatePreviewDto {
  template: DnsTemplateDto;
  changes: DnsTemplateChangeDto[];
  redirectsRemoved: Array<{ redirectId: string; sourceHost: string; targetUrl: string }>;
  parkingTurnedOff: boolean;
  needsConfirmation: boolean;
  externalNameservers: boolean;
}

export async function listDnsTemplates(): Promise<DnsTemplateDto[]> {
  return (await dnsFetch<{ templates: DnsTemplateDto[] }>('/dns/templates', {}, 'Unable to load DNS templates')).templates;
}

export async function previewDnsTemplate(
  domainId: string,
  templateId: string,
  params: Record<string, string>,
): Promise<DnsTemplatePreviewDto> {
  const data = await dnsFetch<{ preview: DnsTemplatePreviewDto }>(
    `/domains/${encodeURIComponent(domainId)}/dns/templates/${encodeURIComponent(templateId)}/preview`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ params }) },
    'Unable to preview DNS changes',
  );
  return data.preview;
}

export async function applyDnsTemplate(
  domainId: string,
  templateId: string,
  params: Record<string, string>,
  replaceExisting: boolean,
): Promise<DnsTemplatePreviewDto> {
  const data = await dnsFetch<{ result: DnsTemplatePreviewDto }>(
    `/domains/${encodeURIComponent(domainId)}/dns/templates/${encodeURIComponent(templateId)}/apply`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ params, replaceExisting }),
    },
    'Unable to apply DNS template',
  );
  return data.result;
}

/** Zoiko's default nameserver names from the server settings (empty if not branded yet). */
export async function getDefaultNameservers(): Promise<string[]> {
  const data = await dnsFetch<{ nameservers: string[] }>('/dns/default-nameservers', {}, 'Unable to load default nameservers');
  return data.nameservers;
}

/** Scan the domain's current DNS host and list what would be copied into Zoiko DNS. */
export function previewDnsMove(domainId: string): Promise<DnsMovePreviewDto> {
  return dnsFetch<DnsMovePreviewDto>(
    `/domains/${encodeURIComponent(domainId)}/dns/move-preview`,
    {},
    'Unable to scan the current DNS records',
  );
}

/** Copy the confirmed records into Zoiko DNS, then switch the domain to Zoiko nameservers. */
export function moveDnsToZoiko(domainId: string, input: MoveDnsToZoikoInput): Promise<DnsMoveResultDto> {
  return dnsFetch<DnsMoveResultDto>(
    `/domains/${encodeURIComponent(domainId)}/dns/move`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'Unable to move DNS to Zoiko',
  );
}

/** Check saved records against what is live on the internet (all records, or one). */
export function verifyDnsRecords(domainId: string, recordId?: string): Promise<DnsVerifyResultDto> {
  const qs = recordId ? `?recordId=${encodeURIComponent(recordId)}` : '';
  return dnsFetch<DnsVerifyResultDto>(`/domains/${encodeURIComponent(domainId)}/dns/verify${qs}`, {}, 'Unable to verify DNS records');
}
