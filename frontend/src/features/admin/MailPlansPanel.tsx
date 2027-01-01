'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { formatMoneyMinor, mailPlanFloorMinor, type MailPlanAdminDto } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { fetchMailPlansAdmin, saveMailPlanAdmin } from '@/lib/admin-api';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';

interface Draft {
  code: string;
  name: string;
  storageGb: string;
  monthlyCredits: string;
  priceMonthUsd: string;
  priceYearUsd: string;
  wholesaleMonthUsd: string;
  sortOrder: string;
  active: boolean;
}

const EMPTY: Draft = {
  code: '',
  name: '',
  storageGb: '10',
  monthlyCredits: '0',
  priceMonthUsd: '',
  priceYearUsd: '',
  wholesaleMonthUsd: '0.70',
  sortOrder: '0',
  active: true,
};

/** Rough "what the credits buy" estimate, from Zoiko Mail's credit costs (1 = a draft, 5 = a long
 * thread review, 20 = an extended task). Averages only; Alet asks before spending on big tasks. */
function creditEstimate(credits: number): string {
  if (credits <= 0) return 'No AI assistant';
  return `~${credits} drafts, ${Math.floor(credits / 5)} long-thread reviews, or ${Math.floor(credits / 20)} extended tasks / mo`;
}

const inputCls =
  'h-9 w-full rounded-[8px] border border-[#d4d4d4] bg-white px-3 text-[13px] text-[#171717] focus:border-[#65a30d] focus:outline-none disabled:bg-[#f5f5f5]';

const toMinor = (usd: string) => Math.round((Number(usd) || 0) * 100);
const money = (minor: number) => formatMoneyMinor(minor, 'USD');

/**
 * Zoiko Mail plans and prices. The provider's wholesale cost is entered here; prices below
 * cost plus card fees are refused (worst case: one mailbox on the charge).
 */
export function MailPlansPanel({ onNotice, onError }: { onNotice: (m: string) => void; onError: (m: string) => void }) {
  const [plans, setPlans] = useState<MailPlanAdminDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setPlans(await fetchMailPlansAdmin());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load email plans');
      onError(err instanceof Error ? err.message : 'Unable to load email plans');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const wholesale = toMinor(draft.wholesaleMonthUsd);
  const floor = mailPlanFloorMinor(wholesale);
  const month = toMinor(draft.priceMonthUsd);
  const year = toMinor(draft.priceYearUsd);
  const monthMargin = month - wholesale;
  const yearMargin = year - wholesale * 12;
  const yearDiscount = month > 0 && year > 0 ? Math.round((1 - year / (month * 12)) * 100) : 0;

  function edit(p: MailPlanAdminDto) {
    setDraft({
      code: p.code,
      name: p.name,
      storageGb: String(p.storageGb),
      monthlyCredits: String(p.monthlyCredits),
      priceMonthUsd: (p.priceMonthMinor / 100).toFixed(2),
      priceYearUsd: (p.priceYearMinor / 100).toFixed(2),
      wholesaleMonthUsd: (p.wholesaleMonthMinor / 100).toFixed(2),
      sortOrder: String(p.sortOrder),
      active: p.active,
    });
    setEditing(true);
  }

  function reset() {
    setDraft(EMPTY);
    setEditing(false);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const code = draft.code.trim().toLowerCase();
    if (!code) return onError('Enter a plan code, e.g. business');
    if (month < floor.month || year < floor.year) {
      return onError(`Prices must be at least ${money(floor.month)}/month and ${money(floor.year)}/year to cover cost and card fees.`);
    }
    setSaving(true);
    try {
      const saved = await saveMailPlanAdmin(code, {
        name: draft.name.trim(),
        storageGb: Math.round(Number(draft.storageGb) || 0),
        monthlyCredits: Math.round(Number(draft.monthlyCredits) || 0),
        priceMonthMinor: month,
        priceYearMinor: year,
        wholesaleMonthMinor: wholesale,
        active: draft.active,
        sortOrder: Math.round(Number(draft.sortOrder) || 0),
      });
      onNotice(`Email plan "${saved.name}" saved`);
      reset();
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to save email plan');
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(p: MailPlanAdminDto) {
    try {
      await saveMailPlanAdmin(p.code, {
        name: p.name,
        storageGb: p.storageGb,
        monthlyCredits: p.monthlyCredits,
        priceMonthMinor: p.priceMonthMinor,
        priceYearMinor: p.priceYearMinor,
        wholesaleMonthMinor: p.wholesaleMonthMinor,
        active: !p.active,
        sortOrder: p.sortOrder,
      });
      onNotice(`"${p.name}" ${p.active ? 'hidden from' : 'shown to'} customers`);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to update email plan');
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-6">
        <h2 className="text-[16px] font-semibold text-[#171717]">{editing ? `Edit email plan: ${draft.code}` : 'Add an email plan'}</h2>
        <p className="mt-0.5 text-[13px] text-[#737373]">
          Prices are per mailbox. Changes apply to new purchases and to existing customers at their next renewal.
          Hiding a plan stops new sales; current subscribers keep it.
        </p>

        <form onSubmit={handleSave} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
          <label className="flex flex-col gap-1 text-[12.5px] font-medium text-[#404040]">
            Plan code
            <input
              className={inputCls}
              placeholder="business"
              value={draft.code}
              disabled={editing}
              onChange={(e) => setDraft({ ...draft, code: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1 text-[12.5px] font-medium text-[#404040] sm:col-span-2">
            Name shown to customers
            <input className={inputCls} placeholder="Business Email" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-[12.5px] font-medium text-[#404040]">
            Storage per mailbox (GB)
            <input className={inputCls} type="number" min={1} value={draft.storageGb} onChange={(e) => setDraft({ ...draft, storageGb: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-[12.5px] font-medium text-[#404040]">
            AI credits / mailbox / mo
            <input className={inputCls} type="number" min={0} value={draft.monthlyCredits} onChange={(e) => setDraft({ ...draft, monthlyCredits: e.target.value })} />
            <span className="text-[11px] font-normal text-[#737373]">{creditEstimate(Math.round(Number(draft.monthlyCredits) || 0))}</span>
          </label>
          <label className="flex flex-col gap-1 text-[12.5px] font-medium text-[#404040]">
            Wholesale cost / month (USD)
            <input className={inputCls} inputMode="decimal" value={draft.wholesaleMonthUsd} onChange={(e) => setDraft({ ...draft, wholesaleMonthUsd: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-[12.5px] font-medium text-[#404040]">
            Price / month (USD)
            <input className={inputCls} inputMode="decimal" placeholder={(floor.month / 100).toFixed(2)} value={draft.priceMonthUsd} onChange={(e) => setDraft({ ...draft, priceMonthUsd: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-[12.5px] font-medium text-[#404040]">
            Price / year (USD)
            <input className={inputCls} inputMode="decimal" placeholder={(floor.year / 100).toFixed(2)} value={draft.priceYearUsd} onChange={(e) => setDraft({ ...draft, priceYearUsd: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-[12.5px] font-medium text-[#404040]">
            Display order
            <input className={inputCls} type="number" min={0} value={draft.sortOrder} onChange={(e) => setDraft({ ...draft, sortOrder: e.target.value })} />
          </label>

          <div className="rounded-[10px] bg-[#fafafa] p-3 text-[12.5px] text-[#404040] sm:col-span-3">
            Minimum allowed: <strong>{money(floor.month)}</strong>/month, <strong>{money(floor.year)}</strong>/year (cost + card fee).
            {month > 0 && (
              <span className={month < floor.month ? ' text-[#b91c1c]' : ''}>
                {' '}Monthly margin {money(monthMargin)} per mailbox.
              </span>
            )}
            {year > 0 && (
              <span className={year < floor.year ? ' text-[#b91c1c]' : ''}>
                {' '}Yearly margin {money(yearMargin)} per mailbox{yearDiscount > 0 ? ` (customer saves ${yearDiscount}% vs monthly)` : ''}.
              </span>
            )}
          </div>
          <label className="inline-flex items-center gap-2 self-center text-[12.5px] text-[#404040]">
            <input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />
            Available to customers
          </label>

          <div className="flex gap-2 sm:col-span-4">
            <Button type="submit" variant="primary" loading={saving} loadingText="Saving">
              {editing ? 'Save changes' : 'Add plan'}
            </Button>
            {(editing || draft.code) && (
              <Button type="button" variant="secondary" onClick={reset}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      </div>

      <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-6">
        <h2 className="text-[16px] font-semibold text-[#171717]">Email plans</h2>
        {loading ? (
          <SkeletonTable rows={4} cols={3} />
        ) : error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : plans.length === 0 ? (
          <p className="mt-3 text-[13px] text-[#737373]">No email plans yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="text-[11.5px] uppercase tracking-wide text-[#737373]">
                <tr>
                  <th className="py-2 pr-4">Plan</th>
                  <th className="py-2 pr-4">Storage</th>
                  <th className="py-2 pr-4">Credits/mo</th>
                  <th className="py-2 pr-4">Month</th>
                  <th className="py-2 pr-4">Year</th>
                  <th className="py-2 pr-4">Wholesale / mo</th>
                  <th className="py-2 pr-4">Margin / mo</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eeeeee]">
                {plans.map((p) => (
                  <tr key={p.code}>
                    <td className="py-2.5 pr-4">
                      <div className="font-medium text-[#171717]">{p.name}</div>
                      <div className="font-mono text-[11.5px] text-[#737373]">{p.code}</div>
                    </td>
                    <td className="py-2.5 pr-4">{p.storageGb} GB</td>
                    <td className="py-2.5 pr-4 tabular-nums">{p.monthlyCredits > 0 ? p.monthlyCredits.toLocaleString() : '—'}</td>
                    <td className="py-2.5 pr-4 tabular-nums">{money(p.priceMonthMinor)}</td>
                    <td className="py-2.5 pr-4 tabular-nums">{money(p.priceYearMinor)}</td>
                    <td className="py-2.5 pr-4 tabular-nums">{money(p.wholesaleMonthMinor)}</td>
                    <td className="py-2.5 pr-4 tabular-nums">{money(p.priceMonthMinor - p.wholesaleMonthMinor)}</td>
                    <td className="py-2.5 pr-4">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11.5px] font-medium ${
                          p.active ? 'bg-[#dcfce7] text-[#166534]' : 'bg-[#f4f4f5] text-[#52525b]'
                        }`}
                      >
                        {p.active ? 'Available' : 'Hidden'}
                      </span>
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      <button type="button" className="mr-3 text-[12.5px] font-medium text-[#4d7c0f] hover:underline" onClick={() => edit(p)}>
                        Edit
                      </button>
                      <button type="button" className="text-[12.5px] font-medium text-[#525252] hover:underline" onClick={() => void toggleActive(p)}>
                        {p.active ? 'Hide' : 'Show'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
