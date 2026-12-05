import type {
  ChildNameserverDto,
  CreateChildNameserverInput,
  CreateDnsRecordInput,
  CreateRedirectInput,
  DnsHistoryEntryDto,
  DnsRecordDto,
  DomainActivityLogDto,
  DomainContactsDto,
  DomainRedirectDto,
  DomainSslCertDto,
  DnssecDsRecordDto,
  OrderSslInput,
  TransferDomainInput,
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
  sslCerts: DomainSslCertDto[];
  dnsHistory: DnsHistoryEntryDto[];
  activityLogs: DomainActivityLogDto[];
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL
  ? `${process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '')}/v1`
  : '/api/v1';

async function dnsFetch<T>(path: string, init: RequestInit = {}, fallback = 'Request failed'): Promise<T> {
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

export function getDomainManagementBundle(domainId: string): Promise<DomainManagementBundleDto> {
  return dnsFetch<DomainManagementBundleDto>(
    `/domains/${encodeURIComponent(domainId)}/management`,
    {},
    'Unable to load domain management console',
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
  input: CreateRedirectInput,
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

export async function orderDomainSsl(
  domainId: string,
  input: OrderSslInput,
): Promise<DomainSslCertDto> {
  const data = await dnsFetch<{ sslCert: DomainSslCertDto }>(
    `/domains/${encodeURIComponent(domainId)}/ssl`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'Unable to provision SSL certificate',
  );
  return data.sslCert;
}

export async function getDomainAuthCode(domainId: string): Promise<string> {
  const data = await dnsFetch<{ authCode: string }>(
    `/domains/${encodeURIComponent(domainId)}/auth-code`,
    {},
    'Unable to retrieve authorization code',
  );
  return data.authCode;
}

export async function initiateDomainTransfer(
  input: TransferDomainInput,
): Promise<{ domainName: string; status: string; externalRef: string }> {
  const data = await dnsFetch<{ transfer: { domainName: string; status: string; externalRef: string } }>(
    '/domains/transfers',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'Unable to initiate domain transfer',
  );
  return data.transfer;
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
