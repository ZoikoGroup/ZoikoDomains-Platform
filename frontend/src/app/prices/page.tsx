'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Search } from 'lucide-react';
function formatMoneyMinor(minor: number, currency = 'USD'): string {
  return `${currency} ${(minor / 100).toFixed(2)}`;
}

interface TldCatalogRow {
  tld: string;
  registrationMinor: number;
  renewalMinor: number;
  transferMinor: number;
  currency?: string;
}

export default function PricesPage() {
  const [rows, setRows] = useState<TldCatalogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let active = true;
    fetch('/api/v1/catalog/tlds', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Unable to load domain prices'))))
      .then((data: { tlds?: TldCatalogRow[] } | TldCatalogRow[]) => {
        if (!active) return;
        setRows(Array.isArray(data) ? data : (data.tlds ?? []));
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load domain prices');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^\./, '');
    if (!q) return rows;
    return rows.filter((r) => r.tld.toLowerCase().includes(q));
  }, [rows, query]);

  return (
    <div className="min-h-screen bg-[#fafafa] px-4 py-10">
      <div className="mx-auto max-w-[960px] space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-[#171717]">
              Domain Pricing
            </h1>
            <p className="mt-1 text-[13.5px] text-[#525252]">
              Transparent registration, renewal, and transfer prices for all supported domain extensions.
            </p>
          </div>
          <Link
            href="/domains/search"
            className="rounded-[8px] bg-[#181a15] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#2b2e26]"
          >
            Search Domains
          </Link>
        </div>

        <div className="relative max-w-[360px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#737373]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by extension (e.g. com, io, uk)..."
            className="w-full rounded-[8px] border border-[#e5e5e5] bg-white py-2 pl-9 pr-3 text-[13.5px] text-[#171717] focus:border-[#181a15] focus:outline-none"
          />
        </div>

        {error && (
          <div className="rounded-[8px] border border-[#fecaca] bg-[#fef2f2] px-4 py-3 text-[13px] text-[#b91c1c]">
            {error}
          </div>
        )}

        <div className="overflow-x-auto rounded-[12px] border border-[#e5e5e5] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-[#eeeeee] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7280]">
                <th className="px-4 py-3">Extension</th>
                <th className="px-4 py-3">Register (1 yr)</th>
                <th className="px-4 py-3">Renew (1 yr)</th>
                <th className="px-4 py-3">Transfer</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-[#737373]">
                    Loading prices...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-[#737373]">
                    No extensions match your filter.
                  </td>
                </tr>
              ) : (
                filtered.map((row) => (
                  <tr key={row.tld} className="border-b border-[#f4f4f5] last:border-0">
                    <td className="px-4 py-3 font-[family-name:var(--font-mono)] font-semibold text-[#171717]">
                      .{row.tld.replace(/^\./, '')}
                    </td>
                    <td className="px-4 py-3 font-[family-name:var(--font-mono)] tabular-nums text-[#171717]">
                      {formatMoneyMinor(row.registrationMinor, row.currency)}
                    </td>
                    <td className="px-4 py-3 font-[family-name:var(--font-mono)] tabular-nums text-[#525252]">
                      {formatMoneyMinor(row.renewalMinor, row.currency)}
                    </td>
                    <td className="px-4 py-3 font-[family-name:var(--font-mono)] tabular-nums text-[#525252]">
                      {formatMoneyMinor(row.transferMinor, row.currency)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/domains/search?tld=${encodeURIComponent(row.tld)}`}
                        className="text-[13px] font-medium text-[#4d7c0f] hover:underline"
                      >
                        Register
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
