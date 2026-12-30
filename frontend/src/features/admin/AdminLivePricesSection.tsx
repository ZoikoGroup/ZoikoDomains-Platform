'use client';

import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import type { TldPricingRuleDto } from '@zoiko/shared';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { ErrorState } from '@/components/ui/StateViews';

interface LiveExtensionRow {
  tld: string;
  registrationMinor?: number;
  renewalMinor?: number;
  transferMinor?: number;
  wholesaleRegisterMinor?: number;
  wholesaleRenewMinor?: number;
  currency?: string;
}

function fmt(minor: number | undefined, currency = 'USD'): string {
  if (typeof minor !== 'number') return '—';
  return `${currency} ${(minor / 100).toFixed(2)}`;
}

export function AdminLivePricesSection({ rules }: { rules: TldPricingRuleDto[] }) {
  const [extensions, setExtensions] = useState<LiveExtensionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/admin/pricing/live', { credentials: 'include' });
      if (!res.ok) throw new Error('Unable to load Openprovider & retail pricing');
      const data = (await res.json()) as { extensions?: LiveExtensionRow[] };
      setExtensions(data.extensions ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Openprovider & retail pricing');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const ruleMap = useMemo(() => {
    const map = new Map<string, TldPricingRuleDto>();
    for (const r of rules) map.set(r.tld.toLowerCase().replace(/^\./, ''), r);
    return map;
  }, [rules]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^\./, '');
    if (!q) return extensions;
    return extensions.filter((r) => r.tld.toLowerCase().includes(q));
  }, [extensions, query]);

  const pricesPage = usePagination(filtered, 10);

  return (
    <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 space-y-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eeeeee] pb-3">
        <div>
          <h2 className="text-[16px] font-semibold text-[#171717]">
            Openprovider Live Wholesale vs. Retail Prices
          </h2>
          <p className="mt-0.5 text-[12.5px] text-[#737373]">
            Exact Openprovider wholesale costs alongside Zoiko Domains commission and customer retail prices.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[#171717] hover:bg-[#f4f4f5]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      <div className="relative max-w-[320px]">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#737373]" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter by TLD (e.g. com, io, uk)..."
          className="w-full rounded-[8px] border border-[#e5e5e5] bg-white py-2 pl-9 pr-3 text-[13px] text-[#171717] focus:border-[#181a15] focus:outline-none"
        />
      </div>

      {!loading && error && (
        <ErrorState message={error} onRetry={() => void load()} />
      )}

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[#eeeeee] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7280]">
              <th className="py-2.5 pr-4">TLD</th>
              <th className="py-2.5 pr-4">Openprovider Register</th>
              <th className="py-2.5 pr-4">Openprovider Renew</th>
              <th className="py-2.5 pr-4">Commission</th>
              <th className="py-2.5 pr-4">Retail Register</th>
              <th className="py-2.5 pr-4">Retail Renew</th>
              <th className="py-2.5">Retail Transfer</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={7} className="py-6 text-center text-[#737373]">
                  Loading Openprovider &amp; retail prices...
                </td>
              </tr>
            ) : error ? (
              <tr>
                <td colSpan={7} className="py-6 text-center text-[#737373]">
                  Openprovider &amp; retail prices could not be loaded.
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-6 text-center text-[#737373]">
                  No TLDs match your filter.
                </td>
              </tr>
            ) : (
              pricesPage.pageItems.map((row) => {
                const cleanTld = row.tld.toLowerCase().replace(/^\./, '');
                const rule = ruleMap.get(cleanTld) ?? ruleMap.get('*');
                const commissionBps = rule?.commissionBps ?? 3000;
                const commissionPct = rule ? `${(rule.commissionBps / 100).toFixed(2)}%` : '—';
                const wholesaleReg =
                  row.wholesaleRegisterMinor ??
                  (typeof row.registrationMinor === 'number'
                    ? Math.round(row.registrationMinor / (1 + commissionBps / 10000))
                    : undefined);
                const wholesaleRen =
                  row.wholesaleRenewMinor ??
                  (typeof row.renewalMinor === 'number'
                    ? Math.round(row.renewalMinor / (1 + commissionBps / 10000))
                    : undefined);
                return (
                  <tr key={row.tld} className="border-b border-[#f4f4f5] last:border-0">
                    <td className="py-2.5 pr-4 font-[family-name:var(--font-mono)] font-semibold text-[#171717]">
                      .{cleanTld}
                    </td>
                    <td className="py-2.5 pr-4 font-[family-name:var(--font-mono)] tabular-nums text-[#525252]">
                      {fmt(wholesaleReg, row.currency)}
                    </td>
                    <td className="py-2.5 pr-4 font-[family-name:var(--font-mono)] tabular-nums text-[#525252]">
                      {fmt(wholesaleRen, row.currency)}
                    </td>
                    <td className="py-2.5 pr-4 font-[family-name:var(--font-mono)] tabular-nums text-[#4d7c0f]">
                      {commissionPct}
                    </td>
                    <td className="py-2.5 pr-4 font-[family-name:var(--font-mono)] tabular-nums font-medium text-[#171717]">
                      {fmt(row.registrationMinor, row.currency)}
                    </td>
                    <td className="py-2.5 pr-4 font-[family-name:var(--font-mono)] tabular-nums text-[#171717]">
                      {fmt(row.renewalMinor, row.currency)}
                    </td>
                    <td className="py-2.5 font-[family-name:var(--font-mono)] tabular-nums text-[#171717]">
                      {fmt(row.transferMinor, row.currency)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        {!loading && filtered.length > 0 && (
          <Pagination page={pricesPage.page} pageCount={pricesPage.pageCount} onPageChange={pricesPage.setPage} total={pricesPage.total} from={pricesPage.from} to={pricesPage.to} label="TLDs" />
        )}
      </div>
    </section>
  );
}
