'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type { DnsMovePreviewDto, DnsMoveResultDto } from '@zoiko/shared';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Loader } from '@/components/ui/Loader';
import { moveDnsToZoiko, previewDnsMove } from '@/lib/domain-dns-api';

type Row = DnsMovePreviewDto['records'][number];
const keyOf = (r: Row) => `${r.type}|${r.name}|${r.value}|${r.priority ?? ''}`;

/**
 * Two-step move: scan the current DNS host, let the customer review the records,
 * then copy them into Zoiko DNS and switch nameservers (the server verifies first).
 */
export function MoveDnsToZoikoModal({
  domainId,
  onClose,
  onMoved,
}: {
  domainId: string;
  onClose: () => void;
  onMoved: (result: DnsMoveResultDto) => void;
}) {
  const [preview, setPreview] = useState<DnsMovePreviewDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmed, setConfirmed] = useState(false);
  const [moving, setMoving] = useState(false);
  const [result, setResult] = useState<DnsMoveResultDto | null>(null);

  useEffect(() => {
    let live = true;
    previewDnsMove(domainId)
      .then((p) => {
        if (!live) return;
        setPreview(p);
        setSelected(new Set(p.records.filter((r) => !r.problem).map(keyOf)));
      })
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : 'Scan failed'));
    return () => {
      live = false;
    };
  }, [domainId]);

  const chosen = useMemo(
    () => (preview ? preview.records.filter((r) => !r.problem && selected.has(keyOf(r))) : []),
    [preview, selected],
  );

  function toggle(r: Row) {
    setSelected((prev) => {
      const next = new Set(prev);
      const k = keyOf(r);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  }

  async function handleMove() {
    setMoving(true);
    setError(null);
    try {
      const res = await moveDnsToZoiko(domainId, {
        confirm: true,
        records: chosen.map((r) => ({ type: r.type, name: r.name, value: r.value, ttl: r.ttl, priority: r.priority })),
      });
      setResult(res);
      onMoved(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Move failed');
    } finally {
      setMoving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4" role="dialog" aria-modal="true">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-[12px] bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-[#eeeeee] px-6 py-4">
          <h2 className="text-[16px] font-semibold text-[#171717]">Move DNS to Zoiko</h2>
          <button type="button" onClick={onClose} disabled={moving} aria-label="Close" className="text-[#737373] hover:text-[#171717]">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 text-[13.5px] text-[#525252]">
          {result ? (
            <div className="flex flex-col items-center py-8 text-center">
              <CheckCircle2 className="h-10 w-10 text-[#4d7c0f]" />
              <p className="mt-3 text-[15px] font-semibold text-[#171717]">{result.domainName} now uses Zoiko DNS</p>
              <p className="mt-1">
                {result.recordsCopied} record{result.recordsCopied === 1 ? '' : 's'} copied
                {result.verified ? ' and checked on the Zoiko nameservers' : ''}. The nameserver change can take up to
                24–48 hours to reach everyone; your site and email keep working during that time because both hosts
                give the same answers.
              </p>
            </div>
          ) : !preview && !error ? (
            <div className="flex flex-col items-center py-10">
              <Loader />
              <p className="mt-3">Reading the records from your current DNS host… this takes about 15 seconds.</p>
            </div>
          ) : preview?.alreadyOnZoiko ? (
            <p className="py-6">This domain already uses Zoiko DNS. There is nothing to move.</p>
          ) : preview ? (
            <>
              <p>
                Current nameservers:{' '}
                <span className="font-[family-name:var(--font-mono)] text-[#171717]">
                  {preview.currentNameservers.join(', ') || 'unknown'}
                </span>
              </p>
              {!preview.authoritative && (
                <p className="mt-2 text-[#b45309]">
                  We could not reach your current DNS host directly, so these records came from public DNS. Check them
                  carefully.
                </p>
              )}
              <div className="mt-3 flex gap-2 rounded-[8px] border border-[#fde68a] bg-[#fffbeb] p-3 text-[13px] text-[#92400e]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  DNS hosts don&apos;t let anyone download a full list of records, so we checked the common names. Compare
                  this list with your current DNS panel and add anything missing after the move (for example unusual
                  subdomains).
                  {preview.wildcard && ' A wildcard (*) record was found, so names that only matched it are left out.'}
                </span>
              </div>

              <table className="mt-4 w-full text-left text-[13px]">
                <thead className="text-[12px] uppercase text-[#737373]">
                  <tr>
                    <th className="w-8 py-2" />
                    <th className="py-2">Type</th>
                    <th className="py-2">Name</th>
                    <th className="py-2">Value</th>
                    <th className="py-2">TTL</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.records.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-4 text-center">No records were found.</td>
                    </tr>
                  )}
                  {preview.records.map((r) => (
                    <tr key={keyOf(r)} className="border-t border-[#f0f0f0] align-top">
                      <td className="py-2">
                        <input
                          type="checkbox"
                          disabled={!!r.problem}
                          checked={!r.problem && selected.has(keyOf(r))}
                          onChange={() => toggle(r)}
                          aria-label={`Copy ${r.type} ${r.name}`}
                        />
                      </td>
                      <td className="py-2 font-medium text-[#171717]">{r.type}</td>
                      <td className="py-2 font-[family-name:var(--font-mono)]">{r.name}</td>
                      <td className="break-all py-2 font-[family-name:var(--font-mono)]">
                        {r.priority !== null ? `${r.priority} ` : ''}
                        {r.value}
                        {r.problem && <div className="font-sans text-[12px] text-[#b91c1c]">Can&apos;t copy: {r.problem}</div>}
                      </td>
                      <td className="py-2">{r.ttl}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {preview.zoneRecords.length > 0 && (
                <p className="mt-4 text-[13px]">
                  Your Zoiko DNS zone already has {preview.zoneRecords.length} record
                  {preview.zoneRecords.length === 1 ? '' : 's'}. They will be replaced by the list above.
                </p>
              )}

              <label className="mt-4 flex items-start gap-2 text-[13px] text-[#171717]">
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5" />
                I checked this list against my current DNS host. Copy {chosen.length} record{chosen.length === 1 ? '' : 's'} and
                switch my nameservers to Zoiko.
              </label>
            </>
          ) : null}

          {error && <p className="mt-4 rounded-[8px] bg-[#fef2f2] p-3 text-[13px] text-[#b91c1c]">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-[#eeeeee] px-6 py-4">
          <Button variant="secondary" onClick={onClose} disabled={moving}>
            {result ? 'Done' : 'Cancel'}
          </Button>
          {!result && preview && !preview.alreadyOnZoiko && (
            <Button onClick={handleMove} disabled={!confirmed || moving}>
              {moving ? 'Moving… (checking Zoiko DNS)' : 'Move DNS to Zoiko'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
