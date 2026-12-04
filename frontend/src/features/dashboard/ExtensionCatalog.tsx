'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Briefcase,
  Check,
  ChevronDown,
  Code2,
  Globe,
  Layers,
  Search,
  Shield,
  Star,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  checkDomainAvailability,
  createQuote,
  fetchCatalogTlds,
  type AvailabilityResultDto,
} from '@/lib/domain-api';
import {
  EXTENSION_CATEGORIES,
  EXTENSIONS_CATALOG,
  findTldPolicy,
  formatMoneyMinor,
  type DomainExtension,
  type ExtensionCategory,
} from '@zoiko/shared';

type SortOption = 'az' | 'reg_asc' | 'reg_desc' | 'ren_asc';

const ROW_GRID =
  'grid grid-cols-1 gap-4 lg:grid-cols-[minmax(200px,1.35fr)_minmax(185px,1.25fr)_minmax(155px,1fr)_minmax(145px,1fr)_minmax(175px,1fr)_148px] lg:gap-5';

function CategoryIcon({ category }: { category: ExtensionCategory }) {
  const styles: Record<ExtensionCategory, { bg: string; icon: React.ReactNode }> = {
    'Business & commerce': {
      bg: 'bg-[#f97316]',
      icon: <Briefcase className="h-[18px] w-[18px] text-white" strokeWidth={1.75} />,
    },
    Technology: {
      bg: 'bg-[#2563eb]',
      icon: <Code2 className="h-[18px] w-[18px] text-white" strokeWidth={1.75} />,
    },
    'Creative & personal': {
      bg: 'bg-[#ec4899]',
      icon: <Star className="h-[18px] w-[18px] text-white" strokeWidth={1.75} />,
    },
    'Country code': {
      bg: 'bg-[#0a7c78]',
      icon: <Globe className="h-[18px] w-[18px] text-white" strokeWidth={1.75} />,
    },
    General: {
      bg: 'bg-[#062038]',
      icon: <Layers className="h-[18px] w-[18px] text-white" strokeWidth={1.75} />,
    },
  };
  const cfg = styles[category];
  return (
    <div
      aria-hidden="true"
      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] ${cfg.bg}`}
    >
      {cfg.icon}
    </div>
  );
}

interface ExtensionCatalogProps {
  launchQuery?: { query: string; nonce: number } | null;
}

export function ExtensionCatalog({ launchQuery }: ExtensionCatalogProps) {
  const router = useRouter();
  const [catalog, setCatalog] = useState<DomainExtension[]>(EXTENSIONS_CATALOG);
  const [searchDraft, setSearchDraft] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [category, setCategory] = useState<'all' | ExtensionCategory>('all');
  const [currentPricesOnly, setCurrentPricesOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>('az');

  // Modals
  const [detailsExt, setDetailsExt] = useState<DomainExtension | null>(null);
  const [searchModalTld, setSearchModalTld] = useState<string | null>(null);
  const [domainInput, setDomainInput] = useState('');
  const [checking, setChecking] = useState(false);
  const [availability, setAvailability] = useState<AvailabilityResultDto[]>([]);
  const [availabilityError, setAvailabilityError] = useState<string | null>(null);
  const [quotingName, setQuotingName] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchCatalogTlds()
      .then((rows) => {
        if (active && rows.length > 0) setCatalog(rows);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!launchQuery || !launchQuery.query.trim()) return;
    const raw = launchQuery.query.trim();
    if (raw.startsWith('.')) {
      setSearchDraft(raw);
      setAppliedSearch(raw);
      return;
    }
    const domainList = raw.includes('.')
      ? raw
      : `${raw}.com, ${raw}.ai, ${raw}.io`;
    setSearchModalTld('.com');
    setDomainInput(domainList);
    setAvailability([]);
    setAvailabilityError(null);
    void runAvailabilityCheck(domainList);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launchQuery?.nonce]);

  const filteredExtensions = useMemo(() => {
    const q = appliedSearch.trim().toLowerCase().replace(/^\./, '');
    const list = catalog.filter((ext) => {
      if (category !== 'all' && ext.category !== category) return false;
      if (currentPricesOnly && (ext.registrationMinor <= 0 || ext.renewalMinor <= 0)) return false;
      if (q) {
        const tldClean = ext.tld.replace(/^\./, '');
        const matchesTld = tldClean.includes(q) || ext.tld.includes(q);
        const matchesCat = ext.category.toLowerCase().includes(q);
        if (!matchesTld && !matchesCat) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'reg_asc') return a.registrationMinor - b.registrationMinor;
      if (sortBy === 'reg_desc') return b.registrationMinor - a.registrationMinor;
      if (sortBy === 'ren_asc') return a.renewalMinor - b.renewalMinor;
      return a.tld.localeCompare(b.tld);
    });
  }, [catalog, appliedSearch, category, currentPricesOnly, sortBy]);

  function handleFilterSearch(e: React.FormEvent) {
    e.preventDefault();
    const raw = searchDraft.trim();
    // If the user typed a full domain like mybrand.com, open live domain availability check directly.
    if (raw.includes('.') && !raw.startsWith('.') && raw.indexOf('.') > 0) {
      openDomainSearchModal(undefined, raw);
      return;
    }
    setAppliedSearch(raw);
  }

  function openDomainSearchModal(tld?: string, prefillDomain?: string) {
    setSearchModalTld(tld ?? '.com');
    const initial = prefillDomain ?? (tld ? `yourbrand${tld}` : 'yourbrand.com');
    setDomainInput(initial);
    setAvailability([]);
    setAvailabilityError(null);
    if (prefillDomain) {
      void runAvailabilityCheck(prefillDomain);
    }
  }

  async function runAvailabilityCheck(rawInput: string) {
    const names = rawInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name) => (name.includes('.') ? name : `${name}${searchModalTld ?? '.com'}`));

    if (names.length === 0) {
      setAvailabilityError('Enter at least one domain name');
      return;
    }
    setChecking(true);
    setAvailabilityError(null);
    try {
      const res = await checkDomainAvailability(names);
      setAvailability(res.results);
    } catch (err) {
      setAvailabilityError(err instanceof Error ? err.message : 'Unable to check availability');
    } finally {
      setChecking(false);
    }
  }

  async function handleSelectForCheckout(item: AvailabilityResultDto) {
    setQuotingName(item.domainName);
    setAvailabilityError(null);
    try {
      const policy = findTldPolicy(item.domainName);
      const minYears = policy?.minYears ?? 1;
      const quote = await createQuote({
        domainName: item.domainName,
        operation: 'REGISTER',
        years: minYears,
      });
      setSearchModalTld(null);
      router.push(`/checkout/${quote.quoteId}`);
    } catch (err) {
      setAvailabilityError(err instanceof Error ? err.message : 'Unable to create checkout quote');
    } finally {
      setQuotingName(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* Filter & search bar */}
      <form
        onSubmit={handleFilterSearch}
        className="rounded-[12px] border border-[#e5e5e5] bg-white px-5 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
      >
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(280px,1.5fr)_minmax(190px,1fr)_auto_minmax(190px,1fr)] lg:items-end">
          {/* Search extensions */}
          <div>
            <label
              htmlFor="ext-search"
              className="mb-1.5 block text-[12.5px] font-medium leading-[18px] text-[#525252]"
            >
              Search extensions
            </label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search
                  aria-hidden="true"
                  strokeWidth={1.75}
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#737373]"
                />
                <input
                  id="ext-search"
                  type="text"
                  value={searchDraft}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSearchDraft(val);
                    if (!val.includes('.') || val.startsWith('.')) {
                      setAppliedSearch(val);
                    }
                  }}
                  placeholder="e.g., .com"
                  className="h-10 w-full rounded-[6px] border border-[#e5e5e5] bg-white pl-9 pr-3 text-[13.5px] text-[#171717] placeholder:text-[#a3a3a3] transition-[border-color,box-shadow] duration-150 focus:border-[#171717] focus:outline-none focus:ring-2 focus:ring-[#171717]/8"
                />
              </div>
              <Button type="submit" variant="primary" className="h-10 shrink-0 px-5">
                Search
              </Button>
            </div>
          </div>

          {/* Category */}
          <div>
            <label
              htmlFor="ext-category"
              className="mb-1.5 block text-[12.5px] font-medium leading-[18px] text-[#525252]"
            >
              Category
            </label>
            <div className="relative">
              <select
                id="ext-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as 'all' | ExtensionCategory)}
                className="h-10 w-full appearance-none rounded-[6px] border border-[#e5e5e5] bg-white pl-3 pr-9 text-[13.5px] font-medium text-[#171717] focus:border-[#171717] focus:outline-none focus:ring-2 focus:ring-[#171717]/8 cursor-pointer"
              >
                <option value="all">All categories</option>
                {EXTENSION_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              <ChevronDown
                aria-hidden="true"
                strokeWidth={1.5}
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#737373]"
              />
            </div>
          </div>

          {/* Checkbox */}
          <div className="flex min-h-10 items-center lg:px-1">
            <label className="inline-flex cursor-pointer items-center gap-2.5 select-none">
              <span className="relative flex h-4 w-4 shrink-0 items-center justify-center">
                <input
                  type="checkbox"
                  checked={currentPricesOnly}
                  onChange={(e) => setCurrentPricesOnly(e.target.checked)}
                  className="peer sr-only"
                />
                <span className="flex h-4 w-4 items-center justify-center rounded-[4px] border border-[#d4d4d4] bg-white transition-colors duration-150 peer-checked:border-[#0a7c78] peer-checked:bg-[#0a7c78]">
                  {currentPricesOnly && <Check className="h-3 w-3 text-white" strokeWidth={2.2} />}
                </span>
              </span>
              <span className="max-w-[165px] text-[12.5px] leading-[16px] text-[#525252]">
                Current registration + renewal prices
              </span>
            </label>
          </div>

          {/* Sort by */}
          <div>
            <label
              htmlFor="ext-sort"
              className="mb-1.5 block text-[12.5px] font-medium leading-[18px] text-[#525252]"
            >
              Sort by
            </label>
            <div className="relative">
              <select
                id="ext-sort"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                className="h-10 w-full appearance-none rounded-[6px] border border-[#e5e5e5] bg-white pl-3 pr-9 text-[13.5px] font-medium text-[#171717] focus:border-[#171717] focus:outline-none focus:ring-2 focus:ring-[#171717]/8 cursor-pointer"
              >
                <option value="az">Extension A–Z</option>
                <option value="reg_asc">Registration: Low to High</option>
                <option value="reg_desc">Registration: High to Low</option>
                <option value="ren_asc">Renewal: Low to High</option>
              </select>
              <ChevronDown
                aria-hidden="true"
                strokeWidth={1.5}
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#737373]"
              />
            </div>
          </div>
        </div>
      </form>

      {/* Count & quick live domain check bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
        <p className="text-[13px] font-semibold text-[#171717]">
          {filteredExtensions.length} {filteredExtensions.length === 1 ? 'extension' : 'extensions'}
        </p>
        <button
          type="button"
          onClick={() => openDomainSearchModal('.com')}
          className="text-[13px] font-medium text-[#0a6662] underline underline-offset-4 transition-colors hover:text-[#085350] cursor-pointer"
        >
          Check live domain availability
        </button>
      </div>

      {/* Table Header */}
      <div
        className={`hidden lg:grid ${ROW_GRID} items-center px-5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7280]`}
      >
        <span>Extension</span>
        <span>Registration</span>
        <span>Renewal</span>
        <span>Transfer</span>
        <span>Requirements</span>
        <span className="text-center">Actions</span>
      </div>

      {/* Extension Rows */}
      <div className="space-y-3">
        {filteredExtensions.length === 0 ? (
          <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-8 text-center">
            <p className="text-[14px] text-[#525252]">No extensions match your filter.</p>
            <button
              type="button"
              onClick={() => {
                setSearchDraft('');
                setAppliedSearch('');
                setCategory('all');
                setCurrentPricesOnly(false);
              }}
              className="mt-2 text-[13px] font-medium text-[#0a6662] underline underline-offset-4 cursor-pointer"
            >
              Reset filters
            </button>
          </div>
        ) : (
          filteredExtensions.map((ext) => (
            <div
              key={ext.tld}
              className={`${ROW_GRID} items-center rounded-[12px] border border-[#e5e5e5] bg-white px-5 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition-[border-color,box-shadow] duration-150 hover:border-[#d4d4d4] hover:shadow-[0_2px_8px_rgba(0,0,0,0.04)]`}
            >
              {/* Extension */}
              <div className="flex items-center gap-3.5">
                <CategoryIcon category={ext.category} />
                <div className="min-w-0">
                  <div className="text-[16px] font-semibold leading-tight text-[#171717]">
                    {ext.tld}
                  </div>
                  <div className="mt-0.5 text-[12px] leading-[16px] text-[#737373]">
                    {ext.category}
                  </div>
                </div>
              </div>

              {/* Registration */}
              <div className="lg:self-start lg:pt-0.5">
                <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.05em] text-[#737373] lg:hidden">
                  Registration
                </span>
                <div className="font-[family-name:var(--font-sans)] text-[16px] font-semibold tabular-nums leading-tight text-[#171717]">
                  {formatMoneyMinor(ext.registrationMinor)}
                </div>
                <div className="mt-0.5 text-[12px] leading-[16px] text-[#737373]">
                  {ext.registrationTerm}
                </div>
                {ext.registrationNote && (
                  <div className="mt-0.5 text-[11.5px] italic leading-[15px] text-[#737373]">
                    {ext.registrationNote}
                  </div>
                )}
              </div>

              {/* Renewal */}
              <div className="lg:self-start lg:pt-0.5">
                <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.05em] text-[#737373] lg:hidden">
                  Renewal
                </span>
                <div className="text-[16px] font-semibold tabular-nums leading-tight text-[#171717]">
                  {formatMoneyMinor(ext.renewalMinor)}
                </div>
                <div className="mt-0.5 text-[12px] leading-[16px] text-[#737373]">
                  {ext.renewalTerm}
                </div>
              </div>

              {/* Transfer */}
              <div className="lg:self-start lg:pt-0.5">
                <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.05em] text-[#737373] lg:hidden">
                  Transfer
                </span>
                <div className="text-[16px] font-semibold tabular-nums leading-tight text-[#171717]">
                  {ext.transferMinor === 0 ? 'Free' : formatMoneyMinor(ext.transferMinor)}
                </div>
                <div className="mt-0.5 text-[12px] leading-[16px] text-[#737373]">
                  {ext.transferTerm}
                </div>
              </div>

              {/* Requirements */}
              <div className="flex items-center">
                {ext.hasSpecialRequirements ? (
                  <span className="inline-flex items-center gap-2 rounded-full bg-[#fef3e2] px-3 py-1.5 text-[12px] font-medium leading-[15px] text-[#9a5b13]">
                    <Shield className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span>Requirements apply</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-2 rounded-full bg-[#e8f5f0] px-3 py-1.5 text-[12px] font-medium leading-[15px] text-[#0a6662]">
                    <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                    <span>No special requirements</span>
                  </span>
                )}
              </div>

              {/* Actions */}
              <div className="flex flex-col items-center justify-center gap-2">
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => openDomainSearchModal(ext.tld)}
                  className="h-9 w-full rounded-[6px] text-[13px]"
                >
                  Search domains
                </Button>
                <button
                  type="button"
                  onClick={() => setDetailsExt(ext)}
                  className="text-[12.5px] font-medium text-[#0a6662] underline underline-offset-4 transition-colors hover:text-[#085350] cursor-pointer"
                >
                  View details
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* View Details Modal */}
      {detailsExt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4 py-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ext-detail-title"
        >
          <div className="w-full max-w-[460px] rounded-[10px] border border-[#e5e5e5] bg-white p-6 shadow-[0_20px_50px_rgba(0,0,0,0.16)]">
            <div className="flex items-start justify-between gap-4 border-b border-[#eeeeee] pb-4">
              <div className="flex items-center gap-3">
                <CategoryIcon category={detailsExt.category} />
                <div>
                  <h2 id="ext-detail-title" className="text-[18px] font-semibold text-[#171717]">
                    {detailsExt.tld}
                  </h2>
                  <p className="text-[12.5px] text-[#737373]">{detailsExt.category}</p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close details"
                onClick={() => setDetailsExt(null)}
                className="rounded-[6px] p-1 text-[#737373] hover:bg-[#f4f4f5] hover:text-[#171717] cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            <p className="mt-4 text-[13.5px] leading-[20px] text-[#525252]">
              {detailsExt.description}
            </p>

            <dl className="mt-4 grid grid-cols-3 gap-3 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-3.5">
              <div>
                <dt className="text-[11px] font-medium uppercase text-[#737373]">Registration</dt>
                <dd className="mt-1 text-[15px] font-semibold tabular-nums text-[#171717]">
                  {formatMoneyMinor(detailsExt.registrationMinor)}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium uppercase text-[#737373]">Renewal</dt>
                <dd className="mt-1 text-[15px] font-semibold tabular-nums text-[#171717]">
                  {formatMoneyMinor(detailsExt.renewalMinor)}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium uppercase text-[#737373]">Transfer</dt>
                <dd className="mt-1 text-[15px] font-semibold tabular-nums text-[#171717]">
                  {detailsExt.transferMinor === 0 ? 'Free' : formatMoneyMinor(detailsExt.transferMinor)}
                </dd>
              </div>
            </dl>

            <dl className="mt-4 space-y-2.5 text-[13px]">
              <div className="flex justify-between gap-4 border-b border-[#f0f0f0] pb-2">
                <dt className="text-[#737373]">Requirements</dt>
                <dd className="text-right font-medium text-[#171717]">
                  {detailsExt.requirementSummary}
                </dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-[#f0f0f0] pb-2">
                <dt className="text-[#737373]">DNSSEC</dt>
                <dd className="font-medium text-[#171717]">
                  {detailsExt.dnssecSupported ? 'Supported (Anycast NS)' : 'Not supported'}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-[#737373]">Grace / Redemption</dt>
                <dd className="font-[family-name:var(--font-mono)] text-[#171717]">
                  {detailsExt.graceDays}d / {detailsExt.redemptionDays}d
                </dd>
              </div>
            </dl>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <Button type="button" variant="secondary" onClick={() => setDetailsExt(null)}>
                Close
              </Button>
              <Button
                type="button"
                variant="primary"
                onClick={() => {
                  const tld = detailsExt.tld;
                  setDetailsExt(null);
                  openDomainSearchModal(tld);
                }}
              >
                Search {detailsExt.tld} domains
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Live Domain Availability & Registration Modal */}
      {searchModalTld && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4 py-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="domain-check-title"
        >
          <div className="w-full max-w-[540px] rounded-[10px] border border-[#e5e5e5] bg-white p-6 shadow-[0_20px_50px_rgba(0,0,0,0.16)]">
            <div className="flex items-start justify-between gap-4 border-b border-[#eeeeee] pb-4">
              <div>
                <h2 id="domain-check-title" className="text-[18px] font-semibold text-[#171717]">
                  Search domain availability
                </h2>
                <p className="mt-0.5 text-[13px] text-[#525252]">
                  Check one or multiple comma-separated names ({searchModalTld})
                </p>
              </div>
              <button
                type="button"
                aria-label="Close availability search"
                onClick={() => setSearchModalTld(null)}
                className="rounded-[6px] p-1 text-[#737373] hover:bg-[#f4f4f5] hover:text-[#171717] cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runAvailabilityCheck(domainInput);
              }}
              className="mt-4 flex gap-2"
            >
              <input
                type="text"
                value={domainInput}
                onChange={(e) => setDomainInput(e.target.value)}
                placeholder={`mybusiness${searchModalTld}, mybusiness.net`}
                className="h-10 flex-1 rounded-[6px] border border-[#e5e5e5] bg-white px-3 text-[13.5px] text-[#171717] placeholder:text-[#a3a3a3] focus:border-[#171717] focus:outline-none focus:ring-2 focus:ring-[#171717]/8"
              />
              <Button type="submit" variant="primary" loading={checking} loadingText="Checking">
                Check
              </Button>
            </form>

            {availabilityError && (
              <div
                role="alert"
                className="mt-4 rounded-[6px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-3 py-2 text-[13px] text-[#dc2626]"
              >
                {availabilityError}
              </div>
            )}

            {availability.length > 0 && (
              <div className="mt-4 space-y-2.5">
                {availability.map((item) => {
                  const minYears = findTldPolicy(item.domainName)?.minYears ?? 1;
                  const unitPrice = item.purchasePrice?.amountMinor ?? 0;
                  const estTotal = unitPrice * minYears;
                  return (
                    <div
                      key={item.domainName}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-4 py-3"
                    >
                      <div>
                        <div className="font-[family-name:var(--font-mono)] text-[14px] font-medium text-[#171717]">
                          {item.displayName ?? item.domainName}
                        </div>
                        <div className="mt-0.5 text-[12px] text-[#525252]">
                          {item.available
                            ? item.premium
                              ? 'Available · Registry premium'
                              : 'Available'
                            : 'Unavailable'}
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        {item.available && item.purchasePrice ? (
                          <>
                            <div className="text-right">
                              <div className="text-[14px] font-semibold tabular-nums text-[#171717]">
                                {formatMoneyMinor(estTotal, item.purchasePrice.currency)}
                              </div>
                              <div className="text-[11px] text-[#737373]">
                                {minYears} {minYears === 1 ? 'year' : 'years'}
                              </div>
                            </div>
                            <Button
                              type="button"
                              variant="primary"
                              loading={quotingName === item.domainName}
                              loadingText="Preparing quote"
                              onClick={() => void handleSelectForCheckout(item)}
                              className="h-9 px-3.5 text-[13px]"
                            >
                              Quote &amp; checkout
                            </Button>
                          </>
                        ) : (
                          <span className="rounded-full bg-[#eceff4] px-2.5 py-1 text-[12px] font-medium text-[#525252]">
                            Taken
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
