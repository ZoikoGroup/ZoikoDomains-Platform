'use client';

import React, { useEffect, useState } from 'react';
import { Check, EyeOff } from 'lucide-react';
import { formatDisplayMoneyMinor, type AddonCatalogItemDto, type AddonKey } from '@zoiko/shared';
import { ZoikoMailComingSoon } from '@/features/addons/ZoikoMailComingSoon';
import { fetchAddonAvailability } from '@/lib/domain-api';

interface AddonPickerProps {
  catalog: AddonCatalogItemDto[];
  selected: AddonKey[];
  onToggle: (key: AddonKey, next: boolean) => void;
  displayCurrency: string;
  /** Disable while a re-price request is in flight. */
  busy?: boolean;
  domainLabel: string;
  /** Cart only: Zoiko Mail can be added to this checkout. */
  emailSelectable?: boolean;
}

/**
 * Optional add-on services for one domain. Everything is unchecked by default; prices are
 * shown in the customer's display currency and billed in USD. Zoiko Mail is shown as
 * "Coming soon" and cannot be selected yet.
 */
export function AddonPicker({ catalog, selected, onToggle, displayCurrency, busy, domainLabel, emailSelectable = false }: AddonPickerProps) {
  // Add-ons the registry does not allow for this domain ending (e.g. WHOIS privacy on .us).
  const [blocked, setBlocked] = useState<Partial<Record<AddonKey, string>>>({});
  useEffect(() => {
    let active = true;
    fetchAddonAvailability(domainLabel)
      .then((res) => {
        if (active) setBlocked(Object.fromEntries(res.unavailable.map((u) => [u.addonKey, u.reason])));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [domainLabel]);

  // A previously chosen add-on that turns out to be unavailable is removed from the selection.
  useEffect(() => {
    for (const key of selected) {
      if (blocked[key]) onToggle(key, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocked]);

  return (
    <fieldset className="border-t border-[#eeeeee] px-6 py-4" disabled={busy}>
      <legend className="sr-only">Optional add-ons for {domainLabel}</legend>
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <span className="text-[13px] font-semibold text-[#171717]">Optional add-ons</span>
        <span className="text-[11.5px] text-[#737373]">Choose any, or none</span>
      </div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {catalog.map((addon) => {
          const unavailableReason = blocked[addon.addonKey];
          const checked = !unavailableReason && selected.includes(addon.addonKey);
          const Icon = EyeOff;
          const id = `addon-${domainLabel}-${addon.addonKey}`;
          if (unavailableReason) {
            return (
              <div
                key={addon.addonKey}
                aria-disabled="true"
                className="flex items-start gap-3 rounded-[10px] border border-dashed border-[#d4d4d4] bg-[#fafafa] p-3"
              >
                <span className="mt-0.5 h-4 w-4 shrink-0 rounded-[4px] border border-[#e5e5e5] bg-[#f4f4f5]" />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5 text-[13px] font-semibold text-[#737373]">
                    <Icon className="h-3.5 w-3.5 shrink-0 text-[#a3a3a3]" strokeWidth={1.75} />
                    {addon.displayName}
                    <span className="rounded-full bg-[#f4f4f5] px-2 py-0.5 text-[10.5px] font-medium text-[#525252]">
                      Not available
                    </span>
                  </span>
                  <span className="mt-0.5 block text-[11.5px] leading-[16px] text-[#737373]">{unavailableReason}</span>
                </span>
              </div>
            );
          }
          return (
            <label
              key={addon.addonKey}
              htmlFor={id}
              className={`flex cursor-pointer items-start gap-3 rounded-[10px] border p-3 transition-colors ${
                checked ? 'border-[#65a30d] bg-[#f7fee7]' : 'border-[#e5e5e5] bg-white hover:border-[#d4d4d4]'
              } ${busy ? 'cursor-wait opacity-70' : ''}`}
            >
              <span className="relative mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                <input
                  id={id}
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => onToggle(addon.addonKey, e.target.checked)}
                  className="peer sr-only"
                />
                <span className="flex h-4 w-4 items-center justify-center rounded-[4px] border border-[#d4d4d4] bg-white peer-checked:border-[#65a30d] peer-checked:bg-[#65a30d] peer-focus-visible:ring-2 peer-focus-visible:ring-[#65a30d]/40">
                  {checked && <Check className="h-3 w-3 text-white" strokeWidth={2.25} />}
                </span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-[13px] font-semibold text-[#171717]">
                  <Icon className="h-3.5 w-3.5 shrink-0 text-[#4d7c0f]" strokeWidth={1.75} />
                  {addon.displayName}
                </span>
                <span className="mt-0.5 block text-[11.5px] leading-[16px] text-[#525252]">{addon.description}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block font-[family-name:var(--font-mono)] text-[13px] font-semibold tabular-nums text-[#4d7c0f]">
                  {addon.retailMinor === 0
                    ? 'Free'
                    : formatDisplayMoneyMinor(addon.retailMinor, addon.currency, displayCurrency)}
                </span>
                {addon.retailMinor > 0 && <span className="block text-[10.5px] text-[#737373]">/ year</span>}
              </span>
            </label>
          );
        })}
        <ZoikoMailComingSoon domainLabel={domainLabel} compact selectable={emailSelectable} />
      </div>
      {displayCurrency !== 'USD' && catalog.some((a) => a.retailMinor > 0) && (
        <p className="mt-2 text-[11px] text-[#737373]">Add-ons are billed in USD; converted prices are estimates.</p>
      )}
    </fieldset>
  );
}

/** Small "domain + add-on lines" breakdown used in order summaries. */
export function AddonLines({
  lines,
  currency,
  displayCurrency,
}: {
  lines: Array<{ addonKey: string; displayName: string; retailMinor: number }>;
  currency: string;
  displayCurrency: string;
}) {
  if (lines.length === 0) return null;
  return (
    <>
      {lines.map((l) => (
        <div key={l.addonKey} className="flex justify-between gap-2 pl-3 text-[12.5px]">
          <dt className="truncate text-[#737373]">+ {l.displayName}</dt>
          <dd className="shrink-0 font-mono tabular-nums text-[#525252]">
            {l.retailMinor === 0 ? 'Free' : formatDisplayMoneyMinor(l.retailMinor, currency, displayCurrency)}
          </dd>
        </div>
      ))}
    </>
  );
}
