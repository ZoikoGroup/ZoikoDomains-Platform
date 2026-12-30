'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { AdminExternalDomainDto, ExternalDomainStage } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { activateOwnDomainAdmin, closeOwnDomainAdmin, fetchOwnDomainsAdmin, setOwnDomainActivationCodeAdmin } from '@/lib/admin-api';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { SkeletonList } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';
import { ExportButton } from '@/components/ui/ListControls';
import { downloadCsv } from '@/lib/csv';

const inputCls =
  'h-9 w-full rounded-[8px] border border-[#d4d4d4] bg-white px-3 font-mono text-[12.5px] text-[#171717] focus:border-[#65a30d] focus:outline-none';
const card = 'rounded-[10px] border border-[#e5e5e5] bg-white p-5';
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

const GROUPS: Array<{ id: string; title: string; hint: string; stages: ExternalDomainStage[] }> = [
  { id: 'activation', title: 'Needs activation', hint: 'Ownership proved. Do the Openprovider step below.', stages: ['ACTIVATION'] },
  { id: 'conflict', title: 'Conflicts', hint: 'Proved control, but another account already uses email on the domain.', stages: ['CONFLICT'] },
  { id: 'ownership', title: 'Waiting for the customer', hint: 'Customer has not published the ownership record yet.', stages: ['OWNERSHIP'] },
  { id: 'live', title: 'Activated', hint: 'Email is on.', stages: ['DNS', 'READY'] },
  { id: 'closed', title: 'Closed', hint: 'Cancelled, expired, or lost to the first verified account.', stages: ['CLOSED'] },
];

/**
 * Own domains (registered at other registrars). Customers prove ownership themselves with their
 * own Zoiko record; our team then activates email in the Openprovider panel (no API for that).
 */
export function OwnDomainsPanel({ onNotice, onError }: { onNotice: (m: string) => void; onError: (m: string) => void }) {
  const [rows, setRows] = useState<AdminExternalDomainDto[] | null>(null);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setRows(await fetchOwnDomainsAdmin());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load own domains');
      onError(err instanceof Error ? err.message : 'Unable to load own domains');
    }
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(key: string, fn: () => Promise<unknown>, ok: string) {
    setBusy(key);
    try {
      await fn();
      onNotice(ok);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setBusy(null);
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows ?? [];
    return (rows ?? []).filter((r) =>
      [r.domainName, r.customer?.customerId, r.customer?.email, r.customer?.name].some((v) => v?.toLowerCase().includes(q)),
    );
  }, [rows, query]);

  // One pagination hook per group (GROUPS is a fixed-length list, so hook order is stable).
  const pagers = {
    activation: usePagination(filtered.filter((r) => r.stage === 'ACTIVATION'), 10),
    conflict: usePagination(filtered.filter((r) => r.stage === 'CONFLICT'), 10),
    ownership: usePagination(filtered.filter((r) => r.stage === 'OWNERSHIP'), 10),
    live: usePagination(filtered.filter((r) => r.stage === 'DNS' || r.stage === 'READY'), 10),
    closed: usePagination(filtered.filter((r) => r.stage === 'CLOSED'), 10),
  } as const;

  return (
    <div className="space-y-4">
      <div className={card}>
        <h2 className="text-[15px] font-semibold text-[#171717]">Own email domains</h2>
        <p className="mt-1 text-[13px] text-[#525252]">
          Domains registered at other registrars. Customers prove ownership themselves (TXT <span className="font-mono">_zoiko-verify</span>,
          unique to their account, checked automatically and daily afterwards). Then activate each one:
        </p>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-[13px] text-[#404040]">
          <li>
            Openprovider control panel → <strong>Email</strong> → add the domain. Copy the verification code.
          </li>
          <li>Paste it below and click Save code. The customer sees it as step 2 on their domain page.</li>
          <li>
            When <strong>Activation record found</strong> shows, press Verify in the Openprovider panel, then <strong>Activate email</strong> here.
          </li>
        </ol>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            className={`${inputCls} max-w-[340px] font-sans`}
            placeholder="Search domain, customer ID, email or name"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Button variant="secondary" onClick={() => void load()}>
            Refresh
          </Button>
          <ExportButton
            onClick={() =>
              downloadCsv(
                `own-domains-${new Date().toISOString().slice(0, 10)}`,
                [
                  { header: 'Domain', value: (r: AdminExternalDomainDto) => r.domainName },
                  { header: 'Stage', value: (r: AdminExternalDomainDto) => r.stage },
                  { header: 'Customer ID', value: (r: AdminExternalDomainDto) => r.customer?.customerId ?? '' },
                  { header: 'Customer name', value: (r: AdminExternalDomainDto) => r.customer?.name ?? '' },
                  { header: 'Customer email', value: (r: AdminExternalDomainDto) => r.customer?.email ?? '' },
                  { header: 'Mailboxes', value: (r: AdminExternalDomainDto) => r.mailboxCount },
                  { header: 'Requested', value: (r: AdminExternalDomainDto) => r.createdAt ?? '' },
                  { header: 'Ownership verified', value: (r: AdminExternalDomainDto) => r.verifiedAt ?? '' },
                  { header: 'Closed reason', value: (r: AdminExternalDomainDto) => r.closedReason ?? '' },
                ],
                filtered,
              )
            }
            disabled={filtered.length === 0}
          />
        </div>
      </div>

      {rows === null ? (
        error ? <ErrorState message={error} onRetry={() => void load()} /> : <SkeletonList rows={5} />
      ) : (
        GROUPS.map((g) => {
          const pager = pagers[g.id as keyof typeof pagers];
          if (pager.total === 0 && (g.id === 'closed' || g.id === 'conflict')) return null;
          return (
            <section key={g.id} className={card}>
              <h3 className="text-[14px] font-semibold text-[#171717]">
                {g.title} ({pager.total})
              </h3>
              <p className="text-[12px] text-[#737373]">{g.hint}</p>
              {pager.total === 0 ? (
                <p className="mt-3 text-[13px] text-[#737373]">Nothing here.</p>
              ) : (
                <div className="mt-3 divide-y divide-[#f4f4f5]">
                  {pager.pageItems.map((r) => {
                    const draft = codes[r.claimId] ?? r.activationRecord?.value ?? '';
                    return (
                      <div key={r.claimId} className="space-y-2 py-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <p className="font-mono text-[14px] font-semibold text-[#171717]">{r.domainName}</p>
                            <p className="text-[12px] text-[#525252]">
                              {r.customer ? (
                                <>
                                  Customer <span className="font-mono font-medium">{r.customer.customerId || '—'}</span> · {r.customer.name} ·{' '}
                                  {r.customer.email}
                                </>
                              ) : (
                                <>Workspace {r.tenantId}</>
                              )}
                            </p>
                            <p className="text-[11.5px] text-[#737373]">
                              Requested {when(r.createdAt)} · ownership verified {when(r.verifiedAt)} · {r.mailboxCount} mailbox
                              {r.mailboxCount === 1 ? '' : 'es'}
                              {r.ownershipOk === false && <span className="ml-1 font-medium text-[#b91c1c]">· ownership record removed</span>}
                              {r.closedReason && <> · {r.closedReason}</>}
                            </p>
                          </div>
                          {g.id === 'activation' && (
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11.5px] font-medium ${
                                !r.activationRecord?.value
                                  ? 'bg-[#f4f4f5] text-[#52525b]'
                                  : r.activationFound
                                    ? 'bg-[#dcfce7] text-[#166534]'
                                    : 'bg-[#fef3c7] text-[#92400e]'
                              }`}
                            >
                              {!r.activationRecord?.value ? 'Needs code' : r.activationFound ? 'Activation record found' : 'Waiting for customer'}
                            </span>
                          )}
                        </div>

                        {g.id === 'activation' && (
                          <div className="flex flex-wrap items-end gap-2">
                            <label className="flex min-w-[280px] flex-1 flex-col gap-1 text-[12px] font-medium text-[#404040]">
                              Code from the Openprovider panel
                              <input
                                className={inputCls}
                                value={draft}
                                onChange={(e) => setCodes((c) => ({ ...c, [r.claimId]: e.target.value }))}
                                spellCheck={false}
                                autoComplete="off"
                              />
                            </label>
                            <Button
                              variant="secondary"
                              loading={busy === `code:${r.claimId}`}
                              loadingText="Saving"
                              disabled={!draft.trim() || draft.trim() === r.activationRecord?.value}
                              onClick={() =>
                                void run(`code:${r.claimId}`, () => setOwnDomainActivationCodeAdmin(r.claimId, draft.trim()), `Code saved for ${r.domainName}`)
                              }
                            >
                              Save code
                            </Button>
                            <Button
                              variant="primary"
                              loading={busy === `activate:${r.claimId}`}
                              loadingText="Activating"
                              disabled={!r.activationFound}
                              onClick={() => {
                                if (!window.confirm(`Did Verify for ${r.domainName} succeed in the Openprovider panel?`)) return;
                                void run(`activate:${r.claimId}`, () => activateOwnDomainAdmin(r.claimId), `Email activated for ${r.domainName}`);
                              }}
                            >
                              Activate email
                            </Button>
                          </div>
                        )}

                        {g.id === 'live' ? (
                          <p className="text-[12px] text-[#15803d]">
                            ✓ Email activated{r.verifiedAt ? ` · ${when(r.verifiedAt)}` : ''}. Remove it from the domain&apos;s page if needed.
                          </p>
                        ) : g.id !== 'closed' ? (
                          <button
                            type="button"
                            className="text-[12px] font-medium text-[#dc2626] hover:underline disabled:opacity-50"
                            disabled={busy === `close:${r.claimId}`}
                            onClick={() => {
                              const reason = window.prompt(`Close the request for ${r.domainName}? Reason (shown to the customer):`, '');
                              if (reason === null) return;
                              void run(`close:${r.claimId}`, () => closeOwnDomainAdmin(r.claimId, reason), `${r.domainName} closed`);
                            }}
                          >
                            Close request
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                  <Pagination
                    page={pager.page}
                    pageCount={pager.pageCount}
                    onPageChange={pager.setPage}
                    total={pager.total}
                    from={pager.from}
                    to={pager.to}
                    label="domains"
                  />
                </div>
              )}
            </section>
          );
        })
      )}
    </div>
  );
}
