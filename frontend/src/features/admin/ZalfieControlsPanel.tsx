'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { zalfieApi } from '@/lib/zalfie-api';
import type { ZalfieChangeRequest, ZalfieCreditCost, ZalfieDispute, ZalfieReport, ZalfieTrialControlState } from '@/lib/zalfie-types';
import { money } from '@/features/zalfie/status';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';

const dateTime = (iso?: string | null) => (iso ? new Date(iso).toLocaleString() : '—');
const usd = (micros: number) => `$${(micros / 1e6).toFixed(2)}`;
const fieldClass = 'h-9 rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[13.5px] text-[#171717] focus:border-[#65a30d] focus:outline-none';
const card = 'rounded-[10px] border border-[#e5e5e5] bg-white p-4';
const COST_LABEL: Record<string, string> = { full_generation: 'Build a whole site', standard_edit: 'One AI edit' };

type Props = { onNotice: (m: string | null) => void; onError: (m: string | null) => void };

/** Super admin and Finance: the free-preview safety switch, changes waiting for a second admin, credit costs, chargebacks and the report. */
export function ZalfieControlsPanel({ onNotice, onError }: Props) {
  return (
    <section className="space-y-8">
      <FreePreviewSwitch onNotice={onNotice} onError={onError} />
      <Approvals onNotice={onNotice} onError={onError} />
      <CreditCosts onNotice={onNotice} onError={onError} />
      <Disputes onError={onError} />
      <Report onError={onError} />
    </section>
  );
}

function useRun(onNotice: Props['onNotice'], onError: Props['onError'], reload: () => void) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    onError(null);
    try {
      await fn();
      onNotice(done);
      reload();
    } catch (e) {
      onError(e instanceof Error ? e.message : 'That did not work');
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

function FreePreviewSwitch({ onNotice, onError }: Props) {
  const [state, setState] = useState<ZalfieTrialControlState | null>(null);
  const [limit, setLimit] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    zalfieApi
      .adminControls()
      .then((r) => {
        setState(r.trials);
        setLimit((r.trials.dailyLimitMicros / 1e6).toString());
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : 'Unable to load the controls');
        onError(e instanceof Error ? e.message : 'Unable to load the controls');
      });
  }, [onError]);
  useEffect(() => {
    load();
  }, [load]);
  const { busy, run } = useRun(onNotice, onError, load);
  if (!state) return error ? <ErrorState message={error} onRetry={() => load()} /> : <SkeletonTable rows={4} cols={4} />;
  const limitNum = Number(limit);
  const pct = Math.min(100, Math.round((state.spentTodayMicros / state.dailyLimitMicros) * 100));
  return (
    <div className="space-y-3">
      <h2 className="text-[16px] font-semibold text-[#171717]">Free previews</h2>
      <div className={card}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[14px] font-medium text-[#171717]">{state.paused ? 'New free previews are paused' : 'New free previews are on'}</p>
            <p className="text-[12.5px] text-[#737373]">
              {state.paused
                ? `${state.auto ? 'Paused automatically' : `Paused by ${state.pausedBy ?? 'an admin'}`} on ${dateTime(state.pausedAt)}${state.reason ? `: ${state.reason}` : '.'} Previews already running keep working, and paid sites are not affected.`
                : 'Pausing stops new previews from starting. Previews already running keep working, and paid sites are not affected.'}
            </p>
          </div>
          {state.paused ? (
            <Button variant="primary" loading={busy} loadingText="Turning on" onClick={() => void run(() => zalfieApi.adminSetPaused(false), 'New free previews are on again.')}>
              Turn back on
            </Button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <input className={`${fieldClass} w-[220px]`} placeholder="Reason (optional)" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
              <Button
                variant="secondary"
                loading={busy}
                loadingText="Pausing"
                onClick={() => void run(() => zalfieApi.adminSetPaused(true, reason.trim() || undefined), 'New free previews are paused.')}
              >
                Pause new previews
              </Button>
            </div>
          )}
        </div>
        <div className="mt-4 border-t border-[#f0f0f0] pt-3">
          <p className="text-[13px] text-[#404040]">
            Spent on free previews today: <strong>{usd(state.spentTodayMicros)}</strong> of <strong>{usd(state.dailyLimitMicros)}</strong>
          </p>
          <div className="mt-1 h-2 w-full max-w-[420px] overflow-hidden rounded-full bg-[#f0f0f0]" aria-hidden>
            <div className={`h-full ${pct >= 90 ? 'bg-[#dc2626]' : pct >= 60 ? 'bg-[#d97706]' : 'bg-[#65a30d]'}`} style={{ width: `${pct}%` }} />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <label className="text-[12.5px] text-[#404040]">
              Daily limit (US dollars)
              <input className={`${fieldClass} ml-2 w-[110px]`} inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} />
            </label>
            <Button
              variant="secondary"
              disabled={busy || !(limitNum > 0) || limitNum * 1e6 === state.dailyLimitMicros}
              onClick={() => void run(() => zalfieApi.adminSetDailyLimit(limitNum), 'Daily limit saved.')}
            >
              Save limit
            </Button>
            <span className="text-[12px] text-[#737373]">When the day&apos;s spend passes this, new previews pause by themselves and the admin email is told.</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function Approvals({ onNotice, onError }: Props) {
  const [rows, setRows] = useState<ZalfieChangeRequest[] | null>(null);
  const [note, setNote] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    zalfieApi.adminApprovals().then(setRows).catch((e) => {
      setError(e instanceof Error ? e.message : 'Unable to load approvals');
      onError(e instanceof Error ? e.message : 'Unable to load approvals');
    });
  }, [onError]);
  useEffect(() => {
    load();
  }, [load]);
  const { busy, run } = useRun(onNotice, onError, load);
  const pending = rows?.filter((r) => r.status === 'pending') ?? [];
  const past = rows?.filter((r) => r.status !== 'pending').slice(0, 15) ?? [];
  const pendingPage = usePagination(pending, 10);
  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-[16px] font-semibold text-[#171717]">Waiting for a second admin</h2>
        <p className="text-[13px] text-[#737373]">
          Once paid plans are on sale, a price or plan change takes effect only after a different admin approves it. You cannot approve your own change.
        </p>
      </div>
      {!rows ? (
        error ? <ErrorState message={error} onRetry={() => load()} /> : <SkeletonTable rows={4} cols={4} />
      ) : pending.length === 0 ? (
        <p className="text-[13px] text-[#737373]">Nothing is waiting.</p>
      ) : (
        <ul className="space-y-2">
          {pendingPage.pageItems.map((r) => (
            <li key={r.requestId} className={card}>
              <p className="text-[13.5px] font-medium text-[#171717]">{r.summary}</p>
              <p className="text-[12px] text-[#737373]">
                Asked by {r.requestedBy} on {dateTime(r.requestedAt)}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button variant="primary" className="!h-8" disabled={busy} onClick={() => void run(() => zalfieApi.adminApprove(r.requestId), 'Approved and applied.')}>
                  Approve
                </Button>
                <input
                  className={`${fieldClass} !h-8 w-[220px]`}
                  placeholder="Reason if rejecting"
                  maxLength={300}
                  value={note[r.requestId] ?? ''}
                  onChange={(e) => setNote({ ...note, [r.requestId]: e.target.value })}
                />
                <Button variant="secondary" className="!h-8" disabled={busy} onClick={() => void run(() => zalfieApi.adminReject(r.requestId, note[r.requestId]?.trim() || undefined), 'Rejected.')}>
                  Reject
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {pending.length > 0 && (
        <Pagination page={pendingPage.page} pageCount={pendingPage.pageCount} onPageChange={pendingPage.setPage} total={pendingPage.total} from={pendingPage.from} to={pendingPage.to} label="requests" />
      )}
      {past.length > 0 && (
        <details className="text-[13px] text-[#404040]">
          <summary className="cursor-pointer text-[#737373]">Recent decisions</summary>
          <ul className="mt-2 space-y-1">
            {past.map((r) => (
              <li key={r.requestId}>
                {r.summary} — <strong>{r.status}</strong> by {r.decidedBy ?? '—'} on {dateTime(r.decidedAt)}
                {r.decisionNote ? ` (${r.decisionNote})` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function CreditCosts({ onNotice, onError }: Props) {
  const [costs, setCosts] = useState<ZalfieCreditCost[] | null>(null);
  const [needsApproval, setNeedsApproval] = useState(false);
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    zalfieApi
      .adminCreditCosts()
      .then((r) => {
        setCosts(r.costs);
        setNeedsApproval(r.approvalRequired);
        setEdit({});
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : 'Unable to load credit costs');
        onError(e instanceof Error ? e.message : 'Unable to load credit costs');
      });
  }, [onError]);
  useEffect(() => {
    load();
  }, [load]);
  const { busy, run } = useRun(onNotice, onError, load);

  async function save(c: ZalfieCreditCost) {
    const units = Number(edit[c.action]);
    setLastSaved(null);
    await run(async () => {
      const r = await zalfieApi.adminSaveCreditCost({ action: c.action, units, description: c.description, status: c.status });
      setLastSaved(r.pendingApproval ? 'Sent for approval. It changes only after a different admin approves it.' : 'Saved.');
    }, 'Credit cost submitted.');
  }

  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-[16px] font-semibold text-[#171717]">Credit costs</h2>
        <p className="text-[13px] text-[#737373]">
          How many credits each AI action uses. A change applies to every customer straight away{needsApproval ? ', after a second admin approves it' : ''}. The free preview&apos;s credits are one site build plus its
          included edits.
        </p>
      </div>
      {!costs ? (
        error ? <ErrorState message={error} onRetry={() => load()} /> : <SkeletonTable rows={4} cols={4} />
      ) : (
        <div className="overflow-x-auto rounded-[10px] border border-[#e5e5e5] bg-white">
          <table className="w-full text-left text-[13px]">
            <thead className="bg-[#fafafa] text-[12px] text-[#737373]">
              <tr>
                <th className="px-3 py-2 font-medium">Action</th>
                <th className="px-3 py-2 font-medium">Credits</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Last changed</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {costs.map((c) => {
                const v = edit[c.action] ?? String(c.units);
                const n = Number(v);
                const changed = Number.isInteger(n) && n >= 1 && n <= 10000 && n !== c.units;
                return (
                  <tr key={c.action} className="border-t border-[#f0f0f0]">
                    <td className="px-3 py-2">
                      {COST_LABEL[c.action] ?? c.action}
                      <div className="text-[11.5px] text-[#737373]">{c.description}</div>
                    </td>
                    <td className="px-3 py-2">
                      <input className={`${fieldClass} !h-8 w-[90px]`} inputMode="numeric" value={v} onChange={(e) => setEdit({ ...edit, [c.action]: e.target.value })} aria-label={`Credits for ${c.action}`} />
                    </td>
                    <td className="px-3 py-2">{c.status}</td>
                    <td className="px-3 py-2 text-[#737373]">
                      {c.updatedBy ?? '—'} · {dateTime(c.updatedAt)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Button variant="secondary" className="!h-8" disabled={busy || !changed} onClick={() => void save(c)}>
                        {needsApproval ? 'Send for approval' : 'Save'}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {lastSaved && <p className="text-[12.5px] text-[#404040]">{lastSaved}</p>}
      <p className="text-[12px] text-[#737373]">The free preview&apos;s edit count, AI cost cap and per-network limit are set in the server settings and cannot be changed here.</p>
    </div>
  );
}

function Disputes({ onError }: Pick<Props, 'onError'>) {
  const [rows, setRows] = useState<ZalfieDispute[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    zalfieApi.adminDisputes().then(setRows).catch((e) => {
      setError(e instanceof Error ? e.message : 'Unable to load disputes');
      onError(e instanceof Error ? e.message : 'Unable to load disputes');
    });
  }, [onError]);
  useEffect(() => {
    load();
  }, [load]);
  const rowsPage = usePagination(rows ?? [], 10);
  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-[16px] font-semibold text-[#171717]">Chargebacks</h2>
        <p className="text-[13px] text-[#737373]">
          Disputes on Zalfie payments. Respond to evidence requests in the Stripe dashboard. A dispute that is lost ends the plan like a refund; one that is won changes nothing.
        </p>
      </div>
      {!rows ? (
        error ? <ErrorState message={error} onRetry={() => load()} /> : <SkeletonTable rows={4} cols={4} />
      ) : rows.length === 0 ? (
        <p className="text-[13px] text-[#737373]">No disputes.</p>
      ) : (
        <div className="overflow-x-auto rounded-[10px] border border-[#e5e5e5] bg-white">
          <table className="w-full text-left text-[13px]">
            <thead className="bg-[#fafafa] text-[12px] text-[#737373]">
              <tr>
                <th className="px-3 py-2 font-medium">Opened</th>
                <th className="px-3 py-2 font-medium">Amount</th>
                <th className="px-3 py-2 font-medium">Reason</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Evidence due</th>
              </tr>
            </thead>
            <tbody>
              {rowsPage.pageItems.map((d) => (
                <tr key={d.disputeId} className="border-t border-[#f0f0f0]">
                  <td className="px-3 py-2">{dateTime(d.openedAt)}</td>
                  <td className="px-3 py-2">{money(d.amountMinor, d.currency.toUpperCase())}</td>
                  <td className="px-3 py-2">{d.reason ?? '—'}</td>
                  <td className="px-3 py-2">{d.outcome ?? d.status}</td>
                  <td className="px-3 py-2">{d.outcome ? '—' : dateTime(d.evidenceDueBy)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-3">
            <Pagination page={rowsPage.page} pageCount={rowsPage.pageCount} onPageChange={rowsPage.setPage} total={rowsPage.total} from={rowsPage.from} to={rowsPage.to} label="disputes" />
          </div>
        </div>
      )}
    </div>
  );
}

function Report({ onError }: Pick<Props, 'onError'>) {
  const [months, setMonths] = useState(6);
  const [r, setR] = useState<ZalfieReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    zalfieApi.adminReport(months).then(setR).catch((e) => {
      setError(e instanceof Error ? e.message : 'Unable to load the report');
      onError(e instanceof Error ? e.message : 'Unable to load the report');
    });
  }, [months, onError]);
  useEffect(() => {
    load();
  }, [load]);
  const cur = r?.currencies[0] ?? 'USD';
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold text-[#171717]">Finance report</h2>
          <p className="text-[13px] text-[#737373]">Amounts are before tax. AI spend is what the AI supplier cost us.</p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-[12.5px] text-[#404040]">
            Months
            <select className={`${fieldClass} ml-2`} value={months} onChange={(e) => setMonths(Number(e.target.value))}>
              {[3, 6, 12, 24].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <a className="inline-flex h-9 items-center rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[13px] text-[#171717] hover:bg-[#fafafa]" href={zalfieApi.adminReportCsvUrl(months)}>
            Download CSV
          </a>
        </div>
      </div>
      {!r ? (
        error ? <ErrorState message={error} onRetry={() => load()} /> : <SkeletonTable rows={4} cols={4} />
      ) : (
        <>
          {r.currencies.length > 1 && (
            <p className="text-[12.5px] text-[#b45309]">
              More than one currency was charged ({r.currencies.join(', ')}). Amounts below are added together without converting, so use the CSV for exact figures.
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Net revenue" value={money(r.totals.netMinor, cur)} sub={`${money(r.totals.revenueMinor, cur)} taken, ${money(r.totals.refundedMinor, cur)} given back`} />
            <Stat
              label="AI spend"
              value={`$${(r.totals.aiSpendMicros / 1e6).toFixed(2)}`}
              sub={r.totals.aiSpendPercentOfRevenue === null ? 'No revenue yet' : `${r.totals.aiSpendPercentOfRevenue.toFixed(1)}% of revenue`}
            />
            <Stat label="Sites" value={`${r.sites.active} on`} sub={`${r.sites.grace} in grace · ${r.sites.offline} offline · ${r.sites.trialsRunning} free previews running`} />
            <Stat
              label="Previews that became customers"
              value={r.conversion.rate === null ? '—' : `${Math.round(r.conversion.rate * 100)}%`}
              sub={`${r.conversion.converted} of ${r.conversion.trialsStarted} previews started in this period`}
            />
          </div>
          <p className="text-[12.5px] text-[#404040]">
            Refunds and chargebacks: {r.refunds.count} ({money(r.refunds.amountMinor, cur)}), of which {r.refunds.chargebacks} chargeback{r.refunds.chargebacks === 1 ? '' : 's'}.
          </p>
          <div className="overflow-x-auto rounded-[10px] border border-[#e5e5e5] bg-white">
            <table className="w-full text-left text-[13px]">
              <thead className="bg-[#fafafa] text-[12px] text-[#737373]">
                <tr>
                  <th className="px-3 py-2 font-medium">Month</th>
                  <th className="px-3 py-2 font-medium">Payments</th>
                  <th className="px-3 py-2 font-medium">Revenue</th>
                  <th className="px-3 py-2 font-medium">Refunded</th>
                  <th className="px-3 py-2 font-medium">Net</th>
                  <th className="px-3 py-2 font-medium">AI spend</th>
                </tr>
              </thead>
              <tbody>
                {r.months.map((m) => (
                  <tr key={m.month} className="border-t border-[#f0f0f0]">
                    <td className="px-3 py-2">{m.month}</td>
                    <td className="px-3 py-2">{m.payments}</td>
                    <td className="px-3 py-2">{money(m.revenueMinor, cur)}</td>
                    <td className="px-3 py-2">{money(m.refundedMinor, cur)}</td>
                    <td className="px-3 py-2">{money(m.netMinor, cur)}</td>
                    <td className="px-3 py-2">${(m.aiSpendMicros / 1e6).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {r.byPlan.length > 0 && (
            <div className="overflow-x-auto rounded-[10px] border border-[#e5e5e5] bg-white">
              <table className="w-full text-left text-[13px]">
                <thead className="bg-[#fafafa] text-[12px] text-[#737373]">
                  <tr>
                    <th className="px-3 py-2 font-medium">Plan</th>
                    <th className="px-3 py-2 font-medium">Payments</th>
                    <th className="px-3 py-2 font-medium">Revenue</th>
                    <th className="px-3 py-2 font-medium">Refunded</th>
                  </tr>
                </thead>
                <tbody>
                  {r.byPlan.map((p) => (
                    <tr key={`${p.planSku}-${p.term}`} className="border-t border-[#f0f0f0]">
                      <td className="px-3 py-2">
                        {p.planSku} ({p.term})
                      </td>
                      <td className="px-3 py-2">{p.payments}</td>
                      <td className="px-3 py-2">{money(p.revenueMinor, cur)}</td>
                      <td className="px-3 py-2">{money(p.refundedMinor, cur)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className={card}>
      <p className="text-[12px] text-[#737373]">{label}</p>
      <p className="text-[22px] font-semibold text-[#171717]">{value}</p>
      <p className="text-[12px] text-[#737373]">{sub}</p>
    </div>
  );
}
