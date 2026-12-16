'use client';

import { ListSelect } from '@/components/ui/ListSelect';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowRight,
  Briefcase,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Globe,
  Layers,
  Search,
  ShoppingCart,
  Sparkles,
  Star,
  X,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { RequirementsBadge } from '@/features/dashboard/RequirementsBadge';
import {
  addToCart,
  getCartItems,
  subscribeCart,
  type DomainCartItem,
} from '@/lib/cart-store';
import {
  checkDomainAvailability,
  fetchCatalogTlds,
  type AvailabilityResultDto,
} from '@/lib/domain-api';
import { usePortal } from '@/features/portal/PortalShell';
import {
  EXTENSION_CATEGORIES,
  EXTENSIONS_CATALOG,
  findTldPolicy,
  formatDisplayMoneyMinor,
  type DomainExtension,
  type ExtensionCategory,
} from '@zoiko/shared';

type SortOption = 'az' | 'reg_asc' | 'reg_desc' | 'ren_asc';
type ResultFilter = 'all' | 'available' | 'taken';

const PRIORITY_TLDS = [
  '.com',
  '.net',
  '.org',
  '.io',
  '.co',
  '.ai',
  '.app',
  '.dev',
  '.co.uk',
  '.uk',
  '.xyz',
  '.tech',
  '.store',
  '.shop',
  '.online',
  '.eu',
  '.de',
  '.cloud',
];

const ROW_GRID =
  'grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)_136px] lg:gap-4';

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
      bg: 'bg-[#65a30d]',
      icon: <Globe className="h-[18px] w-[18px] text-white" strokeWidth={1.75} />,
    },
    General: {
      bg: 'bg-[#181a15]',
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

function cleanToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]!
    .replace(/\.$/, '');
}

function extractBrandAndTld(token: string): { brand: string; tld: string | null } {
  if (!token.includes('.')) {
    return { brand: token.replace(/[^a-z0-9-]/g, ''), tld: null };
  }
  const policy = findTldPolicy(token);
  if (policy && token.endsWith(policy.tld)) {
    const brand = token.slice(0, -policy.tld.length);
    return { brand, tld: policy.tld };
  }
  const idx = token.indexOf('.');
  return {
    brand: token.slice(0, idx),
    tld: token.slice(idx),
  };
}

function orderExtensions(extensions: DomainExtension[]): DomainExtension[] {
  const rank = new Map(PRIORITY_TLDS.map((t, i) => [t, i]));
  return [...extensions].sort((a, b) => {
    const ra = rank.get(a.tld) ?? Number.MAX_SAFE_INTEGER;
    const rb = rank.get(b.tld) ?? Number.MAX_SAFE_INTEGER;
    if (ra !== rb) return ra - rb;
    return a.tld.localeCompare(b.tld);
  });
}

function buildSearchPlan(
  rawInput: string,
  catalog: DomainExtension[],
): {
  mode: 'brand' | 'specific';
  brandLabel: string;
  exactNames: string[];
  allNames: string[];
} | null {
  const tokens = rawInput
    .split(',')
    .map(cleanToken)
    .filter((t) => Boolean(t) && !t.startsWith('.'));

  if (tokens.length === 0) return null;

  const exactNames: string[] = [];
  let brandLabel = '';

  for (const tok of tokens) {
    const { brand, tld } = extractBrandAndTld(tok);
    if (!brandLabel && brand) brandLabel = brand;
    if (tld && brand) {
      const full = `${brand}${tld}`;
      if (!exactNames.includes(full)) exactNames.push(full);
    }
  }

  if (!brandLabel) return null;

  const ordered = orderExtensions(catalog);
  const allNames: string[] = [...exactNames];
  for (const ext of ordered) {
    const candidate = `${brandLabel}${ext.tld}`;
    if (!allNames.includes(candidate)) {
      allNames.push(candidate);
    }
  }

  return {
    mode: exactNames.length > 0 ? 'specific' : 'brand',
    brandLabel,
    exactNames,
    allNames: allNames.slice(0, 50),
  };
}

const IDEA_PREFIXES = ['get', 'try', 'my', 'the', 'go'];
const IDEA_SUFFIXES = ['hq', 'app', 'online', 'hub', 'now'];

/** Name variations on one TLD, used when the searched name is taken. */
export function buildNameIdeas(brand: string, tld: string): string[] {
  const out: string[] = [];
  for (const p of IDEA_PREFIXES) out.push(`${p}${brand}${tld}`);
  for (const x of IDEA_SUFFIXES) out.push(`${brand}${x}${tld}`);
  // Labels are capped at 63 characters.
  return out.filter((n) => n.length - tld.length <= 63);
}

interface ExtensionCatalogProps {
  launchQuery?: { query: string; nonce: number } | null;
}

export function ExtensionCatalog({ launchQuery }: ExtensionCatalogProps) {
  const { user } = usePortal();
  const displayCurrency = user.defaultCurrency ?? 'USD';
  const formatPrice = (amountMinor: number, sourceCurrency = 'USD') =>
    formatDisplayMoneyMinor(amountMinor, sourceCurrency, displayCurrency);
  const formatTerm = (term: string) =>
    displayCurrency === 'USD' ? term : term.replace(/^USD\b/, displayCurrency);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [catalog, setCatalog] = useState<DomainExtension[]>(EXTENSIONS_CATALOG);
  const [searchDraft, setSearchDraft] = useState('');
  const [extFilter, setExtFilter] = useState('');
  const [category, setCategory] = useState<'all' | ExtensionCategory>('all');
  const [currentPricesOnly, setCurrentPricesOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>('az');

  // Inline live search state
  const [activeSearch, setActiveSearch] = useState<{
    query: string;
    mode: 'brand' | 'specific';
    brandLabel: string;
    exactNames: string[];
  } | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkingMore, setCheckingMore] = useState(false);
  const searchSeqRef = useRef(0);
  const [results, setResults] = useState<AvailabilityResultDto[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [resultFilter, setResultFilter] = useState<ResultFilter>('all');
  const [cartItems, setCartItems] = useState<DomainCartItem[]>([]);
  const [ideas, setIdeas] = useState<AvailabilityResultDto[]>([]);

  // Details policy modal
  const [detailsExt, setDetailsExt] = useState<DomainExtension | null>(null);

  // Esc closes the extension details dialog.
  useEffect(() => {
    if (!detailsExt) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDetailsExt(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detailsExt]);

  useEffect(() => {
    setCartItems(getCartItems());
    return subscribeCart(() => setCartItems(getCartItems()));
  }, []);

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
    setSearchDraft(raw);
    if (raw.startsWith('.')) {
      setExtFilter(raw);
      setActiveSearch(null);
      setResults([]);
      return;
    }
    void executeSearch(raw);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launchQuery?.query, launchQuery?.nonce]);

  async function executeSearch(rawInput: string) {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      clearLiveSearch();
      return;
    }
    if (trimmed.startsWith('.')) {
      setExtFilter(trimmed);
      setActiveSearch(null);
      setResults([]);
      setSearchError(null);
      return;
    }

    const plan = buildSearchPlan(trimmed, catalog);
    if (!plan) {
      setSearchError('Enter a domain or brand name (letters, numbers, or hyphens).');
      return;
    }

    setExtFilter('');
    setActiveSearch({
      query: trimmed,
      mode: plan.mode,
      brandLabel: plan.brandLabel,
      exactNames: plan.exactNames,
    });
    setResultFilter('all');
    setSearchError(null);
    setChecking(true);
    setCheckingMore(false);
    setIdeas([]);
    const seq = ++searchSeqRef.current;

    try {
      // Show the main result as soon as it is ready: check the typed name(s) plus a few popular
      // extensions first, then the rest in parallel groups that fill in as they arrive.
      const firstSize = Math.max(plan.exactNames.length, 1) + 3;
      const first = plan.allNames.slice(0, firstSize);
      const rest = plan.allNames.slice(firstSize);
      const groups: string[][] = [];
      for (let i = 0; i < rest.length; i += 10) groups.push(rest.slice(i, i + 10));

      const res = await checkDomainAvailability(first);
      if (seq !== searchSeqRef.current) return;
      setResults(res.results);
      // Exact name taken: suggest available variations on the same extension.
      const primary = plan.exactNames[0] ?? `${plan.brandLabel}.com`;
      const primaryResult = res.results.find((r) => r.domainName.toLowerCase() === primary.toLowerCase());
      if (primaryResult && !primaryResult.available) {
        const tld = primary.slice(primary.indexOf('.'));
        void checkDomainAvailability(buildNameIdeas(plan.brandLabel, tld))
          .then((r) => seq === searchSeqRef.current && setIdeas(r.results.filter((x) => x.available && x.purchasePrice)))
          .catch(() => setIdeas([]));
      }
      setChecking(false);

      if (groups.length > 0) {
        setCheckingMore(true);
        await Promise.all(
          groups.map((g) =>
            checkDomainAvailability(g)
              .then((r) => {
                if (seq !== searchSeqRef.current) return;
                setResults((prev) => {
                  const seen = new Set(prev.map((x) => x.domainName.toLowerCase()));
                  return [...prev, ...r.results.filter((x) => !seen.has(x.domainName.toLowerCase()))];
                });
              })
              .catch(() => undefined),
          ),
        );
        if (seq === searchSeqRef.current) setCheckingMore(false);
      }
    } catch (err) {
      setResults([]);
      setSearchError(err instanceof Error ? err.message : 'Unable to check domain availability');
    } finally {
      if (seq === searchSeqRef.current) setChecking(false);
    }
  }

  function clearLiveSearch() {
    searchSeqRef.current++;
    setCheckingMore(false);
    setSearchDraft('');
    setExtFilter('');
    setActiveSearch(null);
    setResults([]);
    setIdeas([]);
    setSearchError(null);
    setResultFilter('all');
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    void executeSearch(searchDraft);
  }

  function handleAddToCart(item: AvailabilityResultDto) {
    if (!item.available || !item.purchasePrice) return;
    const exists = cartItems.some(
      (c) => c.domainName.toLowerCase() === item.domainName.toLowerCase(),
    );
    if (exists) return;
    const minYears = findTldPolicy(item.domainName)?.minYears ?? 1;
    setCartItems(
      addToCart({
        domainName: item.domainName,
        displayName: item.displayName ?? item.domainName,
        unitPriceMinor: item.purchasePrice.amountMinor,
        currency: item.purchasePrice.currency,
        years: minYears,
        premium: item.premium,
        autoRenew: true,
      }),
    );
  }

  const cartNameSet = useMemo(
    () => new Set(cartItems.map((c) => c.domainName.toLowerCase())),
    [cartItems],
  );

  function handleSearchTldInline(tld: string) {
    const currentBrand = activeSearch?.brandLabel || extractBrandAndTld(cleanToken(searchDraft)).brand;
    if (currentBrand) {
      const full = `${currentBrand}${tld}`;
      setSearchDraft(full);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      void executeSearch(full);
      return;
    }
    const sample = `yourbrand${tld}`;
    setSearchDraft(sample);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  }

  const { exactResults, otherResults, availableCount, takenCount } = useMemo(() => {
    const exactSet = new Set((activeSearch?.exactNames ?? []).map((n) => n.toLowerCase()));
    const exact: AvailabilityResultDto[] = [];
    const others: AvailabilityResultDto[] = [];
    let avail = 0;
    let taken = 0;

    for (const r of results) {
      if (r.available) avail++;
      else if (!r.checkFailed) taken++;

      if (exactSet.has(r.domainName.toLowerCase())) {
        exact.push(r);
      } else {
        others.push(r);
      }
    }

    // Put available extensions before taken ones inside "More extensions" when viewing All
    const sortedOthers = [...others].sort((a, b) => {
      if (a.available !== b.available) return a.available ? -1 : 1;
      if (Boolean(a.checkFailed) !== Boolean(b.checkFailed)) return a.checkFailed ? 1 : -1;
      return 0;
    });

    const filteredOthers = sortedOthers.filter((r) => {
      if (resultFilter === 'available') return r.available;
      if (resultFilter === 'taken') return !r.available && !r.checkFailed;
      return true;
    });

    return {
      exactResults: exact,
      otherResults: filteredOthers,
      availableCount: avail,
      takenCount: taken,
    };
  }, [results, activeSearch, resultFilter]);

  const filteredExtensions = useMemo(() => {
    const q = extFilter.trim().toLowerCase().replace(/^\./, '');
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
  }, [catalog, extFilter, category, currentPricesOnly, sortBy]);

  return (
    <div className="space-y-6">
      {/* Unified Inline Domain & Extension Search Bar */}
      <form
        onSubmit={handleFormSubmit}
        className="rounded-[12px] border border-[#e5e5e5] bg-white px-5 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
          <div className="flex-1">
            <label
              htmlFor="domain-or-ext-search"
              className="mb-1.5 block text-[12.5px] font-medium leading-[18px] text-[#525252]"
            >
              Search domain name or brand (e.g. <span className="font-mono text-[#171717]">zoikodomains</span> or{' '}
              <span className="font-mono text-[#171717]">zoikodomains.com</span>, or <span className="font-mono text-[#171717]">.ai</span> to filter TLDs)
            </label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search
                  aria-hidden="true"
                  strokeWidth={1.75}
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#737373]"
                />
                <input
                  ref={searchInputRef}
                  id="domain-or-ext-search"
                  type="text"
                  value={searchDraft}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSearchDraft(val);
                    if (val.startsWith('.')) {
                      setExtFilter(val);
                    } else if (!val.trim()) {
                      setExtFilter('');
                    }
                  }}
                  placeholder="Enter brand (zoikodomains) or full domain (zoikodomains.eu)"
                  className="h-10 w-full rounded-[6px] border border-[#e5e5e5] bg-white pl-9 pr-9 text-[13.5px] text-[#171717] placeholder:text-[#a3a3a3] transition-[border-color,box-shadow] duration-150 focus:border-[#171717] focus:outline-none focus:ring-2 focus:ring-[#171717]/8"
                />
                {searchDraft && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={clearLiveSearch}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#737373] hover:bg-[#f4f4f5] hover:text-[#171717] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={2} />
                  </button>
                )}
              </div>
              <Button
                type="submit"
                variant="primary"
                loading={checking}
                loadingText="Checking"
                className="h-10 shrink-0 px-5"
              >
                Search domains
              </Button>
            </div>
          </div>
        </div>
      </form>

      {/* Inline Search Error */}
      {searchError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-[10px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#dc2626]"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{searchError}</span>
          </div>
          {activeSearch && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => void executeSearch(activeSearch.query)}
              className="h-8 px-3 text-[12px]"
            >
              Retry
            </Button>
          )}
        </div>
      )}

      {/* Inline Live Domain Availability Results */}
      {activeSearch && (
        <section aria-live="polite" className="space-y-4">
          {checking && (
            <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <div className="flex items-center gap-3 text-[14px] font-medium text-[#171717]">
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#65a30d] border-t-transparent" />
                <span>
                  Checking live availability for <span className="font-mono">{activeSearch.brandLabel}</span> across
                  supported extensions…
                </span>
              </div>
            </div>
          )}

          {!checking && checkingMore && (
            <p className="flex items-center gap-2 text-[12.5px] text-[#737373]">
              <span className="h-3 w-3 animate-spin rounded-full border-2 border-[#65a30d] border-t-transparent" />
              Checking more extensions…
            </p>
          )}

          {/* Featured / Exact Match Card(s) highlighted at top when user typed a specific domain */}
          {!checking && exactResults.length > 0 && (
            <div className="space-y-3">
              {exactResults.map((item) => {
                const policy = findTldPolicy(item.domainName);
                const minYears = policy?.minYears ?? 1;
                const estTotal = (item.purchasePrice?.amountMinor ?? 0) * minYears;
                const isAvail = item.available && Boolean(item.purchasePrice);

                return (
                  <div
                    key={item.domainName}
                    className={`rounded-[12px] border-2 p-5 shadow-[0_4px_16px_rgba(0,0,0,0.04)] ${
                      isAvail
                        ? 'border-[#65a30d] bg-[#f4fbf8]'
                        : item.checkFailed
                          ? 'border-[#d97706]/40 bg-[#fffbeb]'
                          : 'border-[#d4d4d4] bg-white'
                    }`}
                  >
                    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold uppercase tracking-[0.04em] ${
                              isAvail
                                ? 'bg-[#D8EC36] font-semibold text-[#181a15]'
                                : item.checkFailed
                                  ? 'bg-[#fef3c7] text-[#92400e]'
                                  : 'bg-[#e5e5e5] text-[#404040]'
                            }`}
                          >
                            <Sparkles className="h-3 w-3" />
                            Exact match · {isAvail ? 'Available' : item.checkFailed ? 'Check timed out' : 'Taken'}
                          </span>
                          {item.premium && isAvail && (
                            <span className="rounded-full bg-[#fef3e2] px-2.5 py-0.5 text-[11.5px] font-medium text-[#9a5b13]">
                              Registry premium
                            </span>
                          )}
                          {policy?.hasSpecialRequirements && (
                            <RequirementsBadge summary={policy.requirementSummary} />
                          )}
                        </div>

                        <h2 className="mt-2 font-[family-name:var(--font-mono)] text-[22px] font-semibold tracking-[-0.015em] text-[#171717]">
                          {item.displayName ?? item.domainName}
                        </h2>
                        <p className="mt-1 text-[13px] text-[#525252]">
                          {isAvail
                            ? 'Ready to register now — live availability and pricing confirmed.'
                            : item.checkFailed
                              ? 'This registry is temporarily unreachable. Available alternatives are listed below.'
                              : `Sorry, ${item.displayName ?? item.domainName} is already taken. Check the available alternatives below.`}
                        </p>
                      </div>

                      <div className="flex items-center gap-4">
                        {isAvail && item.purchasePrice ? (
                          <>
                            <div className="text-left sm:text-right">
                              <div className="text-[22px] font-semibold tabular-nums leading-tight text-[#171717]">
                                {formatPrice(estTotal, item.purchasePrice.currency)}
                              </div>
                              <div className="text-[12px] text-[#525252]">
                                for {minYears} {minYears === 1 ? 'year' : 'years'}
                                {policy && item.purchasePrice.currency === 'USD'
                                  ? ` · renews ${formatPrice(policy.renewalMinor)}/yr`
                                  : ''}
                              </div>
                            </div>
                            {cartNameSet.has(item.domainName.toLowerCase()) ? (
                              <Link
                                href="/cart"
                                className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-[8px] bg-[#181a15] px-5 text-[13.5px] font-semibold text-[#D8EC36] transition-colors hover:bg-[#2a2d24]"
                              >
                                <span>Go to Cart</span>
                                <ArrowRight className="h-4 w-4" strokeWidth={2} />
                              </Link>
                            ) : (
                              <Button
                                type="button"
                                variant="primary"
                                onClick={() => handleAddToCart(item)}
                                className="h-11 shrink-0 gap-1.5 px-5 text-[13.5px]"
                              >
                                <ShoppingCart className="h-4 w-4" strokeWidth={1.75} />
                                Add to Cart
                              </Button>
                            )}
                          </>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eceff4] px-3.5 py-1.5 text-[12.5px] font-medium text-[#525252]">
                            <XCircle className="h-4 w-4 text-[#737373]" />
                            {item.checkFailed ? 'Check unavailable' : 'Taken'}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Name ideas when the searched name is taken */}
          {!checking && ideas.length > 0 && (
            <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <h3 className="flex items-center gap-1.5 text-[14.5px] font-semibold text-[#171717]">
                <Sparkles className="h-4 w-4 text-[#65a30d]" />
                Name ideas that are available
              </h3>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {ideas.map((item) => (
                  <div
                    key={item.domainName}
                    className="flex items-center justify-between gap-3 rounded-[8px] border border-[#eeeeee] px-3.5 py-2.5"
                  >
                    <div>
                      <div className="font-[family-name:var(--font-mono)] text-[14px] font-semibold text-[#171717]">
                        {item.displayName ?? item.domainName}
                      </div>
                      <div className="text-[12px] text-[#525252]">
                        {formatPrice(item.purchasePrice!.amountMinor, item.purchasePrice!.currency)} first year
                      </div>
                    </div>
                    {cartNameSet.has(item.domainName.toLowerCase()) ? (
                      <Link href="/cart" className="text-[12.5px] font-medium text-[#4d7c0f] hover:underline">
                        In cart
                      </Link>
                    ) : (
                      <Button type="button" variant="secondary" onClick={() => handleAddToCart(item)}>
                        <ShoppingCart className="h-3.5 w-3.5" strokeWidth={1.75} />
                        Add
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* All / Alternative TLDs Results List */}
          {!checking && results.length > 0 && (
            <div className="rounded-[12px] border border-[#e5e5e5] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eeeeee] px-5 py-3.5">
                <div>
                  <h3 className="text-[14.5px] font-semibold text-[#171717]">
                    {exactResults.length > 0
                      ? `More extensions for “${activeSearch.brandLabel}”`
                      : `Availability for “${activeSearch.brandLabel}”`}
                  </h3>
                  <p className="mt-0.5 text-[12.5px] text-[#525252]">
                    {availableCount} available · {takenCount} taken
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(['all', 'available', 'taken'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setResultFilter(tab)}
                      className={`rounded-full px-3 py-1 text-[12px] font-medium capitalize transition-colors cursor-pointer ${
                        resultFilter === tab
                          ? 'bg-[#171717] text-white'
                          : 'bg-[#f4f4f5] text-[#525252] hover:bg-[#e5e5e5]'
                      }`}
                    >
                      {tab === 'all'
                        ? `All (${Math.max(0, results.length - exactResults.length)})`
                        : tab === 'available'
                          ? 'Available only'
                          : 'Taken'}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={clearLiveSearch}
                    className="ml-1 text-[12.5px] font-medium text-[#4d7c0f] underline underline-offset-4 hover:text-[#365314] cursor-pointer"
                  >
                    Clear results
                  </button>
                </div>
              </div>

              {otherResults.length === 0 ? (
                <div className="p-6 text-center text-[13.5px] text-[#525252]">
                  No extensions match the selected availability filter.
                </div>
              ) : (
                <div className="divide-y divide-[#eeeeee]">
                  {otherResults.map((item) => {
                    const policy = findTldPolicy(item.domainName);
                    const minYears = policy?.minYears ?? 1;
                    const estTotal = (item.purchasePrice?.amountMinor ?? 0) * minYears;
                    const isAvail = item.available && Boolean(item.purchasePrice);

                    return (
                      <div
                        key={item.domainName}
                        className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-[#fafafa]"
                      >
                        <div className="flex min-w-[210px] items-center gap-3">
                          {isAvail ? (
                            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#4d7c0f]" />
                          ) : item.checkFailed ? (
                            <AlertCircle className="h-4 w-4 shrink-0 text-[#d97706]" />
                          ) : (
                            <XCircle className="h-4 w-4 shrink-0 text-[#a3a3a3]" />
                          )}
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`font-[family-name:var(--font-mono)] text-[14.5px] font-medium ${
                                  isAvail ? 'text-[#171717]' : 'text-[#737373]'
                                }`}
                              >
                                {item.displayName ?? item.domainName}
                              </span>
                              {item.premium && isAvail && (
                                <span className="rounded-full bg-[#fef3e2] px-2 py-0.5 text-[11px] font-medium text-[#9a5b13]">
                                  Premium
                                </span>
                              )}
                              {policy?.hasSpecialRequirements && isAvail && (
                                <RequirementsBadge summary={policy.requirementSummary} />
                              )}
                            </div>
                            <div className="text-[12px] text-[#737373]">
                              {isAvail
                                ? policy?.category ?? 'Available'
                                : item.checkFailed
                                  ? 'Registry temporarily unavailable'
                                  : 'Already taken'}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3.5">
                          {isAvail && item.purchasePrice ? (
                            <>
                              <div className="text-right">
                                <div className="text-[15px] font-semibold tabular-nums text-[#171717]">
                                  {formatPrice(estTotal, item.purchasePrice.currency)}
                                </div>
                                <div className="text-[11px] text-[#737373]">
                                  {minYears} {minYears === 1 ? 'yr' : 'yrs'}
                                </div>
                              </div>
                              {cartNameSet.has(item.domainName.toLowerCase()) ? (
                                <Link
                                  href="/cart"
                                  className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-[8px] bg-[#181a15] px-3.5 text-[12.5px] font-semibold text-[#D8EC36] transition-colors hover:bg-[#2a2d24]"
                                >
                                  <span>Go to Cart</span>
                                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
                                </Link>
                              ) : (
                                <Button
                                  type="button"
                                  variant="primary"
                                  onClick={() => handleAddToCart(item)}
                                  className="h-9 gap-1.5 px-3.5 text-[12.5px]"
                                >
                                  <ShoppingCart className="h-3.5 w-3.5" strokeWidth={1.75} />
                                  Add to Cart
                                </Button>
                              )}
                            </>
                          ) : (
                            <span
                              className={`rounded-full px-3 py-1 text-[12px] font-medium ${
                                item.checkFailed
                                  ? 'bg-[#fef3c7] text-[#92400e]'
                                  : 'bg-[#eceff4] text-[#525252]'
                              }`}
                            >
                              {item.checkFailed ? 'Check unavailable' : 'Taken'}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Extension Directory Filters + Reference Catalog */}
      <div className="space-y-4 pt-2">
        <div className="flex flex-wrap items-end justify-between gap-4 border-t border-[#e5e5e5] pt-5">
          <div>
            <h2 className="text-[15px] font-semibold text-[#171717]">
              Extension directory
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[#525252]">
              Baseline pricing, renewal, transfer rates, and registry policies across our catalog
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Category */}
            <ListSelect
              ariaLabel="Filter extensions by category"
              className="w-full sm:w-auto sm:min-w-[175px]"
              value={category}
              onChange={(v) => setCategory(v as 'all' | ExtensionCategory)}
              options={[{ value: 'all', label: 'All categories' }, ...EXTENSION_CATEGORIES.map((cat) => ({ value: cat as string, label: cat as string }))]}
            />

            {/* Checkbox */}
            <label className="inline-flex cursor-pointer items-center gap-2 select-none">
              <span className="relative flex h-4 w-4 shrink-0 items-center justify-center">
                <input
                  type="checkbox"
                  checked={currentPricesOnly}
                  onChange={(e) => setCurrentPricesOnly(e.target.checked)}
                  className="peer sr-only"
                />
                <span className="flex h-4 w-4 items-center justify-center rounded-[4px] border border-[#d4d4d4] bg-white transition-colors duration-150 peer-checked:border-[#65a30d] peer-checked:bg-[#65a30d]">
                  {currentPricesOnly && <Check className="h-3 w-3 text-white" strokeWidth={2.2} />}
                </span>
              </span>
              <span className="text-[12.5px] text-[#525252]">With live pricing</span>
            </label>

            {/* Sort by */}
            <ListSelect
              ariaLabel="Sort extensions"
              className="w-full sm:w-auto sm:min-w-[175px]"
              value={sortBy}
              onChange={(v) => setSortBy(v as SortOption)}
              options={[
                { value: 'az', label: 'Extension A–Z' },
                { value: 'reg_asc', label: 'Registration: Low to High' },
                { value: 'reg_desc', label: 'Registration: High to Low' },
                { value: 'ren_asc', label: 'Renewal: Low to High' },
              ]}
            />
          </div>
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
                  setExtFilter('');
                  setCategory('all');
                  setCurrentPricesOnly(false);
                }}
                className="mt-2 text-[13px] font-medium text-[#4d7c0f] underline underline-offset-4 cursor-pointer"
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
                    {formatPrice(ext.registrationMinor)}
                  </div>
                  <div className="mt-0.5 text-[12px] leading-[16px] text-[#737373]">
                    {formatTerm(ext.registrationTerm)}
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
                    {formatPrice(ext.renewalMinor)}
                  </div>
                  <div className="mt-0.5 text-[12px] leading-[16px] text-[#737373]">
                    {formatTerm(ext.renewalTerm)}
                  </div>
                </div>

                {/* Transfer */}
                <div className="lg:self-start lg:pt-0.5">
                  <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.05em] text-[#737373] lg:hidden">
                    Transfer
                  </span>
                  <div className="text-[16px] font-semibold tabular-nums leading-tight text-[#171717]">
                    {ext.transferMinor === 0 ? 'Free' : formatPrice(ext.transferMinor)}
                  </div>
                  <div className="mt-0.5 text-[12px] leading-[16px] text-[#737373]">
                    {formatTerm(ext.transferTerm)}
                  </div>
                </div>

                {/* Requirements */}
                <div className="flex items-center">
                  {ext.hasSpecialRequirements ? (
                    <RequirementsBadge summary={ext.requirementSummary} size="md" />
                  ) : (
                    <span className="inline-flex items-center gap-2 rounded-full bg-[#ecfccb] px-3 py-1.5 text-[12px] font-medium leading-[15px] text-[#4d7c0f]">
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
                    onClick={() => handleSearchTldInline(ext.tld)}
                    className="h-9 w-full min-w-0 rounded-[6px] px-2 text-[12.5px]"
                  >
                    <span className="truncate">Search {ext.tld}</span>
                  </Button>
                  <button
                    type="button"
                    onClick={() => setDetailsExt(ext)}
                    className="text-[12.5px] font-medium text-[#4d7c0f] underline underline-offset-4 transition-colors hover:text-[#365314] cursor-pointer"
                  >
                    View details
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* View Details Modal (Policy Info Only) */}
      {detailsExt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4 py-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ext-detail-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDetailsExt(null);
          }}
        >
          <div className="max-h-[90vh] w-full max-w-[460px] overflow-y-auto rounded-[10px] border border-[#e5e5e5] bg-white p-5 shadow-[0_20px_50px_rgba(0,0,0,0.16)] sm:p-6">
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

            <dl className="mt-4 grid grid-cols-1 gap-3 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-3.5 sm:grid-cols-3">
              <div>
                <dt className="text-[11px] font-medium uppercase text-[#737373]">Registration</dt>
                <dd className="mt-1 text-[15px] font-semibold tabular-nums text-[#171717]">
                  {formatPrice(detailsExt.registrationMinor)}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium uppercase text-[#737373]">Renewal</dt>
                <dd className="mt-1 text-[15px] font-semibold tabular-nums text-[#171717]">
                  {formatPrice(detailsExt.renewalMinor)}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium uppercase text-[#737373]">Transfer</dt>
                <dd className="mt-1 text-[15px] font-semibold tabular-nums text-[#171717]">
                  {detailsExt.transferMinor === 0 ? 'Free' : formatPrice(detailsExt.transferMinor)}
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
                  handleSearchTldInline(tld);
                }}
              >
                Search {detailsExt.tld} domains
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
