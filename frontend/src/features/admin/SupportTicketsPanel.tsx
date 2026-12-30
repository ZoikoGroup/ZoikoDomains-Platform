'use client';

import React, { useCallback, useEffect, useState } from 'react';
import type { SupportTicketDto } from '@zoiko/shared';
import { fetchAdminSupportTickets, replyToAdminSupportTicket, updateAdminSupportTicketStatus } from '@/lib/admin-api';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { SkeletonList } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';
import { ExportButton } from '@/components/ui/ListControls';
import { downloadCsv } from '@/lib/csv';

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
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (showNotice = false) => {
      setRefreshing(true);
      setError(null);
      try {
        setTickets(await fetchAdminSupportTickets());
        if (showNotice) onNotice('Support tickets refreshed.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load support tickets');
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

  async function sendReply(t: SupportTicketDto) {
    const message = (notes[t.ticketId] ?? '').trim();
    if (!message) return;
    setBusyId(t.ticketId);
    try {
      const updated = await replyToAdminSupportTicket(t.ticketId, message);
      setTickets((prev) => prev?.map((x) => (x.ticketId === updated.ticketId ? updated : x)) ?? null);
      setNotes((prev) => ({ ...prev, [t.ticketId]: '' }));
      onNotice(`Reply sent to the customer for ${updated.reference}`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to send reply');
    } finally {
      setBusyId(null);
    }
  }

  async function setStatus(t: SupportTicketDto, status: SupportTicketDto['status']) {
    setBusyId(t.ticketId);
    try {
      const note = notes[t.ticketId];
      const updated = await updateAdminSupportTicketStatus(t.ticketId, status, note);
      setTickets((prev) => prev?.map((x) => (x.ticketId === updated.ticketId ? updated : x)) ?? null);
      setNotes((prev) => ({ ...prev, [t.ticketId]: '' }));
      onNotice(`${updated.reference} marked ${status.replace('_', ' ').toLowerCase()}`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to update support ticket');
    } finally {
      setBusyId(null);
    }
  }

  const shown = !tickets
    ? []
    : filter === 'open'
      ? tickets.filter((t) => t.status === 'OPEN' || t.status === 'IN_PROGRESS')
      : tickets;
  const shownPage = usePagination(shown, 10);

  if (!tickets) {
    return error ? <ErrorState message={error} onRetry={() => void load()} /> : <SkeletonList rows={5} />;
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold text-[#171717]">Support tickets</h2>
          <p className="text-[12.5px] text-[#737373]">
            Customer requests submitted from Help &amp; Support or Zoiko Assistant. Replies and status changes are emailed to the customer.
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
          <ExportButton
            onClick={() =>
              downloadCsv(
                `support-tickets-${new Date().toISOString().slice(0, 10)}`,
                [
                  { header: 'Reference', value: (t: SupportTicketDto) => t.reference },
                  { header: 'Status', value: (t: SupportTicketDto) => t.status },
                  { header: 'Category', value: (t: SupportTicketDto) => t.category },
                  { header: 'Domain', value: (t: SupportTicketDto) => t.domainName ?? '' },
                  { header: 'Subject', value: (t: SupportTicketDto) => t.subject },
                  { header: 'Created', value: (t: SupportTicketDto) => t.createdAt },
                ],
                shown,
              )
            }
            disabled={shown.length === 0}
          />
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
          {shownPage.pageItems.map((t) => (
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

              {(t.timeline ?? []).filter((ev) => ev.note).length > 0 && (
                <div className="space-y-2">
                  <p className="text-[11.5px] font-semibold uppercase tracking-wide text-[#737373]">Messages sent to the customer</p>
                  {(t.timeline ?? [])
                    .filter((ev) => ev.note)
                    .map((ev, idx) => (
                      <div
                        key={`${ev.timestamp}-${idx}`}
                        className="rounded-[8px] border border-[#d9e8c5] bg-[#f4f9ec] px-3 py-2 text-[12.5px] text-[#22301f]"
                      >
                        <div className="mb-0.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#3f6212]">
                          <span className="font-semibold">{ev.label}</span>
                          <span>{new Date(ev.timestamp).toLocaleString()}</span>
                        </div>
                        <p className="whitespace-pre-wrap">{ev.note}</p>
                      </div>
                    ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <textarea
                  value={notes[t.ticketId] ?? ''}
                  onChange={(e) =>
                    setNotes((prev) => ({ ...prev, [t.ticketId]: e.target.value }))
                  }
                  rows={3}
                  maxLength={4000}
                  placeholder="Write a reply to the customer. It is emailed to them and shown in their ticket activity log."
                  className="min-w-[220px] flex-1 rounded-[6px] border border-[#d4d4d8] bg-white px-2.5 py-2 text-[12.5px] text-[#171717]"
                />
                <button
                  type="button"
                  disabled={busyId === t.ticketId || !(notes[t.ticketId] ?? '').trim()}
                  onClick={() => void sendReply(t)}
                  className="rounded-[6px] bg-[#D8EC36] px-3 py-1.5 text-[12px] font-semibold text-[#181a15] hover:bg-[#cbe028] disabled:opacity-50 cursor-pointer"
                >
                  Send reply
                </button>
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
                    {(notes[t.ticketId] ?? '').trim() ? 'Send & resolve' : 'Mark resolved'}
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
          <Pagination
            page={shownPage.page}
            pageCount={shownPage.pageCount}
            onPageChange={shownPage.setPage}
            total={shownPage.total}
            from={shownPage.from}
            to={shownPage.to}
            label="tickets"
          />
        </div>
      )}
    </section>
  );
}
