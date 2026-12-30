'use client';

import React, { useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { bulkUpdateDomainSettings, type BulkDomainSettingsResult } from '@/lib/domain-api';

type Patch = { autoRenew?: boolean; registrarLock?: boolean; dnssecEnabled?: boolean; privacyEnabled?: boolean };

/** One setting the bulk bar can change, with an on/off pair. */
const ACTIONS: Array<{ label: string; on: Patch; off: Patch; onLabel: string; offLabel: string }> = [
  { label: 'Auto-renew', on: { autoRenew: true }, off: { autoRenew: false }, onLabel: 'On', offLabel: 'Off' },
  { label: 'Privacy', on: { privacyEnabled: true }, off: { privacyEnabled: false }, onLabel: 'On', offLabel: 'Off' },
  { label: 'Transfer lock', on: { registrarLock: true }, off: { registrarLock: false }, onLabel: 'Lock', offLabel: 'Unlock' },
  { label: 'DNSSEC', on: { dnssecEnabled: true }, off: { dnssecEnabled: false }, onLabel: 'On', offLabel: 'Off' },
];

/**
 * Sticky action bar shown when one or more domains are selected on the My Domains list. Applies a
 * single settings change to every selected domain via the bulk endpoint and reports how many
 * succeeded or failed; a per-domain failure (e.g. a TLD that forbids privacy) never blocks the rest.
 */
export function BulkActionsBar({
  selectedIds,
  onClear,
  onApplied,
  nameFor,
}: {
  selectedIds: string[];
  onClear: () => void;
  onApplied: () => void;
  /** Maps a domainId to its display name, for the failure summary. */
  nameFor: (id: string) => string;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<BulkDomainSettingsResult | null>(null);

  const count = selectedIds.length;

  async function apply(key: string, patch: Patch) {
    if (busy || count === 0) return;
    setBusy(key);
    setResult(null);
    try {
      const res = await bulkUpdateDomainSettings(selectedIds, patch);
      setResult(res);
      onApplied();
    } catch (err) {
      setResult({
        results: selectedIds.map((domainId) => ({
          domainId,
          status: 'FAILED' as const,
          error: err instanceof Error ? err.message : 'Update failed',
        })),
        updated: [],
      });
    } finally {
      setBusy(null);
    }
  }

  const failed = result?.results.filter((r) => r.status === 'FAILED') ?? [];
  const succeeded = result?.results.filter((r) => r.status === 'UPDATED').length ?? 0;

  return (
    <div className="sticky bottom-4 z-20 mt-4 rounded-[12px] border border-[#d4d4d4] bg-white p-3 shadow-[0_8px_24px_rgba(0,0,0,0.12)]">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="text-[13px] font-semibold text-[#171717]">
          {count} selected
        </span>
        <button
          type="button"
          onClick={onClear}
          className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#737373] hover:text-[#171717]"
        >
          <X className="h-3.5 w-3.5" /> Clear
        </button>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {ACTIONS.map((a) => (
            <div key={a.label} className="flex items-center gap-1.5">
              <span className="text-[12px] text-[#6b7280]">{a.label}</span>
              <div className="inline-flex overflow-hidden rounded-[7px] border border-[#e5e5e5]">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void apply(`${a.label}-on`, a.on)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-medium text-[#171717] transition-colors hover:bg-[#f5f5f5] disabled:opacity-50"
                >
                  {busy === `${a.label}-on` && <Loader2 className="h-3 w-3 animate-spin" />}
                  {a.onLabel}
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void apply(`${a.label}-off`, a.off)}
                  className="inline-flex items-center gap-1 border-l border-[#e5e5e5] px-2.5 py-1 text-[12px] font-medium text-[#171717] transition-colors hover:bg-[#f5f5f5] disabled:opacity-50"
                >
                  {busy === `${a.label}-off` && <Loader2 className="h-3 w-3 animate-spin" />}
                  {a.offLabel}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {result && (
        <div className="mt-2.5 border-t border-[#f0f0f0] pt-2.5 text-[12.5px]">
          {succeeded > 0 && (
            <p className="text-[#15803d]">
              {succeeded} domain{succeeded === 1 ? '' : 's'} updated.
            </p>
          )}
          {failed.length > 0 && (
            <div className="mt-1 text-[#b91c1c]">
              <p className="font-medium">
                {failed.length} could not be changed:
              </p>
              <ul className="mt-0.5 list-disc space-y-0.5 pl-4">
                {failed.slice(0, 6).map((f) => (
                  <li key={f.domainId}>
                    <span className="font-[family-name:var(--font-mono)]">{nameFor(f.domainId)}</span>
                    {f.error ? ` — ${f.error}` : ''}
                  </li>
                ))}
                {failed.length > 6 && <li>…and {failed.length - 6} more.</li>}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
