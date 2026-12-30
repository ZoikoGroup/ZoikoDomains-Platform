'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { zalfieApi } from '@/lib/zalfie-api';
import type { ZalfieBlock, ZalfieFlag, ZalfieFlagStatus } from '@/lib/zalfie-types';
import { SkeletonList } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';

const dateTime = (iso?: string | null) => (iso ? new Date(iso).toLocaleString() : '—');
const fieldClass = 'h-9 rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[13.5px] text-[#171717] focus:border-[#65a30d] focus:outline-none';

const KIND_LABEL: Record<ZalfieFlag['kind'], string> = {
  trial_ip_rate: 'Many free previews from one network',
  trial_budget: 'A free preview reached its AI cost cap',
  job_cost: 'One AI job cost more than usual',
  trial_spend: 'Free-preview spend passed the daily limit',
  blocked_attempt: 'A blocked network or domain tried to start a preview',
  dispute: 'A customer disputed a payment',
};

/** Plain-language summary of a flag's details. */
function describe(f: ZalfieFlag): string {
  const d = f.detail;
  const usd = (micros: unknown) => (typeof micros === 'number' ? `$${(micros / 1e6).toFixed(4)}` : '?');
  switch (f.kind) {
    case 'trial_ip_rate':
      return `${String(d.startedInLast24h ?? '?')} previews started from this network in 24 hours.`;
    case 'trial_budget':
      return `Spent ${usd(d.spentMicros)} against a cap of ${usd(d.capMicros)}.`;
    case 'job_cost':
      return `One job cost ${usd(d.vendorCostMicros)} (alert level ${usd(d.alertLevelMicros)}).`;
    case 'trial_spend':
      return `Today's free-preview spend ${usd(d.spentMicros)}, limit ${usd(d.limitMicros)}. Previews were paused.`;
    case 'blocked_attempt':
      return `Blocked by ${d.blockedBy === 'domain' ? 'domain name' : 'network'}.`;
    case 'dispute':
      return `Dispute ${String(d.disputeId ?? '')}${typeof d.reason === 'string' ? `, reason: ${d.reason}` : ''}. Respond in the Stripe dashboard.`;
  }
}

/** Support and Finance: things the system flagged, and the list of networks and domain names blocked from free previews. */
export function ZalfieAbusePanel({ onNotice, onError }: { onNotice: (m: string | null) => void; onError: (m: string | null) => void }) {
  const [flags, setFlags] = useState<ZalfieFlag[] | null>(null);
  const [blocks, setBlocks] = useState<ZalfieBlock[] | null>(null);
  const [status, setStatus] = useState<ZalfieFlagStatus>('open');
  const [kind, setKind] = useState<'domain' | 'ip_hash'>('domain');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const flagsPage = usePagination(flags ?? [], 10);
  const blocksPage = usePagination(blocks ?? [], 10);

  const load = useCallback(() => {
    setError(null);
    zalfieApi.adminFlags(status).then(setFlags).catch((e) => {
      setError(e instanceof Error ? e.message : 'Unable to load flags');
      onError(e instanceof Error ? e.message : 'Unable to load flags');
    });
    zalfieApi.adminBlocks().then(setBlocks).catch((e) => {
      setError(e instanceof Error ? e.message : 'Unable to load blocks');
      onError(e instanceof Error ? e.message : 'Unable to load blocks');
    });
  }, [status, onError]);
  useEffect(() => {
    load();
  }, [load]);

  async function run(fn: () => Promise<unknown>, done: string): Promise<boolean> {
    setBusy(true);
    onError(null);
    try {
      await fn();
      onNotice(done);
      load();
      return true;
    } catch (e) {
      onError(e instanceof Error ? e.message : 'That did not work');
      return false;
    } finally {
      setBusy(false);
    }
  }

  const block = (k: 'domain' | 'ip_hash', v: string, why: string) =>
    run(() => zalfieApi.adminAddBlock(k, v, why), 'Blocked. New free previews from it are refused.');

  return (
    <section className="space-y-8">
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold text-[#171717]">Flags</h2>
            <p className="text-[13px] text-[#737373]">Things the system noticed. Each is shown once. Mark it reviewed, or dismiss it if it is nothing.</p>
          </div>
          <label className="text-[12.5px] text-[#404040]">
            Show
            <select className={`${fieldClass} ml-2`} value={status} onChange={(e) => setStatus(e.target.value as ZalfieFlagStatus)}>
              <option value="open">Open</option>
              <option value="reviewed">Reviewed</option>
              <option value="dismissed">Dismissed</option>
            </select>
          </label>
        </div>
        {!flags ? (
          error ? <ErrorState message={error} onRetry={() => load()} /> : <SkeletonList rows={5} />
        ) : flags.length === 0 ? (
          <p className="text-[13px] text-[#737373]">Nothing here.</p>
        ) : (
          <ul className="space-y-2">
            {flagsPage.pageItems.map((f) => {
              const ip = f.kind === 'trial_ip_rate' && typeof f.detail.ipHash === 'string' ? f.detail.ipHash : null;
              return (
                <li key={f.flagId} className="rounded-[10px] border border-[#e5e5e5] bg-white p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-[13.5px] font-medium text-[#171717]">{KIND_LABEL[f.kind]}</p>
                      <p className="text-[12.5px] text-[#404040]">
                        {f.subject} · {describe(f)}
                      </p>
                      <p className="text-[11.5px] text-[#737373]">
                        {dateTime(f.createdAt)}
                        {f.reviewedBy ? ` · ${f.status} by ${f.reviewedBy} on ${dateTime(f.reviewedAt)}` : ''}
                      </p>
                    </div>
                    {f.status === 'open' && (
                      <div className="flex flex-wrap gap-2">
                        {ip && (
                          <Button variant="secondary" className="!h-8" disabled={busy} onClick={() => void block('ip_hash', ip, 'Too many free previews from one network')}>
                            Block this network
                          </Button>
                        )}
                        <Button variant="secondary" className="!h-8" disabled={busy} onClick={() => void run(() => zalfieApi.adminReviewFlag(f.flagId, 'reviewed'), 'Marked reviewed.')}>
                          Reviewed
                        </Button>
                        <Button variant="secondary" className="!h-8" disabled={busy} onClick={() => void run(() => zalfieApi.adminReviewFlag(f.flagId, 'dismissed'), 'Dismissed.')}>
                          Dismiss
                        </Button>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {flags && flags.length > 0 && (
          <Pagination page={flagsPage.page} pageCount={flagsPage.pageCount} onPageChange={flagsPage.setPage} total={flagsPage.total} from={flagsPage.from} to={flagsPage.to} label="flags" />
        )}
      </div>

      <div className="space-y-3">
        <div>
          <h2 className="text-[16px] font-semibold text-[#171717]">Blocked from free previews</h2>
          <p className="text-[13px] text-[#737373]">
            A blocked network or domain name cannot start a free preview. Previews that already started, and paid sites, are not affected. Networks are kept only as one-way codes, never as addresses.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select className={fieldClass} value={kind} onChange={(e) => setKind(e.target.value as 'domain' | 'ip_hash')}>
            <option value="domain">Domain name</option>
            <option value="ip_hash">Network code</option>
          </select>
          <input
            className={`${fieldClass} min-w-[220px] flex-1`}
            placeholder={kind === 'domain' ? 'example.com' : 'Network code from a flag'}
            maxLength={255}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <input className={`${fieldClass} min-w-[220px] flex-1`} placeholder="Reason (kept in the audit log)" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          <Button
            variant="primary"
            disabled={busy || !value.trim() || reason.trim().length < 3}
            onClick={() =>
              void block(kind, value.trim(), reason.trim()).then((ok) => {
                if (ok) {
                  setValue('');
                  setReason('');
                }
              })
            }
          >
            Block
          </Button>
        </div>
        {!blocks ? (
          error ? <ErrorState message={error} onRetry={() => load()} /> : null
        ) : blocks.length === 0 ? (
          <p className="text-[13px] text-[#737373]">Nothing is blocked.</p>
        ) : (
          <div className="overflow-x-auto rounded-[10px] border border-[#e5e5e5] bg-white">
            <table className="w-full text-left text-[13px]">
              <thead className="bg-[#fafafa] text-[12px] text-[#737373]">
                <tr>
                  <th className="px-3 py-2 font-medium">Type</th>
                  <th className="px-3 py-2 font-medium">Value</th>
                  <th className="px-3 py-2 font-medium">Reason</th>
                  <th className="px-3 py-2 font-medium">By</th>
                  <th className="px-3 py-2 font-medium">When</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {blocksPage.pageItems.map((b) => (
                  <tr key={b.blockId} className="border-t border-[#f0f0f0]">
                    <td className="px-3 py-2">{b.kind === 'domain' ? 'Domain' : 'Network'}</td>
                    <td className="px-3 py-2 font-mono text-[12px]">{b.kind === 'ip_hash' ? `${b.value.slice(0, 16)}…` : b.value}</td>
                    <td className="px-3 py-2">{b.reason}</td>
                    <td className="px-3 py-2">{b.createdBy}</td>
                    <td className="px-3 py-2">{dateTime(b.createdAt)}</td>
                    <td className="px-3 py-2 text-right">
                      <Button variant="secondary" className="!h-8" disabled={busy} onClick={() => void run(() => zalfieApi.adminRemoveBlock(b.blockId), 'Unblocked.')}>
                        Unblock
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-3">
              <Pagination page={blocksPage.page} pageCount={blocksPage.pageCount} onPageChange={blocksPage.setPage} total={blocksPage.total} from={blocksPage.from} to={blocksPage.to} label="blocks" />
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
