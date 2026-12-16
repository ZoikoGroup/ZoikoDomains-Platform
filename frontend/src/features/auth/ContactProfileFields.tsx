'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import {
  getPhoneDigitBounds,
  getPostalCodeSpec,
  isStateRequired,
  normalizePostalCode,
  trimPostalCodeToCountry,
} from '@zoiko/shared';
import { Input } from '@/components/ui/Input';
import { SearchableSelect, type SelectOption } from '@/components/ui/SearchableSelect';
import { CountryPicker } from './CountryPicker';
import { type CountryOption } from './countries';

export interface ContactProfileDraft {
  accountType: 'personal' | 'business';
  companyName: string;
  country: string;
  dialCountryCode: string;
  phoneDialCode: string;
  phoneNumber: string;
  addressLine1: string;
  city: string;
  stateRegion: string;
  postalCode: string;
  acceptedTerms: boolean;
}

export const INITIAL_CONTACT_PROFILE: ContactProfileDraft = {
  accountType: 'personal',
  companyName: '',
  country: 'US',
  dialCountryCode: 'US',
  phoneDialCode: '+1',
  phoneNumber: '',
  addressLine1: '',
  city: '',
  stateRegion: '',
  postalCode: '',
  acceptedTerms: false,
};

interface ContactProfileFieldsProps {
  value: ContactProfileDraft;
  onChange: (updater: (prev: ContactProfileDraft) => ContactProfileDraft) => void;
  errors: Record<string, string>;
  onClearError: (field: string) => void;
}

function trimPhoneToBounds(raw: string, countryCode: string, dialCode: string): string {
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

export function ContactProfileFields({
  value,
  onChange,
  errors,
  onClearError,
}: ContactProfileFieldsProps) {
  const phoneBounds = getPhoneDigitBounds(value.dialCountryCode, value.phoneDialCode);
  const postalSpec = useMemo(() => getPostalCodeSpec(value.country), [value.country]);

  const [stateOptions, setStateOptions] = useState<SelectOption[]>([]);
  const [statesLoading, setStatesLoading] = useState(false);
  const [selectedStateCode, setSelectedStateCode] = useState('');

  const [cityOptions, setCityOptions] = useState<SelectOption[]>([]);
  const [citiesLoading, setCitiesLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setStatesLoading(true);
    fetch(`/api/locations/states?country=${encodeURIComponent(value.country)}`)
      .then((res) => res.json())
      .then((data: { states?: { code: string; name: string }[] }) => {
        if (cancelled) return;
        const list = (data.states ?? []).map((s) => ({
          value: s.name,
          label: s.name,
          code: s.code,
        }));
        setStateOptions(list);
        const match = list.find(
          (s) =>
            s.label.toLowerCase() === value.stateRegion.toLowerCase() ||
            (s.code && s.code.toLowerCase() === value.stateRegion.toLowerCase()),
        );
        setSelectedStateCode(match?.code ?? '');
      })
      .catch(() => {
        if (!cancelled) setStateOptions([]);
      })
      .finally(() => {
        if (!cancelled) setStatesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [value.country]);

  useEffect(() => {
    let cancelled = false;
    setCitiesLoading(true);
    const params = new URLSearchParams({ country: value.country });
    if (selectedStateCode) {
      params.set('state', selectedStateCode);
    }
    fetch(`/api/locations/cities?${params.toString()}`)
      .then((res) => res.json())
      .then((data: { cities?: { name: string }[] }) => {
        if (cancelled) return;
        const list = (data.cities ?? []).map((c) => ({
          value: c.name,
          label: c.name,
        }));
        setCityOptions(list);
      })
      .catch(() => {
        if (!cancelled) setCityOptions([]);
      })
      .finally(() => {
        if (!cancelled) setCitiesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [value.country, selectedStateCode]);

  function handleCountrySelect(selected: CountryOption) {
    setSelectedStateCode('');
    onChange((prev) => ({
      ...prev,
      country: selected.code,
      dialCountryCode: selected.code,
      phoneDialCode: selected.dialCode,
      phoneNumber: trimPhoneToBounds(prev.phoneNumber, selected.code, selected.dialCode),
      stateRegion: '',
      city: '',
      postalCode: trimPostalCodeToCountry(prev.postalCode, selected.code),
    }));
    onClearError('country');
    onClearError('phoneNumber');
    onClearError('stateRegion');
    onClearError('city');
    onClearError('postalCode');
  }

  function handleDialCountrySelect(selected: CountryOption) {
    onChange((prev) => ({
      ...prev,
      dialCountryCode: selected.code,
      phoneDialCode: selected.dialCode,
      phoneNumber: trimPhoneToBounds(prev.phoneNumber, selected.code, selected.dialCode),
    }));
    onClearError('phoneNumber');
  }

  function handlePhoneChange(raw: string) {
    onChange((prev) => ({
      ...prev,
      phoneNumber: trimPhoneToBounds(raw, prev.dialCountryCode, prev.phoneDialCode),
    }));
    onClearError('phoneNumber');
  }

  return (
    <div className="space-y-3">
      <div>
        <span className="mb-1 block text-[13px] font-medium leading-[18px] text-[#171717]">
          Account type
        </span>
        <div className="grid grid-cols-2 gap-1 rounded-[6px] border border-[#e5e5e5] bg-[#f4f4f5] p-1">
          {(['personal', 'business'] as const).map((type) => {
            const active = value.accountType === type;
            return (
              <button
                key={type}
                type="button"
                onClick={() => {
                  onChange((prev) => ({ ...prev, accountType: type }));
                  if (type === 'personal') onClearError('companyName');
                }}
                className={`h-8 rounded-[4px] text-[13px] font-medium capitalize transition-[background-color,color,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer ${
                  active
                    ? 'bg-white text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-[#525252] hover:text-[#171717]'
                }`}
              >
                {type}
              </button>
            );
          })}
        </div>
      </div>

      {value.accountType === 'business' && (
        <Input
          label="Company or organization"
          name="companyName"
          autoComplete="organization"
          placeholder="Acme Tech Inc."
          value={value.companyName}
          onChange={(e) => {
            const v = e.target.value;
            onChange((prev) => ({ ...prev, companyName: v }));
            onClearError('companyName');
          }}
          error={errors.companyName}
        />
      )}

      <CountryPicker
        mode="country"
        label="Country"
        selectedCountryCode={value.country}
        onSelect={handleCountrySelect}
        error={errors.country}
      />

      <div>
        <label
          htmlFor="profile-phone"
          className="mb-1 block text-[13px] font-medium leading-[18px] text-[#171717]"
        >
          Phone number
        </label>
        <div className="flex gap-2">
          <div className="w-[108px] shrink-0">
            <CountryPicker
              mode="dial"
              selectedCountryCode={value.dialCountryCode}
              onSelect={handleDialCountrySelect}
            />
          </div>
          <input
            id="profile-phone"
            type="tel"
            name="phoneNumber"
            autoComplete="tel-national"
            maxLength={phoneBounds.max + 4}
            placeholder="555 010 0199"
            value={value.phoneNumber}
            onChange={(e) => handlePhoneChange(e.target.value)}
            aria-invalid={Boolean(errors.phoneNumber)}
            className={`h-9 min-w-0 flex-1 rounded-[6px] border bg-white px-3 font-[family-name:var(--font-mono)] text-[13.5px] tabular-nums text-[#171717] placeholder:font-[family-name:var(--font-sans)] placeholder:text-[#a3a3a3] shadow-[0_1px_2px_rgba(0,0,0,0.03)] focus:outline-none ${
              errors.phoneNumber
                ? 'border-[#dc2626] focus:border-[#dc2626] focus:ring-2 focus:ring-[#dc2626]/10'
                : 'border-[#e5e5e5] hover:border-[#d4d4d4] focus:border-[#171717] focus:ring-2 focus:ring-[#171717]/8'
            }`}
          />
        </div>
        {errors.phoneNumber && (
          <p role="alert" className="mt-1.5 text-[12px] leading-[16px] text-[#dc2626]">
            {errors.phoneNumber}
          </p>
        )}
      </div>

      <Input
        label="Street address"
        name="addressLine1"
        autoComplete="street-address"
        placeholder="240 Market Street"
        value={value.addressLine1}
        onChange={(e) => {
          const v = e.target.value;
          onChange((prev) => ({ ...prev, addressLine1: v }));
          onClearError('addressLine1');
        }}
        error={errors.addressLine1}
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SearchableSelect
          label={isStateRequired(value.country) ? 'State / Region' : 'State / Region (optional)'}
          value={value.stateRegion}
          options={stateOptions}
          loading={statesLoading}
          placeholder="Select state"
          searchPlaceholder="Search state or region"
          onSelect={(option) => {
            setSelectedStateCode(option.code ?? '');
            onChange((prev) => ({
              ...prev,
              stateRegion: option.label,
              city: '',
            }));
            onClearError('stateRegion');
            onClearError('city');
          }}
          error={errors.stateRegion}
        />
        <SearchableSelect
          label="City"
          value={value.city}
          options={cityOptions}
          loading={citiesLoading}
          placeholder="Select city"
          searchPlaceholder="Search city"
          onSelect={(option) => {
            onChange((prev) => ({ ...prev, city: option.label }));
            onClearError('city');
          }}
          error={errors.city}
        />
        <Input
          label="Postal code"
          name="postalCode"
          autoComplete="postal-code"
          inputMode={postalSpec.numericOnly ? 'numeric' : 'text'}
          maxLength={postalSpec.max}
          placeholder={postalSpec.placeholder}
          value={value.postalCode}
          onChange={(e) => {
            const v = trimPostalCodeToCountry(e.target.value, value.country);
            onChange((prev) => ({ ...prev, postalCode: v }));
            onClearError('postalCode');
          }}
          onBlur={() => onChange((prev) => ({ ...prev, postalCode: normalizePostalCode(prev.postalCode, prev.country) }))}
          error={errors.postalCode}
        />
      </div>

      <div className="pt-0.5">
        <label className="flex cursor-pointer items-start gap-2.5 select-none">
          <span className="relative mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
            <input
              type="checkbox"
              checked={value.acceptedTerms}
              onChange={(e) => {
                const checked = e.target.checked;
                onChange((prev) => ({ ...prev, acceptedTerms: checked }));
                if (checked) onClearError('acceptedTerms');
              }}
              className="peer sr-only"
            />
            <span className="flex h-4 w-4 items-center justify-center rounded-[4px] border border-[#d4d4d4] bg-white transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] peer-checked:border-[#65a30d] peer-checked:bg-[#65a30d] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#65a30d]">
              {value.acceptedTerms && <Check className="h-3 w-3 text-white" strokeWidth={2} />}
            </span>
          </span>
          <span className="text-[12px] leading-[18px] text-[#525252]">
            I agree to the{' '}
            <span className="font-medium text-[#171717]">Terms of Service</span>,{' '}
            <span className="font-medium text-[#171717]">Privacy Policy</span>, and{' '}
            <span className="font-medium text-[#171717]">Domain Registration Agreement</span>
          </span>
        </label>
        {errors.acceptedTerms && (
          <p role="alert" className="mt-1.5 text-[12px] leading-[16px] text-[#dc2626]">
            {errors.acceptedTerms}
          </p>
        )}
      </div>
    </div>
  );
}
