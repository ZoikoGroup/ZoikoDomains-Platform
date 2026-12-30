'use client';

import { Select } from '@/components/ui/ListSelect';
import { PageBackButton } from '@/components/ui/PageBackButton';
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Download, RefreshCw, ShoppingCart } from 'lucide-react';
import {
  BULK_DNS_MAX_DOMAINS,
  BULK_SEARCH_MAX,
  DNS_RECORD_TYPES,
  MAX_CHECKOUT_ITEMS,
  formatDisplayMoneyMinor,
  transferRuleFor,
  validateDnsRecordValue,
  type BulkDnsRequest,
  type BulkJobDto,
  type BulkJobItemDto,
  type DnsRecordType,
} from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { InfoHint } from '@/components/ui/InfoHint';
import { Loader } from '@/components/ui/Loader';
import { SkeletonList } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { addToCart, getCartItems } from '@/lib/cart-store';
import { listManagedDomains, type ManagedDomainDto } from '@/lib/domain-api';
import {
  bulkDns,
  bulkJobExportUrl,
  bulkQuote,
  bulkSearch,
  getBulkJob,
  listBulkJobs,
  splitLines,
} from '@/lib/bulk-api';

type Tab = 'search' | 'register' | 'transfer' | 'dns' | 'history';
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'search', label: 'Bulk Search' },
  { id: 'register', label: 'Bulk Registration' },
  { id: 'transfer', label: 'Bulk Transfer' },
  { id: 'dns', label: 'Bulk DNS' },
  { id: 'history', label: 'History & Records' },
];

const STATUS_STYLE: Record<string, string> = {
  SUCCEEDED: 'bg-[#ecfccb] text-[#4d7c0f]',
  FAILED: 'bg-[#fef3f2] text-[#dc2626]',
  SKIPPED: 'bg-[#f5f5f5] text-[#525252]',
  PENDING: 'bg-[#fef3e2] text-[#9a5b13]',
  COMPLETED: 'bg-[#ecfccb] text-[#4d7c0f]',
  PARTIAL: 'bg-[#fef3e2] text-[#9a5b13]',
  RUNNING: 'bg-[#eff6ff] text-[#1d4ed8]',
};
const STATUS_LABEL: Record<string, string> = {
  SUCCEEDED: 'Done',
  FAILED: 'Failed',
  SKIPPED: 'Skipped',
  PENDING: 'In progress',
  COMPLETED: 'Completed',
  PARTIAL: 'Partly done',
  RUNNING: 'In progress',
};

/**
 * Returns a ref; whenever `key` changes to a new truthy value (e.g. a freshly
 * loaded job's id), the referenced element is scrolled into view. Lets a results
 * panel that appears after a button click come into view without manual scrolling.
 */
function useRevealScroll<T extends HTMLElement>(key: string | null | undefined) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!key) return;
    const el = ref.current;
    if (!el) return;
    const id = window.requestAnimationFrame(() => el.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    return () => window.cancelAnimationFrame(id);
  }, [key]);
  return ref;
}

function Badge({ status }: { status: string }) {
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${STATUS_STYLE[status] ?? ''}`}>
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

const card = 'rounded-[12px] border border-[#e5e5e5] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]';
const textarea =
  'min-h-[150px] w-full rounded-[8px] border border-[#d4d4d4] bg-white px-3 py-2.5 font-[family-name:var(--font-mono)] text-[13px] text-[#171717] outline-none focus:border-[#65a30d]';

function JobSummary({ job }: { job: BulkJobDto }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-[#525252]">
      <Badge status={job.status} />
      <span>{job.total} lines</span>
      <span className="text-[#4d7c0f]">{job.succeeded} done</span>
      {job.pending > 0 && <span className="text-[#9a5b13]">{job.pending} in progress</span>}
      {job.failed > 0 && <span className="text-[#dc2626]">{job.failed} failed</span>}
      {job.skipped > 0 && <span>{job.skipped} skipped</span>}
      <a
        href={bulkJobExportUrl(job.jobId)}
        className="inline-flex items-center gap-1 font-medium text-[#4d7c0f] hover:underline"
      >
        <Download className="h-3.5 w-3.5" /> CSV
      </a>
    </div>
  );
}

function ItemsTable({
  items,
  currency,
  selectable,
  selected,
  onToggle,
}: {
  items: BulkJobItemDto[];
  currency: string;
  selectable?: (item: BulkJobItemDto) => boolean;
  selected?: Set<number>;
  onToggle?: (seq: number) => void;
}) {
  return (
    <>
    <div className="mt-3 hidden max-h-[480px] overflow-auto md:block">
      <table className="w-full min-w-[560px] text-left text-[13px]">
        <thead className="sticky top-0 bg-white">
          <tr className="border-b border-[#e5e5e5] text-[11.5px] uppercase tracking-wide text-[#737373]">
            {selectable && <th className="w-8 py-2" />}
            <th className="py-2 pr-3">#</th>
            <th className="py-2 pr-3">Domain</th>
            <th className="py-2 pr-3">Status</th>
            <th className="py-2 pr-3">Detail</th>
            <th className="py-2 text-right">Price</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#f0f0f0]">
          {items.map((i) => (
            <tr key={i.seq}>
              {selectable && (
                <td className="py-2">
                  {selectable(i) && (
                    <input
                      type="checkbox"
                      aria-label={`Select ${i.subject}`}
                      checked={selected?.has(i.seq) ?? false}
                      onChange={() => onToggle?.(i.seq)}
                    />
                  )}
                </td>
              )}
              <td className="py-2 pr-3 text-[#737373]">{i.seq}</td>
              <td className="py-2 pr-3 font-[family-name:var(--font-mono)] text-[#171717]">{i.subject}</td>
              <td className="py-2 pr-3">
                <Badge status={i.status} />
              </td>
              <td className="py-2 pr-3 text-[#525252]">{i.detail}</td>
              <td className="py-2 text-right tabular-nums text-[#171717]">
                {i.amountMinor !== null ? formatDisplayMoneyMinor(i.amountMinor, i.currency ?? 'USD', currency) : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {/* Mobile cards */}
    <div className="mt-3 max-h-[480px] space-y-2 overflow-auto md:hidden">
      {items.map((i) => (
        <div key={i.seq} className="flex items-start gap-2.5 rounded-[10px] border border-[#eeeeee] bg-white p-3">
          {selectable && selectable(i) && (
            <input
              type="checkbox"
              aria-label={`Select ${i.subject}`}
              checked={selected?.has(i.seq) ?? false}
              onChange={() => onToggle?.(i.seq)}
              className="mt-0.5 shrink-0"
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <span className="min-w-0 break-all font-[family-name:var(--font-mono)] text-[13px] text-[#171717]">{i.subject}</span>
              <span className="shrink-0 tabular-nums text-[13px] text-[#171717]">
                {i.amountMinor !== null ? formatDisplayMoneyMinor(i.amountMinor, i.currency ?? 'USD', currency) : '—'}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <Badge status={i.status} />
              <span className="text-[12px] text-[#525252]">{i.detail}</span>
            </div>
          </div>
        </div>
      ))}
    </div>
    </>
  );
}

function BulkContent() {
  const router = useRouter();
  const params = useSearchParams();
  const tabParam = params.get('tab') as Tab | null;
  const tab: Tab = TABS.some((t) => t.id === tabParam) ? (tabParam as Tab) : 'search';
  const { user, notify } = usePortal();
  const currency = user.defaultCurrency ?? 'USD';

  const go = (t: Tab, extra = '') => router.push(t === 'search' ? `/bulk${extra ? `?${extra}` : ''}` : `/bulk?tab=${t}${extra ? `&${extra}` : ''}`, { scroll: false });

  // ---------------------------------------------------------------- search
  const [searchText, setSearchText] = useState('');
  const [searchJob, setSearchJob] = useState<BulkJobDto | null>(null);
  const [searchBusy, setSearchBusy] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const isAvailable = (i: BulkJobItemDto) => i.status === 'SUCCEEDED' && i.detail.startsWith('Available');

  async function runSearch() {
    const lines = splitLines(searchText);
    if (lines.length === 0) return notify({ type: 'error', message: 'Paste at least one domain name.' });
    setSearchBusy(true);
    try {
      const job = await bulkSearch(lines);
      setSearchJob(job);
      setPicked(new Set((job.items ?? []).filter(isAvailable).map((i) => i.seq)));
    } catch (err) {
      notify({ type: 'error', message: err instanceof Error ? err.message : 'Search failed' });
    } finally {
      setSearchBusy(false);
    }
  }

  const pickedItems = (searchJob?.items ?? []).filter((i) => picked.has(i.seq) && isAvailable(i));

  function addPickedToCart() {
    const inCart = new Set(getCartItems().map((c) => c.domainName.toLowerCase()));
    let added = 0;
    for (const i of pickedItems) {
      if (inCart.has(i.subject.toLowerCase())) continue;
      addToCart({
        domainName: i.subject,
        displayName: i.subject,
        unitPriceMinor: i.amountMinor ?? 0,
        currency: i.currency ?? 'USD',
        years: 1,
        premium: i.detail.includes('premium'),
        autoRenew: true,
      });
      added++;
    }
    notify({ type: 'success', message: `${added} domain${added === 1 ? '' : 's'} added to cart.` });
  }

  function registerPicked() {
    setRegisterText(pickedItems.map((i) => i.subject).join('\n'));
    go('register');
  }

  // ---------------------------------------------------------------- register / transfer
  const [registerText, setRegisterText] = useState('');
  const [registerYears, setRegisterYears] = useState(1);
  const [transferText, setTransferText] = useState('');
  const [quoteJob, setQuoteJob] = useState<BulkJobDto | null>(null);
  const [quoteBusy, setQuoteBusy] = useState(false);

  useEffect(() => setQuoteJob(null), [tab]);

  /** "domain code" per line; separators: space, tab, comma or semicolon. */
  const transferLines = useMemo(
    () =>
      splitLines(transferText).map((line) => {
        const [domain = '', ...rest] = line.split(/[\s,;]+/);
        return { domain: domain.trim(), code: rest.join(' ').trim() };
      }),
    [transferText],
  );

  async function priceDomains(operation: 'REGISTER' | 'TRANSFER') {
    const names = operation === 'REGISTER' ? splitLines(registerText) : transferLines.map((l) => l.domain);
    if (names.length === 0) return notify({ type: 'error', message: 'Add at least one domain.' });
    if (names.length > MAX_CHECKOUT_ITEMS) {
      return notify({ type: 'error', message: `Up to ${MAX_CHECKOUT_ITEMS} domains per checkout. Split the list.` });
    }
    if (operation === 'TRANSFER') {
      // .uk endings (.co.uk, .org.uk…) move by IPS tag and have no auth code — don't require one.
      const missing = transferLines.filter(
        (l) => l.domain && transferRuleFor(l.domain).method === 'AUTH_CODE' && l.code.length < 4,
      );
      if (missing.length > 0) {
        return notify({
          type: 'error',
          message: `Add the authorization code after ${missing.map((l) => l.domain).slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}`,
        });
      }
    }
    setQuoteBusy(true);
    try {
      const job = await bulkQuote({ operation, years: registerYears, domainNames: names });
      if (operation === 'TRANSFER') {
        // Auth codes stay in this browser session only; they are sent once, at checkout.
        const byName = new Map(transferLines.map((l) => [l.domain.toLowerCase().replace(/^www\./, ''), l.code]));
        for (const i of job.items ?? []) {
          const code = byName.get(i.subject.toLowerCase());
          if (i.quoteId && code) sessionStorage.setItem(`transfer-auth:${i.quoteId}`, code);
        }
      }
      setQuoteJob(job);
    } catch (err) {
      notify({ type: 'error', message: err instanceof Error ? err.message : 'Pricing failed' });
    } finally {
      setQuoteBusy(false);
    }
  }

  const pricedItems = (quoteJob?.items ?? []).filter((i) => i.quoteId && i.status === 'PENDING');
  const pricedTotal = pricedItems.reduce((s, i) => s + (i.amountMinor ?? 0), 0);

  function checkout() {
    if (!quoteJob || pricedItems.length === 0) return;
    const ids = pricedItems.map((i) => i.quoteId).join(',');
    router.push(`/checkout?quotes=${encodeURIComponent(ids)}&bulkJob=${encodeURIComponent(quoteJob.jobId)}`);
  }

  function QuoteResult() {
    if (!quoteJob) return null;
    return (
      <div ref={quoteResultRef} className={`${card} scroll-mt-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-[14.5px] font-semibold text-[#171717]">{quoteJob.summary}</h3>
            <JobSummary job={quoteJob} />
          </div>
          <div className="text-right">
            <div className="text-[12px] text-[#737373]">Total for {pricedItems.length} domains</div>
            <div className="text-[20px] font-semibold tabular-nums text-[#171717]">
              {formatDisplayMoneyMinor(pricedTotal, 'USD', currency)}
            </div>
          </div>
        </div>
        <ItemsTable items={quoteJob.items ?? []} currency={currency} />
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#eeeeee] pt-4">
          <p className="text-[12.5px] text-[#525252]">
            Prices are held for 15 minutes. One card payment covers every domain; anything that cannot be delivered is
            not charged{quoteJob.kind === 'TRANSFER' ? ', and a transfer that fails later is refunded automatically' : ''}.
          </p>
          <Button onClick={checkout} disabled={pricedItems.length === 0}>
            <ShoppingCart className="h-4 w-4" /> Checkout {pricedItems.length} domain{pricedItems.length === 1 ? '' : 's'}
          </Button>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------- DNS
  const [domains, setDomains] = useState<ManagedDomainDto[] | null>(null);
  const [domainFilter, setDomainFilter] = useState('');
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [dnsAction, setDnsAction] = useState<BulkDnsRequest['action']>('ADD_RECORDS');
  const [rows, setRows] = useState<Array<{ type: DnsRecordType; name: string; value: string; ttl: string; priority: string }>>([
    { type: 'TXT', name: '@', value: '', ttl: '3600', priority: '' },
  ]);
  const [nsMode, setNsMode] = useState<'ZOIKO_DEFAULT' | 'CUSTOM'>('CUSTOM');
  const [nsText, setNsText] = useState('');
  const [dnsBusy, setDnsBusy] = useState(false);
  const [dnsJob, setDnsJob] = useState<BulkJobDto | null>(null);
  const [dnsError, setDnsError] = useState<string | null>(null);

  const loadDnsDomains = useCallback(() => {
    setDnsError(null);
    listManagedDomains()
      .then((d) => setDomains(d.filter((x) => x.lifecycleState === 'ACTIVE')))
      .catch((err) => setDnsError(err instanceof Error ? err.message : 'Unable to load domains'));
  }, []);

  useEffect(() => {
    if (tab !== 'dns' || domains) return;
    loadDnsDomains();
  }, [tab, domains, loadDnsDomains]);

  const visibleDomains = (domains ?? []).filter((d) =>
    (d.nameULabel || d.nameALabel).toLowerCase().includes(domainFilter.trim().toLowerCase()),
  );

  async function runDns() {
    if (chosen.size === 0) return notify({ type: 'error', message: 'Select at least one domain.' });
    if (chosen.size > BULK_DNS_MAX_DOMAINS) {
      return notify({ type: 'error', message: `Select at most ${BULK_DNS_MAX_DOMAINS} domains per run.` });
    }
    const domainIds = [...chosen];
    let req: BulkDnsRequest;
    const filled = rows.filter((r) => r.name.trim() && (dnsAction === 'REMOVE_RECORDS' || r.value.trim()));
    if (dnsAction === 'ADD_RECORDS') {
      if (filled.length === 0) return notify({ type: 'error', message: 'Add at least one record with a value.' });
      const invalid = filled.map((r) => validateDnsRecordValue(r.type, r.value)).find(Boolean);
      if (invalid) return notify({ type: 'error', message: invalid });
      req = {
        action: 'ADD_RECORDS',
        domainIds,
        records: filled.map((r) => ({
          type: r.type,
          name: r.name.trim(),
          value: r.value.trim(),
          ttl: Number(r.ttl) || 3600,
          priority: r.priority.trim() ? Number(r.priority) : null,
        })),
      };
    } else if (dnsAction === 'REMOVE_RECORDS') {
      if (filled.length === 0) return notify({ type: 'error', message: 'Describe at least one record to remove.' });
      req = {
        action: 'REMOVE_RECORDS',
        domainIds,
        matches: filled.map((r) => ({ type: r.type, name: r.name.trim(), ...(r.value.trim() ? { value: r.value.trim() } : {}) })),
      };
    } else {
      const ns = splitLines(nsText.replace(/,/g, '\n'));
      if (nsMode === 'CUSTOM' && ns.length < 2) return notify({ type: 'error', message: 'Enter at least 2 nameservers.' });
      req = { action: 'SET_NAMESERVERS', domainIds, mode: nsMode, ...(nsMode === 'CUSTOM' ? { nameservers: ns } : {}) };
    }
    const confirmText = `Apply this change to ${domainIds.length} domain${domainIds.length === 1 ? '' : 's'}?`;
    if (!window.confirm(confirmText)) return;
    setDnsBusy(true);
    try {
      const job = await bulkDns(req);
      setDnsJob(job);
      notify({
        type: job.failed > 0 ? 'error' : 'success',
        message: `${job.succeeded} updated, ${job.skipped} unchanged, ${job.failed} failed.`,
      });
    } catch (err) {
      notify({ type: 'error', message: err instanceof Error ? err.message : 'DNS change failed' });
    } finally {
      setDnsBusy(false);
    }
  }

  // ---------------------------------------------------------------- history
  const [jobs, setJobs] = useState<BulkJobDto[] | null>(null);
  const [openJob, setOpenJob] = useState<BulkJobDto | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const jobParam = params.get('job');

  // Pagination for the (potentially long) history lists.
  const jobsPage = usePagination(jobs ?? [], 10);
  const openJobItemsPage = usePagination(openJob?.items ?? [], 10);

  // Bring each results panel into view when it appears after a button click.
  const searchResultRef = useRevealScroll<HTMLDivElement>(searchJob?.jobId);
  const quoteResultRef = useRevealScroll<HTMLDivElement>(quoteJob?.jobId);
  const dnsResultRef = useRevealScroll<HTMLDivElement>(dnsJob?.jobId);

  const loadHistory = useCallback(async () => {
    setHistoryBusy(true);
    setHistoryError(null);
    try {
      setJobs(await listBulkJobs());
      if (jobParam) setOpenJob(await getBulkJob(jobParam));
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Unable to load history');
    } finally {
      setHistoryBusy(false);
    }
  }, [jobParam]);

  useEffect(() => {
    if (tab === 'history') void loadHistory();
  }, [tab, loadHistory]);

  async function openDetails(jobId: string) {
    try {
      setOpenJob(await getBulkJob(jobId));
    } catch (err) {
      notify({ type: 'error', message: err instanceof Error ? err.message : 'Unable to load job' });
    }
  }

  // ---------------------------------------------------------------- render
  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-5 px-0 py-5 sm:px-6 sm:py-8">
      <div>
        <h1 className="flex items-center gap-2 text-[26px] font-semibold tracking-[-0.02em] text-[#171717]"><PageBackButton />Bulk tools</h1>
        <p className="mt-1 text-[14px] text-[#525252]">
          Search, register, transfer and update DNS for many domains at once. Every run is saved with a per-domain record you
          can download.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => go(t.id)}
            className={`rounded-full px-3.5 py-1.5 text-[13px] font-medium cursor-pointer transition-colors ${
              tab === t.id
                ? 'bg-[#D8EC36] font-semibold text-[#181a15]'
                : 'border border-[#e5e5e5] bg-white text-[#404040] hover:bg-[#fafafa]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'search' && (
        <div className="space-y-4">
          <div className={card}>
            <label className="text-[13px] font-medium text-[#171717]" htmlFor="bulk-search">
              Domains to check (one per line or comma separated, up to {BULK_SEARCH_MAX})
            </label>
            <textarea
              id="bulk-search"
              className={`${textarea} mt-2`}
              placeholder={'mybrand.com\nmybrand.io, mybrand.net\nanother-idea.co'}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
            <div className="mt-3 flex items-center justify-between">
              <span className="text-[12px] text-[#737373]">{splitLines(searchText.replace(/,/g, '\n')).length} entered</span>
              <Button loading={searchBusy} loadingText="Checking" onClick={() => void runSearch()}>
                Check availability
              </Button>
            </div>
          </div>
          {searchJob && (
            <div ref={searchResultRef} className={`${card} scroll-mt-4`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-[14.5px] font-semibold text-[#171717]">{searchJob.summary}</h3>
                  <JobSummary job={searchJob} />
                </div>
                <label className="flex items-center gap-2 text-[12.5px] text-[#525252]">
                  <input type="checkbox" checked={onlyAvailable} onChange={(e) => setOnlyAvailable(e.target.checked)} />
                  Only available
                </label>
              </div>
              <ItemsTable
                items={(searchJob.items ?? []).filter((i) => !onlyAvailable || isAvailable(i))}
                currency={currency}
                selectable={isAvailable}
                selected={picked}
                onToggle={(seq) =>
                  setPicked((prev) => {
                    const next = new Set(prev);
                    if (next.has(seq)) next.delete(seq);
                    else next.add(seq);
                    return next;
                  })
                }
              />
              <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-[#eeeeee] pt-4">
                <Button variant="secondary" disabled={pickedItems.length === 0} onClick={addPickedToCart}>
                  Add {pickedItems.length} to cart
                </Button>
                <Button disabled={pickedItems.length === 0} onClick={registerPicked}>
                  Register {pickedItems.length} selected
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'register' && (
        <div className="space-y-4">
          <div className={card}>
            <label className="text-[13px] font-medium text-[#171717]" htmlFor="bulk-register">
              Domains to register (one per line, up to {MAX_CHECKOUT_ITEMS} per checkout)
            </label>
            <textarea
              id="bulk-register"
              className={`${textarea} mt-2`}
              placeholder={'mybrand.com\nmybrand.net'}
              value={registerText}
              onChange={(e) => setRegisterText(e.target.value)}
            />
            <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
              <label className="text-[13px] text-[#525252]">
                Registration period{' '}
                <Select
                  className="ml-1 rounded-[6px] border border-[#d4d4d4] bg-white px-2 py-1 text-[13px]"
                  value={registerYears}
                  onChange={(e) => setRegisterYears(Number(e.target.value))}
                >
                  {[1, 2, 3, 5, 10].map((y) => (
                    <option key={y} value={y}>
                      {y} year{y === 1 ? '' : 's'}
                    </option>
                  ))}
                </Select>
              </label>
              <Button loading={quoteBusy} loadingText="Pricing" onClick={() => void priceDomains('REGISTER')}>
                Get prices
              </Button>
            </div>
          </div>
          <QuoteResult />
        </div>
      )}

      {tab === 'transfer' && (
        <div className="space-y-4">
          <div className={card}>
            <span className="flex items-center gap-1.5">
              <label className="text-[13px] font-medium text-[#171717]" htmlFor="bulk-transfer">
                One domain per line, followed by its authorization (EPP) code
              </label>
              <InfoHint title="Auth / EPP code" side="bottom">
                An auth code (also EPP code / transfer key) authorizes each domain&apos;s move.
                <div className="mt-1"><b>How to get it:</b> log in to each domain&apos;s current registrar, unlock the
                domain, and request its EPP / auth code.</div>
                Write it after the domain on the same line, e.g. <b>example.com Ab3$kX9</b>. .uk domains need no code.
              </InfoHint>
            </span>
            <p className="mt-0.5 text-[12.5px] text-[#737373]">
              Unlock each domain at its current registrar first. Most transfers include a 1-year extension.
              .uk domains (.co.uk, .org.uk…) move by IPS tag and need no code — enter them on a line on their own.
            </p>
            <textarea
              id="bulk-transfer"
              className={`${textarea} mt-2`}
              placeholder={'example.com  Ab3$kX9!pQ\nexample.net, 7hG#2mL0'}
              value={transferText}
              onChange={(e) => setTransferText(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
            <div className="mt-3 flex items-center justify-between">
              <span className="text-[12px] text-[#737373]">{transferLines.length} entered</span>
              <Button loading={quoteBusy} loadingText="Pricing" onClick={() => void priceDomains('TRANSFER')}>
                Get prices
              </Button>
            </div>
          </div>
          <QuoteResult />
        </div>
      )}

      {tab === 'dns' && (
        <div className="space-y-4">
          <div className={card}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-[14.5px] font-semibold text-[#171717]">
                1. Choose domains <span className="font-normal text-[#737373]">({chosen.size} selected)</span>
              </h3>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setChosen(new Set(visibleDomains.map((d) => d.domainId)))}>
                  Select all{domainFilter ? ' shown' : ''}
                </Button>
                <Button variant="secondary" onClick={() => setChosen(new Set())}>
                  Clear
                </Button>
              </div>
            </div>
            <div className="mt-3 max-w-sm">
              <Input label="Filter" placeholder="e.g. .com or brand" value={domainFilter} onChange={(e) => setDomainFilter(e.target.value)} />
            </div>
            {!domains && !dnsError ? (
              <SkeletonList rows={5} />
            ) : dnsError ? (
              <ErrorState message={dnsError} onRetry={() => loadDnsDomains()} />
            ) : (domains?.length ?? 0) === 0 ? (
              <p className="mt-3 text-[13px] text-[#737373]">No active domains in your account yet.</p>
            ) : (
              <div className="mt-3 grid max-h-[260px] gap-1.5 overflow-auto sm:grid-cols-2 lg:grid-cols-3">
                {visibleDomains.map((d) => (
                  <label key={d.domainId} className="flex items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] hover:bg-[#fafafa]">
                    <input
                      type="checkbox"
                      checked={chosen.has(d.domainId)}
                      onChange={() =>
                        setChosen((prev) => {
                          const next = new Set(prev);
                          if (next.has(d.domainId)) next.delete(d.domainId);
                          else next.add(d.domainId);
                          return next;
                        })
                      }
                    />
                    <span className="font-[family-name:var(--font-mono)]">{d.nameULabel || d.nameALabel}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          <div className={card}>
            <h3 className="text-[14.5px] font-semibold text-[#171717]">2. Choose the change</h3>
            <div className="mt-3 flex flex-wrap gap-4 text-[13px]">
              {(
                [
                  ['ADD_RECORDS', 'Add records'],
                  ['REMOVE_RECORDS', 'Remove records'],
                  ['SET_NAMESERVERS', 'Change nameservers'],
                ] as const
              ).map(([id, label]) => (
                <label key={id} className="flex items-center gap-2">
                  <input type="radio" name="dns-action" checked={dnsAction === id} onChange={() => setDnsAction(id)} />
                  {label}
                </label>
              ))}
            </div>

            {dnsAction !== 'SET_NAMESERVERS' ? (
              <div className="mt-4 space-y-2">
                <p className="text-[12.5px] text-[#737373]">
                  {dnsAction === 'ADD_RECORDS'
                    ? 'Records already present with the same value are skipped, never duplicated.'
                    : 'Removes records with this type and host. Leave the value empty to remove every value for that host.'}
                </p>
                {rows.map((r, idx) => (
                  <div key={idx} className="grid grid-cols-2 gap-2 sm:grid-cols-[110px_1fr_2fr_90px_90px_auto]">
                    <Select
                      aria-label="Record type"
                      className="rounded-[6px] border border-[#d4d4d4] bg-white px-2 py-2 text-[13px]"
                      value={r.type}
                      onChange={(e) => setRows((p) => p.map((x, i) => (i === idx ? { ...x, type: e.target.value as DnsRecordType } : x)))}
                    >
                      {DNS_RECORD_TYPES.map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </Select>
                    {(['name', 'value', 'ttl', 'priority'] as const)
                      .filter((f) => dnsAction === 'ADD_RECORDS' || f === 'name' || f === 'value')
                      .map((f) => (
                        <input
                          key={f}
                          aria-label={f}
                          placeholder={f === 'name' ? 'Host (@, www)' : f === 'value' ? (dnsAction === 'ADD_RECORDS' ? 'Value' : 'Value (optional)') : f === 'ttl' ? 'TTL' : 'Priority'}
                          className="rounded-[6px] border border-[#d4d4d4] bg-white px-2.5 py-2 font-[family-name:var(--font-mono)] text-[13px]"
                          value={r[f]}
                          onChange={(e) => setRows((p) => p.map((x, i) => (i === idx ? { ...x, [f]: e.target.value } : x)))}
                        />
                      ))}
                    <button
                      type="button"
                      className="text-[12.5px] text-[#dc2626] hover:underline disabled:opacity-40"
                      disabled={rows.length === 1}
                      onClick={() => setRows((p) => p.filter((_, i) => i !== idx))}
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="text-[12.5px] font-medium text-[#4d7c0f] hover:underline"
                  disabled={rows.length >= 20}
                  onClick={() => setRows((p) => [...p, { type: 'A', name: '@', value: '', ttl: '3600', priority: '' }])}
                >
                  + Add another record
                </button>
              </div>
            ) : (
              <div className="mt-4 space-y-3 text-[13px]">
                <div className="flex gap-4">
                  <label className="flex items-center gap-2">
                    <input type="radio" checked={nsMode === 'ZOIKO_DEFAULT'} onChange={() => setNsMode('ZOIKO_DEFAULT')} />
                    Zoiko nameservers (we host DNS)
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="radio" checked={nsMode === 'CUSTOM'} onChange={() => setNsMode('CUSTOM')} />
                    Custom nameservers
                  </label>
                </div>
                {nsMode === 'CUSTOM' && (
                  <textarea
                    className={`${textarea} min-h-[90px]`}
                    placeholder={'ns1.example-dns.com\nns2.example-dns.com'}
                    value={nsText}
                    onChange={(e) => setNsText(e.target.value)}
                  />
                )}
              </div>
            )}

            <div className="mt-4 flex justify-end border-t border-[#eeeeee] pt-4">
              <Button loading={dnsBusy} loadingText="Applying" onClick={() => void runDns()} disabled={chosen.size === 0}>
                Apply to {chosen.size} domain{chosen.size === 1 ? '' : 's'}
              </Button>
            </div>
          </div>

          {dnsJob && (
            <div ref={dnsResultRef} className={`${card} scroll-mt-4`}>
              <h3 className="text-[14.5px] font-semibold text-[#171717]">{dnsJob.summary}</h3>
              <JobSummary job={dnsJob} />
              <ItemsTable items={dnsJob.items ?? []} currency={currency} />
            </div>
          )}
        </div>
      )}

      {tab === 'history' && (
        <div className="space-y-4">
          <div className={card}>
            <div className="flex items-center justify-between">
              <h3 className="text-[14.5px] font-semibold text-[#171717]">Bulk runs</h3>
              <Button variant="secondary" loading={historyBusy} loadingText="Loading" onClick={() => void loadHistory()}>
                <RefreshCw className="h-3.5 w-3.5" /> Refresh
              </Button>
            </div>
            {!jobs && !historyError ? (
              <SkeletonList rows={5} />
            ) : historyError ? (
              <ErrorState message={historyError} onRetry={() => void loadHistory()} />
            ) : (jobs?.length ?? 0) === 0 ? (
              <p className="mt-3 text-[13px] text-[#737373]">No bulk runs yet.</p>
            ) : (
              <><div className="mt-3 hidden overflow-x-auto md:block">
                <table className="w-full min-w-[640px] text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-[#e5e5e5] text-[11.5px] uppercase tracking-wide text-[#737373]">
                      <th className="py-2 pr-3">When</th>
                      <th className="py-2 pr-3">Type</th>
                      <th className="py-2 pr-3">What</th>
                      <th className="py-2 pr-3">Result</th>
                      <th className="py-2 text-right" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f0f0f0]">
                    {jobsPage.pageItems.map((j) => (
                      <tr key={j.jobId} className={openJob?.jobId === j.jobId ? 'bg-[#fafafa]' : ''}>
                        <td className="py-2.5 pr-3 text-[#525252]">{new Date(j.createdAt).toLocaleString()}</td>
                        <td className="py-2.5 pr-3 text-[#525252]">{j.kind.charAt(0) + j.kind.slice(1).toLowerCase()}</td>
                        <td className="py-2.5 pr-3 text-[#171717]">{j.summary}</td>
                        <td className="py-2.5 pr-3">
                          <Badge status={j.status} />{' '}
                          <span className="text-[12px] text-[#737373]">
                            {j.succeeded}/{j.total}
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            className="text-[12.5px] font-medium text-[#4d7c0f] hover:underline"
                            onClick={() => void openDetails(j.jobId)}
                          >
                            View
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {/* Mobile cards */}
              <div className="mt-3 space-y-2.5 md:hidden">
                {jobsPage.pageItems.map((j) => (
                  <div key={j.jobId} className={`rounded-[10px] border border-[#eeeeee] bg-white p-3.5 ${openJob?.jobId === j.jobId ? 'ring-1 ring-[#65a30d]' : ''}`}>
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 text-[13px] font-medium text-[#171717]">{j.summary}</span>
                      <button
                        type="button"
                        className="shrink-0 text-[12.5px] font-medium text-[#4d7c0f] hover:underline"
                        onClick={() => void openDetails(j.jobId)}
                      >
                        View
                      </button>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-[#737373]">
                      <Badge status={j.status} />
                      <span>{j.succeeded}/{j.total}</span>
                      <span>{j.kind.charAt(0) + j.kind.slice(1).toLowerCase()}</span>
                      <span>{new Date(j.createdAt).toLocaleString()}</span>
                    </div>
                  </div>
                ))}
              </div>
              <Pagination
                page={jobsPage.page}
                pageCount={jobsPage.pageCount}
                onPageChange={jobsPage.setPage}
                total={jobsPage.total}
                from={jobsPage.from}
                to={jobsPage.to}
                label="runs"
              />
              </>
            )}
          </div>
          {openJob && (
            <div className={card}>
              <h3 className="text-[14.5px] font-semibold text-[#171717]">{openJob.summary}</h3>
              <p className="mb-1 text-[12px] text-[#737373]">
                {new Date(openJob.createdAt).toLocaleString()} · by {openJob.actorEmail}
              </p>
              <JobSummary job={openJob} />
              <ItemsTable items={openJobItemsPage.pageItems} currency={currency} />
              <Pagination
                page={openJobItemsPage.page}
                pageCount={openJobItemsPage.pageCount}
                onPageChange={openJobItemsPage.setPage}
                total={openJobItemsPage.total}
                from={openJobItemsPage.from}
                to={openJobItemsPage.to}
                label="domains"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function BulkPage() {
  return (
    <PortalShell>
      <Suspense fallback={<Loader />}>
        <BulkContent />
      </Suspense>
    </PortalShell>
  );
}
