'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { zalfieApi } from '@/lib/zalfie-api';
import type { AdminZalfieChargeDto, ZalfieChargeStatus } from '@/lib/zalfie-types';
import { money, PLAN_NAME } from '@/features/zalfie/status';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';

const dateTime = (iso?: string | null) => (iso ? new Date(iso).toLocaleString() : '—');
const STATUSES: Array<ZalfieChargeStatus | ''> = ['', 'PAID', 'UNKNOWN', 'PENDING', 'FAILED', 'REFUNDED', 'CHARGEBACK', 'VOID'];
const fieldClass = 'h-9 rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[13.5px] text-[#171717] focus:border-[#65a30d] focus:outline-none';

/** Finance: recent Zalfie payments, and a full refund. A refund ends the customer's plan at once. */
export function ZalfiePaymentsPanel({ onNotice, onError }: { onNotice: (m: string | null) => void; onError: (m: string | null) => void }) {
  const [rows, setRows] = useState<AdminZalfieChargeDto[] | null>(null);
  const [status, setStatus] = useState<ZalfieChargeStatus | ''>('');
  const [open, setOpen] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rowsPage = usePagination(rows ?? [], 10);

  const load = useCallback(() => {
    setError(null);
    zalfieApi
      .adminCharges(status || undefined)
      .then(setRows)
      .catch((e) => {
        setError(e instanceof Error ? e.message : 'Unable to load payments');
        onError(e instanceof Error ? e.message : 'Unable to load payments');
      });
  }, [status, onError]);

  useEffect(() => {
    load();
  }, [load]);

  async function refund(c: AdminZalfieChargeDto) {
    setBusy(true);
    onError(null);
    try {
      await zalfieApi.adminRefund(c.chargeId, reason.trim());
      onNotice(`Refunded ${money(c.subtotalMinor + c.taxMinor, c.currency)} to ${c.customerEmail ?? 'the customer'}. Their plan has ended.`);
      setOpen(null);
      setReason('');
      load();
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Unable to refund');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold text-[#171717]">Zalfie payments</h2>
          <p className="text-[13px] text-[#737373]">Newest first. A refund is for the full amount, ends the plan immediately, takes the site offline and removes unused credits.</p>
        </div>
        <label className="text-[12.5px] text-[#404040]">
          Status
          <select className={`${fieldClass} ml-2`} value={status} onChange={(e) => setStatus(e.target.value as ZalfieChargeStatus | '')}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>{s || 'All'}</option>
            ))}
          </select>
        </label>
      </div>

      {!rows ? (
        error ? <ErrorState message={error} onRetry={() => load()} /> : <SkeletonTable rows={5} cols={4} />
      ) : rows.length === 0 ? (
        <p className="text-[13px] text-[#737373]">No payments.</p>
      ) : (
        <div className="overflow-x-auto rounded-[10px] border border-[#e5e5e5] bg-white">
          <table className="w-full text-left text-[13px]">
            <thead className="bg-[#fafafa] text-[12px] text-[#737373]">
              <tr>
                <th className="px-3 py-2 font-medium">When</th>
                <th className="px-3 py-2 font-medium">Customer</th>
                <th className="px-3 py-2 font-medium">Website</th>
                <th className="px-3 py-2 font-medium">What</th>
                <th className="px-3 py-2 font-medium">Amount</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Invoice</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {rowsPage.pageItems.map((c) => (
                <React.Fragment key={c.chargeId}>
                  <tr className="border-t border-[#f0f0f0]">
                    <td className="px-3 py-2 text-[#404040]">{dateTime(c.paidAt ?? c.createdAt)}</td>
                    <td className="px-3 py-2">{c.customerEmail ?? '—'}</td>
                    <td className="px-3 py-2">{c.domainName ?? '—'}</td>
                    <td className="px-3 py-2">{c.kind.toLowerCase()} · {PLAN_NAME[c.planSku]} ({c.term})</td>
                    <td className="px-3 py-2">{money(c.subtotalMinor + c.taxMinor, c.currency)}</td>
                    <td className="px-3 py-2">
                      {c.status}
                      {c.failureReason ? <div className="text-[11.5px] text-[#737373]">{c.failureReason}</div> : null}
                    </td>
                    <td className="px-3 py-2">{c.invoiceNumber ?? '—'}</td>
                    <td className="px-3 py-2 text-right">
                      {c.status === 'PAID' && (
                        <Button variant="secondary" className="!h-8" onClick={() => { setOpen(open === c.chargeId ? null : c.chargeId); setReason(''); }}>
                          Refund
                        </Button>
                      )}
                    </td>
                  </tr>
                  {open === c.chargeId && (
                    <tr className="bg-[#fffbeb]">
                      <td colSpan={8} className="px-3 py-3">
                        <p className="text-[13px] text-[#78350f]">
                          Refund {money(c.subtotalMinor + c.taxMinor, c.currency)} to {c.customerEmail ?? 'the customer'} for {c.domainName ?? 'this site'}? Their plan ends now, the site goes offline and unused credits are removed. This cannot be undone.
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <input
                            className={`${fieldClass} min-w-[280px] flex-1`}
                            placeholder="Reason (required, kept in the audit log)"
                            maxLength={300}
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                          />
                          <Button variant="secondary" disabled={busy} onClick={() => setOpen(null)}>Cancel</Button>
                          <Button variant="primary" loading={busy} loadingText="Refunding" disabled={reason.trim().length < 3} onClick={() => void refund(c)}>
                            Refund in full
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
          <div className="px-3">
            <Pagination page={rowsPage.page} pageCount={rowsPage.pageCount} onPageChange={rowsPage.setPage} total={rowsPage.total} from={rowsPage.from} to={rowsPage.to} label="payments" />
          </div>
        </div>
      )}
    </section>
  );
}
