'use client';

import { PageBackButton } from '@/components/ui/PageBackButton';
import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, History, RefreshCw, RotateCw } from 'lucide-react';
import { formatDisplayMoneyMinor, formatMoneyMinor } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { Loader } from '@/components/ui/Loader';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { SearchBox, ExportButton } from '@/components/ui/ListControls';
import { downloadCsv } from '@/lib/csv';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import {
  createQuote,
  listManagedDomains,
  listOperations,
  reconcileOperation,
  updateDomainSettings,
  type ManagedDomainDto,
  type OperationDto,
} from '@/lib/domain-api';

type RenewalsTab = 'upcoming' | 'expired' | 'auto' | 'history';

function parseRenewalsTab(value: string | null): RenewalsTab {
  if (value === 'expired' || value === 'auto' || value === 'history') return value;
  return 'upcoming';
}

function ToggleSwitch({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? 'bg-[#65a30d]' : 'bg-[#d4d4d4]'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </button>
  );
}

function RenewalsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const activeTab = parseRenewalsTab(searchParams.get('tab'));

  const { user, refreshNotifications, notify } = usePortal();
  const displayCurrency = user.defaultCurrency ?? 'USD';

  const [domains, setDomains] = useState<ManagedDomainDto[]>([]);
  const [operations, setOperations] = useState<OperationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [renewingDomainId, setRenewingDomainId] = useState<string | null>(null);
  const [restoringDomainId, setRestoringDomainId] = useState<string | null>(null);
  const [togglingDomainId, setTogglingDomainId] = useState<string | null>(null);
  const [reconcilingId, setReconcilingId] = useState<string | null>(null);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const [domainRows, opRows] = await Promise.all([
        listManagedDomains(),
        listOperations(),
      ]);
      setDomains(domainRows);
      setOperations(opRows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load renewals');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  function selectTab(tab: RenewalsTab) {
    router.push(tab === 'upcoming' ? '/renewals' : `/renewals?tab=${tab}`, { scroll: false });
  }

  async function handleRenewDomain(domain: ManagedDomainDto) {
    setRenewingDomainId(domain.domainId);
    setError(null);
    try {
      const quote = await createQuote({
        domainName: domain.nameALabel,
        operation: 'RENEW',
        years: 1,
      });
      router.push(`/checkout/${quote.quoteId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start renewal quote');
    } finally {
      setRenewingDomainId(null);
    }
  }

  async function handleRestoreDomain(domain: ManagedDomainDto) {
    setRestoringDomainId(domain.domainId);
    setError(null);
    try {
      // Restore is paid (registry restore fee): quote it and send the customer to checkout,
      // never restore for free (which would silently debit the reseller balance).
      const quote = await createQuote({
        domainName: domain.nameALabel,
        operation: 'RESTORE',
        years: 1,
      });
      router.push(`/checkout/${quote.quoteId}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start restore quote';
      setError(msg);
      notify({ type: 'error', message: msg });
    } finally {
      setRestoringDomainId(null);
    }
  }

  async function handleToggleAutoRenew(domain: ManagedDomainDto) {
    const prevValue = domain.autoRenew;
    const nextValue = !prevValue;
    setDomains((prev) =>
      prev.map((d) =>
        d.domainId === domain.domainId ? { ...d, autoRenew: nextValue } : d,
      ),
    );
    setTogglingDomainId(domain.domainId);
    setError(null);
    try {
      await updateDomainSettings(domain.domainId, { autoRenew: nextValue });
      notify({
        type: 'success',
        message: `Auto-renewal ${nextValue ? 'enabled' : 'disabled'} for ${domain.nameULabel}.`,
      });
    } catch (err) {
      setDomains((prev) =>
        prev.map((d) =>
          d.domainId === domain.domainId ? { ...d, autoRenew: prevValue } : d,
        ),
      );
      const msg = err instanceof Error ? err.message : 'Unable to update auto-renewal';
      setError(msg);
      notify({ type: 'error', message: msg });
    } finally {
      setTogglingDomainId(null);
    }
  }

  async function handleReconcile(opId: string) {
    setReconcilingId(opId);
    setError(null);
    try {
      await reconcileOperation(opId);
      await Promise.all([refresh(), refreshNotifications()]);
      notify({ type: 'success', message: 'Operation status refreshed.' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reconcile operation';
      setError(msg);
      notify({ type: 'error', message: msg });
    } finally {
      setReconcilingId(null);
    }
  }

  const nowMs = Date.now();
  const expiredDomains = domains.filter(
    (d) =>
      d.lifecycleState === 'DELETED' ||
      (d.expiresAt !== null && new Date(d.expiresAt).getTime() <= nowMs),
  );
  const allRenewalOps = operations.filter(
    (op) => op.action === 'renew' || String(op.action).toLowerCase() === 'restore',
  );
  const [historyQuery, setHistoryQuery] = useState('');
  const renewalOps = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    return q
      ? allRenewalOps.filter((op) => op.domainName.toLowerCase().includes(q))
      : allRenewalOps;
  }, [allRenewalOps, historyQuery]);

  function exportHistory() {
    downloadCsv(
      `renewal-history-${new Date().toISOString().slice(0, 10)}`,
      [
        { header: 'Domain', value: (op: OperationDto) => op.domainName },
        { header: 'Action', value: (op: OperationDto) => op.action },
        { header: 'Term (years)', value: (op: OperationDto) => op.years },
        { header: 'State', value: (op: OperationDto) => String(op.state) },
        {
          header: 'Price',
          value: (op: OperationDto) => formatMoneyMinor(op.price.amountMinor, op.price.currency),
        },
        { header: 'Date', value: (op: OperationDto) => new Date(op.createdAt).toISOString() },
      ],
      renewalOps,
    );
  }

  const expiredPage = usePagination(expiredDomains, 10);
  const autoDomainsPage = usePagination(domains, 10);
  const historyPage = usePagination(renewalOps, 10);
  const upcomingDomainsPage = usePagination(domains, 10);
  const operationsPage = usePagination(operations, 10);

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-5 px-0 py-5 sm:px-6 sm:py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-[26px] font-semibold tracking-[-0.02em] text-[#171717]"><PageBackButton />
            Renewals &amp; recovery
          </h1>
          <p className="mt-1 text-[14px] text-[#525252]">
            Manage upcoming domain expirations, expired domain recovery, automatic renewals, and renewal history
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          className="inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-white px-3.5 text-[13px] font-medium text-[#171717] hover:bg-[#f4f4f5] cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5 text-[#525252]" strokeWidth={1.75} />
          Refresh
        </button>
      </div>

      {/* Sub-navigation Tabs */}
      <nav aria-label="Renewals sections" className="border-b border-[#e5e5e5]">
        <div className="-mb-px flex flex-wrap gap-1">
          {[
            { id: 'upcoming' as const, label: 'Upcoming Renewals', icon: RotateCw },
            { id: 'expired' as const, label: `Expired Domains (${expiredDomains.length})`, icon: AlertTriangle },
            { id: 'auto' as const, label: 'Auto-Renewal', icon: RefreshCw },
            { id: 'history' as const, label: 'Renewal History', icon: History },
          ].map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => selectTab(tab.id)}
                className={`border-b-2 px-3 py-2 text-[13.5px] font-medium cursor-pointer ${
                  isActive
                    ? 'border-[#84cc16] text-[#171717]'
                    : 'border-transparent text-[#737373] hover:text-[#171717]'
                }`}
              >
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Full load failure (no data yet): distinct ErrorState with retry, replacing the tab
          content. Otherwise an inline banner with a Try again affordance for partial/action
          errors, so a reload is always one click away. */}
      {error && domains.length === 0 && operations.length === 0 && !loading ? (
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <ErrorState message={error} onRetry={() => void refresh()} />
        </section>
      ) : (
        <>
          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#dc2626]"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void refresh()}
                disabled={loading}
                className="shrink-0 rounded-full border border-[#dc2626]/40 px-3 py-1 text-[12.5px] font-medium hover:bg-[#dc2626]/10 disabled:opacity-60"
              >
                Try again
              </button>
            </div>
          )}

      {activeTab === 'expired' && (
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="border-b border-[#eeeeee] pb-3">
            <h2 className="text-[16px] font-semibold text-[#171717]">Expired &amp; Recoverable Domains</h2>
            <p className="mt-0.5 text-[12.5px] text-[#737373]">
              Restore deleted domains in redemption or renew expired registrations before permanent release.
            </p>
          </div>
          {loading ? (
            <SkeletonTable rows={6} cols={4} />
          ) : expiredDomains.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-[14px] font-medium text-[#171717]">No expired or deleted domains.</p>
              <p className="mt-1 text-[13px] text-[#737373]">
                All domains in your workspace are currently active and within their registration term.
              </p>
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#eeeeee] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7280]">
                    <th className="py-2.5 pr-4">Domain</th>
                    <th className="py-2.5 pr-4">Lifecycle state</th>
                    <th className="py-2.5 pr-4">Expiration date</th>
                    <th className="py-2.5 text-right">Recovery action</th>
                  </tr>
                </thead>
                <tbody>
                  {expiredPage.pageItems.map((d) => (
                    <tr key={d.domainId} className="border-b border-[#f4f4f5] last:border-0">
                      <td className="py-3.5 pr-4 font-[family-name:var(--font-mono)] font-medium text-[#171717]">
                        <Link href={`/domains/${d.domainId}`} className="hover:underline">
                          {d.nameULabel}
                        </Link>
                      </td>
                      <td className="py-3.5 pr-4">
                        <span className="inline-flex rounded-full bg-[#fef2f2] px-2.5 py-0.5 text-[12px] font-medium text-[#dc2626]">
                          {d.lifecycleState}
                        </span>
                      </td>
                      <td className="py-3.5 pr-4 font-[family-name:var(--font-mono)] text-[12.5px] text-[#525252]">
                        {d.expiresAt ? new Date(d.expiresAt).toLocaleDateString() : '—'}
                      </td>
                      <td className="py-3.5 text-right">
                        {d.lifecycleState === 'DELETED' ? (
                          <Button
                            type="button"
                            variant="primary"
                            loading={restoringDomainId === d.domainId}
                            loadingText="Restoring"
                            onClick={() => void handleRestoreDomain(d)}
                            className="h-8 px-3 text-[12px]"
                          >
                            Restore Domain
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="primary"
                            loading={renewingDomainId === d.domainId}
                            loadingText="Quoting"
                            onClick={() => void handleRenewDomain(d)}
                            className="h-8 px-3 text-[12px]"
                          >
                            Renew 1 year
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination
                page={expiredPage.page}
                pageCount={expiredPage.pageCount}
                onPageChange={expiredPage.setPage}
                total={expiredPage.total}
                from={expiredPage.from}
                to={expiredPage.to}
                label="domains"
              />
            </div>
          )}
        </section>
      )}

      {activeTab === 'auto' && (
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="border-b border-[#eeeeee] pb-3">
            <h2 className="text-[16px] font-semibold text-[#171717]">Auto-Renewal Settings</h2>
            <p className="mt-0.5 text-[12.5px] text-[#737373]">
              Domains with auto-renewal enabled are automatically renewed before their expiration date.
            </p>
          </div>

          {loading ? (
            <SkeletonTable rows={6} cols={4} />
          ) : domains.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-[14px] text-[#525252]">No domains in your workspace yet.</p>
              <Link
                href="/domains/search"
                className="mt-2 inline-block text-[13px] font-medium text-[#4d7c0f] underline underline-offset-4"
              >
                Find and register a domain
              </Link>
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#eeeeee] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7280]">
                    <th className="py-2.5 pr-4">Domain</th>
                    <th className="py-2.5 pr-4">Expiration date</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 text-right">Auto-renew</th>
                  </tr>
                </thead>
                <tbody>
                  {autoDomainsPage.pageItems.map((d) => (
                    <tr key={d.domainId} className="border-b border-[#f4f4f5] last:border-0">
                      <td className="py-3.5 pr-4 font-[family-name:var(--font-mono)] font-medium text-[#171717]">
                        <Link href={`/domains/${d.domainId}`} className="hover:underline">
                          {d.nameULabel}
                        </Link>
                      </td>
                      <td className="py-3.5 pr-4 font-[family-name:var(--font-mono)] text-[12.5px] text-[#525252]">
                        {d.expiresAt ? new Date(d.expiresAt).toLocaleDateString() : '—'}
                      </td>
                      <td className="py-3.5 pr-4">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-medium ${
                            d.autoRenew
                              ? 'bg-[#ecfccb] text-[#4d7c0f]'
                              : 'bg-[#f4f4f5] text-[#525252]'
                          }`}
                        >
                          {d.autoRenew ? 'Enabled' : 'Manual renewal'}
                        </span>
                      </td>
                      <td className="py-3.5 text-right">
                        <div className="inline-flex items-center justify-end">
                          <ToggleSwitch
                            checked={d.autoRenew}
                            disabled={togglingDomainId === d.domainId}
                            label={`Toggle auto-renewal for ${d.nameULabel}`}
                            onChange={() => void handleToggleAutoRenew(d)}
                          />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination
                page={autoDomainsPage.page}
                pageCount={autoDomainsPage.pageCount}
                onPageChange={autoDomainsPage.setPage}
                total={autoDomainsPage.total}
                from={autoDomainsPage.from}
                to={autoDomainsPage.to}
                label="domains"
              />
            </div>
          )}
        </section>
      )}

      {activeTab === 'history' && (
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="border-b border-[#eeeeee] pb-3">
            <h2 className="text-[16px] font-semibold text-[#171717]">Renewal &amp; Recovery History</h2>
            <p className="mt-0.5 text-[12.5px] text-[#737373]">
              Completed and pending domain renewal and redemption restore operations.
            </p>
          </div>
          {loading ? (
            <SkeletonTable rows={6} cols={4} />
          ) : allRenewalOps.length === 0 ? (
            <p className="py-10 text-center text-[13.5px] text-[#737373]">
              No renewal or domain recovery operations recorded yet.
            </p>
          ) : (
            <>
            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              <SearchBox
                value={historyQuery}
                onChange={setHistoryQuery}
                placeholder="Search by domain…"
                className="min-w-[200px] flex-1"
              />
              <ExportButton onClick={exportHistory} disabled={renewalOps.length === 0} />
            </div>
            {renewalOps.length === 0 ? (
              <p className="py-10 text-center text-[13.5px] text-[#737373]">
                No operations match &ldquo;{historyQuery}&rdquo;.
              </p>
            ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#eeeeee] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7280]">
                    <th className="py-2.5 pr-4">Domain</th>
                    <th className="py-2.5 pr-4">Action</th>
                    <th className="py-2.5 pr-4">Term</th>
                    <th className="py-2.5 pr-4">State</th>
                    <th className="py-2.5 pr-4">Price</th>
                    <th className="py-2.5 pr-4">Date</th>
                    <th className="py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {historyPage.pageItems.map((op) => (
                    <tr key={op.id} className="border-b border-[#f4f4f5] last:border-0">
                      <td className="py-3 pr-4 font-[family-name:var(--font-mono)] font-medium text-[#171717]">
                        {op.domainName}
                      </td>
                      <td className="py-3 pr-4 font-[family-name:var(--font-mono)] uppercase text-[12px] text-[#525252]">
                        {op.action}
                      </td>
                      <td className="py-3 pr-4 text-[#525252]">
                        {op.years} {op.years === 1 ? 'yr' : 'yrs'}
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-medium ${
                            op.state === 'CONFIRMED'
                              ? 'bg-[#ecfccb] text-[#4d7c0f]'
                              : op.state === 'REJECTED'
                                ? 'bg-[#fef3f2] text-[#dc2626]'
                                : 'bg-[#fef3e2] text-[#9a5b13]'
                          }`}
                        >
                          {op.state}
                        </span>
                      </td>
                      <td className="py-3 pr-4 font-[family-name:var(--font-mono)] tabular-nums text-[#171717]">
                        {formatDisplayMoneyMinor(op.price.amountMinor, op.price.currency, displayCurrency)}
                      </td>
                      <td className="py-3 pr-4 font-[family-name:var(--font-mono)] text-[12px] text-[#737373]">
                        {new Date(op.createdAt).toLocaleDateString()}
                      </td>
                      <td className="py-3 text-right">
                        {op.nextAction === 'RECONCILE' && (
                          <Button
                            type="button"
                            variant="secondary"
                            loading={reconcilingId === op.id}
                            loadingText="Checking"
                            onClick={() => void handleReconcile(op.id)}
                            className="h-8 px-3 text-[12px]"
                          >
                            Reconcile
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination
                page={historyPage.page}
                pageCount={historyPage.pageCount}
                onPageChange={historyPage.setPage}
                total={historyPage.total}
                from={historyPage.from}
                to={historyPage.to}
                label="operations"
              />
            </div>
            )}
            </>
          )}
        </section>
      )}

      {activeTab === 'upcoming' && (
        <>
          {/* Upcoming Renewals */}
          <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <h2 className="border-b border-[#eeeeee] pb-3 text-[16px] font-semibold text-[#171717]">
              Domain renewals
            </h2>
            {loading ? (
              <SkeletonTable rows={6} cols={4} />
            ) : domains.length === 0 ? (
              <div className="py-8 text-center">
                <p className="text-[14px] text-[#525252]">No domains available to renew yet.</p>
                <Link
                  href="/domains/search"
                  className="mt-2 inline-block text-[13px] font-medium text-[#4d7c0f] underline underline-offset-4"
                >
                  Find and register a domain
                </Link>
              </div>
            ) : (
              <>
              <div className="mt-4 hidden overflow-x-auto md:block">
                <table className="w-full border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-[#eeeeee] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7280]">
                      <th className="py-2.5 pr-4">Domain</th>
                      <th className="py-2.5 pr-4">Expiration date</th>
                      <th className="py-2.5 pr-4">Auto-renew</th>
                      <th className="py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {upcomingDomainsPage.pageItems.map((d) => (
                      <tr key={d.domainId} className="border-b border-[#f4f4f5] last:border-0">
                        <td className="py-3 pr-4 font-[family-name:var(--font-mono)] font-medium text-[#171717]">
                          <Link href={`/domains/${d.domainId}`} className="hover:underline">
                            {d.nameULabel}
                          </Link>
                        </td>
                        <td className="py-3 pr-4 font-[family-name:var(--font-mono)] text-[12.5px] text-[#525252]">
                          {d.expiresAt ? new Date(d.expiresAt).toLocaleDateString() : '—'}
                        </td>
                        <td className="py-3 pr-4 text-[#525252]">
                          {d.autoRenew ? 'Enabled' : 'Manual renewal'}
                        </td>
                        <td className="py-3 text-right">
                          <Button
                            type="button"
                            variant="primary"
                            loading={renewingDomainId === d.domainId}
                            loadingText="Quoting"
                            onClick={() => void handleRenewDomain(d)}
                            className="h-8 px-3 text-[12px]"
                          >
                            Renew 1 year
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {/* Mobile cards */}
              <div className="mt-4 space-y-2.5 md:hidden">
                {upcomingDomainsPage.pageItems.map((d) => (
                  <div key={d.domainId} className="rounded-[12px] border border-[#eeeeee] bg-white p-3.5">
                    <Link href={`/domains/${d.domainId}`} className="block break-all font-[family-name:var(--font-mono)] text-[13.5px] font-medium text-[#171717]">
                      {d.nameULabel}
                    </Link>
                    <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5 text-[12.5px]">
                      <span className="text-[#737373]">
                        Expires{' '}
                        <span className="font-[family-name:var(--font-mono)] text-[#525252]">
                          {d.expiresAt ? new Date(d.expiresAt).toLocaleDateString() : '—'}
                        </span>
                      </span>
                      <span className="text-[#737373]">
                        Auto-renew <span className="text-[#525252]">{d.autoRenew ? 'Enabled' : 'Manual'}</span>
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="primary"
                      loading={renewingDomainId === d.domainId}
                      loadingText="Quoting"
                      onClick={() => void handleRenewDomain(d)}
                      className="mt-3 h-9 w-full text-[12.5px]"
                    >
                      Renew 1 year
                    </Button>
                  </div>
                ))}
              </div>
              <Pagination
                page={upcomingDomainsPage.page}
                pageCount={upcomingDomainsPage.pageCount}
                onPageChange={upcomingDomainsPage.setPage}
                total={upcomingDomainsPage.total}
                from={upcomingDomainsPage.from}
                to={upcomingDomainsPage.to}
                label="domains"
              />
              </>
            )}
          </section>

          {/* Durable Operations */}
          <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <h2 className="border-b border-[#eeeeee] pb-3 text-[16px] font-semibold text-[#171717]">
              Lifecycle operations log
            </h2>
            {operations.length === 0 ? (
              <p className="py-8 text-center text-[13.5px] text-[#737373]">
                No registration or renewal operations recorded yet.
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-[#eeeeee] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7280]">
                      <th className="py-2.5 pr-4">Domain</th>
                      <th className="py-2.5 pr-4">Action</th>
                      <th className="py-2.5 pr-4">State</th>
                      <th className="py-2.5 pr-4">Price</th>
                      <th className="py-2.5 pr-4">Detail</th>
                      <th className="py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {operationsPage.pageItems.map((op) => (
                      <tr key={op.id} className="border-b border-[#f4f4f5] last:border-0">
                        <td className="py-3 pr-4 font-[family-name:var(--font-mono)] font-medium text-[#171717]">
                          {op.domainName}
                        </td>
                        <td className="py-3 pr-4 font-[family-name:var(--font-mono)] uppercase text-[12px] text-[#525252]">
                          {op.action}
                        </td>
                        <td className="py-3 pr-4">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-medium ${
                              op.state === 'CONFIRMED'
                                ? 'bg-[#ecfccb] text-[#4d7c0f]'
                                : op.state === 'REJECTED'
                                  ? 'bg-[#fef3f2] text-[#dc2626]'
                                  : 'bg-[#fef3e2] text-[#9a5b13]'
                            }`}
                          >
                            {op.state}
                          </span>
                        </td>
                        <td className="py-3 pr-4 font-[family-name:var(--font-mono)] tabular-nums text-[#171717]">
                          {formatDisplayMoneyMinor(op.price.amountMinor, op.price.currency, displayCurrency)}
                        </td>
                        <td className="py-3 pr-4 text-[#525252]">{op.reason ?? 'Completed'}</td>
                        <td className="py-3 text-right">
                          {op.nextAction === 'RECONCILE' && (
                            <Button
                              type="button"
                              variant="secondary"
                              loading={reconcilingId === op.id}
                              loadingText="Checking"
                              onClick={() => void handleReconcile(op.id)}
                              className="h-8 px-3 text-[12px]"
                            >
                              Reconcile
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Pagination
                  page={operationsPage.page}
                  pageCount={operationsPage.pageCount}
                  onPageChange={operationsPage.setPage}
                  total={operationsPage.total}
                  from={operationsPage.from}
                  to={operationsPage.to}
                  label="operations"
                />
              </div>
            )}
          </section>
        </>
      )}
        </>
      )}
    </div>
  );
}

export default function RenewalsPage() {
  return (
    <PortalShell>
      <Suspense fallback={<Loader />}>
        <RenewalsContent />
      </Suspense>
    </PortalShell>
  );
}
