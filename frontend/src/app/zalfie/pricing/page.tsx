'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { zalfieApi } from '@/lib/zalfie-api';
import type { ZalfieBillingTerm, ZalfieCatalogDto } from '@/lib/zalfie-types';
import { money, planChoices } from '@/features/zalfie/status';

/** Public price list for Zalfie plans. Every number comes from the catalog, nothing is typed in here. */
export default function ZalfiePricingPage() {
  const [catalog, setCatalog] = useState<ZalfieCatalogDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [term, setTerm] = useState<ZalfieBillingTerm>('annual');

  useEffect(() => {
    zalfieApi.catalog().then(setCatalog).catch((e) => setError(e instanceof Error ? e.message : 'Unable to load plans'));
  }, []);

  const choices = useMemo(() => (catalog ? planChoices(catalog) : []), [catalog]);
  const preview = catalog?.plans.find((p) => p.sku === 'preview');

  return (
    <div className="min-h-screen bg-[#fafafa] px-4 py-10">
      <div className="mx-auto max-w-[960px] space-y-6">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-[#171717]">Zalfie website plans</h1>
          <p className="mt-1 text-[13.5px] text-[#525252]">
            Build your website with AI. Try it free and private, then pick a plan to publish. The domain name is a separate purchase.
          </p>
        </div>

        {preview && (
          <div className="rounded-[12px] border border-[#bfdbfe] bg-[#eff6ff] p-4 text-[13.5px] text-[#1e3a8a]">
            <div className="font-semibold">Free preview</div>
            <p className="mt-0.5">Build your homepage and try a couple of changes, free for 30 days. It stays private and is not published. No card needed.</p>
          </div>
        )}

        {error && <div role="alert" className="rounded-[8px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#b91c1c]">{error}</div>}
        {!catalog && !error && <div className="text-[13.5px] text-[#737373]">Loading plans…</div>}

        {catalog && !catalog.paidEnabled && (
          <p className="rounded-[8px] bg-[#fffbeb] px-4 py-3 text-[13px] text-[#78350f]">Plans are not on sale yet. The prices below are what is planned.</p>
        )}

        {catalog && (
          <div className="inline-flex rounded-[10px] border border-[#e5e5e5] bg-white p-1">
            {(['annual', 'monthly'] as const).map((t) => (
              <button key={t} type="button" onClick={() => setTerm(t)} className={`rounded-[8px] px-4 py-1.5 text-[13px] font-medium ${term === t ? 'bg-[#171717] text-white' : 'text-[#525252] hover:bg-[#f4f4f5]'}`}>
                {t === 'annual' ? 'Yearly' : 'Monthly'}
              </button>
            ))}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          {choices.map((c) => {
            const p = term === 'annual' ? c.annual : c.monthly;
            return (
              <div key={c.sku} className="rounded-[12px] border border-[#e5e5e5] bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
                <div className="flex items-center justify-between">
                  <h2 className="text-[16px] font-semibold text-[#171717]">{c.name}</h2>
                  {c.comingSoon && <span className="rounded-full bg-[#f4f4f5] px-2 py-0.5 text-[11px] text-[#525252]">Coming soon</span>}
                </div>
                {p && !c.comingSoon ? (
                  <div className="mt-3">
                    <span className="text-[26px] font-semibold text-[#171717]">{money(p.monthlyEquivalentMinor, p.currency)}</span>
                    <span className="text-[13px] text-[#737373]"> / month</span>
                    {term === 'annual' && (
                      <div className="text-[12.5px] text-[#737373]">
                        Billed {money(p.priceMinor, p.currency)} a year{p.annualSavingsPercent ? ` · save ${p.annualSavingsPercent}%` : ''}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="mt-3 text-[13px] text-[#737373]">Price announced when it is ready.</p>
                )}
                <ul className="mt-4 space-y-1.5 text-[13px] text-[#404040]">
                  <Feature>{c.unitsPerMonth} credits a month (unused credits do not carry over)</Feature>
                  {c.setupGenerations > 0 && <Feature>Your first site build is included</Feature>}
                  {c.features.map((f) => (
                    <Feature key={f}>{f}</Feature>
                  ))}
                </ul>
                {!c.comingSoon && (
                  <Link href="/builder" className="mt-5 inline-flex h-10 items-center rounded-[6px] bg-[#D8EC36] px-4 text-[14px] font-semibold text-[#181a15] hover:bg-[#cbe028]">
                    Start with a free preview
                  </Link>
                )}
              </div>
            );
          })}
        </div>

        <p className="text-[12px] text-[#737373]">
          Plans renew automatically until you cancel. You can cancel any time and your site stays online until the end of the period you paid for. Tax is added at payment where it applies.
        </p>
      </div>
    </div>
  );
}

function Feature({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex gap-2">
      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#65a30d]" />
      <span>{children}</span>
    </li>
  );
}
