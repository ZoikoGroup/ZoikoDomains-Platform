'use client';

import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowDown, ArrowRight, ArrowUp, Check, ChevronDown, Search, X } from 'lucide-react';
import { Loader } from '@/components/ui/Loader';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';
import { PortalShell } from '@/features/portal/PortalShell';
import { listManagedDomains, peekManagedDomains, type ManagedDomainDto } from '@/lib/domain-api';
import { BulkActionsBar } from '@/features/domains/BulkActionsBar';

// Filters live in the URL so a filtered view can be bookmarked or shared.
type FilterKey = 'status' | 'renew' | 'lock' | 'privacy' | 'dnssec' | 'ext' | 'exp' | 'ns';
type SortKey = 'name' | 'expires' | 'renew' | 'privacy';

const DAY = 86_400_000;
const EXPIRY: Array<[string, string]> = [
  ['expired', 'Expired'],
  ['30', 'Expires within 30 days'],
  ['90', 'Expires within 90 days'],
  ['365', 'Expires within a year'],
  ['later', 'Expires after a year'],
];

function tld(d: ManagedDomainDto) {
  const n = d.nameALabel.toLowerCase();
  const i = n.indexOf('.');
  return i === -1 ? n : n.slice(i);
}
function usesZoikoDns(d: ManagedDomainDto) {
  return (d.nameservers?.length ?? 0) === 0;
}
function expiryBucket(d: ManagedDomainDto, now: number): string {
  if (!d.expiresAt) return 'later';
  const left = new Date(d.expiresAt).getTime() - now;
  if (left < 0) return 'expired';
  if (left <= 30 * DAY) return '30';
  if (left <= 90 * DAY) return '90';
  if (left <= 365 * DAY) return '365';
  return 'later';
}
function inBucket(bucket: string, wanted: string) {
  const order = ['expired', '30', '90', '365', 'later'];
  if (wanted === 'expired' || wanted === 'later') return bucket === wanted;
  // "within 90 days" also includes those within 30 days (but not expired ones).
  return bucket !== 'expired' && order.indexOf(bucket) <= order.indexOf(wanted);
}
const statusLabel = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');

function FilterChip({
  label,
  options,
  selected,
  onChange,
}: {
  label: string;
  options: Array<[string, string]>;
  selected: string[];
  onChange: (v: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const active = selected.length > 0;
  const summary = active
    ? selected.length === 1
      ? options.find(([v]) => v === selected[0])?.[1] ?? selected[0]
      : `${selected.length} selected`
    : null;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3.5 text-[12.5px] font-medium transition-colors ${
          active ? 'border-[#65a30d] bg-[#f7fee7] text-[#365314]' : 'border-[#e5e5e5] bg-[#f5f5f5] text-[#404040] hover:bg-[#ececec]'
        }`}
      >
        {label}
        {summary && <span className="max-w-[140px] truncate font-semibold">: {summary}</span>}
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="absolute left-0 top-10 z-30 w-[240px] rounded-[10px] border border-[#e5e5e5] bg-white p-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.10)]">
          <div className="max-h-[260px] overflow-y-auto">
            {options.map(([value, text]) => {
              const on = selected.includes(value);
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => onChange(on ? selected.filter((s) => s !== value) : [...selected, value])}
                  className="flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-left text-[13px] text-[#262626] hover:bg-[#f5f5f5]"
                >
                  <span
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border ${on ? 'border-[#65a30d] bg-[#65a30d]' : 'border-[#d4d4d4]'}`}
                  >
                    {on && <Check className="h-3 w-3 text-white" strokeWidth={3} />}
                  </span>
                  {text}
                </button>
              );
            })}
          </div>
          {active && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="mt-1 w-full border-t border-[#f0f0f0] px-2.5 pt-2 pb-1 text-left text-[12.5px] font-medium text-[#4d7c0f] hover:underline"
            >
              Clear
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function SortHeader({ k, label, sort, dir, onSort }: { k: SortKey; label: string; sort: SortKey; dir: 'asc' | 'desc'; onSort: (k: SortKey) => void }) {
  const on = sort === k;
  const Icon = on && dir === 'desc' ? ArrowDown : ArrowUp;
  return (
    <button type="button" onClick={() => onSort(k)} className={`inline-flex items-center gap-1 uppercase ${on ? 'text-[#171717]' : 'hover:text-[#171717]'}`}>
      {label}
      <Icon className={`h-3 w-3 ${on ? '' : 'opacity-30'}`} />
    </button>
  );
}

function DomainsListContent() {
  const router = useRouter();
  const params = useSearchParams();
  // Seed from the client cache so a quick revisit paints instantly (skeleton only when truly empty).
  const [domains, setDomains] = useState<ManagedDomainDto[]>(() => peekManagedDomains() ?? []);
  const [loading, setLoading] = useState(() => peekManagedDomains() === null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState(params.get('q') ?? '');

  async function refresh(force = false) {
    setError(null);
    // Only show the skeleton when we have nothing to show; otherwise revalidate in the background.
    if (peekManagedDomains() === null && domains.length === 0) setLoading(true);
    try {
      setDomains(await listManagedDomains(force));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load domains');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  const get = (k: FilterKey) => (params.get(k) ?? '').split(',').filter(Boolean);
  const sort = (params.get('sort') as SortKey) || 'expires';
  const dir: 'asc' | 'desc' = params.get('dir') === 'desc' ? 'desc' : 'asc';

  function setParams(patch: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const s = next.toString();
    router.replace(s ? `/domains?${s}` : '/domains', { scroll: false });
  }
  const setFilter = (k: FilterKey, v: string[]) => setParams({ [k]: v.join(',') || null });
  const onSort = (k: SortKey) => setParams({ sort: k, dir: sort === k && dir === 'asc' ? 'desc' : 'asc' });

  // Keep the search box in the URL without a navigation per keystroke.
  useEffect(() => {
    const t = setTimeout(() => {
      if ((params.get('q') ?? '') !== query) setParams({ q: query.trim() || null });
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const statuses = useMemo(() => [...new Set(domains.map((d) => d.lifecycleState))].sort(), [domains]);
  const extensions = useMemo(() => [...new Set(domains.map(tld))].sort(), [domains]);

  const now = Date.now();
  const f = {
    status: get('status'),
    renew: get('renew'),
    lock: get('lock'),
    privacy: get('privacy'),
    dnssec: get('dnssec'),
    ext: get('ext'),
    exp: get('exp'),
    ns: get('ns'),
  };
  const activeCount = Object.values(f).filter((v) => v.length > 0).length;

  // Search accepts one name or a pasted list (spaces, commas or new lines).
  const terms = (params.get('q') ?? '')
    .toLowerCase()
    .split(/[\s,;]+/)
    .map((t) => t.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, ''))
    .filter(Boolean);

  const shown = domains
    .filter((d) => {
      const name = `${d.nameALabel} ${d.nameULabel}`.toLowerCase();
      if (terms.length > 0 && !terms.some((t) => name.includes(t))) return false;
      if (f.status.length && !f.status.includes(d.lifecycleState)) return false;
      if (f.renew.length && !f.renew.includes(d.autoRenew ? 'on' : 'off')) return false;
      if (f.lock.length && !f.lock.includes(d.registrarLock ? 'locked' : 'unlocked')) return false;
      if (f.privacy.length && !f.privacy.includes(d.privacyEnabled ? 'on' : 'off')) return false;
      if (f.dnssec.length && !f.dnssec.includes(d.dnssecEnabled ? 'on' : 'off')) return false;
      if (f.ext.length && !f.ext.includes(tld(d))) return false;
      if (f.ns.length && !f.ns.includes(usesZoikoDns(d) ? 'zoiko' : 'custom')) return false;
      if (f.exp.length) {
        const b = expiryBucket(d, now);
        if (!f.exp.some((w) => inBucket(b, w))) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const m = dir === 'asc' ? 1 : -1;
      switch (sort) {
        case 'name':
          return m * a.nameULabel.localeCompare(b.nameULabel);
        case 'renew':
          return m * (Number(a.autoRenew) - Number(b.autoRenew)) || a.nameULabel.localeCompare(b.nameULabel);
        case 'privacy':
          return m * (Number(a.privacyEnabled) - Number(b.privacyEnabled)) || a.nameULabel.localeCompare(b.nameULabel);
        default: {
          const ta = a.expiresAt ? new Date(a.expiresAt).getTime() : Infinity;
          const tb = b.expiresAt ? new Date(b.expiresAt).getTime() : Infinity;
          return m * (ta - tb);
        }
      }
    });

  const onOff: Array<[string, string]> = [
    ['on', 'On'],
    ['off', 'Off'],
  ];

  // Bulk selection over the currently-shown (filtered) domains.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const shownIds = shown.map((d) => d.domainId);
  const selectedShown = shownIds.filter((id) => selectedIds.has(id));
  const allShownSelected = shownIds.length > 0 && selectedShown.length === shownIds.length;
  const toggleSelect = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleSelectAllShown = () =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allShownSelected) shownIds.forEach((id) => next.delete(id));
      else shownIds.forEach((id) => next.add(id));
      return next;
    });
  const clearSelection = () => setSelectedIds(new Set());
  const nameFor = (id: string) => domains.find((d) => d.domainId === id)?.nameULabel ?? id;

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-5 px-0 py-5 sm:px-6 sm:py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#171717]">My domains</h1>
          <p className="mt-1 text-[14px] text-[#525252]">Manage your registered domains, renewals, and security settings</p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void refresh(true)}
            className="inline-flex h-9 cursor-pointer items-center rounded-[6px] border border-[#e5e5e5] bg-white px-3.5 text-[13px] font-medium text-[#171717] hover:bg-[#f4f4f5]"
          >
            Refresh
          </button>
          <Link
            href="/domains/search"
            className="inline-flex h-9 items-center rounded-[6px] bg-[#D8EC36] px-3.5 text-[13px] font-semibold text-[#181a15] transition-colors hover:bg-[#cbe028]"
          >
            Search domains
          </Link>
        </div>
      </div>

      {/* Error on refresh while a list is already shown: inline banner with retry. The empty-list
          error is handled distinctly by ErrorState inside the section below. */}
      {error && domains.length > 0 && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#dc2626]">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
            className="shrink-0 rounded-full border border-[#dc2626]/40 px-3 py-1 text-[12.5px] font-medium hover:bg-[#dc2626]/10 disabled:opacity-60"
          >
            Try again
          </button>
        </div>
      )}

      <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        {loading ? (
          <SkeletonTable rows={8} cols={5} />
        ) : error && domains.length === 0 ? (
          <ErrorState message={error} onRetry={() => void refresh()} />
        ) : domains.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-[14px] text-[#525252]">No domains registered yet.</p>
            <Link href="/domains/search" className="mt-2 inline-block text-[13px] font-medium text-[#4d7c0f] underline underline-offset-4">
              Browse supported extensions and get a quote
            </Link>
          </div>
        ) : (
          <>
            <div className="relative max-w-[420px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#a3a3a3]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search or paste a list of domains"
                spellCheck={false}
                aria-label="Search your domains"
                className="h-10 w-full rounded-[8px] border border-[#e5e5e5] pl-9 pr-9 text-[13.5px] outline-none focus:border-[#84cc16] focus:ring-2 focus:ring-[#84cc16]/20"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[#a3a3a3] hover:text-[#171717]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <FilterChip label="Status" options={statuses.map((s) => [s, statusLabel(s)])} selected={f.status} onChange={(v) => setFilter('status', v)} />
              <FilterChip label="Auto-renew" options={onOff} selected={f.renew} onChange={(v) => setFilter('renew', v)} />
              <FilterChip
                label="Lock"
                options={[
                  ['locked', 'Locked'],
                  ['unlocked', 'Unlocked'],
                ]}
                selected={f.lock}
                onChange={(v) => setFilter('lock', v)}
              />
              <FilterChip label="Domain privacy" options={onOff} selected={f.privacy} onChange={(v) => setFilter('privacy', v)} />
              <FilterChip label="DNSSEC" options={onOff} selected={f.dnssec} onChange={(v) => setFilter('dnssec', v)} />
              <FilterChip label="Extensions" options={extensions.map((e) => [e, e])} selected={f.ext} onChange={(v) => setFilter('ext', v)} />
              <FilterChip label="Expiration" options={EXPIRY} selected={f.exp} onChange={(v) => setFilter('exp', v)} />
              <FilterChip
                label="Nameservers"
                options={[
                  ['zoiko', 'Zoiko DNS'],
                  ['custom', 'Custom nameservers'],
                ]}
                selected={f.ns}
                onChange={(v) => setFilter('ns', v)}
              />
              {(activeCount > 0 || terms.length > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    router.replace('/domains', { scroll: false });
                  }}
                  className="ml-1 text-[12.5px] font-medium text-[#4d7c0f] hover:underline"
                >
                  Clear all
                </button>
              )}
            </div>

            <p className="mt-4 text-[12.5px] text-[#737373]">
              {shown.length === domains.length
                ? `${domains.length} domain${domains.length === 1 ? '' : 's'}`
                : `${shown.length} of ${domains.length} domains`}
            </p>

            <div className="mt-2 hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#eeeeee] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7280]">
                    <th className="w-8 py-2.5 pr-2">
                      <input
                        type="checkbox"
                        aria-label="Select all shown domains"
                        checked={allShownSelected}
                        onChange={toggleSelectAllShown}
                        className="h-4 w-4 cursor-pointer rounded border-[#d4d4d4] accent-[#4d7c0f]"
                      />
                    </th>
                    <th className="py-2.5 pr-4">
                      <SortHeader k="name" label="Domain" sort={sort} dir={dir} onSort={onSort} />
                    </th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 pr-4">
                      <SortHeader k="expires" label="Expires" sort={sort} dir={dir} onSort={onSort} />
                    </th>
                    <th className="py-2.5 pr-4">
                      <SortHeader k="renew" label="Auto-renew" sort={sort} dir={dir} onSort={onSort} />
                    </th>
                    <th className="py-2.5 pr-4">
                      <SortHeader k="privacy" label="Privacy" sort={sort} dir={dir} onSort={onSort} />
                    </th>
                    <th className="py-2.5 pr-4">Lock / DNSSEC</th>
                    <th className="py-2.5 text-right">Manage</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-[13px] text-[#737373]">
                        No domains match these filters.
                      </td>
                    </tr>
                  ) : (
                    shown.map((d) => {
                      const bucket = expiryBucket(d, now);
                      const soon = bucket === 'expired' || bucket === '30';
                      return (
                        <tr key={d.domainId} className={`border-b border-[#f4f4f5] last:border-0 ${selectedIds.has(d.domainId) ? 'bg-[#f7fbe9]' : ''}`}>
                          <td className="py-3 pr-2">
                            <input
                              type="checkbox"
                              aria-label={`Select ${d.nameULabel}`}
                              checked={selectedIds.has(d.domainId)}
                              onChange={() => toggleSelect(d.domainId)}
                              className="h-4 w-4 cursor-pointer rounded border-[#d4d4d4] accent-[#4d7c0f]"
                            />
                          </td>
                          <td className="py-3 pr-4 font-[family-name:var(--font-mono)] font-medium text-[#171717]">
                            <Link href={`/domains/${d.domainId}`} className="hover:underline">
                              {d.nameULabel}
                            </Link>
                          </td>
                          <td className="py-3 pr-4">
                            <span className="inline-flex rounded-full bg-[#D8EC36] px-2.5 py-0.5 text-[12px] font-semibold text-[#181a15]">
                              {d.lifecycleState}
                            </span>
                          </td>
                          <td className={`py-3 pr-4 font-[family-name:var(--font-mono)] text-[12.5px] ${soon ? 'font-semibold text-[#b45309]' : 'text-[#525252]'}`}>
                            {d.expiresAt ? new Date(d.expiresAt).toLocaleDateString() : '—'}
                          </td>
                          <td className="py-3 pr-4 text-[12.5px] text-[#525252]">{d.autoRenew ? 'On' : 'Off'}</td>
                          <td className="py-3 pr-4 text-[12.5px] text-[#525252]">{d.privacyEnabled ? 'On' : 'Off'}</td>
                          <td className="py-3 pr-4 font-[family-name:var(--font-mono)] text-[12px] text-[#525252]">
                            {d.registrarLock ? 'Locked' : 'Unlocked'} · {d.dnssecEnabled ? 'DNSSEC' : 'No DNSSEC'}
                          </td>
                          <td className="py-3 text-right">
                            <Link
                              href={`/domains/${d.domainId}`}
                              className="inline-flex items-center gap-1 rounded-[6px] bg-[#D8EC36] px-2.5 py-1 text-[12.5px] font-semibold text-[#181a15] transition-colors hover:bg-[#cbe028]"
                            >
                              Manage
                              <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
                            </Link>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile: stacked cards (the 7-column table is unusable on a phone). */}
            <div className="mt-3 space-y-2.5 md:hidden">
              {shown.length === 0 ? (
                <p className="py-10 text-center text-[13px] text-[#737373]">No domains match these filters.</p>
              ) : (
                shown.map((d) => {
                  const bucket = expiryBucket(d, now);
                  const soon = bucket === 'expired' || bucket === '30';
                  return (
                    <Link
                      key={d.domainId}
                      href={`/domains/${d.domainId}`}
                      className="block rounded-[12px] border border-[#eeeeee] bg-white p-3.5 active:bg-[#fafafa]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="flex min-w-0 items-start gap-2">
                          <input
                            type="checkbox"
                            aria-label={`Select ${d.nameULabel}`}
                            checked={selectedIds.has(d.domainId)}
                            onChange={() => toggleSelect(d.domainId)}
                            onClick={(e) => e.preventDefault()}
                            className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-[#d4d4d4] accent-[#4d7c0f]"
                          />
                          <span className="min-w-0 break-all font-[family-name:var(--font-mono)] text-[13.5px] font-medium text-[#171717]">
                            {d.nameULabel}
                          </span>
                        </span>
                        <span className="shrink-0 rounded-full bg-[#D8EC36] px-2.5 py-0.5 text-[11px] font-semibold text-[#181a15]">
                          {d.lifecycleState}
                        </span>
                      </div>
                      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-[12.5px]">
                        <div>
                          <dt className="text-[11px] uppercase tracking-[0.04em] text-[#9ca3af]">Expires</dt>
                          <dd className={`font-[family-name:var(--font-mono)] ${soon ? 'font-semibold text-[#b45309]' : 'text-[#525252]'}`}>
                            {d.expiresAt ? new Date(d.expiresAt).toLocaleDateString() : '—'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] uppercase tracking-[0.04em] text-[#9ca3af]">Auto-renew</dt>
                          <dd className="text-[#525252]">{d.autoRenew ? 'On' : 'Off'}</dd>
                        </div>
                        <div>
                          <dt className="text-[11px] uppercase tracking-[0.04em] text-[#9ca3af]">Privacy</dt>
                          <dd className="text-[#525252]">{d.privacyEnabled ? 'On' : 'Off'}</dd>
                        </div>
                        <div>
                          <dt className="text-[11px] uppercase tracking-[0.04em] text-[#9ca3af]">Lock / DNSSEC</dt>
                          <dd className="text-[#525252]">
                            {d.registrarLock ? 'Locked' : 'Unlocked'} · {d.dnssecEnabled ? 'DNSSEC' : 'No DNSSEC'}
                          </dd>
                        </div>
                      </dl>
                      <span className="mt-3 flex items-center justify-center gap-1 rounded-[8px] bg-[#D8EC36] py-2 text-[12.5px] font-semibold text-[#181a15]">
                        Manage
                        <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
                      </span>
                    </Link>
                  );
                })
              )}
            </div>

            {selectedIds.size > 0 && (
              <BulkActionsBar
                selectedIds={[...selectedIds]}
                onClear={clearSelection}
                onApplied={() => void refresh(true)}
                nameFor={nameFor}
              />
            )}
          </>
        )}
      </section>
    </div>
  );
}

export default function DomainsPage() {
  return (
    <PortalShell>
      <Suspense fallback={<Loader />}>
        <DomainsListContent />
      </Suspense>
    </PortalShell>
  );
}
