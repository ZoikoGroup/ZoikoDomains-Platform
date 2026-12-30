'use client';

import { DateTimeInput } from '@/components/ui/DateTimeInput';
import React, { useCallback, useEffect, useState } from 'react';
import { formatMoneyMinor, type IntroOfferDto } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';
import {
  deleteIntroOffer,
  fetchIntroOffers,
  previewIntroOffer,
  saveIntroOffer,
  type IntroOfferPreviewDto,
} from '@/lib/admin-api';

interface Draft {
  tld: string;
  firstYearUsd: string;
  minYears: string;
  newCustomersOnly: boolean;
  startsAt: string;
  endsAt: string;
  active: boolean;
}

const EMPTY: Draft = {
  tld: '',
  firstYearUsd: '1.00',
  minYears: '1',
  newCustomersOnly: true,
  startsAt: '',
  endsAt: '',
  active: true,
};

const inputCls =
  'h-9 w-full rounded-[8px] border border-[#d4d4d4] bg-white px-3 text-[13px] text-[#171717] focus:border-[#65a30d] focus:outline-none';

function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Smart intro offers ("$1 first year when you register for N years"). The preview prices the
 * TLD with the registrar and shows, for every term, the upfront charge against the cost floor
 * (wholesale + $1.70/yr reserve + card fee). Customers only get the intro price on terms that
 * stay above that floor, so an offer can never sell at a loss.
 */
export function IntroOffersPanel({ onNotice, onError }: { onNotice: (m: string) => void; onError: (m: string) => void }) {
  const [offers, setOffers] = useState<IntroOfferDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [preview, setPreview] = useState<IntroOfferPreviewDto | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const offersPage = usePagination(offers, 10);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setOffers(await fetchIntroOffers());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load intro offers');
      onError(err instanceof Error ? err.message : 'Unable to load intro offers');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const firstYearMinor = Math.round((Number(draft.firstYearUsd) || 0) * 100);
  const minYears = Math.min(10, Math.max(1, Math.round(Number(draft.minYears) || 1)));
  const tld = draft.tld.trim().toLowerCase().replace(/^\.+/, '');

  async function runPreview() {
    if (!tld) return onError('Enter an extension, e.g. com');
    setPreviewing(true);
    try {
      setPreview(await previewIntroOffer(tld, firstYearMinor, minYears));
    } catch (err) {
      setPreview(null);
      onError(err instanceof Error ? err.message : 'Unable to preview');
    } finally {
      setPreviewing(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!tld) return onError('Enter an extension, e.g. com');
    setSaving(true);
    try {
      const saved = await saveIntroOffer(tld, {
        firstYearMinor,
        currency: 'USD',
        minYears,
        newCustomersOnly: draft.newCustomersOnly,
        startsAt: draft.startsAt ? new Date(draft.startsAt).toISOString() : null,
        endsAt: draft.endsAt ? new Date(draft.endsAt).toISOString() : null,
        active: draft.active,
      });
      onNotice(`Intro offer saved for ${saved.tld}`);
      await load();
      await runPreview();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to save intro offer');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(offerTld: string) {
    if (!window.confirm(`Remove the intro offer for ${offerTld}?`)) return;
    try {
      await deleteIntroOffer(offerTld);
      onNotice(`Intro offer removed for ${offerTld}`);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to remove intro offer');
    }
  }

  function edit(o: IntroOfferDto) {
    setDraft({
      tld: o.tld.replace(/^\./, ''),
      firstYearUsd: (o.firstYearMinor / 100).toFixed(2),
      minYears: String(o.minYears),
      newCustomersOnly: o.newCustomersOnly,
      startsAt: toLocalInput(o.startsAt),
      endsAt: toLocalInput(o.endsAt),
      active: o.active,
    });
    setPreview(null);
  }

  const money = (m: number) => formatMoneyMinor(m, preview?.currency ?? 'USD');

  return (
    <div className="space-y-6">
      <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-6">
        <h2 className="text-[16px] font-semibold text-[#171717]">Intro offers (first-year price)</h2>
        <p className="mt-0.5 text-[13px] text-[#737373]">
          A low first-year price that only applies when the customer registers long enough for the whole order to
          stay above cost. Renewals are always at the normal price.
        </p>

        <form onSubmit={handleSave} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-[12.5px] font-medium text-[#404040]">
            Extension
            <input className={inputCls} placeholder="com" value={draft.tld} onChange={(e) => setDraft({ ...draft, tld: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-[12.5px] font-medium text-[#404040]">
            First-year price (USD)
            <input className={inputCls} inputMode="decimal" value={draft.firstYearUsd} onChange={(e) => setDraft({ ...draft, firstYearUsd: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-[12.5px] font-medium text-[#404040]">
            Minimum term you want (years)
            <input className={inputCls} type="number" min={1} max={10} value={draft.minYears} onChange={(e) => setDraft({ ...draft, minYears: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-[12.5px] font-medium text-[#404040]">
            Starts (optional)
            <DateTimeInput className={inputCls} type="datetime-local" value={draft.startsAt} onChange={(e) => setDraft({ ...draft, startsAt: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-[12.5px] font-medium text-[#404040]">
            Ends (optional)
            <DateTimeInput className={inputCls} type="datetime-local" value={draft.endsAt} onChange={(e) => setDraft({ ...draft, endsAt: e.target.value })} />
          </label>
          <div className="flex flex-col justify-end gap-2 text-[12.5px] text-[#404040]">
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={draft.newCustomersOnly} onChange={(e) => setDraft({ ...draft, newCustomersOnly: e.target.checked })} />
              New customers only
            </label>
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />
              Active
            </label>
          </div>
          <div className="flex gap-2 sm:col-span-3">
            <Button type="button" variant="secondary" onClick={() => void runPreview()} loading={previewing} loadingText="Checking">
              Check profitability
            </Button>
            <Button type="submit" variant="primary" loading={saving} loadingText="Saving">
              Save offer
            </Button>
            {draft.tld && (
              <Button type="button" variant="secondary" onClick={() => { setDraft(EMPTY); setPreview(null); }}>
                Clear
              </Button>
            )}
          </div>
        </form>

        {preview && (
          <div className="mt-5 rounded-[10px] border border-[#e5e5e5] p-4">
            <div className="text-[13px] text-[#404040]">
              <span className="font-mono">{preview.tld}</span>: cost {money(preview.wholesaleUnitMinor)}/yr, normal price{' '}
              {money(preview.retailUnitMinor)}/yr.{' '}
              {preview.requiredYears === null ? (
                <strong className="text-[#dc2626]">
                  No term up to 10 years covers the cost at this intro price, so customers will not see this offer. Raise the
                  first-year price or the TLD commission.
                </strong>
              ) : (
                <strong className="text-[#4d7c0f]">
                  Customers get {money(firstYearMinor)} for the first year when they register for {preview.requiredYears}+ years.
                </strong>
              )}
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[480px] text-left text-[12.5px]">
              <thead>
                <tr className="border-b border-[#e5e5e5] text-[11px] uppercase tracking-[0.05em] text-[#737373]">
                  <th className="py-1.5">Term</th>
                  <th className="py-1.5">Customer pays upfront</th>
                  <th className="py-1.5">Minimum (cost + fees)</th>
                  <th className="py-1.5 text-right">Margin</th>
                </tr>
              </thead>
              <tbody>
                {preview.terms.map((t) => (
                  <tr key={t.years} className="border-b border-[#f4f4f5]">
                    <td className="py-1.5">{t.years} yr</td>
                    <td className="py-1.5 font-mono">{money(t.chargeMinor)}</td>
                    <td className="py-1.5 font-mono">{money(t.floorMinor)}</td>
                    <td className={`py-1.5 text-right font-mono ${t.marginMinor >= 0 ? 'text-[#4d7c0f]' : 'text-[#dc2626]'}`}>
                      {money(t.marginMinor)}
                    </td>
                  </tr>
                ))}
              </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-6">
        <h3 className="text-[15px] font-semibold text-[#171717]">Current offers</h3>
        {loading ? (
          <SkeletonTable rows={4} cols={4} />
        ) : error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : offers.length === 0 ? (
          <p className="mt-2 text-[13px] text-[#737373]">No intro offers yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-[#e5e5e5] text-[11px] uppercase tracking-[0.05em] text-[#737373]">
                <th className="py-2">Extension</th>
                <th className="py-2">First year</th>
                <th className="py-2">Min term</th>
                <th className="py-2">Who</th>
                <th className="py-2">Window</th>
                <th className="py-2">Status</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {offersPage.pageItems.map((o) => (
                <tr key={o.tld} className="border-b border-[#f4f4f5]">
                  <td className="py-2 font-mono">{o.tld}</td>
                  <td className="py-2 font-mono">{formatMoneyMinor(o.firstYearMinor, o.currency)}</td>
                  <td className="py-2">{o.minYears} yr</td>
                  <td className="py-2">{o.newCustomersOnly ? 'New customers' : 'Everyone'}</td>
                  <td className="py-2 text-[12px] text-[#525252]">
                    {o.startsAt ? new Date(o.startsAt).toLocaleDateString() : 'now'} →{' '}
                    {o.endsAt ? new Date(o.endsAt).toLocaleDateString() : 'no end'}
                  </td>
                  <td className="py-2">{o.active ? 'Active' : 'Paused'}</td>
                  <td className="py-2 text-right">
                    <button type="button" className="mr-3 text-[12.5px] font-medium text-[#4d7c0f] hover:underline" onClick={() => edit(o)}>
                      Edit
                    </button>
                    <button type="button" className="text-[12.5px] font-medium text-[#dc2626] hover:underline" onClick={() => void handleDelete(o.tld)}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
            </table>
            <Pagination page={offersPage.page} pageCount={offersPage.pageCount} onPageChange={offersPage.setPage} total={offersPage.total} from={offersPage.from} to={offersPage.to} label="offers" />
          </div>
        )}
      </div>
    </div>
  );
}
