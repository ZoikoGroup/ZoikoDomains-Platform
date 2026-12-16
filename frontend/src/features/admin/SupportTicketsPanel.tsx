'use client';

import React, { useCallback, useEffect, useState } from 'react';
import type { SupportTicketDto } from '@zoiko/shared';
import { fetchAdminSupportTickets, updateAdminSupportTicketStatus } from '@/lib/admin-api';

const STATUS_STYLE: Record<SupportTicketDto['status'], string> = {
  OPEN: 'bg-[#fef3c7] text-[#92400e]',
  IN_PROGRESS: 'bg-[#dbeafe] text-[#1e40af]',
  RESOLVED: 'bg-[#dcfce7] text-[#166534]',
};

/** Admin desk for customer support tickets submitted via /support or the chatbot. */
export function SupportTicketsPanel({
  onNotice,
  onError,
  refreshTrigger,
}: {
  onNotice: (m: string) => void;
  onError: (m: string) => void;
  refreshTrigger?: number;
}) {
  const [tickets, setTickets] = useState<SupportTicketDto[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<'open' | 'all'>('open');

  const load = useCallback(
    async (showNotice = false) => {
      setRefreshing(true);
      try {
        setTickets(await fetchAdminSupportTickets());
        if (showNotice) onNotice('Support tickets refreshed.');
      } catch (err) {
        onError(err instanceof Error ? err.message : 'Unable to load support tickets');
      } finally {
        setRefreshing(false);
      }
    },
    [onError, onNotice],
  );

  useEffect(() => {
    void load(false);
  }, [load, refreshTrigger]);

  async function setStatus(t: SupportTicketDto, status: SupportTicketDto['status']) {
    setBusyId(t.ticketId);
    try {
      const note = notes[t.ticketId];
      const updated = await updateAdminSupportTicketStatus(t.ticketId, status, note);
      setTickets((prev) => prev?.map((x) => (x.ticketId === updated.ticketId ? updated : x)) ?? null);
      onNotice(`${updated.reference} marked ${status.replace('_', ' ').toLowerCase()}`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to update support ticket');
    } finally {
      setBusyId(null);
    }
  }

  if (!tickets) {
    return <p className="text-[13px] text-[#737373]">Loading support tickets…</p>;
  }

  const shown =
    filter === 'open'
      ? tickets.filter((t) => t.status === 'OPEN' || t.status === 'IN_PROGRESS')
      : tickets;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold text-[#171717]">Support tickets</h2>
          <p className="text-[12.5px] text-[#737373]">
            Customer requests submitted from Help &amp; Support or Zoiko Assistant. Updating status notifies the customer.
          </p>
        </div>
        <div className="flex gap-2 text-[12.5px]">
          {(['open', 'all'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`rounded-[8px] border px-3 py-1.5 font-medium transition-colors cursor-pointer ${
                filter === f
                  ? 'border-[#D8EC36] bg-[#D8EC36] text-[#181a15]'
                  : 'border-[#e5e5e5] bg-white text-[#525252] hover:bg-[#f4f4f5]'
              }`}
            >
              {f === 'open' ? `Needs action (${tickets.filter((t) => t.status !== 'RESOLVED').length})` : `All (${tickets.length})`}
            </button>
          ))}
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void load(true)}
            className="rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1.5 font-medium text-[#171717] transition-colors hover:bg-[#f4f4f5] disabled:opacity-50 cursor-pointer"
          >
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-6 text-center text-[13px] text-[#737373]">
          {filter === 'open' ? 'No open support tickets.' : 'No support tickets submitted yet.'}
        </div>
      ) : (
        <div className="space-y-3">
          {shown.map((t) => (
            <div
              key={t.ticketId}
              className="space-y-3 rounded-[10px] border border-[#e5e5e5] bg-white p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[12px] font-semibold text-[#171717]">
                      {t.reference}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[t.status]}`}
                    >
                      {t.status.replace('_', ' ')}
                    </span>
                    <span className="rounded-full bg-[#f4f4f5] px-2 py-0.5 text-[11px] font-medium text-[#525252]">
                      {t.category}
                    </span>
                    {t.domainName && (
                      <span className="rounded-full bg-[#ecfccb] px-2 py-0.5 font-mono text-[11px] font-medium text-[#3f6212]">
                        {t.domainName}
                      </span>
                    )}
                  </div>
                  <h3 className="text-[14px] font-semibold text-[#171717]">{t.subject}</h3>
                </div>
                <span className="text-[12px] text-[#737373]">
                  {new Date(t.createdAt).toLocaleString()}
                </span>
              </div>

              <p className="whitespace-pre-wrap rounded-[8px] border border-[#f0f0f0] bg-[#fafafa] p-3 text-[13px] leading-[19px] text-[#404040]">
                {t.message}
              </p>

              {t.adminNote && (
                <div className="rounded-[8px] border border-[#d9e8c5] bg-[#f4f9ec] px-3 py-2 text-[12.5px] text-[#22301f]">
                  <span className="font-semibold text-[#3f6212]">Sent note: </span>
                  {t.adminNote}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={notes[t.ticketId] ?? ''}
                  onChange={(e) =>
                    setNotes((prev) => ({ ...prev, [t.ticketId]: e.target.value }))
                  }
                  placeholder="Optional update note sent to customer…"
                  className="h-8 min-w-[220px] flex-1 rounded-[6px] border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717]"
                />
                {t.status !== 'IN_PROGRESS' && (
                  <button
                    type="button"
                    disabled={busyId === t.ticketId}
                    onClick={() => void setStatus(t, 'IN_PROGRESS')}
                    className="rounded-[6px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-[12px] font-medium text-[#171717] hover:bg-[#f4f4f5] disabled:opacity-50 cursor-pointer"
                  >
                    Mark in progress
                  </button>
                )}
                {t.status !== 'RESOLVED' ? (
                  <button
                    type="button"
                    disabled={busyId === t.ticketId}
                    onClick={() => void setStatus(t, 'RESOLVED')}
                    className="rounded-[6px] bg-[#D8EC36] px-3 py-1.5 text-[12px] font-semibold text-[#181a15] hover:bg-[#cbe028] disabled:opacity-50 cursor-pointer"
                  >
                    Mark resolved
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={busyId === t.ticketId || !(notes[t.ticketId] ?? '').trim()}
                      onClick={() => void setStatus(t, 'RESOLVED')}
                      className="rounded-[6px] bg-[#D8EC36] px-3 py-1.5 text-[12px] font-semibold text-[#181a15] hover:bg-[#cbe028] disabled:opacity-50 cursor-pointer"
                    >
                      Save note
                    </button>
                    <button
                      type="button"
                      disabled={busyId === t.ticketId}
                      onClick={() => void setStatus(t, 'OPEN')}
                      className="rounded-[6px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-[12px] font-medium text-[#171717] hover:bg-[#f4f4f5] disabled:opacity-50 cursor-pointer"
                    >
                      Reopen
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
