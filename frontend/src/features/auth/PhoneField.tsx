'use client';

import React, { useId } from 'react';
import { getPhoneDigitBounds } from '@zoiko/shared';
import { CountryPicker } from './CountryPicker';
import { COUNTRIES, type CountryOption } from './countries';

export interface PhoneValue {
  /** Country whose flag/code is chosen (e.g. IN). */
  dialCountryCode: string;
  /** Dialling code (e.g. +91). */
  dialCode: string;
  /** Local number, digits with optional spaces or hyphens. */
  number: string;
}

/** Keeps digits, spaces and hyphens, and cuts the number to the longest length allowed for the country. */
export function trimPhoneToBounds(raw: string, countryCode: string, dialCode: string): string {
  const { max } = getPhoneDigitBounds(countryCode, dialCode);
  const allowed = raw.replace(/[^0-9\s-]/g, '');
  let digitCount = 0;
  let out = '';
  for (const ch of allowed) {
    if (ch >= '0' && ch <= '9') {
      if (digitCount >= max) continue;
      digitCount++;
    }
    out += ch;
  }
  return out;
}

/** Several countries share one code (+1, +44, +7, +61): prefer the user's own country, then the main one. */
const MAIN_COUNTRY_FOR_DIAL: Record<string, string> = { '+1': 'US', '+44': 'GB', '+7': 'RU', '+61': 'AU' };
function countryForDial(dialCode: string, preferredCode: string): CountryOption | undefined {
  return (
    COUNTRIES.find((c) => c.dialCode === dialCode && c.code === preferredCode) ??
    COUNTRIES.find((c) => c.dialCode === dialCode && c.code === MAIN_COUNTRY_FOR_DIAL[dialCode]) ??
    COUNTRIES.find((c) => c.dialCode === dialCode)
  );
}

/** Turns a saved value such as "+91 9876543210" or "+919876543210" back into code + number. */
export function parseStoredPhone(stored: string | null | undefined, fallback: { dialCountryCode: string; dialCode: string }): PhoneValue {
  const text = (stored ?? '').trim();
  if (!text) return { ...fallback, number: '' };
  if (text.startsWith('+')) {
    const space = text.indexOf(' ');
    if (space > 0) {
      const dialCode = text.slice(0, space);
      const country = countryForDial(dialCode, fallback.dialCountryCode);
      if (country) return { dialCountryCode: country.code, dialCode, number: text.slice(space + 1).trim() };
    }
    const digits = text.slice(1).replace(/\D/g, '');
    const byLength = [...COUNTRIES].sort((a, b) => b.dialCode.length - a.dialCode.length);
    const match = byLength.find((c) => digits.startsWith(c.dialCode.slice(1)));
    if (match) {
      const preferred = countryForDial(match.dialCode, fallback.dialCountryCode) ?? match;
      return { dialCountryCode: preferred.code, dialCode: match.dialCode, number: digits.slice(match.dialCode.length - 1) };
    }
  }
  return { ...fallback, number: text.replace(/[^0-9\s-]/g, '') };
}

/** "+91 9876543210", or an empty string when no number is entered. */
export function formatPhoneValue(v: PhoneValue): string {
  const number = v.number.trim();
  return number ? `${v.dialCode} ${number}` : '';
}

/** Error message when the number is not a valid length for the chosen country, otherwise null. Empty is allowed. */
export function phoneValueError(v: PhoneValue): string | null {
  const digits = v.number.replace(/\D/g, '');
  if (!digits) return null;
  const { min, max } = getPhoneDigitBounds(v.dialCountryCode, v.dialCode);
  if (digits.length < min || digits.length > max) {
    return min === max ? `Enter a valid ${min}-digit phone number` : `Enter a valid phone number (${min}–${max} digits)`;
  }
  return null;
}

/** Country code picker plus phone number; the number length follows the chosen country. */
export function PhoneField({
  label,
  name,
  value,
  onChange,
  error,
  placeholder = '555 010 0199',
}: {
  label: string;
  name: string;
  value: PhoneValue;
  onChange: (next: PhoneValue) => void;
  error?: string;
  placeholder?: string;
}) {
  const id = useId();
  const bounds = getPhoneDigitBounds(value.dialCountryCode, value.dialCode);

  function pickCountry(c: CountryOption) {
    onChange({
      dialCountryCode: c.code,
      dialCode: c.dialCode,
      number: trimPhoneToBounds(value.number, c.code, c.dialCode),
    });
  }

  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[13px] font-medium leading-[18px] text-[#171717]">
        {label}
      </label>
      <div className="flex gap-2">
        <div className="w-[108px] shrink-0">
          <CountryPicker mode="dial" selectedCountryCode={value.dialCountryCode} onSelect={pickCountry} />
        </div>
        <input
          id={id}
          type="tel"
          name={name}
          autoComplete="tel-national"
          inputMode="numeric"
          maxLength={bounds.max + 4}
          placeholder={placeholder}
          value={value.number}
          onChange={(e) =>
            onChange({ ...value, number: trimPhoneToBounds(e.target.value, value.dialCountryCode, value.dialCode) })
          }
          aria-invalid={Boolean(error)}
          className={`h-9 min-w-0 flex-1 rounded-[6px] border bg-white px-3 font-[family-name:var(--font-mono)] text-[13.5px] tabular-nums text-[#171717] placeholder:font-[family-name:var(--font-sans)] placeholder:text-[#a3a3a3] shadow-[0_1px_2px_rgba(0,0,0,0.03)] focus:outline-none ${
            error
              ? 'border-[#dc2626] focus:border-[#dc2626] focus:ring-2 focus:ring-[#dc2626]/10'
              : 'border-[#e5e5e5] hover:border-[#d4d4d4] focus:border-[#171717] focus:ring-2 focus:ring-[#171717]/8'
          }`}
        />
      </div>
      <p className="mt-1 text-[11.5px] text-[#737373]">
        {bounds.min === bounds.max ? `${bounds.min} digits` : `${bounds.min}–${bounds.max} digits`} for {value.dialCode}
      </p>
      {error && (
        <p role="alert" className="mt-1 text-[12px] leading-[16px] text-[#dc2626]">
          {error}
        </p>
      )}
    </div>
  );
}
