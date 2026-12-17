'use client';

import React, { useMemo } from 'react';
import { Country } from 'country-state-city';
import { Select } from '@/components/ui/ListSelect';

/** Best guess of the customer's country from the browser language (falls back to US). */
export function guessCountryCode(): string {
  if (typeof navigator === 'undefined') return 'US';
  const region = /-([A-Za-z]{2})\b/.exec(navigator.language ?? '')?.[1];
  return (region ?? 'US').toUpperCase();
}

/**
 * Country picker shown above Stripe's card form. Stripe's own country list is a browser-native
 * dropdown inside its frame (blue highlight, cannot be restyled), so the country is chosen here
 * and passed to Stripe when the card is confirmed.
 */
export function StripeCountryField({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  const countries = useMemo(() => Country.getAllCountries().map((c) => ({ code: c.isoCode, name: c.name })), []);
  return (
    <div>
      <label className="mb-1 block text-[13px] font-medium text-[#404040] dark:text-[#e5e5e5]" htmlFor="stripe-country">
        Country
      </label>
      <Select
        id="stripe-country"
        className="w-full rounded-[6px] border border-[#d4d4d4] bg-white px-3 py-2.5 text-[14px] text-[#171717] focus:border-[#65a30d] focus:outline-none"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {countries.map((c) => (
          <option key={c.code} value={c.code}>
            {c.name}
          </option>
        ))}
      </Select>
    </div>
  );
}

/** PaymentElement option that hides Stripe's own country field. */
export const HIDE_STRIPE_COUNTRY = {
  billingDetails: { address: { country: 'never' as const } },
};
