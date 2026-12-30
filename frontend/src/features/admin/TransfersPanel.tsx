'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { formatMoneyMinor } from '@zoiko/shared';
import {
  attachAdminDomain,
  completeAdminRefund,
  downloadAdminEvidence,
  fetchAdminTransfers,
  recheckAdminTransfer,
  verifyAdminTransfer,
  type AdminTransferDto,
  type TransferVerification,
} from '@/lib/admin-api';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';
import { ExportButton } from '@/components/ui/ListControls';
import { downloadCsv } from '@/lib/csv';

type Filter = 'active' | 'all';

const ACTIVE_STATES = new Set(['SUBMITTING', 'UNKNOWN_OUTCOME', 'PENDING_EXTERNAL', 'REVIEW_REQUIRED']);

function stateStyle(state: string | null): string {
  if (state === 'CONFIRMED') return 'bg-[#dcfce7] text-[#166534]';
  if (state === 'REJECTED' || state === 'CANCELED') return 'bg-[#fef2f2] text-[#b91c1c]';
  if (state === 'REVIEW_REQUIRED') return 'bg-[#fef3c7] text-[#92400e]';
  return 'bg-[#dbeafe] text-[#1e40af]';
}

function stateLabel(t: AdminTransferDto): string {
  switch (t.operationState) {
    case 'CONFIRMED':
      return 'Completed';
    case 'REJECTED':
    case 'CANCELED':
      return 'Failed';
    case 'REVIEW_REQUIRED':
      return 'Needs review';
    case 'PENDING_EXTERNAL':
      return t.method === 'IPS_TAG' ? 'Waiting for IPS tag' : 'Waiting for release';
    case null:
      return t.fulfillmentState === 'FAILED' ? 'Failed' : 'Not submitted';
    default:
      return 'Confirming';
  }
}

const VERDICT_STYLE: Record<TransferVerification['verdict'], string> = {
  CONSISTENT: 'bg-[#dcfce7] text-[#166534]',
  IN_PROGRESS: 'bg-[#dbeafe] text-[#1e40af]',
  MISMATCH: 'bg-[#fef2f2] text-[#b91c1c]',
  INCOMPLETE: 'bg-[#fef3c7] text-[#92400e]',
};
const CHECK_STYLE: Record<string, string> = {
  PASS: 'text-[#166534]',
  FAIL: 'text-[#b91c1c]',
  WARN: 'text-[#92400e]',
  UNKNOWN: 'text-[#737373]',
};

function daysSince(iso: string): number {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
}

/** Inbound transfers from every customer: method, progress, payment, and a manual re-check. */
export function TransfersPanel({
  onNotice,
  onError,
  refreshTrigger,
}: {
  onNotice: (m: string) => void;
  onError: (m: string) => void;
  refreshTrigger?: number;
}) {
  const [transfers, setTransfers] = useState<AdminTransferDto[] | null>(null);
  const [filter, setFilter] = useState<Filter>('active');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [verifications, setVerifications] = useState<Record<string, TransferVerification>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setTransfers(await fetchAdminTransfers());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load transfers');
      onError(err instanceof Error ? err.message : 'Unable to load transfers');
    }
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load, refreshTrigger]);

  async function recheck(t: AdminTransferDto) {
    setBusyId(t.orderId);
    try {
      const res = await recheckAdminTransfer(t.orderId);
      onNotice(`${t.domainName}: ${res.operationState}${res.reason ? ` (${res.reason})` : ''}`);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to re-check transfer');
    } finally {
      setBusyId(null);
    }
  }

  async function verify(t: AdminTransferDto) {
    setBusyId(t.orderId);
    setOpenId(t.orderId);
    try {
      const v = await verifyAdminTransfer(t.orderId);
      setVerifications((prev) => ({ ...prev, [t.orderId]: v }));
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to verify transfer');
    } finally {
      setBusyId(null);
    }
  }

  async function completeRefund(t: AdminTransferDto) {
    if (
      !window.confirm(
        `Send the missing refund for ${t.domainName} to Stripe now?\n\nStripe is re-checked first and the refund uses the order's idempotency key, so the customer cannot be paid twice.`,
      )
    )
      return;
    setBusyId(t.orderId);
    try {
      const res = await completeAdminRefund(t.orderId);
      onNotice(`Refund of ${formatMoneyMinor(res.amountMinor, t.currency)} sent to Stripe for ${t.domainName}.`);
      await verify(t);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to complete the refund');
    } finally {
      setBusyId(null);
    }
  }

  const rows = transfers
    ? filter === 'active'
      ? transfers.filter((t) => t.operationState && ACTIVE_STATES.has(t.operationState))
      : transfers
    : [];
  const rowsPage = usePagination(rows, 10);

  if (!transfers) return error ? <ErrorState message={error} onRetry={() => void load()} /> : <SkeletonTable rows={5} cols={4} />;

  const counts = {
    active: transfers.filter((t) => t.operationState && ACTIVE_STATES.has(t.operationState)).length,
    review: transfers.filter((t) => t.operationState === 'REVIEW_REQUIRED').length,
    done: transfers.filter((t) => t.operationState === 'CONFIRMED').length,
    failed: transfers.filter((t) => t.operationState === 'REJECTED' || t.operationState === 'CANCELED').length,
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        {[
          ['In progress', counts.active],
          ['Needs review', counts.review],
          ['Completed', counts.done],
          ['Failed', counts.failed],
        ].map(([label, n]) => (
          <div key={label} className="rounded-[10px] border border-[#e5e5e5] bg-white px-4 py-3">
            <div className="text-[12px] text-[#737373]">{label}</div>
            <div className="text-[20px] font-semibold tabular-nums text-[#171717]">{n}</div>
          </div>
        ))}
      </div>

      <div className="rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] px-4 py-3 text-[12.5px] text-[#525252]">
        <span className="font-semibold text-[#171717]">Methods:</span> most endings use an EPP / authorization code entered by
        the customer. UK endings (.uk, .co.uk, .org.uk…) use an IPS tag: we request the transfer at the registrar, then the
        customer asks their current registrar to set the tag <code className="font-semibold">REGISTRAR-EU</code> within 45 days.
        Status is checked automatically every 30 minutes; use Re-check to ask the registrar now. Use{' '}
        <span className="font-semibold">Verify</span> to cross-check our records against the registrar and Stripe live before
        approving any refund or complaint.
      </div>

      <AttachDomainForm onNotice={onNotice} onError={onError} />

      <div className="flex items-center gap-2">
        {(['active', 'all'] as Filter[]).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            className={`rounded-full px-3 py-1 text-[12.5px] font-medium ${
              filter === f ? 'bg-[#171717] text-white' : 'bg-white text-[#525252] border border-[#e5e5e5]'
            }`}
          >
            {f === 'active' ? `In progress (${counts.active})` : `All (${transfers.length})`}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2">
          <ExportButton
            onClick={() =>
              downloadCsv(
                `transfers-${new Date().toISOString().slice(0, 10)}`,
                [
                  { header: 'Domain', value: (t: AdminTransferDto) => t.domainName },
                  { header: 'Customer', value: (t: AdminTransferDto) => t.customerEmail ?? '' },
                  { header: 'Method', value: (t: AdminTransferDto) => t.method },
                  { header: 'Status', value: (t: AdminTransferDto) => stateLabel(t) },
                  { header: 'Operation state', value: (t: AdminTransferDto) => t.operationState ?? '' },
                  { header: 'Payment state', value: (t: AdminTransferDto) => t.paymentState },
                  { header: 'Total', value: (t: AdminTransferDto) => formatMoneyMinor(t.totalMinor, t.currency) },
                  { header: 'Age (days)', value: (t: AdminTransferDto) => daysSince(t.createdAt) },
                  { header: 'Created', value: (t: AdminTransferDto) => t.createdAt },
                ],
                rows,
              )
            }
            disabled={rows.length === 0}
          />
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1 text-[12.5px] text-[#171717]"
          >
            Refresh
          </button>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-[10px] border border-[#e5e5e5] bg-white py-8 text-center text-[13px] text-[#737373]">
          {filter === 'active' ? 'No transfers in progress.' : 'No transfers yet.'}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-[10px] border border-[#e5e5e5] bg-white">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-[#eeeeee] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7280]">
                <th className="px-4 py-2.5">Domain</th>
                <th className="px-4 py-2.5">Customer</th>
                <th className="px-4 py-2.5">Method</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Payment</th>
                <th className="px-4 py-2.5">Age</th>
                <th className="px-4 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {rowsPage.pageItems.map((t) => {
                const age = daysSince(t.createdAt);
                const late = t.operationState === 'PENDING_EXTERNAL' && age > t.timeoutDays;
                const v = verifications[t.orderId];
                return (
                  <React.Fragment key={t.orderId}>
                  <tr className="border-b border-[#f4f4f5] align-top last:border-0">
                    <td className="px-4 py-3 font-[family-name:var(--font-mono)] font-medium text-[#171717]">{t.domainName}</td>
                    <td className="px-4 py-3 text-[#525252]">{t.customerEmail ?? '—'}</td>
                    <td className="px-4 py-3 text-[#525252]">
                      {t.method === 'IPS_TAG' ? (
                        <>
                          IPS tag <code className="font-semibold">{t.ipsTag}</code>
                        </>
                      ) : (
                        'EPP code'
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-medium ${stateStyle(t.operationState)}`}>
                        {stateLabel(t)}
                      </span>
                      {t.reason && <div className="mt-1 max-w-[280px] text-[12px] text-[#737373]">{t.reason}</div>}
                    </td>
                    <td className="px-4 py-3 text-[#525252]">
                      {formatMoneyMinor(t.totalMinor, t.currency)}
                      <div className="text-[12px] text-[#737373]">{t.paymentState.toLowerCase()}</div>
                    </td>
                    <td className={`px-4 py-3 tabular-nums ${late ? 'font-semibold text-[#b91c1c]' : 'text-[#525252]'}`}>
                      {age}d{late ? ` (limit ${t.timeoutDays}d)` : ''}
                    </td>
                    <td className="space-x-2 whitespace-nowrap px-4 py-3 text-right">
                      <button
                        type="button"
                        disabled={busyId === t.orderId}
                        onClick={() => (openId === t.orderId && v ? setOpenId(null) : void verify(t))}
                        className="rounded-[8px] bg-[#171717] px-3 py-1 text-[12.5px] font-medium text-white disabled:opacity-50"
                      >
                        {openId === t.orderId && v ? 'Hide' : 'Verify'}
                      </button>
                      {t.operationId && t.operationState !== 'CONFIRMED' && t.operationState !== 'REJECTED' ? (
                        <button
                          type="button"
                          disabled={busyId === t.orderId}
                          onClick={() => void recheck(t)}
                          className="rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1 text-[12.5px] font-medium text-[#171717] disabled:opacity-50"
                        >
                          {busyId === t.orderId ? 'Checking…' : 'Re-check'}
                        </button>
                      ) : (
                        null
                      )}
                    </td>
                  </tr>
                  {openId === t.orderId && (
                    <tr className="border-b border-[#f4f4f5] bg-[#fafafa]">
                      <td colSpan={7} className="px-4 py-4">
                        {!v ? (
                          <p className="text-[13px] text-[#737373]">Checking our records, the registrar and Stripe…</p>
                        ) : (
                          <div className="space-y-3">
                            <div className="flex flex-wrap items-center gap-3">
                              <span className={`rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${VERDICT_STYLE[v.verdict]}`}>
                                {v.verdict.replace('_', ' ')}
                              </span>
                              <span className="text-[13px] text-[#171717]">{v.summary}</span>
                              <span className="ml-auto text-[11.5px] text-[#737373]">
                                Checked {new Date(v.checkedAt).toLocaleString()} · logged to audit
                              </span>
                            </div>
                            <table className="w-full text-[12.5px]">
                              <tbody>
                                {v.checks.map((c) => (
                                  <tr key={c.id} className="border-t border-[#eeeeee]">
                                    <td className={`w-[80px] py-1.5 font-semibold ${CHECK_STYLE[c.result] ?? ''}`}>{c.result}</td>
                                    <td className="w-[220px] py-1.5 font-medium text-[#171717]">{c.label}</td>
                                    <td className="py-1.5 text-[#525252]">{c.detail}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            <div className="grid gap-2 text-[12px] text-[#525252] sm:grid-cols-3">
                              <div className="rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-2">
                                <div className="font-semibold text-[#171717]">Our records</div>
                                Operation {v.sources.ours.operationState ?? '—'} · payment {v.sources.ours.paymentState} · fulfilment{' '}
                                {v.sources.ours.fulfillmentState} · {v.sources.ours.domainInAccount ? 'in customer account' : 'not in account'}
                              </div>
                              <div className="rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-2">
                                <div className="font-semibold text-[#171717]">Registrar (live)</div>
                                {v.sources.registrar
                                  ? `${v.sources.registrar.status}${v.sources.registrar.rawStatus ? ` (${v.sources.registrar.rawStatus})` : ''}${v.sources.registrar.expiresAt ? ` · expires ${v.sources.registrar.expiresAt.slice(0, 10)}` : ''}`
                                  : 'Unreachable — try again'}
                              </div>
                              <div className="rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-2">
                                <div className="font-semibold text-[#171717]">Stripe (live)</div>
                                {v.sources.stripe
                                  ? `${v.sources.stripe.status} · captured ${formatMoneyMinor(v.sources.stripe.amountCapturedMinor, t.currency)} · refunded ${formatMoneyMinor(v.sources.stripe.amountRefundedMinor, t.currency)}`
                                  : 'No payment or unreachable'}
                              </div>
                            </div>
                            <div className="rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-2 text-[12px] text-[#525252]">
                              <div className="font-semibold text-[#171717]">Terms accepted (dispute evidence)</div>
                              {v.consent.length === 0
                                ? 'No record (order placed before consent recording started).'
                                : v.consent.map((c) => (
                                    <div key={c.termsVersion + c.acceptedAt}>
                                      {c.userEmail} accepted terms v{c.termsVersion} on {new Date(c.acceptedAt).toLocaleString()}
                                      {c.ipAddress ? ` from IP ${c.ipAddress}` : ''}
                                      {c.userAgent ? <span className="block truncate text-[#a3a3a3]">{c.userAgent}</span> : null}
                                    </div>
                                  ))}
                            </div>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  void downloadAdminEvidence(t.orderId, t.domainName).catch((err) =>
                                    onError(err instanceof Error ? err.message : 'Unable to build evidence'),
                                  )
                                }
                                className="rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1 text-[12.5px] font-medium text-[#171717]"
                              >
                                Download evidence
                              </button>
                              {v.actions.includes('COMPLETE_REFUND') && (
                                <button
                                  type="button"
                                  disabled={busyId === t.orderId}
                                  onClick={() => void completeRefund(t)}
                                  className="rounded-[8px] bg-[#b91c1c] px-3 py-1 text-[12.5px] font-medium text-white disabled:opacity-50"
                                >
                                  Complete refund at Stripe
                                </button>
                              )}
                              {v.actions.includes('RECHECK') && t.operationId && (
                                <button
                                  type="button"
                                  disabled={busyId === t.orderId}
                                  onClick={() => void recheck(t).then(() => verify(t))}
                                  className="rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1 text-[12.5px] font-medium text-[#171717] disabled:opacity-50"
                                >
                                  Re-check registrar
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
          <div className="px-4">
            <Pagination
              page={rowsPage.page}
              pageCount={rowsPage.pageCount}
              onPageChange={rowsPage.setPage}
              total={rowsPage.total}
              from={rowsPage.from}
              to={rowsPage.to}
              label="transfers"
            />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * A domain that reached our registrar without an order (e.g. a .uk tag changed before ordering).
 * Confirm the customer owns it first (registrar email / screenshot of their old registrar account).
 */
function AttachDomainForm({ onNotice, onError }: { onNotice: (m: string) => void; onError: (m: string) => void }) {
  const [domain, setDomain] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!window.confirm(`Attach ${domain} to ${email}?\n\nOnly do this after confirming they own the domain.`)) return;
    setBusy(true);
    try {
      const r = await attachAdminDomain(domain.trim(), email.trim());
      onNotice(`${r.domainName} added to ${email}`);
      setDomain('');
      setEmail('');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to attach domain');
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="rounded-[10px] border border-[#e5e5e5] bg-white px-4 py-3">
      <div className="text-[13px] font-semibold text-[#171717]">Attach a domain to a customer</div>
      <p className="mt-0.5 text-[12.5px] text-[#737373]">
        For a domain already in our registrar account with no order (for example a .uk IPS tag changed before ordering).
        Confirm the customer owns it first. Not charged; renew it from their account.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <input required value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="example.co.uk"
          className="h-9 min-w-[200px] flex-1 rounded-[8px] border border-[#e5e5e5] px-3 text-[13px]" />
        <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="customer@email.com"
          className="h-9 min-w-[220px] flex-1 rounded-[8px] border border-[#e5e5e5] px-3 text-[13px]" />
        <button type="submit" disabled={busy}
          className="h-9 rounded-[8px] bg-[#171717] px-4 text-[13px] font-medium text-white disabled:opacity-50">
          {busy ? 'Attaching…' : 'Attach domain'}
        </button>
      </div>
    </form>
  );
}
