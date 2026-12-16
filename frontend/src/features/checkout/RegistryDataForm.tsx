'use client';

import { Select } from '@/components/ui/ListSelect';
import React, { useState } from 'react';
import {
  CA_LEGAL_TYPES,
  REGISTRY_RULE_SUMMARY,
  US_NEXUS_CATEGORIES,
  US_PURPOSES,
  checkRegistryEligibility,
  registryRuleFor,
  type QuoteDto,
  type RegistrantProfile,
  type RegistryData,
} from '@zoiko/shared';
import { setQuoteRegistryData } from '@/lib/domain-api';

const EU_COUNTRIES: Record<string, string> = {
  AT: 'Austria', BE: 'Belgium', BG: 'Bulgaria', HR: 'Croatia', CY: 'Cyprus', CZ: 'Czechia', DK: 'Denmark',
  EE: 'Estonia', FI: 'Finland', FR: 'France', DE: 'Germany', GR: 'Greece', HU: 'Hungary', IE: 'Ireland',
  IT: 'Italy', LV: 'Latvia', LT: 'Lithuania', LU: 'Luxembourg', MT: 'Malta', NL: 'Netherlands', PL: 'Poland',
  PT: 'Portugal', RO: 'Romania', SK: 'Slovakia', SI: 'Slovenia', ES: 'Spain', SE: 'Sweden',
};

/** True when a quote still needs registry answers before it can be paid for. */
export function registryDataMissing(quote: QuoteDto, profile: RegistrantProfile): boolean {
  if (quote.operation !== 'REGISTER' && quote.operation !== 'TRANSFER') return false;
  if (!registryRuleFor(quote.domainName)) return false;
  return checkRegistryEligibility(quote.domainName, profile, quote.registryData).length > 0;
}

const selectCls =
  'mt-1 w-full rounded-[8px] border border-[#d4d4d4] bg-white px-3 py-2 text-[13px] text-[#171717] focus:border-[#65a30d] focus:outline-none';

/** Registry questions for .us / .ca / .eu, shown under the domain in checkout. */
export function RegistryDataForm({
  quote,
  profile,
  disabled,
  onSaved,
}: {
  quote: QuoteDto;
  profile: RegistrantProfile;
  disabled?: boolean;
  onSaved: (q: QuoteDto) => void;
}) {
  const rule = registryRuleFor(quote.domainName);
  const [data, setData] = useState<RegistryData>(quote.registryData ?? {});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!rule || (quote.operation !== 'REGISTER' && quote.operation !== 'TRANSFER')) return null;

  const problems = checkRegistryEligibility(quote.domainName, profile, quote.registryData);
  const complete = problems.length === 0;
  const needsForm = rule === 'us' || rule === 'ca' || (rule === 'eu' && !complete) || (rule === 'eu' && quote.registryData?.euCitizenship);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      onSaved(await setQuoteRegistryData(quote.quoteId, data));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save registry details');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className={`mt-3 rounded-[10px] border p-4 ${complete ? 'border-[#d9f99d] bg-[#f7fee7]' : 'border-[#fde68a] bg-[#fffbeb]'}`}
    >
      <p className="text-[12.5px] font-medium text-[#171717]">Registry requirements</p>
      <p className="mt-0.5 text-[12px] text-[#525252]">{REGISTRY_RULE_SUMMARY[rule]}</p>
      {needsForm && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {rule === 'us' && (
            <>
              <label className="text-[12px] text-[#404040]">
                Connection to the US
                <Select
                  className={selectCls}
                  value={data.usNexusCategory ?? ''}
                  disabled={disabled || saving}
                  onChange={(e) => setData((d) => ({ ...d, usNexusCategory: (e.target.value || undefined) as RegistryData['usNexusCategory'] }))}
                >
                  <option value="">Select…</option>
                  {Object.entries(US_NEXUS_CATEGORIES).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </Select>
              </label>
              <label className="text-[12px] text-[#404040]">
                Intended use
                <Select
                  className={selectCls}
                  value={data.usPurpose ?? ''}
                  disabled={disabled || saving}
                  onChange={(e) => setData((d) => ({ ...d, usPurpose: (e.target.value || undefined) as RegistryData['usPurpose'] }))}
                >
                  <option value="">Select…</option>
                  {Object.entries(US_PURPOSES).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </Select>
              </label>
            </>
          )}
          {rule === 'ca' && (
            <label className="text-[12px] text-[#404040] sm:col-span-2">
              Canadian legal type
              <Select
                className={selectCls}
                value={data.caLegalType ?? ''}
                disabled={disabled || saving}
                onChange={(e) => setData((d) => ({ ...d, caLegalType: (e.target.value || undefined) as RegistryData['caLegalType'] }))}
              >
                <option value="">Select…</option>
                {Object.entries(CA_LEGAL_TYPES).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </Select>
            </label>
          )}
          {rule === 'eu' && (
            <label className="text-[12px] text-[#404040] sm:col-span-2">
              EU citizenship (if you live outside the EU/EEA)
              <Select
                className={selectCls}
                value={data.euCitizenship ?? ''}
                disabled={disabled || saving}
                onChange={(e) => setData((d) => ({ ...d, euCitizenship: e.target.value || undefined }))}
              >
                <option value="">Select…</option>
                {Object.entries(EU_COUNTRIES).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </Select>
            </label>
          )}
          <div className="sm:col-span-2">
            <button
              type="button"
              onClick={() => void save()}
              disabled={disabled || saving}
              className="rounded-[8px] bg-[#111111] px-3.5 py-1.5 text-[12.5px] font-medium text-white disabled:opacity-50"
            >
              {saving ? 'Checking…' : 'Save registry details'}
            </button>
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-[12px] text-[#b91c1c]">{error}</p>}
      {!error && !complete && (
        <ul className="mt-2 list-disc pl-5 text-[12px] text-[#b45309]">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {complete && <p className="mt-2 text-[12px] font-medium text-[#4d7c0f]">Eligible. These details are sent to the registry with your registration.</p>}
    </div>
  );
}
