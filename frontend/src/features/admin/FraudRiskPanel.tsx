'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { formatMoneyMinor } from '@zoiko/shared';
import {
  addBlocklistEntry,
  decideFraudReview,
  fetchBlocklist,
  fetchFraudReviews,
  removeBlocklistEntry,
  type BlocklistEntry,
  type BlocklistKind,
  type FraudReview,
} from '@/lib/admin-api';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/ListSelect';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';

const dateTime = (iso?: string | null) => (iso ? new Date(iso).toLocaleString() : '—');
const fieldClass =
  'h-9 w-full rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[13.5px] text-[#171717] focus:border-[#65a30d] focus:outline-none';

/** Card authorizations lapse after about a week; warn well before. */
const URGENT_AFTER_HOURS = 24 * 4;

const STATUS_STYLE: Record<FraudReview['status'], string> = {
  PENDING: 'bg-[#fef3c7] text-[#92400e]',
  APPROVED: 'bg-[#dcfce7] text-[#166534]',
  REJECTED: 'bg-[#fef2f2] text-[#b91c1c]',
  EXPIRED: 'bg-[#f4f4f5] text-[#525252]',
};
const STATUS_LABEL: Record<FraudReview['status'], string> = {
  PENDING: 'Waiting for a decision',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  EXPIRED: 'Expired (card hold lapsed)',
};

const KIND_LABEL: Record<BlocklistKind, string> = {
  email: 'Email address',
  email_domain: 'Email domain',
  ip: 'IP address',
  domain: 'Domain name or pattern',
};
const KIND_PLACEHOLDER: Record<BlocklistKind, string> = {
  email: 'person@example.com',
  email_domain: 'example.com',
  ip: '203.0.113.9',
  domain: 'bad-site.com or *paypal*',
};

function ReviewCard({ review, onDecided, onError }: { review: FraudReview; onDecided: (message: string) => void; onError: (m: string | null) => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const pending = review.status === 'PENDING';
  const urgent = pending && review.ageHours >= URGENT_AFTER_HOURS;

  async function decide(decision: 'approve' | 'reject') {
    setBusy(decision);
    onError(null);
    try {
      await decideFraudReview(review.reviewId, decision, reason.trim());
      onDecided(decision === 'approve' ? 'Approved. The registrations are going ahead and the card is being charged.' : 'Rejected. The card hold was released and nothing was registered.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to save the decision');
    } finally {
      setBusy(null);
    }
  }

  return (
    <li className={`rounded-[10px] border bg-white p-4 ${urgent ? 'border-[#fca5a5]' : 'border-[#e5e5e5]'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[14.5px] font-semibold text-[#171717]">{review.customerEmail ?? 'Unknown customer'}</p>
          <p className="mt-0.5 text-[12.5px] text-[#737373]">
            Account {review.accountAgeDays === null ? 'age unknown' : review.accountAgeDays === 0 ? 'created today' : `${review.accountAgeDays} day${review.accountAgeDays === 1 ? '' : 's'} old`}
            {review.clientIp ? ` · IP ${review.clientIp}` : ''} · placed {dateTime(review.createdAt)}
          </p>
        </div>
        <div className="text-right">
          <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${STATUS_STYLE[review.status]}`}>{STATUS_LABEL[review.status]}</span>
          <p className="mt-1 text-[15px] font-semibold text-[#171717]">{formatMoneyMinor(review.totalMinor, review.currency)}</p>
        </div>
      </div>

      <div className="mt-3">
        <p className="text-[12px] font-medium uppercase tracking-wide text-[#737373]">Why it was held</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[13px] text-[#404040]">
          {review.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </div>

      <div className="mt-3">
        <p className="text-[12px] font-medium uppercase tracking-wide text-[#737373]">Domains ({review.orders.length})</p>
        <p className="mt-1 break-words font-[family-name:var(--font-mono)] text-[13px] text-[#171717]">
          {review.orders.map((o) => `${o.domainName} (${o.years}y)`).join(', ')}
        </p>
      </div>

      {pending ? (
        <div className="mt-4 space-y-2 border-t border-[#f0f0f0] pt-3">
          {urgent && (
            <p className="text-[12.5px] font-medium text-[#b91c1c]">
              Waiting {Math.floor(review.ageHours / 24)} days. The card hold lapses after about 6 days, so decide soon.
            </p>
          )}
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason for your decision (kept in the audit log)"
            aria-label="Decision reason"
            maxLength={500}
            className={fieldClass}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="button" loading={busy === 'approve'} loadingText="Approving" disabled={busy !== null || reason.trim().length < 3} onClick={() => void decide('approve')}>
              Approve and register
            </Button>
            <Button type="button" variant="secondary" loading={busy === 'reject'} loadingText="Rejecting" disabled={busy !== null || reason.trim().length < 3} onClick={() => void decide('reject')}>
              Reject and release the card
            </Button>
          </div>
          <p className="text-[12px] text-[#737373]">The customer is told the order is being checked and, if rejected, that it could not be completed. They are never told why.</p>
        </div>
      ) : (
        <p className="mt-3 border-t border-[#f0f0f0] pt-3 text-[12.5px] text-[#737373]">
          {review.decidedBy ? `${review.decidedBy} · ` : ''}
          {dateTime(review.decidedAt)}
          {review.decisionReason ? ` · ${review.decisionReason}` : ''}
        </p>
      )}
    </li>
  );
}

/** Admin: orders held for review, and the IP / email / domain blocklist. */
export function FraudRiskPanel({
  onError,
  onNotice,
  refreshTrigger,
}: {
  onError: (message: string | null) => void;
  onNotice: (message: string | null) => void;
  refreshTrigger?: number;
}) {
  const [view, setView] = useState<'queue' | 'blocklist'>('queue');
  const [filter, setFilter] = useState<'PENDING' | 'ALL'>('PENDING');
  const [reviews, setReviews] = useState<FraudReview[] | null>(null);
  const [entries, setEntries] = useState<BlocklistEntry[] | null>(null);
  const [loading, setLoading] = useState(false);

  const [kind, setKind] = useState<BlocklistKind>('email_domain');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [r, b] = await Promise.all([fetchFraudReviews(), fetchBlocklist()]);
      setReviews(r);
      setEntries(b);
      onError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load fraud & risk');
      onError(err instanceof Error ? err.message : 'Unable to load fraud & risk');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTrigger]);

  const waiting = (reviews ?? []).filter((r) => r.status === 'PENDING').length;
  const shown = (reviews ?? []).filter((r) => filter === 'ALL' || r.status === 'PENDING');
  const shownPage = usePagination(shown, 10);
  const entriesPage = usePagination(entries ?? [], 10);

  async function add() {
    setAdding(true);
    onError(null);
    try {
      const entry = await addBlocklistEntry({ kind, value: value.trim(), reason: reason.trim() });
      setEntries((cur) => [entry, ...(cur ?? []).filter((e) => e.entryId !== entry.entryId)]);
      setValue('');
      setReason('');
      onNotice(`Blocked ${entry.value}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to add to the blocklist');
    } finally {
      setAdding(false);
    }
  }

  async function remove(entry: BlocklistEntry) {
    onError(null);
    try {
      await removeBlocklistEntry(entry.entryId);
      setEntries((cur) => (cur ?? []).filter((e) => e.entryId !== entry.entryId));
      onNotice(`Removed ${entry.value} from the blocklist.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to remove the entry');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-[8px] border border-[#e5e5e5] bg-white p-0.5 text-[13px]">
          {(
            [
              ['queue', `Review queue${waiting > 0 ? ` (${waiting})` : ''}`],
              ['blocklist', `Blocklist${entries ? ` (${entries.length})` : ''}`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              className={`rounded-[6px] px-3 py-1.5 font-medium transition-colors ${view === id ? 'bg-[#ecfccb] text-[#3f6212]' : 'text-[#525252] hover:text-[#171717]'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <Button variant="secondary" onClick={() => void load()} loading={loading} loadingText="Refreshing">
          Refresh
        </Button>
      </div>

      {view === 'queue' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13px] text-[#737373]">
              Orders from new accounts that went over their limits wait here. The card is only authorized, nothing is registered, and nothing is charged until you approve.
            </p>
            <Select aria-label="Show reviews" value={filter} onChange={(e) => setFilter(e.target.value as 'PENDING' | 'ALL')} className="h-9 rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[13px] text-[#171717]">
              <option value="PENDING">Waiting for a decision</option>
              <option value="ALL">All decisions</option>
            </Select>
          </div>
          {reviews === null ? (
            error ? <ErrorState message={error} onRetry={() => void load()} /> : <SkeletonTable rows={5} cols={4} />
          ) : shown.length === 0 ? (
            <div className="rounded-[10px] border border-[#e5e5e5] bg-white px-4 py-8 text-center">
              <p className="text-[14px] font-medium text-[#171717]">{filter === 'PENDING' ? 'Nothing is waiting for review.' : 'No orders have been held yet.'}</p>
              <p className="mt-1 text-[13px] text-[#737373]">Held orders appear here with the reason they were flagged.</p>
            </div>
          ) : (
            <>
              <ul className="space-y-3">
                {shownPage.pageItems.map((r) => (
                  <ReviewCard
                    key={r.reviewId}
                    review={r}
                    onError={onError}
                    onDecided={(message) => {
                      onNotice(message);
                      void load();
                    }}
                  />
                ))}
              </ul>
              <Pagination
                page={shownPage.page}
                pageCount={shownPage.pageCount}
                onPageChange={shownPage.setPage}
                total={shownPage.total}
                from={shownPage.from}
                to={shownPage.to}
                label="reviews"
              />
            </>
          )}
        </div>
      )}

      {view === 'blocklist' && (
        <div className="space-y-4">
          <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-4">
            <h3 className="text-[14.5px] font-semibold text-[#171717]">Block an address or domain</h3>
            <p className="mt-0.5 text-[12.5px] text-[#737373]">
              A match is refused at sign-up and at checkout with a neutral message. Domain names can use * as a wildcard, for example *paypal*.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-[190px_1fr_1.2fr_auto]">
              <Select aria-label="What to block" value={kind} onChange={(e) => setKind(e.target.value as BlocklistKind)} className={fieldClass}>
                {(Object.keys(KIND_LABEL) as BlocklistKind[]).map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k]}
                  </option>
                ))}
              </Select>
              <input value={value} onChange={(e) => setValue(e.target.value)} placeholder={KIND_PLACEHOLDER[kind]} aria-label="Value to block" maxLength={253} className={fieldClass} />
              <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (kept in the audit log)" aria-label="Reason" maxLength={500} className={fieldClass} />
              <Button type="button" loading={adding} loadingText="Adding" disabled={value.trim().length < 2 || reason.trim().length < 3} onClick={() => void add()}>
                Block
              </Button>
            </div>
          </div>

          <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-4">
            {entries === null ? (
              error ? <ErrorState message={error} onRetry={() => void load()} /> : <SkeletonTable rows={5} cols={4} />
            ) : entries.length === 0 ? (
              <p className="text-[13.5px] text-[#737373]">Nothing is blocked.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-[13.5px]">
                  <thead>
                    <tr className="border-b border-[#e5e5e5] text-[12px] uppercase tracking-wide text-[#737373]">
                      <th className="py-2 pr-3">Type</th>
                      <th className="py-2 pr-3">Blocked</th>
                      <th className="py-2 pr-3">Reason</th>
                      <th className="py-2 pr-3">Added</th>
                      <th className="py-2 text-right">&nbsp;</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f0f0f0]">
                    {entriesPage.pageItems.map((e) => (
                      <tr key={e.entryId}>
                        <td className="py-2.5 pr-3 text-[#525252]">{KIND_LABEL[e.kind]}</td>
                        <td className="py-2.5 pr-3 font-[family-name:var(--font-mono)] text-[#171717]">{e.value}</td>
                        <td className="py-2.5 pr-3 text-[#525252]">{e.reason}</td>
                        <td className="py-2.5 pr-3 text-[12px] text-[#737373]">
                          {e.createdBy}
                          <span className="block">{dateTime(e.createdAt)}</span>
                        </td>
                        <td className="py-2.5 text-right">
                          <button type="button" onClick={() => void remove(e)} className="text-[12.5px] font-medium text-[#b91c1c] hover:underline">
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Pagination
                  page={entriesPage.page}
                  pageCount={entriesPage.pageCount}
                  onPageChange={entriesPage.setPage}
                  total={entriesPage.total}
                  from={entriesPage.from}
                  to={entriesPage.to}
                  label="entries"
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
