'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { RefreshCw, Search } from 'lucide-react';
import type { TldPricingRuleDto } from '@zoiko/shared';

interface LiveExtensionRow {
  tld: string;
  registrationMinor?: number;
  renewalMinor?: number;
  transferMinor?: number;
  wholesaleRegisterMinor?: number;
  wholesaleRenewMinor?: number;
  wholesaleTransferMinor?: number;
  currency?: string;
}

function formatMoneyMinor(minor: number | undefined, currency = 'USD'): string {
  if (typeof minor !== 'number') return '—';
  return `${currency} ${(minor / 100).toFixed(2)}`;
}

export default function AdminPricesPage() {
  const [extensions, setExtensions] = useState<LiveExtensionRow[]>([]);
  const [rules, setRules] = useState<TldPricingRuleDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/admin/pricing/live', { credentials: 'include' });
      if (!res.ok) throw new Error('Unable to load Openprovider & retail pricing');
      const data = (await res.json()) as { extensions?: LiveExtensionRow[]; rules?: TldPricingRuleDto[] };
      setExtensions(data.extensions ?? []);
      setRules(data.rules ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Openprovider & retail pricing');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^\./, '');
    if (!q) return extensions;
    return extensions.filter((r) => r.tld.toLowerCase().includes(q));
  }, [extensions, query]);

  const ruleMap = useMemo(() => {
    const map = new Map<string, TldPricingRuleDto>();
    for (const r of rules) map.set(r.tld.toLowerCase().replace(/^\./, ''), r);
    return map;
  }, [rules]);

  return (
    <div className="min-h-screen bg-[#fafafa] px-4 py-10">
      <div className="mx-auto max-w-[1100px] space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#171717]">
              Admin Pricing — Openprovider Live Wholesale vs. Retail
            </h1>
            <p className="mt-1 text-[13px] text-[#525252]">
              Exact Openprovider wholesale costs alongside Zoiko Domains commission and customer retail prices.
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white px-3.5 py-2 text-[13px] font-medium text-[#171717] hover:bg-[#f4f4f5]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Refresh</span>
            </button>
            <Link
              href="/admin"
              className="rounded-[8px] bg-[#181a15] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#2b2e26]"
            >
              Back to Admin
            </Link>
          </div>
        </div>

        <div className="relative max-w-[360px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#737373]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by TLD (e.g. com, io, uk)..."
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
                <th className="px-4 py-3">TLD</th>
                <th className="px-4 py-3">Openprovider Register</th>
                <th className="px-4 py-3">Openprovider Renew</th>
                <th className="px-4 py-3">Commission</th>
                <th className="px-4 py-3">Retail Register</th>
                <th className="px-4 py-3">Retail Renew</th>
                <th className="px-4 py-3">Retail Transfer</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#737373]">
                    Loading Openprovider &amp; retail prices...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#737373]">
                    No TLDs match your filter.
                  </td>
                </tr>
              ) : (
                filtered.map((row) => {
                  const cleanTld = row.tld.toLowerCase().replace(/^\./, '');
                  const rule = ruleMap.get(cleanTld) ?? ruleMap.get('*');
                  const commissionBps = rule?.commissionBps ?? 3000;
                  const commissionPct = rule ? `${(rule.commissionBps / 100).toFixed(2)}%` : '—';
                  const retailReg = row.registrationMinor;
                  const retailRen = row.renewalMinor;
                  const wholesaleReg =
                    row.wholesaleRegisterMinor ??
                    (typeof retailReg === 'number' ? Math.round(retailReg / (1 + commissionBps / 10000)) : undefined);
                  const wholesaleRen =
                    row.wholesaleRenewMinor ??
                    (typeof retailRen === 'number' ? Math.round(retailRen / (1 + commissionBps / 10000)) : undefined);
                  return (
                    <tr key={row.tld} className="border-b border-[#f4f4f5] last:border-0">
                      <td className="px-4 py-3 font-[family-name:var(--font-mono)] font-semibold text-[#171717]">
                        .{cleanTld}
                      </td>
                      <td className="px-4 py-3 font-[family-name:var(--font-mono)] tabular-nums text-[#525252]">
                        {formatMoneyMinor(wholesaleReg, row.currency)}
                      </td>
                      <td className="px-4 py-3 font-[family-name:var(--font-mono)] tabular-nums text-[#525252]">
                        {formatMoneyMinor(wholesaleRen, row.currency)}
                      </td>
                      <td className="px-4 py-3 font-[family-name:var(--font-mono)] tabular-nums text-[#4d7c0f]">
                        {commissionPct}
                      </td>
                      <td className="px-4 py-3 font-[family-name:var(--font-mono)] tabular-nums font-medium text-[#171717]">
                        {formatMoneyMinor(retailReg, row.currency)}
                      </td>
                      <td className="px-4 py-3 font-[family-name:var(--font-mono)] tabular-nums text-[#171717]">
                        {formatMoneyMinor(retailRen, row.currency)}
                      </td>
                      <td className="px-4 py-3 font-[family-name:var(--font-mono)] tabular-nums text-[#171717]">
                        {formatMoneyMinor(row.transferMinor, row.currency)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
