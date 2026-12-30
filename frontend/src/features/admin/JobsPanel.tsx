'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  fetchJobsOverview,
  recheckOperation,
  retryRenewal,
  runJobsNow,
  type FailedRenewal,
  type JobRun,
  type JobStep,
  type JobsOverview,
  type StuckOperation,
} from '@/lib/admin-api';
import { Button } from '@/components/ui/Button';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';

const dateTime = (iso?: string | null) => (iso ? new Date(iso).toLocaleString() : '—');
const fieldClass =
  'h-9 w-full rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[13.5px] text-[#171717] focus:border-[#65a30d] focus:outline-none';

const STEP_LABEL: Record<JobStep, string> = {
  reconcile: 'Check stuck registrations',
  transfers: 'Check pending transfers',
  'auto-renew': 'Automatic renewals',
  reminders: 'Expiry reminders',
  'expiry-sync': 'Sync expiry dates',
  'registrant-verification': 'Verification reminders',
  'auto-park': 'Parked pages',
  'website-cleanup': 'Website clean-up (expired domains)',
  'settle-payments': 'Settle card holds',
  'mail-billing': 'Email plan billing',
  'zalfie-credits': 'Zalfie monthly credits',
  'zalfie-billing': 'Zalfie renewals and plan expiry',
  'zalfie-controls': 'Zalfie free-preview spend check and old draft clean-up',
  'own-domains': 'Own email domain checks',
  invoices: 'Issue invoices',
  'email-outbox': 'Retry failed emails',
};
/** The steps worth a button of their own; the full pass covers all of them. */
const QUICK_STEPS: JobStep[] = ['auto-renew', 'expiry-sync', 'reminders', 'transfers', 'reconcile', 'email-outbox'];

const RENEWAL_REASON: Record<string, string> = {
  NO_PAYMENT_METHOD: 'No saved card',
  PAYMENT_FAILED: 'Card declined',
  REGISTRAR_FAILED: 'Registry refused',
  ERROR: 'Unexpected error',
};

const RUN_STATUS: Record<JobRun['status'], { label: string; style: string }> = {
  OK: { label: 'Completed', style: 'bg-[#dcfce7] text-[#166534]' },
  ERRORS: { label: 'Completed with errors', style: 'bg-[#fef3c7] text-[#92400e]' },
  FAILED: { label: 'Failed', style: 'bg-[#fef2f2] text-[#b91c1c]' },
};

function describeSummary(summary: Record<string, unknown>): string {
  const parts: string[] = [];
  const n = (k: string) => (typeof summary[k] === 'number' ? (summary[k] as number) : 0);
  const renew = (summary.autoRenew ?? {}) as Record<string, number>;
  const renewed = renew.RENEWED ?? 0;
  const failed = Object.entries(renew).filter(([k]) => !k.startsWith('SKIPPED') && k !== 'RENEWED' && k !== 'PENDING').reduce((a, [, v]) => a + v, 0);
  if (renewed) parts.push(`${renewed} renewed`);
  if (failed) parts.push(`${failed} renewal${failed === 1 ? '' : 's'} failed`);
  if (n('reconciled')) parts.push(`${n('reconciled')} stuck order${n('reconciled') === 1 ? '' : 's'} checked`);
  if (n('transfersChecked')) parts.push(`${n('transfersChecked')} transfer${n('transfersChecked') === 1 ? '' : 's'} checked`);
  if (n('remindersSent')) parts.push(`${n('remindersSent')} reminder${n('remindersSent') === 1 ? '' : 's'} sent`);
  if (n('expirySynced')) parts.push(`${n('expirySynced')} expiry date${n('expirySynced') === 1 ? '' : 's'} synced`);
  if (n('paymentsSettled')) parts.push(`${n('paymentsSettled')} card hold${n('paymentsSettled') === 1 ? '' : 's'} settled`);
  if (n('emailsRetried')) parts.push(`${n('emailsRetried')} email${n('emailsRetried') === 1 ? '' : 's'} re-sent`);
  if (n('invoicesIssued')) parts.push(`${n('invoicesIssued')} invoice${n('invoicesIssued') === 1 ? '' : 's'} issued`);
  if (n('mailRenewed')) parts.push(`${n('mailRenewed')} email plan${n('mailRenewed') === 1 ? '' : 's'} renewed`);
  if (n('mailRenewalsFailed')) parts.push(`${n('mailRenewalsFailed')} email plan renewal${n('mailRenewalsFailed') === 1 ? '' : 's'} failed`);
  if (n('domainsParked')) parts.push(`${n('domainsParked')} parked`);
  if (n('verificationReminders')) parts.push(`${n('verificationReminders')} verification reminder${n('verificationReminders') === 1 ? '' : 's'}`);
  return parts.length > 0 ? parts.join(' · ') : 'Nothing needed doing';
}

function RenewalRow({ item, canRun, onDone, onError }: { item: FailedRenewal; canRun: boolean; onDone: (m: string) => void; onError: (m: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  async function retry() {
    setBusy(true);
    onError(null);
    try {
      const r = await retryRenewal(item.domainId, item.tenantId, reason.trim());
      setOpen(false);
      setReason('');
      onDone(
        r.outcome === 'RENEWED'
          ? `${item.domainName} was renewed.`
          : r.outcome === 'PENDING'
            ? `${item.domainName}: the registry has not confirmed yet. It will be checked automatically.`
            : `${item.domainName} could not be renewed (${RENEWAL_REASON[r.outcome] ?? r.outcome.toLowerCase().replace(/_/g, ' ')}).`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to retry the renewal');
    } finally {
      setBusy(false);
    }
  }

  const daysLeft = Math.floor((new Date(item.expiresAt).getTime() - Date.now()) / 86_400_000);
  return (
    <li className="rounded-[10px] border border-[#e5e5e5] bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-[family-name:var(--font-mono)] text-[14px] font-semibold text-[#171717]">{item.domainName}</p>
          <p className="mt-0.5 text-[12.5px] text-[#737373]">
            {item.customerEmail ?? 'Unknown customer'} · expires {new Date(item.expiresAt).toLocaleDateString()} ({daysLeft < 0 ? `${-daysLeft} days ago` : `in ${daysLeft} days`})
          </p>
        </div>
        <div className="text-right">
          <span className="inline-flex rounded-full bg-[#fef2f2] px-2.5 py-0.5 text-[11.5px] font-medium text-[#b91c1c]">{RENEWAL_REASON[item.lastOutcome] ?? item.lastOutcome}</span>
          <p className="mt-1 text-[12px] text-[#737373]">
            {item.attempts} attempt{item.attempts === 1 ? '' : 's'}
            {item.gaveUp ? ' · system gave up' : ''}
          </p>
        </div>
      </div>
      {item.lastDetail && <p className="mt-2 text-[12.5px] text-[#525252]">{item.lastDetail}</p>}
      {!item.autoRenew && <p className="mt-1 text-[12px] text-[#737373]">Auto-renew is now switched off for this domain.</p>}
      {canRun && (
        <div className="mt-3 border-t border-[#f0f0f0] pt-3">
          {!open ? (
            <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
              Retry renewal
            </Button>
          ) : (
            <div className="space-y-2">
              <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (kept in the audit log)" aria-label="Reason for retrying" maxLength={500} className={fieldClass} />
              <p className="text-[12px] text-[#737373]">This charges the customer&apos;s saved card now and renews the domain for one year.</p>
              <div className="flex gap-2">
                <Button type="button" loading={busy} loadingText="Retrying" disabled={busy || reason.trim().length < 3} onClick={() => void retry()}>
                  Charge and renew
                </Button>
                <Button type="button" variant="secondary" disabled={busy} onClick={() => setOpen(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function StuckRow({ item, canRun, onDone, onError }: { item: StuckOperation; canRun: boolean; onDone: (m: string) => void; onError: (m: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  async function recheck() {
    setBusy(true);
    onError(null);
    try {
      const r = await recheckOperation(item.operationId);
      onDone(`${item.domainName}: now ${r.state.toLowerCase().replace(/_/g, ' ')}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to check with the registrar');
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#e5e5e5] bg-white p-4">
      <div>
        <p className="font-[family-name:var(--font-mono)] text-[14px] font-semibold text-[#171717]">{item.domainName}</p>
        <p className="mt-0.5 text-[12.5px] text-[#737373]">
          {item.action} · {item.state.toLowerCase().replace(/_/g, ' ')} since {dateTime(item.updatedAt)}
        </p>
        {item.reason && <p className="mt-1 text-[12.5px] text-[#525252]">{item.reason}</p>}
      </div>
      {canRun && (
        <Button type="button" variant="secondary" loading={busy} loadingText="Checking" onClick={() => void recheck()}>
          Check with registrar
        </Button>
      )}
    </li>
  );
}

/** Admin: background job history, failed renewals, stuck registrations, and run-now controls. */
export function JobsPanel({
  onError,
  onNotice,
  refreshTrigger,
}: {
  onError: (message: string | null) => void;
  onNotice: (message: string | null) => void;
  refreshTrigger?: number;
}) {
  const [data, setData] = useState<JobsOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState<string | null>(null);
  const [view, setView] = useState<'history' | 'renewals' | 'stuck'>('history');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fetchJobsOverview());
      onError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load background jobs');
      onError(err instanceof Error ? err.message : 'Unable to load background jobs');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTrigger]);

  async function run(step?: JobStep) {
    setRunning(step ?? 'all');
    onError(null);
    try {
      const r = await runJobsNow(step ? [step] : undefined);
      onNotice(r.summary.errors.length > 0 ? `Finished with ${r.summary.errors.length} error${r.summary.errors.length === 1 ? '' : 's'}. See the history below.` : `${step ? STEP_LABEL[step] : 'Full pass'} finished.`);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to run the job');
    } finally {
      setRunning(null);
    }
  }

  const afterAction = (message: string) => {
    onNotice(message);
    void load();
  };

  const runsPage = usePagination(data?.runs ?? [], 10);
  const renewalsPage = usePagination(data?.failedRenewals ?? [], 10);
  const stuckPage = usePagination(data?.stuckOperations ?? [], 10);

  if (!data) return loading ? <SkeletonTable rows={5} cols={4} /> : error ? <ErrorState message={error} onRetry={() => void load()} /> : <p className="text-[13.5px] text-[#737373]">No data.</p>;
  const lastRun = data.runs[0];
  const lastIssue = data.runs.find((r) => r.status !== 'OK');

  return (
    <div className="space-y-4">
      <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-[14.5px] font-semibold text-[#171717]">Background jobs</h3>
            <p className="mt-0.5 text-[12.5px] text-[#737373]">
              {lastRun ? `Last recorded pass: ${dateTime(lastRun.startedAt)} (${RUN_STATUS[lastRun.status].label.toLowerCase()}).` : 'No passes recorded yet.'}
              {lastIssue && lastIssue !== lastRun ? ` Last problem: ${dateTime(lastIssue.startedAt)}.` : ''}
            </p>
          </div>
          <Button variant="secondary" onClick={() => void load()} loading={loading} loadingText="Refreshing">
            Refresh
          </Button>
        </div>
        {data.canRun ? (
          data.runnerAvailable ? (
            <div className="mt-3 space-y-2 border-t border-[#f0f0f0] pt-3">
              <div className="flex flex-wrap gap-2">
                <Button type="button" loading={running === 'all'} loadingText="Running" disabled={running !== null} onClick={() => void run()}>
                  Run everything now
                </Button>
                {QUICK_STEPS.map((s) => (
                  <Button key={s} type="button" variant="secondary" loading={running === s} loadingText="Running" disabled={running !== null} onClick={() => void run(s)}>
                    {STEP_LABEL[s]}
                  </Button>
                ))}
              </div>
              <p className="text-[12px] text-[#737373]">Runs are safe to repeat. They never overlap with the scheduled pass.</p>
            </div>
          ) : (
            <p className="mt-3 border-t border-[#f0f0f0] pt-3 text-[12.5px] text-[#737373]">Background jobs are not running on this server.</p>
          )
        ) : (
          <p className="mt-3 border-t border-[#f0f0f0] pt-3 text-[12.5px] text-[#737373]">You can view the history. Only a super admin can run jobs or retry renewals.</p>
        )}
      </div>

      <div className="inline-flex rounded-[8px] border border-[#e5e5e5] bg-white p-0.5 text-[13px]">
        {(
          [
            ['history', `Run history (${data.runs.length})`],
            ['renewals', `Failed renewals${data.failedRenewals.length ? ` (${data.failedRenewals.length})` : ''}`],
            ['stuck', `Stuck registrations${data.stuckOperations.length ? ` (${data.stuckOperations.length})` : ''}`],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" onClick={() => setView(id)} className={`rounded-[6px] px-3 py-1.5 font-medium transition-colors ${view === id ? 'bg-[#ecfccb] text-[#3f6212]' : 'text-[#525252] hover:text-[#171717]'}`}>
            {label}
          </button>
        ))}
      </div>

      {view === 'history' &&
        (data.runs.length === 0 ? (
          <p className="text-[13.5px] text-[#737373]">Nothing recorded yet. Passes that do something, and manual runs, appear here for 30 days.</p>
        ) : (
          <>
          <ul className="space-y-2">
            {runsPage.pageItems.map((r) => (
              <li key={r.runId} className="rounded-[10px] border border-[#e5e5e5] bg-white px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13.5px] font-medium text-[#171717]">
                    {dateTime(r.startedAt)}
                    <span className="ml-2 text-[12px] font-normal text-[#737373]">
                      {r.trigger === 'manual' ? `Run by ${r.startedBy ?? 'an admin'}${r.steps.length ? ` · ${r.steps.map((s) => STEP_LABEL[s as JobStep] ?? s).join(', ')}` : ' · everything'}` : 'Scheduled'} · {r.durationMs < 1000 ? `${r.durationMs} ms` : `${(r.durationMs / 1000).toFixed(1)} s`}
                    </span>
                  </p>
                  <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${RUN_STATUS[r.status].style}`}>{RUN_STATUS[r.status].label}</span>
                </div>
                <p className="mt-1 text-[12.5px] text-[#525252]">{describeSummary(r.summary)}</p>
                {r.errors.length > 0 && (
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[12.5px] text-[#b91c1c]">
                    {r.errors.slice(0, 5).map((e, i) => (
                      <li key={i} className="break-words">
                        {e}
                      </li>
                    ))}
                    {r.errors.length > 5 && <li>and {r.errors.length - 5} more</li>}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          <Pagination
            page={runsPage.page}
            pageCount={runsPage.pageCount}
            onPageChange={runsPage.setPage}
            total={runsPage.total}
            from={runsPage.from}
            to={runsPage.to}
            label="runs"
          />
          </>
        ))}

      {view === 'renewals' &&
        (data.failedRenewals.length === 0 ? (
          <div className="rounded-[10px] border border-[#e5e5e5] bg-white px-4 py-8 text-center text-[14px] font-medium text-[#171717]">No failed renewals.</div>
        ) : (
          <>
          <ul className="space-y-3">
            {renewalsPage.pageItems.map((f) => (
              <RenewalRow key={`${f.domainId}|${f.expiresAt}`} item={f} canRun={data.canRun && data.runnerAvailable} onDone={afterAction} onError={onError} />
            ))}
          </ul>
          <Pagination
            page={renewalsPage.page}
            pageCount={renewalsPage.pageCount}
            onPageChange={renewalsPage.setPage}
            total={renewalsPage.total}
            from={renewalsPage.from}
            to={renewalsPage.to}
            label="renewals"
          />
          </>
        ))}

      {view === 'stuck' &&
        (data.stuckOperations.length === 0 ? (
          <div className="rounded-[10px] border border-[#e5e5e5] bg-white px-4 py-8 text-center text-[14px] font-medium text-[#171717]">No registrations are stuck.</div>
        ) : (
          <>
          <ul className="space-y-3">
            {stuckPage.pageItems.map((o) => (
              <StuckRow key={o.operationId} item={o} canRun={data.canRun} onDone={afterAction} onError={onError} />
            ))}
          </ul>
          <Pagination
            page={stuckPage.page}
            pageCount={stuckPage.pageCount}
            onPageChange={stuckPage.setPage}
            total={stuckPage.total}
            from={stuckPage.from}
            to={stuckPage.to}
            label="registrations"
          />
          </>
        ))}
    </div>
  );
}
