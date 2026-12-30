'use client';

import React, { useCallback, useEffect, useState } from 'react';
import type { AdminIcannDomainDto, DomainHoldType } from '@zoiko/shared';
import {
  fetchIcannDomains,
  resendIcannVerification,
  resendIcannWdrp,
  restoreIcannDomain,
  setIcannDomainHold,
} from '@/lib/admin-api';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/ListSelect';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { ErrorState } from '@/components/ui/StateViews';

type IcannFilter = 'all' | 'holds' | 'unverified' | 'rgp';

const HOLD_LABEL: Record<DomainHoldType, string> = {
  CLIENT_HOLD: 'Client Hold (Paused)',
  SERVER_HOLD: 'Server Hold (Registry Pause)',
  UDRP_LOCK: 'UDRP Dispute Lock',
};

const HOLD_STYLE: Record<DomainHoldType, string> = {
  CLIENT_HOLD: 'bg-[#fef3c7] text-[#92400e]',
  SERVER_HOLD: 'bg-[#fef2f2] text-[#b91c1c]',
  UDRP_LOCK: 'bg-[#dbeafe] text-[#1e40af]',
};

const VERIFY_STYLE: Record<AdminIcannDomainDto['verificationStatus'], string> = {
  VERIFIED: 'bg-[#dcfce7] text-[#166534]',
  PENDING: 'bg-[#fef3c7] text-[#92400e]',
  FAILED: 'bg-[#fef2f2] text-[#b91c1c]',
  UNKNOWN: 'bg-[#f4f4f5] text-[#525252]',
};

const dateOnly = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString() : '—');

/** Admin: ICANN contact verification, WDRP reminders, domain holds/UDRP locks, and RGP recovery. */
export function IcannCompliancePanel({
  onNotice,
  onError,
  refreshTrigger,
}: {
  onNotice: (message: string | null) => void;
  onError: (message: string | null) => void;
  refreshTrigger?: number;
}) {
  const [filter, setFilter] = useState<IcannFilter>('all');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<AdminIcannDomainDto[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Hold / Restore modal state
  const [holdTarget, setHoldTarget] = useState<AdminIcannDomainDto | null>(null);
  const [holdType, setHoldType] = useState<DomainHoldType>('CLIENT_HOLD');
  const [holdReason, setHoldReason] = useState('');
  const [restoreTarget, setRestoreTarget] = useState<AdminIcannDomainDto | null>(null);
  const [restoreReason, setRestoreReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchIcannDomains(filter, search.trim() || undefined);
      setItems(list);
      onError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load ICANN compliance domains');
      onError(err instanceof Error ? err.message : 'Unable to load ICANN compliance domains');
    } finally {
      setLoading(false);
    }
  }, [filter, search, onError]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, refreshTrigger]);

  async function handleResendVerification(d: AdminIcannDomainDto) {
    setBusyKey(`ver:${d.domainId}`);
    onError(null);
    onNotice(null);
    try {
      const res = await resendIcannVerification(d.domainId);
      onNotice(`Sent ICANN contact verification email for ${d.nameULabel} to ${res.sentTo}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to resend verification email');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleResendWdrp(d: AdminIcannDomainDto) {
    setBusyKey(`wdrp:${d.domainId}`);
    onError(null);
    onNotice(null);
    try {
      const res = await resendIcannWdrp(d.domainId);
      onNotice(`Sent annual WHOIS (WDRP) reminder for ${d.nameULabel} to ${res.sentTo}.`);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to send WDRP reminder');
    } finally {
      setBusyKey(null);
    }
  }

  async function submitHold(nextHoldType: DomainHoldType | null) {
    if (!holdTarget) return;
    if (holdReason.trim().length < 3) {
      onError('Enter a reason of at least 3 characters.');
      return;
    }
    setBusyKey(`hold:${holdTarget.domainId}`);
    onError(null);
    onNotice(null);
    try {
      await setIcannDomainHold(holdTarget.domainId, nextHoldType, holdReason.trim());
      onNotice(
        nextHoldType
          ? `Applied ${HOLD_LABEL[nextHoldType]} to ${holdTarget.nameULabel}.`
          : `Lifted hold on ${holdTarget.nameULabel}.`,
      );
      setHoldTarget(null);
      setHoldReason('');
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to update domain hold');
    } finally {
      setBusyKey(null);
    }
  }

  async function submitRestore() {
    if (!restoreTarget) return;
    if (restoreReason.trim().length < 3) {
      onError('Enter a recovery reason of at least 3 characters.');
      return;
    }
    setBusyKey(`restore:${restoreTarget.domainId}`);
    onError(null);
    onNotice(null);
    try {
      await restoreIcannDomain(restoreTarget.domainId, restoreReason.trim());
      onNotice(`Restored ${restoreTarget.nameULabel} back to active status.`);
      setRestoreTarget(null);
      setRestoreReason('');
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to restore domain');
    } finally {
      setBusyKey(null);
    }
  }

  const holdsCount = (items ?? []).filter((d) => Boolean(d.holdType)).length;
  const unverifiedCount = (items ?? []).filter((d) => d.verificationStatus === 'PENDING' || d.verificationStatus === 'FAILED').length;
  const rgpCount = (items ?? []).filter((d) => ['EXPIRED', 'REDEMPTION', 'GRACE'].includes(d.lifecycleState)).length;

  const itemsPage = usePagination(items ?? [], 10);

  return (
    <div className="space-y-5">
      <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold text-[#171717]">ICANN Compliance &amp; Domain Holds</h2>
            <p className="text-[12.5px] text-[#737373]">
              Manage contact verification emails, yearly WDRP reminders, domain holds/UDRP dispute locks, and expired domain recovery.
            </p>
          </div>
          <Button variant="secondary" onClick={() => void load()} loading={loading} loadingText="Refreshing">
            Refresh
          </Button>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-3">
            <div className="text-[11.5px] font-medium text-[#737373]">Active Holds / UDRP</div>
            <div className="mt-0.5 text-[20px] font-semibold text-[#171717]">{holdsCount}</div>
          </div>
          <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-3">
            <div className="text-[11.5px] font-medium text-[#737373]">Needs Contact Verification</div>
            <div className="mt-0.5 text-[20px] font-semibold text-[#171717]">{unverifiedCount}</div>
          </div>
          <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-3">
            <div className="text-[11.5px] font-medium text-[#737373]">Expired / RGP Recoverable</div>
            <div className="mt-0.5 text-[20px] font-semibold text-[#171717]">{rgpCount}</div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['all', 'All Domains'],
                ['holds', 'Active Holds & UDRP'],
                ['unverified', 'Needs Verification'],
                ['rgp', 'Expired / RGP'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`rounded-full px-3 py-1.5 text-[12.5px] font-medium transition-colors cursor-pointer ${
                  filter === id
                    ? 'bg-[#D8EC36] font-semibold text-[#181a15]'
                    : 'bg-[#f4f4f5] text-[#525252] hover:bg-[#e5e5e5]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void load();
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search domain or email..."
              className="h-9 w-56 rounded-[6px] border border-[#e5e5e5] bg-white px-3 text-[13px] text-[#171717] focus:outline-none"
            />
            <Button type="submit" variant="secondary">
              Filter
            </Button>
          </form>
        </div>

        <div className="mt-4 space-y-3">
          {items === null ? (
            error ? (
              <ErrorState message={error} onRetry={() => void load()} />
            ) : (
              <p className="py-6 text-center text-[13.5px] text-[#737373]">Loading domains…</p>
            )
          ) : items.length === 0 ? (
            <p className="py-6 text-center text-[13.5px] text-[#737373]">No domains match this filter.</p>
          ) : (
            itemsPage.pageItems.map((d) => {
              const isRecoverable = ['EXPIRED', 'REDEMPTION', 'GRACE'].includes(d.lifecycleState);
              return (
                <div
                  key={d.domainId}
                  className="flex flex-wrap items-start justify-between gap-4 rounded-[10px] border border-[#e5e5e5] bg-white p-4"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[14.5px] font-semibold text-[#171717]">{d.nameULabel}</span>
                      <span className="rounded-full bg-[#f4f4f5] px-2 py-0.5 text-[11px] font-semibold text-[#525252]">
                        {d.lifecycleState}
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${VERIFY_STYLE[d.verificationStatus]}`}>
                        Contact: {d.verificationStatus}
                      </span>
                      {d.holdType && (
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${HOLD_STYLE[d.holdType]}`}>
                          {HOLD_LABEL[d.holdType]}
                        </span>
                      )}
                    </div>
                    <p className="text-[12.5px] text-[#525252]">
                      Owner: {d.ownerEmail ?? '—'} · Registrant: {d.registrantEmail ?? '—'} · Expires: {dateOnly(d.expiresAt)} · Last WDRP:{' '}
                      {dateOnly(d.lastWdrpSentAt)}
                    </p>
                    {d.holdType && d.holdReason && (
                      <p className="text-[12px] text-[#92400e]">
                        Hold reason: {d.holdReason} (by {d.holdBy ?? 'admin'} on {dateOnly(d.holdAt)})
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      loading={busyKey === `ver:${d.domainId}`}
                      loadingText="Sending"
                      onClick={() => void handleResendVerification(d)}
                    >
                      Resend Verification
                    </Button>
                    <Button
                      variant="secondary"
                      loading={busyKey === `wdrp:${d.domainId}`}
                      loadingText="Sending"
                      onClick={() => void handleResendWdrp(d)}
                    >
                      Send WDRP
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setHoldTarget(d);
                        setHoldType(d.holdType ?? 'CLIENT_HOLD');
                        setHoldReason('');
                      }}
                    >
                      {d.holdType ? 'Manage Hold' : 'Apply Hold / UDRP'}
                    </Button>
                    {isRecoverable && (
                      <Button
                        variant="primary"
                        onClick={() => {
                          setRestoreTarget(d);
                          setRestoreReason('');
                        }}
                      >
                        RGP Restore
                      </Button>
                    )}
                  </div>
                </div>
              );
            })
          )}
          {items && items.length > 0 && (
            <Pagination
              page={itemsPage.page}
              pageCount={itemsPage.pageCount}
              onPageChange={itemsPage.setPage}
              total={itemsPage.total}
              from={itemsPage.from}
              to={itemsPage.to}
              label="domains"
            />
          )}
        </div>
      </div>

      {holdTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-[12px] border border-[#e5e5e5] bg-white p-5 shadow-xl">
            <h3 className="text-[16px] font-semibold text-[#171717]">
              {holdTarget.holdType ? `Manage Hold — ${holdTarget.nameULabel}` : `Apply Hold / UDRP — ${holdTarget.nameULabel}`}
            </h3>
            <p className="mt-1 text-[12.5px] text-[#737373]">
              Holds pause DNS/resolution or lock transfers for compliance or legal disputes. Every change is logged and notifies the owner.
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-[12.5px] font-medium text-[#171717]">Hold / Lock Type</label>
                <Select
                  value={holdType}
                  onChange={(e) => setHoldType(e.target.value as DomainHoldType)}
                  className="h-9 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-3 text-[13px] text-[#171717]"
                >
                  <option value="CLIENT_HOLD">Client Hold (Paused by registrar)</option>
                  <option value="SERVER_HOLD">Server Hold (Registry hold)</option>
                  <option value="UDRP_LOCK">UDRP Dispute Lock (Legal transfer lock)</option>
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-[12.5px] font-medium text-[#171717]">Reason</label>
                <textarea
                  rows={3}
                  value={holdReason}
                  onChange={(e) => setHoldReason(e.target.value)}
                  placeholder="Explain why this hold is being applied or lifted..."
                  className="w-full rounded-[6px] border border-[#e5e5e5] bg-white px-3 py-2 text-[13px] text-[#171717] focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={() => setHoldTarget(null)} disabled={busyKey === `hold:${holdTarget.domainId}`}>
                Cancel
              </Button>
              {holdTarget.holdType && (
                <Button
                  variant="secondary"
                  loading={busyKey === `hold:${holdTarget.domainId}`}
                  loadingText="Lifting"
                  onClick={() => void submitHold(null)}
                >
                  Lift Hold
                </Button>
              )}
              <Button
                variant="primary"
                loading={busyKey === `hold:${holdTarget.domainId}`}
                loadingText="Saving"
                onClick={() => void submitHold(holdType)}
              >
                Apply {HOLD_LABEL[holdType]}
              </Button>
            </div>
          </div>
        </div>
      )}

      {restoreTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-[12px] border border-[#e5e5e5] bg-white p-5 shadow-xl">
            <h3 className="text-[16px] font-semibold text-[#171717]">RGP Restore — {restoreTarget.nameULabel}</h3>
            <p className="mt-1 text-[12.5px] text-[#737373]">
              Recovers an expired or redemption-period domain back to active status at the registrar and clears any holds.
            </p>
            <div className="mt-4">
              <label className="mb-1 block text-[12.5px] font-medium text-[#171717]">Recovery Reason</label>
              <textarea
                rows={3}
                value={restoreReason}
                onChange={(e) => setRestoreReason(e.target.value)}
                placeholder="e.g. Customer paid RGP recovery fee on invoice #..."
                className="w-full rounded-[6px] border border-[#e5e5e5] bg-white px-3 py-2 text-[13px] text-[#171717] focus:outline-none"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setRestoreTarget(null)} disabled={busyKey === `restore:${restoreTarget.domainId}`}>
                Cancel
              </Button>
              <Button
                variant="primary"
                loading={busyKey === `restore:${restoreTarget.domainId}`}
                loadingText="Restoring"
                onClick={() => void submitRestore()}
              >
                Restore Domain
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
