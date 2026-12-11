'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { formatMoneyMinor } from '@zoiko/shared';
import { fetchAdminTransfers, recheckAdminTransfer, type AdminTransferDto } from '@/lib/admin-api';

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

  const load = useCallback(async () => {
    try {
      setTransfers(await fetchAdminTransfers());
    } catch (err) {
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

  if (!transfers) return <p className="text-[13px] text-[#737373]">Loading transfers…</p>;

  const rows = filter === 'active' ? transfers.filter((t) => t.operationState && ACTIVE_STATES.has(t.operationState)) : transfers;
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
        Status is checked automatically every 30 minutes; use Re-check to ask the registrar now.
      </div>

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
        <button
          type="button"
          onClick={() => void load()}
          className="ml-auto rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1 text-[12.5px] text-[#171717]"
        >
          Refresh
        </button>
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
              {rows.map((t) => {
                const age = daysSince(t.createdAt);
                const late = t.operationState === 'PENDING_EXTERNAL' && age > t.timeoutDays;
                return (
                  <tr key={t.orderId} className="border-b border-[#f4f4f5] align-top last:border-0">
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
                    <td className="px-4 py-3 text-right">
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
                        <span className="text-[12px] text-[#a3a3a3]">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
