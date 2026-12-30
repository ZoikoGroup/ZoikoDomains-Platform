'use client';

import { Select } from '@/components/ui/ListSelect';
import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ChevronLeft, Download, Search } from 'lucide-react';
import { formatMoneyMinor, type AuthUser } from '@zoiko/shared';
import {
  adminAccountAction,
  adminAddCustomerNote,
  adminExtendDomain,
  adminSetDomainLock,
  adminSetDomainNameservers,
  downloadAdminCustomerPdf,
  fetchAdminCustomerDetail,
  fetchAdminCustomers,
  fetchAdminDomains,
  searchAdminCustomers,
  type AdminAccountAction,
  type AdminCustomer,
  type AdminCustomerDetail,
} from '@/lib/admin-api';
import type { ManagedDomainDto } from '@/lib/domain-api';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';

const dateOnly = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString() : '—');
const dateTime = (iso?: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

function Pill({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'neutral' | 'good' | 'warn' }) {
  const tones = {
    neutral: 'bg-[#f4f4f5] text-[#525252]',
    good: 'bg-[#ecfccb] text-[#3f6212]',
    warn: 'bg-[#fef3c7] text-[#92400e]',
  };
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${tones[tone]}`}>{children}</span>
  );
}

function Field({ label, value }: { label: string; value?: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[12px] text-[#737373]">{label}</dt>
      <dd className="mt-0.5 break-words text-[13.5px] text-[#171717]">{value || '—'}</dd>
    </div>
  );
}

/** Monospace value with an inline copy button — used for identifiers admins reconcile across dashboards. */
function CopyableMono({ value }: { value: string }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="font-mono text-[13px]">{value}</span>
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard?.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        className="rounded-[5px] border border-[#e5e5e5] px-1.5 py-0.5 text-[11px] font-medium text-[#4d7c0f] hover:bg-[#f4f4f5]"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </span>
  );
}

function Section({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
      <h3 className="text-[15px] font-semibold text-[#171717]">
        {title}
        {count !== undefined && <span className="ml-1.5 font-normal text-[#737373]">({count})</span>}
      </h3>
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** Admin: find a customer by name, email, mobile number or customer id, then see everything about them. */
export function CustomerLookupPanel({ adminRole = 'super_admin' }: { adminRole?: 'super_admin' | 'support' | 'finance' }) {
  const isSuper = adminRole === 'super_admin';
  const canLockNs = isSuper || adminRole === 'support';
  const canExtend = isSuper || adminRole === 'finance';
  const canExport = isSuper || adminRole === 'support';
  const canSuspend = isSuper;
  const canSignOut = isSuper || adminRole === 'support';
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AdminCustomer[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminCustomerDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [manageId, setManageId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [nsText, setNsText] = useState('');
  const [extendYears, setExtendYears] = useState(1);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [noteText, setNoteText] = useState('');
  const [safetyReason, setSafetyReason] = useState('');
  const [safetyError, setSafetyError] = useState<string | null>(null);
  const [allCustomers, setAllCustomers] = useState<AuthUser[] | null>(null);
  const [allDomains, setAllDomains] = useState<ManagedDomainDto[]>([]);
  const [directoryError, setDirectoryError] = useState<string | null>(null);
  const [directoryReload, setDirectoryReload] = useState(0);

  const allCustomersPage = usePagination(allCustomers ?? [], 10);
  const resultsPage = usePagination(results ?? [], 10);
  const detailDomainsPage = usePagination(detail?.domains ?? [], 10);
  const detailOrdersPage = usePagination(detail?.orders ?? [], 10);

  function openManage(id: string) {
    setManageId((cur) => (cur === id ? null : id));
    setReason('');
    setNsText('');
    setExtendYears(1);
    setActionNotice(null);
    setError(null);
  }

  async function runDomainAction(label: string, confirmText: string, fn: () => Promise<ManagedDomainDto>) {
    if (!detail) return;
    if (reason.trim().length < 5) {
      setError('Give a short reason (5+ characters). It is saved in the audit log.');
      return;
    }
    if (!window.confirm(confirmText)) return;
    setActionBusy(true);
    setError(null);
    setActionNotice(null);
    try {
      const updated = await fn();
      setDetail((cur) =>
        cur ? { ...cur, domains: cur.domains.map((d) => (d.domainId === updated.domainId ? { ...d, ...updated } : d)) } : cur,
      );
      setActionNotice(`${label} done. The customer has been notified.`);
      setReason('');
    } catch (err) {
      setError(err instanceof Error ? err.message : `${label} failed`);
    } finally {
      setActionBusy(false);
    }
  }

  async function runAccountAction(action: AdminAccountAction) {
    if (!detail) return;
    setSafetyError(null);
    if (safetyReason.trim().length < 5) {
      setSafetyError('Type a short reason first (at least 5 characters). It is saved in the audit log.');
      return;
    }
    const confirmText =
      action === 'suspend'
        ? `Suspend ${detail.customer.email}? They will be signed out everywhere and cannot sign in until you reactivate.`
        : action === 'reactivate'
          ? `Reactivate ${detail.customer.email}? They will be able to sign in again.`
          : `Sign ${detail.customer.email} out of every device? They can sign in again with their password.`;
    if (!window.confirm(confirmText)) return;
    setActionBusy(true);
    setError(null);
    setActionNotice(null);
    try {
      const r = await adminAccountAction(detail.customer.userId, action, safetyReason.trim());
      const full = await fetchAdminCustomerDetail(detail.customer.userId);
      setDetail(full);
      setSafetyReason('');
      setActionNotice(
        action === 'suspend' ? 'Account suspended and signed out everywhere.' : action === 'reactivate' ? 'Account reactivated.' : 'Signed out of all devices.',
      );
      void r;
    } catch (err) {
      setSafetyError(err instanceof Error ? err.message : 'Unable to complete this action');
    } finally {
      setActionBusy(false);
    }
  }

  async function saveNote() {
    if (!detail || !noteText.trim()) return;
    setActionBusy(true);
    setError(null);
    try {
      const note = await adminAddCustomerNote(detail.customer.userId, noteText.trim());
      setDetail((cur) => (cur ? { ...cur, notes: [note, ...(cur.notes ?? [])] } : cur));
      setNoteText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save the note');
    } finally {
      setActionBusy(false);
    }
  }

  async function exportPdf() {
    if (!detail) return;
    setExporting(true);
    setError(null);
    try {
      await downloadAdminCustomerPdf(detail.customer.userId, detail.customer.customerId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export customer details');
    } finally {
      setExporting(false);
    }
  }

  async function runSearch(e: React.FormEvent) {
    e.preventDefault();
    if (query.trim().length < 2) {
      setError('Type at least 2 characters: a name, email, mobile number or customer ID.');
      return;
    }
    setSearching(true);
    setError(null);
    try {
      setResults(await searchAdminCustomers(query));
      setDetail(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to search customers');
    } finally {
      setSearching(false);
    }
  }

  async function open(userId: string) {
    setLoadingId(userId);
    setError(null);
    try {
      setDetail(await fetchAdminCustomerDetail(userId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load customer details');
    } finally {
      setLoadingId(null);
    }
  }

  const customerParam = useSearchParams().get('customer');
  useEffect(() => {
    if (customerParam) void open(customerParam);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerParam]);

  // Load & auto-refresh the full customer directory (newest first) while no search/detail is active.
  useEffect(() => {
    let cancelled = false;
    const loadDirectory = async () => {
      if (!cancelled) setDirectoryError(null);
      try {
        const [custs, doms] = await Promise.all([fetchAdminCustomers(), fetchAdminDomains()]);
        if (!cancelled) {
          setAllCustomers(
            [...custs].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '')),
          );
          setAllDomains(doms);
        }
      } catch (err) {
        if (!cancelled && allCustomers === null)
          setDirectoryError(err instanceof Error ? err.message : 'Unable to load customers');
      }
    };
    void loadDirectory();
    const timer = window.setInterval(() => {
      if (!detail && !results) void loadDirectory();
    }, 10_000);
    const onFocus = () => {
      if (!detail && !results) void loadDirectory();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail, results, directoryReload]);

  const c = detail?.customer;

  return (
    <section className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold text-[#171717]">Customer lookup</h2>
          <p className="mt-0.5 text-[12.5px] text-[#737373]">
            Search by name, email, mobile number or customer ID to see the full account, domains and orders.
          </p>
        </div>
      </div>

      <form onSubmit={(e) => void runSearch(e)} autoComplete="off" className="mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-[260px] flex-1">
          <Input
            label="Name, email, mobile number or customer ID"
            name="customer_lookup_query"
            autoComplete="off"
            data-form-type="other"
            data-lpignore="true"
            placeholder="e.g. Priya Nair, priya@example.com, 98765 43210, 13363933"
            value={query}
            onChange={(e) => {
              const v = e.target.value;
              setQuery(v);
              if (v.trim() === '' && !detail) {
                setResults(null);
                setError(null);
              }
            }}
            leftElement={<Search className="h-4 w-4" />}
          />
        </div>
        <Button type="submit" variant="primary" loading={searching} loadingText="Searching">
          Search
        </Button>
        {(results || detail) && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setQuery('');
              setResults(null);
              setDetail(null);
              setError(null);
            }}
          >
            All customers
          </Button>
        )}
      </form>

      {error && (
        <p role="alert" className="mt-3 rounded-[8px] bg-[#fef2f2] px-3 py-2 text-[13px] text-[#dc2626]">
          {error}
        </p>
      )}

      {!detail && !results && (
        <div className="mt-5">
          <div className="flex items-center justify-between gap-2 pb-2">
            <h3 className="text-[14px] font-semibold text-[#171717]">
              All Customers ({allCustomers?.length ?? 0})
            </h3>
            <span className="text-[11.5px] text-[#737373]">Newest first · auto-updates</span>
          </div>
          {allCustomers === null ? (
            directoryError ? (
              <ErrorState message={directoryError} onRetry={() => setDirectoryReload((n) => n + 1)} />
            ) : (
              <SkeletonTable rows={5} cols={4} />
            )
          ) : allCustomers.length === 0 ? (
            <p className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-4 py-3 text-[13px] text-[#525252]">
              No customers found yet.
            </p>
          ) : (
            <>
            <ul className="divide-y divide-[#f0f0f0] rounded-[8px] border border-[#e5e5e5]">
              {allCustomersPage.pageItems.map((cust) => {
                const isNew =
                  cust.createdAt &&
                  Date.now() - new Date(cust.createdAt).getTime() < 24 * 60 * 60 * 1000;
                const location = [cust.city, cust.stateRegion, cust.country].filter(Boolean).join(', ');
                const owned = allDomains.filter((d) => d.tenantId === cust.tenantId);
                return (
                  <li key={cust.userId}>
                    <button
                      type="button"
                      onClick={() => void open(cust.userId)}
                      disabled={loadingId === cust.userId}
                      className="flex w-full flex-col gap-1.5 px-4 py-3 text-left transition-colors hover:bg-[#fafafa] disabled:opacity-60 cursor-pointer"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[14px] font-semibold text-[#171717]">{cust.displayName}</span>
                            {isNew && (
                              <span className="rounded-full bg-[#ecfccb] px-2 py-0.5 text-[10.5px] font-semibold text-[#3f6212]">
                                New
                              </span>
                            )}
                            {cust.customerId && (
                              <span className="rounded bg-[#f4f4f5] px-1.5 py-0.5 font-mono text-[11px] text-[#525252]">
                                #{cust.customerId}
                              </span>
                            )}
                            {cust.suspendedAt && <Pill tone="warn">Suspended</Pill>}
                          </div>
                          <span className="block text-[12.5px] text-[#525252]">
                            {cust.email}{' '}
                            <span className={cust.emailVerified ? 'text-[#166534]' : 'text-[#92400e]'}>
                              ({cust.emailVerified ? 'Verified' : 'Unverified'})
                            </span>
                          </span>
                        </div>
                        <span className="flex items-center gap-2">
                          <Pill tone={cust.role === 'admin' ? 'warn' : 'neutral'}>
                            {cust.role === 'admin' ? 'Admin' : 'Customer'} · {cust.twoFactorEnabled ? '2FA' : 'No 2FA'}
                          </Pill>
                          <span className="text-[12.5px] font-medium text-[#4d7c0f]">
                            {loadingId === cust.userId ? 'Opening…' : 'View details →'}
                          </span>
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-[#737373]">
                        <span>
                          {cust.accountType === 'business'
                            ? `Business${cust.companyName ? ` · ${cust.companyName}` : ''}`
                            : 'Personal'}
                        </span>
                        {cust.phone && <span>Phone: {cust.phone}</span>}
                        {location && <span>Location: {location}</span>}
                        {cust.defaultCurrency && <span>Currency: {cust.defaultCurrency}</span>}
                        {cust.createdAt && <span>Joined: {dateTime(cust.createdAt)}</span>}
                      </div>
                      {owned.length > 0 && (
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span className="text-[11.5px] font-medium text-[#737373]">
                            Domains ({owned.length}):
                          </span>
                          {owned.map((d) => (
                            <span
                              key={d.domainId}
                              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-[12px] text-[#171717]"
                            >
                              <span className="font-medium">{d.nameALabel}</span>
                              <span className="rounded-full bg-[#ecfdf5] px-1.5 text-[10.5px] font-medium text-[#047857]">
                                {d.lifecycleState}
                              </span>
                              <span className="text-[11px] text-[#737373]">exp {dateOnly(d.expiresAt)}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
            <Pagination
              page={allCustomersPage.page}
              pageCount={allCustomersPage.pageCount}
              onPageChange={allCustomersPage.setPage}
              total={allCustomersPage.total}
              from={allCustomersPage.from}
              to={allCustomersPage.to}
              label="customers"
            />
            </>
          )}
        </div>
      )}

      {!detail && results && (
        <div className="mt-4">
          {results.length === 0 ? (
            <p className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-4 py-3 text-[13px] text-[#525252]">
              No customer matches &ldquo;{query.trim()}&rdquo;. Check the spelling, or try the email or customer ID.
            </p>
          ) : (
            <>
            <ul className="divide-y divide-[#f0f0f0] rounded-[8px] border border-[#e5e5e5]">
              {resultsPage.pageItems.map((r) => (
                <li key={r.userId}>
                  <button
                    type="button"
                    onClick={() => void open(r.userId)}
                    disabled={loadingId === r.userId}
                    className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-[#fafafa] disabled:opacity-60 cursor-pointer"
                  >
                    <span>
                      <span className="block text-[14px] font-medium text-[#171717]">{r.displayName}</span>
                      <span className="block text-[12.5px] text-[#525252]">
                        {r.email}
                        {r.phone ? ` · ${r.phone}` : ''}
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="font-mono text-[12px] text-[#737373]">ID {r.customerId ?? '—'}</span>
                      <Pill tone={r.role === 'admin' ? 'warn' : 'neutral'}>{r.role === 'admin' ? 'Admin' : 'Customer'}</Pill>
                      {r.suspendedAt && <Pill tone="warn">Suspended</Pill>}
                      <span className="text-[12.5px] font-medium text-[#4d7c0f]">
                        {loadingId === r.userId ? 'Opening…' : 'View details →'}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <Pagination
              page={resultsPage.page}
              pageCount={resultsPage.pageCount}
              onPageChange={resultsPage.setPage}
              total={resultsPage.total}
              from={resultsPage.from}
              to={resultsPage.to}
              label="results"
            />
            </>
          )}
        </div>
      )}

      {detail && c && (
        <div className="mt-5 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              aria-label="Back to search results"
              onClick={() => setDetail(null)}
              className="rounded-[8px] p-1.5 text-[#737373] transition-colors hover:bg-[#f4f4f5] hover:text-[#171717] cursor-pointer"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#ecfccb] text-[17px] font-semibold uppercase text-[#3f6212]">
              {c.displayName.slice(0, 1)}
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-[18px] font-semibold text-[#171717]">{c.displayName}</h3>
              <p className="truncate font-mono text-[12.5px] text-[#737373]">
                Customer ID {c.customerId ?? '—'} · {c.email}
              </p>
            </div>
            {canExport && (
            <Button type="button" variant="secondary" loading={exporting} loadingText="Preparing" onClick={() => void exportPdf()}>
              <Download className="mr-1.5 h-4 w-4" />
              Export PDF
            </Button>
            )}
            <div className="flex flex-wrap gap-2">
              <Pill tone={c.emailVerified ? 'good' : 'warn'}>{c.emailVerified ? 'Email verified' : 'Email not verified'}</Pill>
              <Pill tone={c.twoFactorEnabled ? 'good' : 'neutral'}>
                {c.twoFactorEnabled ? `2FA on (${c.twoFactorMethod ?? 'authenticator'})` : '2FA off'}
              </Pill>
            </div>
          </div>

          <Section title="Profile">
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Full name" value={[c.firstName, c.lastName].filter(Boolean).join(' ') || c.displayName} />
              <Field label="Email" value={c.email} />
              <Field label="Mobile number" value={c.phone} />
              <Field label="Secondary phone" value={c.secondaryPhone} />
              <Field label="Customer ID" value={<span className="font-mono">{c.customerId}</span>} />
              <Field
                label="Openprovider handle"
                value={c.registrarContactHandle ? <CopyableMono value={c.registrarContactHandle} /> : 'Not yet created'}
              />
              <Field label="Username" value={c.username} />
              <Field label="Account type" value={c.accountType === 'business' ? 'Business' : 'Personal'} />
              <Field label="Company" value={c.companyName} />
              <Field label="Tax ID" value={c.taxId} />
              <Field
                label="Address"
                value={[c.addressLine1, c.city, c.stateRegion, c.postalCode, c.country].filter(Boolean).join(', ')}
              />
              <Field label="Default currency" value={c.defaultCurrency} />
              <Field label="Customer since" value={dateOnly(c.createdAt)} />
              <Field label="Password last changed" value={dateOnly(c.passwordUpdatedAt)} />
              <Field label="Workspace (tenant)" value={<span className="font-mono text-[12.5px]">{c.tenantId}</span>} />
            </dl>
          </Section>

          <Section title="Domains purchased" count={detail.domains.length}>
            {detail.domains.length === 0 ? (
              <p className="text-[13px] text-[#737373]">This customer has no domains yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-left text-[13.5px]">
                  <thead>
                    <tr className="border-b border-[#e5e5e5] text-[12px] uppercase tracking-wide text-[#737373]">
                      <th className="py-2 pr-3">Domain</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Expires</th>
                      <th className="py-2 pr-3">Auto-renew</th>
                      <th className="py-2 pr-3">Lock</th>
                      <th className="py-2 pr-3">Privacy</th>
                      <th className="py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f0f0f0]">
                    {detailDomainsPage.pageItems.map((d) => (
                      <tr key={d.domainId}>
                        <td className="py-2.5 pr-3 font-medium text-[#171717]">{d.nameULabel || d.nameALabel}</td>
                        <td className="py-2.5 pr-3">
                          <Pill tone={d.lifecycleState === 'ACTIVE' ? 'good' : 'neutral'}>{d.lifecycleState}</Pill>
                        </td>
                        <td className="py-2.5 pr-3 text-[#525252]">{dateOnly(d.expiresAt)}</td>
                        <td className="py-2.5 pr-3 text-[#525252]">{d.autoRenew ? 'On' : 'Off'}</td>
                        <td className="py-2.5 pr-3 text-[#525252]">{d.registrarLock ? 'Locked' : 'Unlocked'}</td>
                        <td className="py-2.5 pr-3 text-[#525252]">{d.privacyEnabled ? 'On' : 'Off'}</td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => openManage(d.domainId)}
                            className="rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1 text-[12px] font-medium text-[#171717] hover:bg-[#f4f4f5] cursor-pointer"
                          >
                            {manageId === d.domainId ? 'Close' : 'Manage'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Pagination
                  page={detailDomainsPage.page}
                  pageCount={detailDomainsPage.pageCount}
                  onPageChange={detailDomainsPage.setPage}
                  total={detailDomainsPage.total}
                  from={detailDomainsPage.from}
                  to={detailDomainsPage.to}
                  label="domains"
                />
              </div>
            )}
            {manageId && detail.domains.find((d) => d.domainId === manageId) && (() => {
              const d = detail.domains.find((x) => x.domainId === manageId)!;
              const cid = detail.customer.userId;
              const label = d.nameULabel || d.nameALabel;
              const nsList = nsText.split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
              return (
                <div className="mt-4 space-y-4 rounded-[10px] border border-[#d9e8c5] bg-[#f4f9ec] p-4">
                  <div>
                    <h4 className="text-[14px] font-semibold text-[#171717]">Support actions for {label}</h4>
                    <p className="text-[12.5px] text-[#525252]">
                      Every action needs a reason, is recorded in the audit log and the customer is notified.
                    </p>
                  </div>
                  <Input
                    label="Reason (required)"
                    placeholder="e.g. Customer asked by phone to move registrars"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  {actionNotice && (
                    <p role="status" className="rounded-[8px] bg-[#ecfccb] px-3 py-2 text-[13px] text-[#3f6212]">{actionNotice}</p>
                  )}
                  <div className="grid gap-3 lg:grid-cols-3">
                    <div className={`space-y-2 rounded-[8px] border border-[#e5e5e5] bg-white p-3 ${canLockNs ? '' : 'hidden'}`}>
                      <p className="text-[13px] font-semibold text-[#171717]">Transfer lock</p>
                      <p className="text-[12.5px] text-[#737373]">Currently {d.registrarLock ? 'locked' : 'unlocked'}.</p>
                      <Button
                        type="button"
                        variant="secondary"
                        loading={actionBusy}
                        onClick={() =>
                          void runDomainAction(
                            d.registrarLock ? 'Unlock' : 'Lock',
                            `${d.registrarLock ? 'Unlock' : 'Lock'} ${label} for this customer?`,
                            () => adminSetDomainLock(cid, d.domainId, !d.registrarLock, reason.trim()),
                          )
                        }
                      >
                        {d.registrarLock ? 'Unlock domain' : 'Lock domain'}
                      </Button>
                    </div>

                    <div className={`space-y-2 rounded-[8px] border border-[#e5e5e5] bg-white p-3 ${canLockNs ? '' : 'hidden'}`}>
                      <p className="text-[13px] font-semibold text-[#171717]">Nameservers</p>
                      <textarea
                        value={nsText}
                        onChange={(e) => setNsText(e.target.value)}
                        rows={3}
                        placeholder={'ns1.example.com\nns2.example.com'}
                        className="w-full rounded-[6px] border border-[#d4d4d8] bg-white px-2.5 py-2 font-mono text-[12.5px] text-[#171717]"
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          loading={actionBusy}
                          disabled={nsList.length < 2}
                          onClick={() =>
                            void runDomainAction('Nameserver change', `Set ${label} to ${nsList.join(', ')}?`, () =>
                              adminSetDomainNameservers(cid, d.domainId, { mode: 'CUSTOM', nameservers: nsList }, reason.trim()),
                            )
                          }
                        >
                          Save nameservers
                        </Button>
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() =>
                            void runDomainAction('Nameserver reset', `Reset ${label} to the Zoiko default nameservers?`, () =>
                              adminSetDomainNameservers(cid, d.domainId, { mode: 'ZOIKO_DEFAULT' }, reason.trim()),
                            )
                          }
                          className="rounded-[6px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-[12px] font-medium text-[#171717] hover:bg-[#f4f4f5] disabled:opacity-50 cursor-pointer"
                        >
                          Reset to Zoiko default
                        </button>
                      </div>
                    </div>

                    <div className={`space-y-2 rounded-[8px] border border-[#e5e5e5] bg-white p-3 ${canExtend ? '' : 'hidden'}`}>
                      <p className="text-[13px] font-semibold text-[#171717]">Extend (no charge)</p>
                      <p className="text-[12.5px] text-[#737373]">Expires {dateOnly(d.expiresAt)}. Zoiko pays the registrar; the customer is not billed.</p>
                      <div className="flex items-center gap-2">
                        <Select
                          value={extendYears}
                          onChange={(e) => setExtendYears(Number(e.target.value))}
                          className="h-9 rounded-[6px] border border-[#d4d4d8] bg-white px-2 text-[13px] text-[#171717]"
                        >
                          <option value={1}>1 year</option>
                          <option value={2}>2 years</option>
                        </Select>
                        <Button
                          type="button"
                          variant="secondary"
                          loading={actionBusy}
                          onClick={() =>
                            void runDomainAction('Extension', `Extend ${label} by ${extendYears} year(s) at no charge to the customer? Zoiko pays the registrar fee.`, () =>
                              adminExtendDomain(cid, d.domainId, extendYears, reason.trim()),
                            )
                          }
                        >
                          Extend
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </Section>

          <Section title="Account safety">
            <div className="space-y-3">
              <p className="text-[13px] text-[#525252]">
                Status:{' '}
                {c.suspendedAt ? (
                  <span className="font-semibold text-[#dc2626]">
                    Suspended on {dateTime(c.suspendedAt)}
                    {c.suspendedReason ? ` — ${c.suspendedReason}` : ''}
                  </span>
                ) : (
                  <span className="font-semibold text-[#166534]">Active</span>
                )}
              </p>
              {c.role === 'admin' ? (
                <p className="text-[12.5px] text-[#737373]">Administrator accounts cannot be suspended or signed out from here.</p>
              ) : (
                <>
                  {!canSuspend && !canSignOut && <p className="text-[12.5px] text-[#737373]">Your role cannot change account access.</p>}
                  {(canSuspend || canSignOut) && (<Input
                    label="Reason (saved in the audit log)"
                    placeholder="e.g. Chargeback fraud investigation"
                    value={safetyReason}
                    onChange={(e) => setSafetyReason(e.target.value)}
                  />)}
                  <div className="flex flex-wrap gap-2">
                    {canSuspend && (c.suspendedAt ? (
                      <Button type="button" variant="primary" disabled={actionBusy} onClick={() => void runAccountAction('reactivate')}>
                        Reactivate account
                      </Button>
                    ) : (
                      <Button type="button" variant="secondary" className="!border-[#dc2626]/40 !text-[#dc2626]" disabled={actionBusy} onClick={() => void runAccountAction('suspend')}>
                        Suspend account
                      </Button>
                    ))}
                    {canSignOut && (
                      <Button type="button" variant="secondary" disabled={actionBusy} onClick={() => void runAccountAction('sign-out-everywhere')}>
                        Sign out everywhere
                      </Button>
                    )}
                  </div>
                </>
              )}
              {safetyError && (
                <p role="alert" className="rounded-[8px] bg-[#fef2f2] px-3 py-2 text-[13px] font-medium text-[#dc2626]">
                  {safetyError}
                </p>
              )}
              {actionNotice && <p className="text-[12.5px] font-medium text-[#166534]">{actionNotice}</p>}
            </div>
          </Section>

          <Section title="Internal notes" count={(detail.notes ?? []).length}>
            <div className="space-y-3">
              <textarea
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                rows={3}
                maxLength={2000}
                placeholder="Private note for other admins (the customer never sees this)…"
                className="w-full rounded-[6px] border border-[#d4d4d8] bg-white px-2.5 py-2 text-[13px] text-[#171717]"
              />
              <Button type="button" variant="secondary" loading={actionBusy} disabled={!noteText.trim()} onClick={() => void saveNote()}>
                Add note
              </Button>
              {(detail.notes ?? []).length === 0 ? (
                <p className="text-[13px] text-[#737373]">No notes yet.</p>
              ) : (
                <ul className="space-y-2">
                  {(detail.notes ?? []).map((n) => (
                    <li key={n.noteId} className="rounded-[8px] border border-[#f0f0f0] bg-[#fafafa] px-3 py-2 text-[13px] text-[#404040]">
                      <div className="mb-0.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#737373]">
                        <span className="font-medium">{n.authorEmail}</span>
                        <span>{dateTime(n.createdAt)}</span>
                      </div>
                      <p className="whitespace-pre-wrap">{n.note}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Section>

          <Section title="Orders" count={detail.orders.length}>
            {detail.orders.length === 0 ? (
              <p className="text-[13px] text-[#737373]">No orders yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-[13.5px]">
                  <thead>
                    <tr className="border-b border-[#e5e5e5] text-[12px] uppercase tracking-wide text-[#737373]">
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 pr-3">Domain</th>
                      <th className="py-2 pr-3">Type</th>
                      <th className="py-2 pr-3">Years</th>
                      <th className="py-2 pr-3">Total</th>
                      <th className="py-2 pr-3">Payment</th>
                      <th className="py-2">Delivery</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f0f0f0]">
                    {detailOrdersPage.pageItems.map((o) => (
                      <tr key={o.orderId}>
                        <td className="py-2.5 pr-3 text-[#525252]">{dateOnly(o.createdAt)}</td>
                        <td className="py-2.5 pr-3 font-medium text-[#171717]">{o.domainName}</td>
                        <td className="py-2.5 pr-3 text-[#525252]">{(o.orderType ?? 'REGISTER').toLowerCase()}</td>
                        <td className="py-2.5 pr-3 text-[#525252]">{o.years}</td>
                        <td className="py-2.5 pr-3 text-[#171717]">
                          {formatMoneyMinor(o.totalMinor + (o.taxMinor ?? 0), o.currency)}
                        </td>
                        <td className="py-2.5 pr-3">
                          <Pill tone={o.paymentState === 'CAPTURED' ? 'good' : o.paymentState === 'FAILED' ? 'warn' : 'neutral'}>{o.paymentState}</Pill>
                        </td>
                        <td className="py-2.5">
                          <Pill tone={o.fulfillmentState === 'CONFIRMED' ? 'good' : o.fulfillmentState === 'FAILED' ? 'warn' : 'neutral'}>{o.fulfillmentState}</Pill>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Pagination
                  page={detailOrdersPage.page}
                  pageCount={detailOrdersPage.pageCount}
                  onPageChange={detailOrdersPage.setPage}
                  total={detailOrdersPage.total}
                  from={detailOrdersPage.from}
                  to={detailOrdersPage.to}
                  label="orders"
                />
              </div>
            )}
          </Section>

          <div className="grid gap-4 lg:grid-cols-2">
            <Section title="Support tickets" count={detail.tickets.length}>
              {detail.tickets.length === 0 ? (
                <p className="text-[13px] text-[#737373]">No support tickets.</p>
              ) : (
                <ul className="divide-y divide-[#f0f0f0]">
                  {detail.tickets.map((t) => (
                    <li key={t.ticketId} className="py-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[12px] font-semibold text-[#4d7c0f]">{t.reference}</span>
                        <Pill tone={t.status === 'RESOLVED' ? 'good' : 'warn'}>{t.status.replace('_', ' ')}</Pill>
                      </div>
                      <p className="mt-0.5 text-[13.5px] font-medium text-[#171717]">{t.subject}</p>
                      <p className="text-[12px] text-[#737373]">{dateTime(t.createdAt)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Abuse reports filed" count={detail.abuseReports.length}>
              {detail.abuseReports.length === 0 ? (
                <p className="text-[13px] text-[#737373]">No abuse reports.</p>
              ) : (
                <ul className="divide-y divide-[#f0f0f0]">
                  {detail.abuseReports.map((r) => (
                    <li key={r.reportId} className="py-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[12px] font-semibold text-[#4d7c0f]">{r.reference}</span>
                        <Pill tone={r.status === 'ACTIONED' || r.status === 'REJECTED' ? 'good' : 'warn'}>{r.status.replace('_', ' ')}</Pill>
                      </div>
                      <p className="mt-0.5 text-[13.5px] font-medium text-[#171717]">
                        {r.category} · {r.domainName}
                      </p>
                      <p className="text-[12px] text-[#737373]">{dateTime(r.createdAt)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
        </div>
      )}
    </section>
  );
}
