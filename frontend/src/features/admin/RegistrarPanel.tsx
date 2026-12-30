'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  fetchRegistrarCalls,
  fetchRegistrarOverview,
  saveRegistrarThresholds,
  syncRegistrarDomain,
  type RegistrarCall,
  type RegistrarOverview,
  type RegistrarSyncResult,
} from '@/lib/admin-api';
import { Button } from '@/components/ui/Button';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';

const dateTime = (iso?: string | null) => (iso ? new Date(iso).toLocaleString() : '—');
const ms = (n: number) => (n < 1000 ? `${n} ms` : `${(n / 1000).toFixed(1)} s`);
const fieldClass =
  'h-9 w-full rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[13.5px] text-[#171717] focus:border-[#65a30d] focus:outline-none';

const FIELD_LABEL: Record<RegistrarSyncResult['changes'][number]['field'], string> = {
  expiresAt: 'Expiry date',
  registrarLock: 'Transfer lock',
  autoRenew: 'Auto-renew',
  nameservers: 'Nameservers',
  lifecycleState: 'Status',
};

function showValue(field: RegistrarSyncResult['changes'][number]['field'], v: unknown): string {
  if (v === null || v === undefined || v === '') return 'none';
  if (field === 'expiresAt') return new Date(String(v)).toLocaleDateString();
  if (field === 'nameservers') return (v as string[]).join(', ') || 'none';
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  return String(v);
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'bad' }) {
  return (
    <div className="rounded-[10px] border border-[#e5e5e5] bg-white px-4 py-3">
      <p className="text-[12px] text-[#737373]">{label}</p>
      <p className={`mt-0.5 text-[18px] font-semibold ${tone === 'bad' ? 'text-[#b91c1c]' : 'text-[#171717]'}`}>{value}</p>
    </div>
  );
}

/** Admin: registrar (Openprovider) API log, balance and alert limits, and force-sync of a domain. */
export function RegistrarPanel({
  onError,
  onNotice,
  refreshTrigger,
}: {
  onError: (message: string | null) => void;
  onNotice: (message: string | null) => void;
  refreshTrigger?: number;
}) {
  const [overview, setOverview] = useState<RegistrarOverview | null>(null);
  const [calls, setCalls] = useState<RegistrarCall[] | null>(null);
  const [filter, setFilter] = useState<'all' | 'failed' | 'slow'>('failed');
  const [loading, setLoading] = useState(false);

  const [warn, setWarn] = useState('');
  const [critical, setCritical] = useState('');
  const [savingLimits, setSavingLimits] = useState(false);

  const [domain, setDomain] = useState('');
  const [reason, setReason] = useState('');
  const [syncBusy, setSyncBusy] = useState<'preview' | 'apply' | null>(null);
  const [preview, setPreview] = useState<RegistrarSyncResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (refreshBalance = false) => {
      setLoading(true);
      setError(null);
      try {
        const [o, c] = await Promise.all([fetchRegistrarOverview(refreshBalance), fetchRegistrarCalls(filter)]);
        setOverview(o);
        setCalls(c);
        setWarn(o.thresholds.warnBelow === null ? '' : String(o.thresholds.warnBelow));
        setCritical(o.thresholds.criticalBelow === null ? '' : String(o.thresholds.criticalBelow));
        onError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load registrar diagnostics');
        onError(err instanceof Error ? err.message : 'Unable to load registrar diagnostics');
      } finally {
        setLoading(false);
      }
    },
    [filter, onError],
  );

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, refreshTrigger]);

  async function saveLimits() {
    const parse = (s: string) => (s.trim() === '' ? null : Number(s));
    const w = parse(warn);
    const c = parse(critical);
    if ((w !== null && !Number.isFinite(w)) || (c !== null && !Number.isFinite(c))) {
      onError('Enter the amounts as numbers, or leave a field empty to switch that alert off.');
      return;
    }
    setSavingLimits(true);
    onError(null);
    try {
      await saveRegistrarThresholds(w, c);
      onNotice('Balance alert limits saved.');
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to save the alert limits');
    } finally {
      setSavingLimits(false);
    }
  }

  async function sync(apply: boolean) {
    setSyncBusy(apply ? 'apply' : 'preview');
    onError(null);
    try {
      const r = await syncRegistrarDomain(domain.trim(), apply, apply ? reason.trim() : undefined);
      setPreview(r);
      if (apply) {
        onNotice(`${r.domainName} was updated from the registrar.`);
        setReason('');
        await load();
      }
    } catch (err) {
      setPreview(null);
      onError(err instanceof Error ? err.message : 'Unable to sync the domain');
    } finally {
      setSyncBusy(null);
    }
  }

  const callsPage = usePagination(calls ?? [], 10);

  if (!overview) return loading ? <SkeletonTable rows={5} cols={4} /> : error ? <ErrorState message={error} onRetry={() => void load()} /> : <p className="text-[13.5px] text-[#737373]">No data.</p>;
  const { stats, balance } = overview;
  const failRate = stats.total ? Math.round((stats.failed / stats.total) * 100) : 0;
  const lowLevel =
    balance.available && overview.thresholds.criticalBelow !== null && balance.amount <= overview.thresholds.criticalBelow
      ? 'critical'
      : balance.available && overview.thresholds.warnBelow !== null && balance.amount <= overview.thresholds.warnBelow
        ? 'warn'
        : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-[#737373]">Registrar account: {overview.accountId ?? 'not connected'}. The last 24 hours of calls are summarised below.</p>
        <Button variant="secondary" onClick={() => void load(true)} loading={loading} loadingText="Refreshing">
          Refresh
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="API calls (24h)" value={String(stats.total)} />
        <Stat label="Failed" value={`${stats.failed}${stats.total ? ` (${failRate}%)` : ''}`} tone={failRate >= 20 ? 'bad' : undefined} />
        <Stat label="Average / slowest 5%" value={`${ms(stats.avgMs)} / ${ms(stats.p95Ms)}`} />
        <Stat label="Slowest call" value={ms(stats.maxMs)} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-4">
          <h3 className="text-[14.5px] font-semibold text-[#171717]">Account balance</h3>
          {balance.available ? (
            <>
              <p className={`mt-1 text-[22px] font-semibold ${lowLevel === 'critical' ? 'text-[#b91c1c]' : lowLevel === 'warn' ? 'text-[#92400e]' : 'text-[#171717]'}`}>
                {balance.amount.toFixed(2)} {balance.currency}
              </p>
              {balance.reserved !== undefined && (
                <p className="mt-0.5 text-[12.5px] text-[#737373]">
                  Reserved {balance.reserved.toFixed(2)} {balance.currency} · Available{' '}
                  <span className="font-medium text-[#171717]">
                    {(balance.amount - balance.reserved).toFixed(2)} {balance.currency}
                  </span>
                </p>
              )}
            </>
          ) : (
            <p className="mt-1 text-[13px] text-[#737373]">Balance unavailable. {balance.reason}</p>
          )}
          {lowLevel && <p className="mt-1 text-[12.5px] font-medium text-[#b91c1c]">{lowLevel === 'critical' ? 'Critically low. Top up now.' : 'Running low. Top up soon.'}</p>}
          <div className="mt-3 border-t border-[#f0f0f0] pt-3">
            <p className="text-[12.5px] text-[#737373]">An email goes to the alert address (at most once a day) when the balance falls to these amounts. Leave a field empty to turn that alert off.</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <label className="text-[12px] text-[#525252]">
                Warn at or below
                <input value={warn} onChange={(e) => setWarn(e.target.value)} inputMode="decimal" placeholder="e.g. 200" disabled={!overview.canManage} className={`${fieldClass} mt-1`} />
              </label>
              <label className="text-[12px] text-[#525252]">
                Critical at or below
                <input value={critical} onChange={(e) => setCritical(e.target.value)} inputMode="decimal" placeholder="e.g. 50" disabled={!overview.canManage} className={`${fieldClass} mt-1`} />
              </label>
            </div>
            {overview.canManage ? (
              <div className="mt-2">
                <Button type="button" loading={savingLimits} loadingText="Saving" onClick={() => void saveLimits()}>
                  Save limits
                </Button>
              </div>
            ) : (
              <p className="mt-2 text-[12px] text-[#737373]">Only a super admin can change these.</p>
            )}
          </div>
        </div>

        <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-4">
          <h3 className="text-[14.5px] font-semibold text-[#171717]">Sync a domain from the registrar</h3>
          <p className="mt-0.5 text-[12.5px] text-[#737373]">Reads the domain live from the registrar, shows what differs from our records, and lets you save the registrar&apos;s values.</p>
          {overview.canManage ? (
            <div className="mt-3 space-y-2">
              <div className="flex gap-2">
                <input value={domain} onChange={(e) => { setDomain(e.target.value); setPreview(null); }} placeholder="example.com" aria-label="Domain name" className={fieldClass} />
                <Button type="button" variant="secondary" loading={syncBusy === 'preview'} loadingText="Checking" disabled={syncBusy !== null || domain.trim().length < 3} onClick={() => void sync(false)}>
                  Check
                </Button>
              </div>
              {preview &&
                (preview.notHeldByRegistrar ? (
                  <p className="rounded-[8px] bg-[#fef3c7] px-3 py-2 text-[12.5px] text-[#92400e]">The registrar account does not hold {preview.domainName}. Nothing was changed.</p>
                ) : preview.changes.length === 0 ? (
                  <p className="rounded-[8px] bg-[#dcfce7] px-3 py-2 text-[12.5px] text-[#166534]">{preview.domainName} already matches the registrar.</p>
                ) : (
                  <div className="space-y-2">
                    <ul className="divide-y divide-[#f0f0f0] rounded-[8px] border border-[#e5e5e5] text-[13px]">
                      {preview.changes.map((c) => (
                        <li key={c.field} className="px-3 py-2">
                          <span className="font-medium text-[#171717]">{FIELD_LABEL[c.field]}</span>
                          <span className="block text-[12.5px] text-[#737373]">
                            Ours: {showValue(c.field, c.ours)} → Registrar: <span className="font-medium text-[#171717]">{showValue(c.field, c.registrar)}</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                    {preview.applied ? (
                      <p className="text-[12.5px] font-medium text-[#166534]">Saved.</p>
                    ) : (
                      <>
                        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (kept in the audit log)" aria-label="Reason" maxLength={500} className={fieldClass} />
                        <Button type="button" loading={syncBusy === 'apply'} loadingText="Saving" disabled={syncBusy !== null || reason.trim().length < 3} onClick={() => void sync(true)}>
                          Save the registrar&apos;s values
                        </Button>
                      </>
                    )}
                  </div>
                ))}
            </div>
          ) : (
            <p className="mt-3 text-[12.5px] text-[#737373]">Only a super admin can sync a domain.</p>
          )}
        </div>
      </div>

      {stats.byOperation.length > 0 && (
        <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-4">
          <h3 className="text-[14.5px] font-semibold text-[#171717]">By operation (24h)</h3>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[480px] text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#e5e5e5] text-[12px] uppercase tracking-wide text-[#737373]">
                  <th className="py-2 pr-3">Operation</th>
                  <th className="py-2 pr-3">Calls</th>
                  <th className="py-2 pr-3">Failed</th>
                  <th className="py-2">Average</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f0f0]">
                {stats.byOperation.map((o) => (
                  <tr key={o.operation}>
                    <td className="py-2 pr-3 font-[family-name:var(--font-mono)] text-[12.5px] text-[#171717]">{o.operation}</td>
                    <td className="py-2 pr-3">{o.total}</td>
                    <td className={`py-2 pr-3 ${o.failed ? 'font-medium text-[#b91c1c]' : ''}`}>{o.failed}</td>
                    <td className="py-2">{ms(o.avgMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-[14.5px] font-semibold text-[#171717]">API call log</h3>
          <div className="inline-flex rounded-[8px] border border-[#e5e5e5] bg-white p-0.5 text-[13px]">
            {(
              [
                ['failed', 'Failed'],
                ['slow', 'Slow (2 s+)'],
                ['all', 'All'],
              ] as const
            ).map(([id, label]) => (
              <button key={id} type="button" onClick={() => setFilter(id)} className={`rounded-[6px] px-3 py-1 font-medium transition-colors ${filter === id ? 'bg-[#ecfccb] text-[#3f6212]' : 'text-[#525252] hover:text-[#171717]'}`}>
                {label}
              </button>
            ))}
          </div>
        </div>
        {!overview.loggingAvailable ? (
          <p className="mt-3 text-[13px] text-[#737373]">This registrar connection does not record API calls (the test registrar is in use).</p>
        ) : calls === null ? (
          <SkeletonTable rows={4} cols={4} />
        ) : calls.length === 0 ? (
          <p className="mt-3 text-[13px] text-[#737373]">{filter === 'failed' ? 'No failed calls recorded.' : filter === 'slow' ? 'No slow calls recorded.' : 'No calls recorded yet.'} Calls are kept for 14 days.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#e5e5e5] text-[12px] uppercase tracking-wide text-[#737373]">
                  <th className="py-2 pr-3">When</th>
                  <th className="py-2 pr-3">Operation</th>
                  <th className="py-2 pr-3">Result</th>
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2">Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f0f0]">
                {callsPage.pageItems.map((c) => (
                  <tr key={c.logId} className="align-top">
                    <td className="py-2 pr-3 whitespace-nowrap text-[12.5px] text-[#525252]">{dateTime(c.at)}</td>
                    <td className="py-2 pr-3 font-[family-name:var(--font-mono)] text-[12.5px] text-[#171717]">{c.operation}</td>
                    <td className="py-2 pr-3">
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-[11.5px] font-medium ${c.ok ? 'bg-[#dcfce7] text-[#166534]' : 'bg-[#fef2f2] text-[#b91c1c]'}`}>{c.ok ? 'OK' : c.status ? `Failed (${c.status})` : 'Failed'}</span>
                    </td>
                    <td className={`py-2 pr-3 whitespace-nowrap ${c.durationMs >= 2000 ? 'font-medium text-[#92400e]' : ''}`}>{ms(c.durationMs)}</td>
                    <td className="py-2 break-words text-[12.5px] text-[#525252]">{c.error ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination
              page={callsPage.page}
              pageCount={callsPage.pageCount}
              onPageChange={callsPage.setPage}
              total={callsPage.total}
              from={callsPage.from}
              to={callsPage.to}
              label="calls"
            />
          </div>
        )}
      </div>
    </div>
  );
}
