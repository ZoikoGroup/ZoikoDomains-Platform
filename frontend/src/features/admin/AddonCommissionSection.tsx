'use client';

import { Select } from '@/components/ui/ListSelect';
import React, { useCallback, useEffect, useState } from 'react';
import { formatMoneyMinor, type AddonKey, type AddonPricingRuleDto, type PricingRoundingMode } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { fetchAdminAddonPricing, updateAdminAddonPricing } from '@/lib/admin-api';
import { ErrorState } from '@/components/ui/StateViews';

/** Same formula as the backend PricingService (wholesale -> retail). */
function previewRetailMinor(wholesaleMinor: number, commissionBps: number, minMarginMinor: number, roundingMode: PricingRoundingMode) {
  const markedUp = Math.round((wholesaleMinor * (10_000 + commissionBps)) / 10_000);
  const withFloor = Math.max(markedUp, wholesaleMinor + minMarginMinor);
  if (roundingMode === 'CEIL_99') {
    const dollars = Math.floor(withFloor / 100);
    const candidate = dollars * 100 + 99;
    return candidate >= withFloor ? candidate : (dollars + 1) * 100 + 99;
  }
  return withFloor;
}

interface Draft {
  wholesaleUsd: string;
  commissionPct: string;
  minMarginUsd: string;
  roundingMode: PricingRoundingMode;
  active: boolean;
}

function toDraft(r: AddonPricingRuleDto): Draft {
  return {
    wholesaleUsd: (r.wholesaleMinor / 100).toFixed(2),
    commissionPct: String(r.commissionBps / 100),
    minMarginUsd: (r.minMarginMinor / 100).toFixed(2),
    roundingMode: r.roundingMode,
    active: r.active,
  };
}

function parseDraft(d: Draft) {
  const wholesaleMinor = Math.round(Number(d.wholesaleUsd) * 100);
  const commissionBps = Math.round(Number(d.commissionPct) * 100);
  const minMarginMinor = Math.round(Number(d.minMarginUsd) * 100);
  const valid =
    Number.isFinite(wholesaleMinor) && wholesaleMinor >= 0 &&
    Number.isFinite(commissionBps) && commissionBps >= 0 && commissionBps <= 50_000 &&
    Number.isFinite(minMarginMinor) && minMarginMinor >= 0;
  return { valid, wholesaleMinor, commissionBps, minMarginMinor };
}

/** Admin: price, commission, margin floor and availability for add-on services. */
export function AddonCommissionSection({ onSaved }: { onSaved?: (message: string) => void }) {
  const [rules, setRules] = useState<AddonPricingRuleDto[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [saving, setSaving] = useState<AddonKey | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const rows = await fetchAdminAddonPricing();
      setRules(rows);
      setDrafts(Object.fromEntries(rows.map((r) => [r.addonKey, toDraft(r)])));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load add-on pricing');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(rule: AddonPricingRuleDto) {
    const d = drafts[rule.addonKey];
    if (!d) return;
    const parsed = parseDraft(d);
    if (!parsed.valid) {
      setError('Enter non-negative numbers; commission can be at most 500%.');
      return;
    }
    setSaving(rule.addonKey);
    setError(null);
    try {
      const updated = await updateAdminAddonPricing(rule.addonKey, {
        wholesaleMinor: parsed.wholesaleMinor,
        commissionBps: parsed.commissionBps,
        minMarginMinor: parsed.minMarginMinor,
        roundingMode: d.roundingMode,
        active: d.active,
      });
      setRules((prev) => prev.map((r) => (r.addonKey === updated.addonKey ? updated : r)));
      setDrafts((prev) => ({ ...prev, [updated.addonKey]: toDraft(updated) }));
      onSaved?.(`Saved add-on pricing for ${updated.displayName}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save add-on pricing');
    } finally {
      setSaving(null);
    }
  }

  const patch = (key: AddonKey, p: Partial<Draft>) =>
    setDrafts((prev) => ({ ...prev, [key]: { ...prev[key]!, ...p } }));

  return (
    <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
      <h2 className="text-[16px] font-semibold text-[#171717]">Add-On Services Commission</h2>
      <p className="mt-1 text-[13px] text-[#525252]">
        Retail = max(wholesale × (1 + commission %), wholesale + minimum margin), then rounding. New quotes use the
        saved values immediately; quotes already shown to customers keep their locked price. Inactive add-ons are
        hidden from the cart and cannot be purchased.
      </p>
      {error && rules.length > 0 && (
        <div role="alert" className="mt-3 rounded-[6px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-3 py-2 text-[13px] text-[#dc2626]">
          {error}
        </div>
      )}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[860px] text-left text-[13.5px]">
          <thead>
            <tr className="border-b border-[#e5e5e5] text-[12px] uppercase tracking-wide text-[#737373]">
              <th className="py-2.5 pr-3">Add-on</th>
              <th className="py-2.5 pr-3">Wholesale (USD)</th>
              <th className="py-2.5 pr-3">Commission %</th>
              <th className="py-2.5 pr-3">Min margin (USD)</th>
              <th className="py-2.5 pr-3">Rounding</th>
              <th className="py-2.5 pr-3">Preview retail / margin</th>
              <th className="py-2.5 pr-3">Active</th>
              <th className="py-2.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#f0f0f0]">
            {rules.map((r) => {
              const d = drafts[r.addonKey] ?? toDraft(r);
              const p = parseDraft(d);
              const retail = p.valid ? previewRetailMinor(p.wholesaleMinor, p.commissionBps, p.minMarginMinor, d.roundingMode) : null;
              const inputCls = 'h-9 w-24 rounded-[6px] border border-[#d4d4d4] bg-white px-2 text-[13px]';
              return (
                <tr key={r.addonKey}>
                  <td className="py-3 pr-3">
                    <div className="font-semibold text-[#171717]">{r.displayName}</div>
                    <div className="text-[12px] text-[#737373]">{r.category} · <span className="font-mono">{r.addonKey}</span></div>
                  </td>
                  <td className="py-3 pr-3">
                    <input aria-label={`Wholesale for ${r.displayName}`} inputMode="decimal" className={inputCls} value={d.wholesaleUsd} onChange={(e) => patch(r.addonKey, { wholesaleUsd: e.target.value })} />
                  </td>
                  <td className="py-3 pr-3">
                    <input aria-label={`Commission for ${r.displayName}`} inputMode="decimal" className={inputCls} value={d.commissionPct} onChange={(e) => patch(r.addonKey, { commissionPct: e.target.value })} />
                  </td>
                  <td className="py-3 pr-3">
                    <input aria-label={`Minimum margin for ${r.displayName}`} inputMode="decimal" className={inputCls} value={d.minMarginUsd} onChange={(e) => patch(r.addonKey, { minMarginUsd: e.target.value })} />
                  </td>
                  <td className="py-3 pr-3">
                    <Select aria-label={`Rounding for ${r.displayName}`} value={d.roundingMode} onChange={(e) => patch(r.addonKey, { roundingMode: e.target.value as PricingRoundingMode })} className="h-9 rounded-[6px] border border-[#d4d4d4] bg-white px-2 text-[13px]">
                      <option value="EXACT">Exact</option>
                      <option value="CEIL_99">Round up to .99</option>
                    </Select>
                  </td>
                  <td className="py-3 pr-3 font-mono tabular-nums">
                    {retail === null ? (
                      <span className="text-[#dc2626]">Invalid</span>
                    ) : (
                      <>
                        <div className="text-[#171717]">{formatMoneyMinor(retail, r.currency)}</div>
                        <div className="text-[12px] text-[#4d7c0f]">+{formatMoneyMinor(retail - p.wholesaleMinor, r.currency)} margin</div>
                      </>
                    )}
                  </td>
                  <td className="py-3 pr-3">
                    <input type="checkbox" aria-label={`Active: ${r.displayName}`} checked={d.active} onChange={(e) => patch(r.addonKey, { active: e.target.checked })} className="h-4 w-4 accent-[#65a30d]" />
                  </td>
                  <td className="py-3 text-right">
                    <Button type="button" variant="secondary" className="h-9 px-3 text-[12.5px]" loading={saving === r.addonKey} onClick={() => void save(r)}>
                      Save
                    </Button>
                  </td>
                </tr>
              );
            })}
            {rules.length === 0 && !error && (
              <tr>
                <td colSpan={8} className="py-4 text-[#737373]">Loading add-on pricing…</td>
              </tr>
            )}
            {rules.length === 0 && error && (
              <tr>
                <td colSpan={8} className="py-2">
                  <ErrorState message={error} onRetry={() => void load()} />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
