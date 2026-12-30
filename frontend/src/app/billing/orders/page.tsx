'use client';

import { PageBackButton } from '@/components/ui/PageBackButton';
import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowRight,
  Building2,
  CreditCard,
  Receipt,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { formatDisplayMoneyMinor, formatMoneyMinor, type OrderDto } from '@zoiko/shared';
import { Loader } from '@/components/ui/Loader';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { getPaymentConfig, listOrders, peekOrders } from '@/lib/domain-api';
import { SavedCardsPanel } from '@/features/billing/SavedCardsPanel';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { SearchBox, ExportButton } from '@/components/ui/ListControls';
import { downloadCsv } from '@/lib/csv';

type BillingTab = 'orders' | 'payment-methods' | 'tax-details' | 'refunds';

function parseBillingTab(value: string | null): BillingTab {
  if (
    value === 'payment-methods' ||
    value === 'tax-details' ||
    value === 'refunds'
  ) {
    return value;
  }
  return 'orders';
}

function OrdersContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const activeTab = parseBillingTab(searchParams.get('tab'));

  const { user } = usePortal();
  const displayCurrency = user.defaultCurrency ?? 'USD';
  // Seed orders from the client cache so a quick revisit paints instantly.
  const [orders, setOrders] = useState<OrderDto[]>(() => peekOrders() ?? []);
  const [stripeConfigured, setStripeConfigured] = useState<boolean | null>(null);
  const [publishableKey, setPublishableKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => peekOrders() === null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    // Only show the skeleton when there's nothing cached; otherwise revalidate in the background.
    if (peekOrders() === null) setLoading(true);
    setError(null);
    try {
      const [rows, cfg] = await Promise.all([
        listOrders(),
        getPaymentConfig().catch(() => ({ configured: false, publishableKey: null })),
      ]);
      setOrders(rows);
      setStripeConfigured(cfg.configured);
      setPublishableKey(cfg.publishableKey ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load billing data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  function selectTab(tab: BillingTab) {
    router.push(tab === 'orders' ? '/billing/orders' : `/billing/orders?tab=${tab}`, {
      scroll: false,
    });
  }

  const releasedOrders = orders.filter(
    (o) =>
      o.paymentState === 'VOIDED' ||
      o.paymentState === 'FAILED' ||
      o.paymentState === 'REFUNDED',
  );

  const [orderQuery, setOrderQuery] = useState('');
  const [orderSort, setOrderSort] = useState<
    'date-desc' | 'date-asc' | 'total-desc' | 'total-asc' | 'domain'
  >('date-desc');

  const visibleOrders = useMemo(() => {
    const q = orderQuery.trim().toLowerCase();
    const filtered = q
      ? orders.filter(
          (o) =>
            o.domainName.toLowerCase().includes(q) ||
            formatOrderReference(o.orderId, o.acceptedAt || o.createdAt)
              .toLowerCase()
              .includes(q),
        )
      : orders.slice();
    const dateOf = (o: OrderDto) => new Date(o.updatedAt || o.createdAt).getTime();
    filtered.sort((a, b) => {
      switch (orderSort) {
        case 'date-asc':
          return dateOf(a) - dateOf(b);
        case 'total-desc':
          return b.totalMinor - a.totalMinor;
        case 'total-asc':
          return a.totalMinor - b.totalMinor;
        case 'domain':
          return a.domainName.localeCompare(b.domainName);
        case 'date-desc':
        default:
          return dateOf(b) - dateOf(a);
      }
    });
    return filtered;
  }, [orders, orderQuery, orderSort]);

  const ordersPage = usePagination(visibleOrders, 10);
  const releasedPage = usePagination(releasedOrders, 10);

  function exportOrders() {
    downloadCsv(
      `orders-${new Date().toISOString().slice(0, 10)}`,
      [
        { header: 'Domain', value: (o: OrderDto) => o.domainName },
        {
          header: 'Reference',
          value: (o: OrderDto) => formatOrderReference(o.orderId, o.acceptedAt || o.createdAt),
        },
        { header: 'Term (years)', value: (o: OrderDto) => o.years },
        { header: 'Payment state', value: (o: OrderDto) => o.paymentState },
        { header: 'Fulfillment state', value: (o: OrderDto) => o.fulfillmentState },
        { header: 'Total', value: (o: OrderDto) => formatMoneyMinor(o.totalMinor, o.currency) },
        { header: 'Currency', value: (o: OrderDto) => o.currency },
        {
          header: 'Date',
          value: (o: OrderDto) => new Date(o.updatedAt || o.createdAt).toISOString(),
        },
      ],
      visibleOrders,
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-5 px-0 py-5 sm:px-6 sm:py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-[26px] font-semibold tracking-[-0.02em] text-[#171717]"><PageBackButton />
            Billing &amp; orders
          </h1>
          <p className="mt-1 text-[14px] text-[#525252]">
            View domain order history, payment methods, billing details, and released authorizations
          </p>
        </div>
        <Link
          href="/domains/search"
          className="inline-flex h-9 items-center rounded-[6px] bg-[#D8EC36] px-4 text-[13px] font-semibold text-[#181a15] transition-colors hover:bg-[#cbe028]"
        >
          New domain order
        </Link>
      </div>

      {/* Sub-navigation Tabs */}
      <nav aria-label="Billing sections" className="border-b border-[#e5e5e5]">
        <div className="-mb-px flex flex-wrap gap-1">
          {[
            { id: 'orders' as const, label: 'Orders & Invoices', icon: Receipt },
            { id: 'payment-methods' as const, label: 'Payment Methods', icon: CreditCard },
            { id: 'tax-details' as const, label: 'Billing & Tax Details', icon: Building2 },
            { id: 'refunds' as const, label: 'Refunds & Credits', icon: RotateCcw },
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

      {error && (
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <ErrorState message={error} onRetry={() => void reload()} retrying={loading} />
        </section>
      )}

      {activeTab === 'orders' && (
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          {loading ? (
            <SkeletonTable rows={6} cols={4} />
          ) : orders.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-[14px] text-[#525252]">No domain orders placed yet.</p>
              <Link
                href="/domains/search"
                className="mt-2 inline-block text-[13px] font-medium text-[#4d7c0f] underline underline-offset-4"
              >
                Search extensions to create a quote
              </Link>
            </div>
          ) : (
            <>
            <div className="mb-4 flex flex-wrap items-center gap-2.5">
              <SearchBox
                value={orderQuery}
                onChange={setOrderQuery}
                placeholder="Search by domain or reference…"
                className="min-w-[200px] flex-1"
              />
              <select
                value={orderSort}
                onChange={(e) => setOrderSort(e.target.value as typeof orderSort)}
                aria-label="Sort orders"
                className="h-9 rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 text-[13px] text-[#171717] outline-none focus:border-[#84cc16]"
              >
                <option value="date-desc">Newest first</option>
                <option value="date-asc">Oldest first</option>
                <option value="total-desc">Total: high to low</option>
                <option value="total-asc">Total: low to high</option>
                <option value="domain">Domain A–Z</option>
              </select>
              <ExportButton onClick={exportOrders} disabled={visibleOrders.length === 0} />
            </div>
            {visibleOrders.length === 0 ? (
              <p className="py-10 text-center text-[14px] text-[#525252]">
                No orders match &ldquo;{orderQuery}&rdquo;.
              </p>
            ) : (
            <><div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#eeeeee] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7280]">
                    <th className="py-2.5 pr-4">Domain</th>
                    <th className="py-2.5 pr-4">Term</th>
                    <th className="py-2.5 pr-4">Payment</th>
                    <th className="py-2.5 pr-4">Domain status</th>
                    <th className="py-2.5 pr-4">Total</th>
                    <th className="py-2.5 pr-4">Date</th>
                    <th className="py-2.5 text-right">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {ordersPage.pageItems.map((order) => (
                    <tr key={order.orderId} className="border-b border-[#f4f4f5] last:border-0">
                      <td className="py-3 pr-4 font-[family-name:var(--font-mono)] font-medium text-[#171717]">
                        {order.domainName}
                      </td>
                      <td className="py-3 pr-4 font-[family-name:var(--font-mono)] text-[12px] text-[#525252]">
                        {formatOrderReference(order.orderId, order.acceptedAt || order.createdAt)}
                      </td>
                      <td className="py-3 pr-4 text-[#525252]">
                        {order.years} {order.years === 1 ? 'yr' : 'yrs'}
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${
                            order.paymentState === 'CAPTURED'
                              ? 'bg-[#ecfccb] text-[#4d7c0f]'
                              : order.paymentState === 'VOIDED' || order.paymentState === 'FAILED'
                                ? 'bg-[#fef3f2] text-[#dc2626]'
                                : 'bg-[#fef3e2] text-[#9a5b13]'
                          }`}
                        >
                          {order.paymentState === 'CAPTURED'
                            ? 'Paid'
                            : order.paymentState === 'VOIDED'
                              ? 'Not charged'
                              : order.paymentState === 'FAILED'
                                ? 'Declined'
                                : order.paymentState === 'REFUNDED'
                                  ? 'Refunded'
                                  : order.fraudHold
                                    ? 'Under review'
                                    : 'Processing'}
                        </span>
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${
                            order.fulfillmentState === 'CONFIRMED'
                              ? 'bg-[#ecfccb] text-[#4d7c0f]'
                              : order.fulfillmentState === 'FAILED'
                                ? 'bg-[#fef3f2] text-[#dc2626]'
                                : 'bg-[#fef3e2] text-[#9a5b13]'
                          }`}
                        >
                          {order.fulfillmentState === 'CONFIRMED'
                            ? 'Active'
                            : order.fulfillmentState === 'FAILED'
                              ? 'Unavailable'
                              : 'Pending'}
                        </span>
                      </td>
                      <td className="py-3 pr-4 font-[family-name:var(--font-mono)] tabular-nums text-[#171717]">
                        {formatDisplayMoneyMinor(order.totalMinor, order.currency, displayCurrency)}
                        {displayCurrency !== 'USD' && order.currency === 'USD' && (
                          <span className="ml-1.5 text-[11.5px] text-[#737373]">
                            ({formatMoneyMinor(order.totalMinor + (order.taxMinor ?? 0), order.currency)})
                          </span>
                        )}
                      </td>
                      <td className="py-3 pr-4 font-[family-name:var(--font-mono)] text-[12px] text-[#737373]">
                        {new Date(order.updatedAt || order.createdAt).toLocaleDateString()}
                      </td>
                      <td className="py-3 text-right">
                        <Link
                          href={`/billing/orders/${order.orderId}`}
                          className="inline-flex items-center gap-1 text-[13px] font-medium text-[#4d7c0f] hover:underline"
                        >
                          View
                          <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Mobile cards */}
            <div className="space-y-2.5 md:hidden">
              {ordersPage.pageItems.map((order) => {
                const paid =
                  order.paymentState === 'CAPTURED'
                    ? { label: 'Paid', cls: 'bg-[#ecfccb] text-[#4d7c0f]' }
                    : order.paymentState === 'VOIDED'
                      ? { label: 'Not charged', cls: 'bg-[#fef3f2] text-[#dc2626]' }
                      : order.paymentState === 'FAILED'
                        ? { label: 'Declined', cls: 'bg-[#fef3f2] text-[#dc2626]' }
                        : order.paymentState === 'REFUNDED'
                          ? { label: 'Refunded', cls: 'bg-[#fef3e2] text-[#9a5b13]' }
                          : order.fraudHold
                            ? { label: 'Under review', cls: 'bg-[#fef3e2] text-[#9a5b13]' }
                            : { label: 'Processing', cls: 'bg-[#fef3e2] text-[#9a5b13]' };
                const fulfil =
                  order.fulfillmentState === 'CONFIRMED'
                    ? { label: 'Active', cls: 'bg-[#ecfccb] text-[#4d7c0f]' }
                    : order.fulfillmentState === 'FAILED'
                      ? { label: 'Unavailable', cls: 'bg-[#fef3f2] text-[#dc2626]' }
                      : { label: 'Pending', cls: 'bg-[#fef3e2] text-[#9a5b13]' };
                return (
                  <Link
                    key={order.orderId}
                    href={`/billing/orders/${order.orderId}`}
                    className="block rounded-[12px] border border-[#eeeeee] bg-white p-3.5 active:bg-[#fafafa]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 break-all font-[family-name:var(--font-mono)] text-[13.5px] font-medium text-[#171717]">
                        {order.domainName}
                      </span>
                      <span className="shrink-0 font-[family-name:var(--font-mono)] tabular-nums text-[13px] font-semibold text-[#171717]">
                        {formatDisplayMoneyMinor(order.totalMinor, order.currency, displayCurrency)}
                      </span>
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${paid.cls}`}>{paid.label}</span>
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${fulfil.cls}`}>{fulfil.label}</span>
                    </div>
                    <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-[#737373]">
                      <span>{order.years} {order.years === 1 ? 'yr' : 'yrs'}</span>
                      <span className="font-[family-name:var(--font-mono)]">{new Date(order.updatedAt || order.createdAt).toLocaleDateString()}</span>
                      <span className="font-[family-name:var(--font-mono)]">{formatOrderReference(order.orderId, order.acceptedAt || order.createdAt)}</span>
                    </div>
                  </Link>
                );
              })}
            </div>
            <Pagination
              page={ordersPage.page}
              pageCount={ordersPage.pageCount}
              onPageChange={ordersPage.setPage}
              total={ordersPage.total}
              from={ordersPage.from}
              to={ordersPage.to}
              label="orders"
            />
            </>
            )}
            </>
          )}
        </section>
      )}

      {activeTab === 'payment-methods' && (
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 space-y-4 mb-24 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eeeeee] pb-4">
            <div className="flex items-center gap-2.5">
              <CreditCard className="h-4 w-4 text-[#4d7c0f]" strokeWidth={2} />
              <div>
                <h2 className="text-[16px] font-semibold text-[#171717]">Payment Methods</h2>
                <p className="text-[12.5px] text-[#737373]">
                  Powered by Stripe · Payment methods are tokenized securely without storing raw card numbers.
                </p>
              </div>
            </div>
            <span
              className={`rounded-full px-3 py-1 font-[family-name:var(--font-mono)] text-[11.5px] font-medium ${
                stripeConfigured
                  ? 'bg-[#ecfccb] text-[#4d7c0f]'
                  : 'bg-[#fef3e2] text-[#9a5b13]'
              }`}
            >
              {stripeConfigured ? 'Stripe Connected' : 'Sandbox Test Mode'}
            </span>
          </div>

          <div className="rounded-[10px] border border-[#eeeeee] bg-[#fafafa] p-4 text-[13px] text-[#525252]">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#4d7c0f]" strokeWidth={2} />
              <div>
                <p className="font-medium text-[#171717]">
                  Authorize-first protection for domain registrations
                </p>
                <p className="mt-1">
                  Cards are authorized during checkout and only captured after the registry confirms
                  your domain. Domains with automatic renewal on are charged to the card marked
                  &quot;Used for auto-renew&quot; below.
                </p>
              </div>
            </div>
          </div>

          {stripeConfigured ? (
            <SavedCardsPanel publishableKey={publishableKey} totpConfigured={Boolean(user.totpConfigured)} />
          ) : (
            <p className="text-[13px] text-[#737373]">Card payments are not configured on this server yet.</p>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link
              href="/renewals?tab=auto"
              className="inline-flex h-9 items-center rounded-[8px] border border-[#e5e5e5] bg-white px-4 text-[13px] font-medium text-[#171717] hover:bg-[#f4f4f5]"
            >
              Manage Auto-Renewal Domains
            </Link>
            <Link
              href="/domains/search"
              className="inline-flex h-9 items-center rounded-[8px] bg-[#D8EC36] px-4 text-[13px] font-semibold text-[#181a15] hover:bg-[#cbe028]"
            >
              Register a Domain
            </Link>
          </div>
        </section>
      )}

      {activeTab === 'tax-details' && (
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 space-y-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eeeeee] pb-4">
            <div>
              <h2 className="text-[16px] font-semibold text-[#171717]">Billing &amp; Tax Details</h2>
              <p className="text-[12.5px] text-[#737373]">
                Legal entity and address details used on domain invoices and PDF receipts.
              </p>
            </div>
            <Link
              href="/account?tab=profile"
              className="inline-flex h-9 items-center rounded-[8px] border border-[#e5e5e5] bg-white px-3.5 text-[13px] font-medium text-[#171717] hover:bg-[#f4f4f5]"
            >
              Edit Billing Profile
            </Link>
          </div>

          <dl className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <dt className="text-[12px] text-[#737373]">Billing contact</dt>
              <dd className="mt-1 text-[14px] font-medium text-[#171717]">{user.displayName}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-[#737373]">Billing email</dt>
              <dd className="mt-1 font-[family-name:var(--font-mono)] text-[13px] text-[#171717]">
                {user.email}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[#737373]">Customer ID</dt>
              <dd className="mt-1 font-[family-name:var(--font-mono)] text-[13px] font-medium text-[#171717]">
                {user.customerId ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[#737373]">Account classification</dt>
              <dd className="mt-1 text-[13.5px] capitalize text-[#171717]">
                {user.accountType ?? 'Personal'}
                {user.companyName ? ` · ${user.companyName}` : ''}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[#737373]">Country / Phone</dt>
              <dd className="mt-1 font-[family-name:var(--font-mono)] text-[13px] text-[#171717]">
                {user.country ?? 'US'}
                {user.phone ? ` · ${user.phone}` : ''}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[#737373]">Billing address</dt>
              <dd className="mt-1 text-[13.5px] text-[#171717]">
                {user.addressLine1
                  ? `${user.addressLine1}, ${user.city ?? ''}${user.stateRegion ? ` ${user.stateRegion}` : ''} ${user.postalCode ?? ''}`
                  : 'On file'}
              </dd>
            </div>
          </dl>
        </section>
      )}

      {activeTab === 'refunds' && (
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 space-y-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="border-b border-[#eeeeee] pb-3">
            <h2 className="text-[16px] font-semibold text-[#171717]">Refunds &amp; Released Holds</h2>
            <p className="mt-0.5 text-[12.5px] text-[#737373]">
              Completed domain registrations are final. If a registry check fails, your payment hold is released automatically.
            </p>
          </div>

          {loading ? (
            <SkeletonTable rows={6} cols={4} />
          ) : releasedOrders.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-[14px] font-medium text-[#171717]">No voided or refunded orders.</p>
              <p className="mt-1 text-[13px] text-[#737373]">
                Any released payment authorizations or declined orders will appear here.
              </p>
            </div>
          ) : (
            <><div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#eeeeee] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7280]">
                    <th className="py-2.5 pr-4">Domain</th>
                    <th className="py-2.5 pr-4">Reference</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 pr-4">Amount</th>
                    <th className="py-2.5 pr-4">Date</th>
                    <th className="py-2.5 text-right">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {releasedPage.pageItems.map((order) => (
                    <tr key={order.orderId} className="border-b border-[#f4f4f5] last:border-0">
                      <td className="py-3 pr-4 font-[family-name:var(--font-mono)] font-medium text-[#171717]">
                        {order.domainName}
                      </td>
                      <td className="py-3 pr-4 font-[family-name:var(--font-mono)] text-[12px] text-[#525252]">
                        {formatOrderReference(order.orderId, order.acceptedAt || order.createdAt)}
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${
                            order.paymentState === 'REFUNDED'
                              ? 'bg-[#ecfdf5] text-[#047857]'
                              : 'bg-[#fef3f2] text-[#dc2626]'
                          }`}
                        >
                          {order.paymentState === 'REFUNDED'
                            ? 'Refund processed'
                            : order.paymentState === 'VOIDED'
                              ? 'Hold released (Not charged)'
                              : 'Declined'}
                        </span>
                      </td>
                      <td className="py-3 pr-4 font-[family-name:var(--font-mono)] tabular-nums text-[#171717]">
                        {formatDisplayMoneyMinor(order.totalMinor, order.currency, displayCurrency)}
                        {displayCurrency !== 'USD' && order.currency === 'USD' && (
                          <span className="ml-1.5 text-[11.5px] text-[#737373]">
                            ({formatMoneyMinor(order.totalMinor + (order.taxMinor ?? 0), order.currency)})
                          </span>
                        )}
                      </td>
                      <td className="py-3 pr-4 font-[family-name:var(--font-mono)] text-[12px] text-[#737373]">
                        {new Date(order.updatedAt || order.createdAt).toLocaleDateString()}
                      </td>
                      <td className="py-3 text-right">
                        <Link
                          href={`/billing/orders/${order.orderId}`}
                          className="inline-flex items-center gap-1 text-[13px] font-medium text-[#4d7c0f] hover:underline"
                        >
                          View
                          <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Mobile cards */}
            <div className="space-y-2.5 md:hidden">
              {releasedPage.pageItems.map((order) => (
                <Link
                  key={order.orderId}
                  href={`/billing/orders/${order.orderId}`}
                  className="block rounded-[12px] border border-[#eeeeee] bg-white p-3.5 active:bg-[#fafafa]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 break-all font-[family-name:var(--font-mono)] text-[13.5px] font-medium text-[#171717]">
                      {order.domainName}
                    </span>
                    <span className="shrink-0 font-[family-name:var(--font-mono)] tabular-nums text-[13px] font-semibold text-[#171717]">
                      {formatDisplayMoneyMinor(order.totalMinor, order.currency, displayCurrency)}
                    </span>
                  </div>
                  <div className="mt-2.5">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${
                        order.paymentState === 'REFUNDED' ? 'bg-[#ecfdf5] text-[#047857]' : 'bg-[#fef3f2] text-[#dc2626]'
                      }`}
                    >
                      {order.paymentState === 'REFUNDED'
                        ? 'Refund processed'
                        : order.paymentState === 'VOIDED'
                          ? 'Hold released (Not charged)'
                          : 'Declined'}
                    </span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-[#737373]">
                    <span className="font-[family-name:var(--font-mono)]">{new Date(order.updatedAt || order.createdAt).toLocaleDateString()}</span>
                    <span className="font-[family-name:var(--font-mono)]">{formatOrderReference(order.orderId, order.acceptedAt || order.createdAt)}</span>
                  </div>
                </Link>
              ))}
            </div>
            <Pagination
              page={releasedPage.page}
              pageCount={releasedPage.pageCount}
              onPageChange={releasedPage.setPage}
              total={releasedPage.total}
              from={releasedPage.from}
              to={releasedPage.to}
              label="orders"
            />
            </>
          )}
        </section>
      )}
    </div>
  );
}

function formatOrderReference(orderId: string, createdAt: string): string {
  const date = new Date(createdAt);
  const y = Number.isNaN(date.getTime()) ? new Date().getFullYear() : date.getFullYear();
  const m = String((Number.isNaN(date.getTime()) ? new Date().getMonth() : date.getMonth()) + 1).padStart(2, '0');
  const d = String(Number.isNaN(date.getTime()) ? new Date().getDate() : date.getDate()).padStart(2, '0');
  const code = orderId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase() || '00000000';
  return `ZD-${y}${m}${d}-${code}`;
}

export default function OrdersPage() {
  return (
    <PortalShell>
      <Suspense fallback={<Loader />}>
        <OrdersContent />
      </Suspense>
    </PortalShell>
  );
}
