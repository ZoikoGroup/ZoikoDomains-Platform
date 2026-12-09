import type { BulkDnsRequest, BulkJobDto } from '@zoiko/shared';

const API_BASE = process.env.NEXT_PUBLIC_API_URL
  ? `${process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '')}/v1`
  : '/api/v1';

async function bulkFetch<T>(path: string, init: RequestInit, fallback: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { ...init, credentials: 'include', cache: 'no-store' });
  if (!res.ok) {
    let message = fallback;
    try {
      const body = (await res.json()) as { detail?: string; title?: string };
      message = body.detail || body.title || fallback;
    } catch {
      /* keep fallback */
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

const post = <T,>(path: string, body: unknown, fallback: string) =>
  bulkFetch<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, fallback);

export async function bulkSearch(names: string[]): Promise<BulkJobDto> {
  return (await post<{ job: BulkJobDto }>('/bulk/search', { names }, 'Unable to check domains')).job;
}

export async function bulkQuote(input: {
  operation: 'REGISTER' | 'TRANSFER';
  years?: number;
  domainNames: string[];
}): Promise<BulkJobDto> {
  return (await post<{ job: BulkJobDto }>('/bulk/quotes', input, 'Unable to price domains')).job;
}

export async function bulkDns(input: BulkDnsRequest): Promise<BulkJobDto> {
  return (await post<{ job: BulkJobDto }>('/bulk/dns', input, 'Unable to apply DNS changes')).job;
}

export async function listBulkJobs(): Promise<BulkJobDto[]> {
  return (await bulkFetch<{ jobs: BulkJobDto[] }>('/bulk/jobs', {}, 'Unable to load bulk history')).jobs;
}

export async function getBulkJob(jobId: string): Promise<BulkJobDto> {
  return (await bulkFetch<{ job: BulkJobDto }>(`/bulk/jobs/${encodeURIComponent(jobId)}`, {}, 'Unable to load bulk job')).job;
}

export function bulkJobExportUrl(jobId: string): string {
  return `${API_BASE}/bulk/jobs/${encodeURIComponent(jobId)}/export`;
}

/** Split pasted text into non-empty lines. */
export function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}
