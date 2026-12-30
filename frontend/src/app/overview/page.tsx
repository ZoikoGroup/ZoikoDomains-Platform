'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  CreditCard,
  Globe,
  Hourglass,
  Lock,
  Plus,
  Receipt,
  RotateCw,
  ShieldCheck,
  UserCheck,
  Zap,
} from 'lucide-react';
import { EXTENSIONS_CATALOG, formatDisplayMoneyMinor, type OrderDto } from '@zoiko/shared';
import { Loader } from '@/components/ui/Loader';
import { ErrorState } from '@/components/ui/StateViews';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import {
  listManagedDomains,
  listOperations,
  listOrders,
  updateDomainSettings,
  type ManagedDomainDto,
  type OperationDto,
} from '@/lib/domain-api';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function formatShortDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return formatShortDate(iso);
}

function isExpiringWithin30Days(expiresAt: string | null): boolean {
  if (!expiresAt) return false;
  const ts = new Date(expiresAt).getTime();
  if (Number.isNaN(ts)) return false;
  const diff = ts - Date.now();
  return diff >= 0 && diff <= THIRTY_DAYS_MS;
}

function isExpired(expiresAt: string | null): boolean {
  if (!expiresAt) return false;
  const ts = new Date(expiresAt).getTime();
  if (Number.isNaN(ts)) return false;
  return ts < Date.now();
}

function OverviewContent() {
  const { user, notifications, refreshNotifications, notify } = usePortal();
  const [domains, setDomains] = useState<ManagedDomainDto[]>([]);
  const [orders, setOrders] = useState<OrderDto[]>([]);
  const [operations, setOperations] = useState<OperationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [domainRows, orderRows, opRows] = await Promise.all([
        listManagedDomains(),
        listOrders(),
        listOperations().catch(() => [] as OperationDto[]),
      ]);
      setDomains(domainRows);
      setOrders(orderRows);
      setOperations(opRows);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load workspace summary');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function handleToggleAutoRenew(domain: ManagedDomainDto) {
    const prevValue = domain.autoRenew;
    const nextValue = !prevValue;
    setDomains((prev) =>
      prev.map((d) => (d.domainId === domain.domainId ? { ...d, autoRenew: nextValue } : d)),
    );
    setTogglingId(domain.domainId);
    try {
      const updated = await updateDomainSettings(domain.domainId, {
        autoRenew: nextValue,
      });
      setDomains((prev) =>
        prev.map((d) => (d.domainId === updated.domainId ? updated : d)),
      );
      notify({
        type: 'success',
        message: `Auto-renewal ${updated.autoRenew ? 'enabled' : 'disabled'} for ${updated.nameULabel}.`,
      });
      void refreshNotifications();
    } catch (err) {
      setDomains((prev) =>
        prev.map((d) => (d.domainId === domain.domainId ? { ...d, autoRenew: prevValue } : d)),
      );
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to update auto-renew',
      });
    } finally {
      setTogglingId(null);
    }
  }

  const activeDomains = useMemo(
    () => domains.filter((d) => d.lifecycleState.toUpperCase() === 'ACTIVE'),
    [domains],
  );

  const expiringSoonDomains = useMemo(
    () => domains.filter((d) => isExpiringWithin30Days(d.expiresAt)),
    [domains],
  );

  const pendingOperations = useMemo(
    () =>
      operations.filter(
        (op) => op.state !== 'CONFIRMED' && op.state !== 'REJECTED' && op.state !== 'FAILED',
      ),
    [operations],
  );

  const pendingOrders = useMemo(
    () =>
      orders.filter(
        (o) => o.fulfillmentState !== 'CONFIRMED' && o.fulfillmentState !== 'FAILED',
      ),
    [orders],
  );

  const pendingCount = pendingOperations.length || pendingOrders.length;

  const lockedCount = useMemo(
    () => domains.filter((d) => d.registrarLock).length,
    [domains],
  );
  const privacyCount = useMemo(
    () => domains.filter((d) => d.privacyEnabled).length,
    [domains],
  );
  const dnssecCount = useMemo(
    () => domains.filter((d) => d.dnssecEnabled).length,
    [domains],
  );
  const autoRenewCount = useMemo(
    () => domains.filter((d) => d.autoRenew).length,
    [domains],
  );

  const allProtected = domains.length > 0 && lockedCount === domains.length;

  const nextRenewalDomain = useMemo(() => {
    const withExpiry = domains
      .filter((d) => d.expiresAt && !isExpired(d.expiresAt))
      .sort(
        (a, b) =>
          new Date(a.expiresAt!).getTime() - new Date(b.expiresAt!).getTime(),
      );
    return withExpiry[0] ?? null;
  }, [domains]);

  const latestOrder = useMemo(() => {
    if (orders.length === 0) return null;
    return [...orders].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    )[0]!;
  }, [orders]);

  const recentActivity = useMemo(() => {
    type ActivityItem = {
      id: string;
      title: string;
      time: string;
      href: string;
      kind: 'notification' | 'order';
    };

    const items: ActivityItem[] = [
      ...notifications.slice(0, 4).map((n) => ({
        id: `notif-${n.notificationId}`,
        title: n.title,
        time: n.createdAt,
        href: n.targetRoute || '/notifications',
        kind: 'notification' as const,
      })),
      ...orders.slice(0, 4).map((o) => ({
        id: `ord-${o.orderId}`,
        title: `Order: ${o.domainName} (${formatDisplayMoneyMinor(o.totalMinor + (o.taxMinor ?? 0), o.currency, user.defaultCurrency ?? 'USD')})`,
        time: o.createdAt,
        href: `/billing/orders/${o.orderId}`,
        kind: 'order' as const,
      })),
    ];

    return items
      .sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime())
      .slice(0, 4);
  }, [notifications, orders]);

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-5 px-0 py-5 sm:px-6 sm:py-8">
      {/* Breadcrumb + Header + Action Banner */}
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
        <div>
          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[12px] text-[#737373]">
            <span>Home</span>
            <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span className="font-medium text-[#171717]">Overview</span>
          </nav>
          <h1 className="mt-1 text-[26px] font-semibold tracking-[-0.02em] text-[#171717]">
            Your Domain Overview
          </h1>
          <p className="mt-0.5 text-[13.5px] text-[#525252]">
            Manage, protect and monitor your domain portfolio from one place.
          </p>
        </div>

        <Link
          href="/domains/search"
          className="group flex items-center justify-between gap-4 rounded-[12px] bg-gradient-to-r from-[#181a15] via-[#222819] to-[#2e3b17] px-5 py-3.5 text-white shadow-[0_2px_10px_rgba(24,26,21,0.22)] transition-all hover:brightness-110 lg:min-w-[340px]"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[#D8EC36]/15 text-[#D8EC36] ring-1 ring-[#D8EC36]/30">
              <Globe className="h-4 w-4" strokeWidth={2} />
            </span>
            <div>
              <div className="text-[13.5px] font-semibold">Search &amp; Register Domains</div>
              <div className="text-[12px] text-[#c8cdc2]">
                Check live availability across {EXTENSIONS_CATALOG.length} extensions
              </div>
            </div>
          </div>
          <ChevronRight
            className="h-4 w-4 shrink-0 text-[#D8EC36] transition-transform group-hover:translate-x-0.5"
            strokeWidth={2}
          />
        </Link>
      </div>

      {loadError && (
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <ErrorState message={loadError} onRetry={() => void reload()} retrying={loading} />
        </section>
      )}

      {/* Alert & Security Status Strip */}
      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-[12px] border px-4 py-3 sm:flex-nowrap ${
            expiringSoonDomains.length > 0
              ? 'border-[#eab308]/40 bg-[#fefce8]'
              : 'border-[#e5e5e5] bg-white'
          }`}
        >
          <div className="flex min-w-0 items-center gap-3">
            <span
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] ${
                expiringSoonDomains.length > 0
                  ? 'bg-[#fef08a] text-[#a16207]'
                  : 'bg-[#ecfccb] text-[#4d7c0f]'
              }`}
            >
              {expiringSoonDomains.length > 0 ? (
                <AlertTriangle className="h-4 w-4" strokeWidth={2} />
              ) : (
                <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-semibold text-[#171717]">
                {expiringSoonDomains.length > 0
                  ? `${expiringSoonDomains.length} domain${expiringSoonDomains.length === 1 ? '' : 's'} expire in the next 30 days`
                  : 'No domains expiring in the next 30 days'}
              </div>
              <div className="text-[12px] text-[#525252]">
                {expiringSoonDomains.length > 0
                  ? 'Renew now to keep your domains active.'
                  : 'All active domain registrations are up to date.'}
              </div>
            </div>
          </div>
          <Link
            href="/renewals"
            className="inline-flex shrink-0 items-center gap-1 rounded-[8px] bg-[#D8EC36] px-3 py-1.5 text-[12.5px] font-semibold text-[#181a15] transition-colors hover:bg-[#cbe028]"
          >
            <span>Review Renewals</span>
            <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
          </Link>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#d9e8c5] bg-[#f4f9ec] px-4 py-3 sm:flex-nowrap">
          <div className="flex min-w-0 items-center gap-3">
            <span
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] ${
                domains.length === 0
                  ? 'bg-[#e7eedb] text-[#4d7c0f]'
                  : allProtected
                    ? 'bg-[#D8EC36] text-[#181a15]'
                    : 'bg-[#fef3c7] text-[#a16207]'
              }`}
            >
              <ShieldCheck className="h-4 w-4" strokeWidth={2} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-semibold text-[#171717]">
                {domains.length === 0
                  ? 'No domains registered yet'
                  : allProtected
                    ? 'Your domains are protected'
                    : `${domains.length - lockedCount} domain${domains.length - lockedCount === 1 ? '' : 's'} unlocked`}
              </div>
              <div className="text-[12px] text-[#525252]">
                {domains.length === 0
                  ? 'Register a domain to configure lock, privacy, and DNSSEC.'
                  : `${lockedCount}/${domains.length} lock · ${privacyCount}/${domains.length} privacy · ${dnssecCount}/${domains.length} DNSSEC`}
              </div>
            </div>
          </div>
          <Link
            href={domains.length === 0 ? '/domains/search' : '/dns-security'}
            className="inline-flex shrink-0 items-center gap-1 rounded-[8px] border border-[#d4d4d4] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[#171717] transition-colors hover:border-[#181a15]"
          >
            <span>{domains.length === 0 ? 'Find Domain' : 'View Security'}</span>
            <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
          </Link>
        </div>
      </div>

      {/* 5 KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-5">
        <Link
          href="/domains"
          className="block rounded-[12px] border border-[#e5e5e5] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:border-[#84cc16]"
        >
          <div className="flex items-center gap-2 text-[12px] font-medium text-[#525252]">
            <span className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-[#ecfccb] text-[#4d7c0f]">
              <Globe className="h-3.5 w-3.5" strokeWidth={2} />
            </span>
            <span>Total Domains</span>
          </div>
          <div className="mt-2.5 font-[family-name:var(--font-mono)] text-[26px] font-semibold leading-none tabular-nums text-[#171717]">
            {loading ? '—' : domains.length}
          </div>
          <div className="mt-1.5 text-[11.5px] text-[#737373]">
            In your workspace
          </div>
        </Link>

        <Link
          href="/domains"
          className="block rounded-[12px] border border-[#e5e5e5] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:border-[#84cc16]"
        >
          <div className="flex items-center gap-2 text-[12px] font-medium text-[#525252]">
            <span className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-[#ecfccb] text-[#4d7c0f]">
              <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} />
            </span>
            <span>Active Domains</span>
          </div>
          <div className="mt-2.5 font-[family-name:var(--font-mono)] text-[26px] font-semibold leading-none tabular-nums text-[#171717]">
            {loading ? '—' : activeDomains.length}
          </div>
          <div className="mt-1.5 text-[11.5px] text-[#4d7c0f]">
            {domains.length > 0
              ? `${Math.round((activeDomains.length / domains.length) * 100)}% active`
              : 'Ready to register'}
          </div>
        </Link>

        <Link
          href="/renewals"
          className="block rounded-[12px] border border-[#e5e5e5] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:border-[#84cc16]"
        >
          <div className="flex items-center gap-2 text-[12px] font-medium text-[#525252]">
            <span className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-[#fef9c3] text-[#a16207]">
              <Clock className="h-3.5 w-3.5" strokeWidth={2} />
            </span>
            <span>Expiring Soon</span>
          </div>
          <div className="mt-2.5 font-[family-name:var(--font-mono)] text-[26px] font-semibold leading-none tabular-nums text-[#171717]">
            {loading ? '—' : expiringSoonDomains.length}
          </div>
          <div className="mt-1.5 text-[11.5px] text-[#737373]">In next 30 days</div>
        </Link>

        <Link
          href="/transfers?tab=status"
          className="block rounded-[12px] border border-[#e5e5e5] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:border-[#84cc16]"
        >
          <div className="flex items-center gap-2 text-[12px] font-medium text-[#525252]">
            <span className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-[#f4f4f5] text-[#525252]">
              <Hourglass className="h-3.5 w-3.5" strokeWidth={2} />
            </span>
            <span>Pending Actions</span>
          </div>
          <div className="mt-2.5 font-[family-name:var(--font-mono)] text-[26px] font-semibold leading-none tabular-nums text-[#171717]">
            {loading ? '—' : pendingCount}
          </div>
          <div className="mt-1.5 text-[11.5px] text-[#737373]">
            {pendingCount > 0 ? 'Requires attention' : 'All settled'}
          </div>
        </Link>

        <Link
          href="/dns-security"
          className="col-span-2 block rounded-[12px] border border-[#e5e5e5] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:border-[#84cc16] sm:col-span-1"
        >
          <div className="flex items-center gap-2 text-[12px] font-medium text-[#525252]">
            <span className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-[#ecfccb] text-[#4d7c0f]">
              <ShieldCheck className="h-3.5 w-3.5" strokeWidth={2} />
            </span>
            <span>Security Status</span>
          </div>
          <div
            className={`mt-2.5 text-[20px] font-semibold leading-tight ${
              domains.length === 0
                ? 'text-[#525252]'
                : allProtected
                  ? 'text-[#4d7c0f]'
                  : 'text-[#a16207]'
            }`}
          >
            {loading
              ? '—'
              : domains.length === 0
                ? 'No Domains'
                : allProtected
                  ? 'Protected'
                  : 'Needs Review'}
          </div>
          <div className="mt-1.5 text-[11.5px] text-[#737373]">
            Lock · Privacy · DNSSEC
          </div>
        </Link>
      </div>

      {/* Main Content Row: Your Domains Table + Domain Protection Summary */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Left 2/3: Your Domains Table */}
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)] lg:col-span-2">
          <div className="flex items-center justify-between border-b border-[#eeeeee] px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-[#4d7c0f]" strokeWidth={2} />
              <h2 className="text-[15px] font-semibold text-[#171717]">
                Your Domains ({domains.length})
              </h2>
            </div>
            <Link
              href="/domains"
              className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#4d7c0f] hover:underline underline-offset-4"
            >
              <span>Manage All Domains</span>
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
            </Link>
          </div>

          {loading ? (
            <Loader />
          ) : domains.length === 0 ? (
            <div className="px-5 py-10 text-center">
              <p className="text-[13.5px] font-medium text-[#171717]">
                You haven&apos;t registered any domains yet.
              </p>
              <p className="mt-1 text-[12.5px] text-[#737373]">
                Search available extensions and register your first domain to manage it here.
              </p>
              <Link
                href="/domains/search"
                className="mt-4 inline-flex items-center gap-1.5 rounded-[8px] bg-[#D8EC36] px-4 py-2 text-[13px] font-semibold text-[#181a15] transition-colors hover:bg-[#cbe028]"
              >
                <Plus className="h-4 w-4" strokeWidth={2.25} />
                <span>Find a Domain</span>
              </Link>
            </div>
          ) : (
            <><div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#f4f4f5] text-[11.5px] font-medium text-[#737373]">
                    <th className="px-5 py-2.5">Domain Name</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Expiry Date</th>
                    <th className="px-3 py-2.5">Auto-Renew</th>
                    <th className="px-5 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f4f4f5]">
                  {domains.slice(0, 5).map((d) => {
                    const expiring = isExpiringWithin30Days(d.expiresAt);
                    const isActive = d.lifecycleState.toUpperCase() === 'ACTIVE';
                    return (
                      <tr key={d.domainId} className="hover:bg-[#fafafa]">
                        <td className="px-5 py-3 font-medium text-[#171717]">
                          <Link
                            href={`/domains/${d.domainId}`}
                            className="hover:text-[#4d7c0f] hover:underline underline-offset-4"
                          >
                            {d.nameULabel || d.nameALabel}
                          </Link>
                        </td>
                        <td className="px-3 py-3">
                          {expiring ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#fef3e2] px-2.5 py-0.5 text-[11.5px] font-medium text-[#9a5b13]">
                              <Clock className="h-3 w-3" strokeWidth={2} />
                              Expiring Soon
                            </span>
                          ) : isActive ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ecfccb] px-2.5 py-0.5 text-[11.5px] font-medium text-[#4d7c0f]">
                              <span className="h-1.5 w-1.5 rounded-full bg-[#65a30d]" />
                              Active
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-full bg-[#f4f4f5] px-2.5 py-0.5 text-[11.5px] font-medium text-[#525252]">
                              {d.lifecycleState}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 font-[family-name:var(--font-mono)] text-[12px] tabular-nums text-[#525252]">
                          {formatShortDate(d.expiresAt)}
                        </td>
                        <td className="px-3 py-3">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={d.autoRenew}
                            aria-label={`Toggle auto-renew for ${d.nameULabel || d.nameALabel}`}
                            disabled={togglingId === d.domainId}
                            onClick={() => void handleToggleAutoRenew(d)}
                            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-150 cursor-pointer disabled:opacity-60 ${
                              d.autoRenew ? 'bg-[#65a30d]' : 'bg-[#d4d4d8]'
                            }`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform duration-150 ${
                                d.autoRenew ? 'translate-x-[18px]' : 'translate-x-[3px]'
                              }`}
                            />
                          </button>
                        </td>
                        <td className="px-5 py-3 text-right">
                          <Link
                            href={`/domains/${d.domainId}`}
                            className="inline-flex items-center gap-1 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1 text-[12px] font-medium text-[#171717] transition-colors hover:border-[#65a30d] hover:text-[#4d7c0f]"
                          >
                            <span>Manage</span>
                            <ChevronRight className="h-3 w-3" strokeWidth={2} />
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {/* Mobile cards */}
            <div className="space-y-2.5 p-4 md:hidden">
              {domains.slice(0, 5).map((d) => {
                const expiring = isExpiringWithin30Days(d.expiresAt);
                const isActive = d.lifecycleState.toUpperCase() === 'ACTIVE';
                return (
                  <div key={d.domainId} className="rounded-[10px] border border-[#eeeeee] bg-white p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        href={`/domains/${d.domainId}`}
                        className="min-w-0 break-all text-[13.5px] font-medium text-[#171717] hover:text-[#4d7c0f] hover:underline"
                      >
                        {d.nameULabel || d.nameALabel}
                      </Link>
                      {expiring ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#fef3e2] px-2.5 py-0.5 text-[11.5px] font-medium text-[#9a5b13]">
                          <Clock className="h-3 w-3" strokeWidth={2} />
                          Expiring Soon
                        </span>
                      ) : isActive ? (
                        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#ecfccb] px-2.5 py-0.5 text-[11.5px] font-medium text-[#4d7c0f]">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#65a30d]" />
                          Active
                        </span>
                      ) : (
                        <span className="inline-flex shrink-0 items-center rounded-full bg-[#f4f4f5] px-2.5 py-0.5 text-[11.5px] font-medium text-[#525252]">
                          {d.lifecycleState}
                        </span>
                      )}
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      <span className="text-[12px] text-[#737373]">
                        Expires{' '}
                        <span className="font-[family-name:var(--font-mono)] text-[#525252]">{formatShortDate(d.expiresAt)}</span>
                      </span>
                      <span className="flex items-center gap-2 text-[12px] text-[#737373]">
                        Auto-renew
                        <button
                          type="button"
                          role="switch"
                          aria-checked={d.autoRenew}
                          aria-label={`Toggle auto-renew for ${d.nameULabel || d.nameALabel}`}
                          disabled={togglingId === d.domainId}
                          onClick={() => void handleToggleAutoRenew(d)}
                          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-150 cursor-pointer disabled:opacity-60 ${
                            d.autoRenew ? 'bg-[#65a30d]' : 'bg-[#d4d4d8]'
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform duration-150 ${
                              d.autoRenew ? 'translate-x-[18px]' : 'translate-x-[3px]'
                            }`}
                          />
                        </button>
                      </span>
                    </div>
                    <Link
                      href={`/domains/${d.domainId}`}
                      className="mt-3 flex items-center justify-center gap-1 rounded-[8px] border border-[#e5e5e5] bg-white py-2 text-[12.5px] font-medium text-[#171717] hover:border-[#65a30d] hover:text-[#4d7c0f]"
                    >
                      Manage
                      <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
                    </Link>
                  </div>
                );
              })}
            </div>
            </>
          )}
        </section>

        {/* Right 1/3: Protection & Operations Summary */}
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center justify-between border-b border-[#eeeeee] px-5 py-3.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#4d7c0f]" strokeWidth={2} />
              <h2 className="text-[15px] font-semibold text-[#171717]">
                Domain Protection
              </h2>
            </div>
            <Link
              href="/dns-security"
              className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#4d7c0f] hover:underline underline-offset-4"
            >
              <span>View Details</span>
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
            </Link>
          </div>

          <div className="divide-y divide-[#f4f4f5] px-5 py-1">
            <div className="flex items-center justify-between py-3">
              <div className="flex items-center gap-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-[#ecfccb] text-[#4d7c0f]">
                  <Lock className="h-4 w-4" strokeWidth={1.75} />
                </span>
                <div>
                  <div className="text-[13px] font-medium text-[#171717]">Registrar Lock</div>
                  <div className="text-[12px] text-[#737373]">
                    {domains.length === 0
                      ? 'No domains yet'
                      : `${lockedCount} of ${domains.length} locked`}
                  </div>
                </div>
              </div>
              <CheckCircle2
                className={`h-4 w-4 ${
                  domains.length > 0 && lockedCount === domains.length
                    ? 'text-[#65a30d]'
                    : 'text-[#d4d4d8]'
                }`}
                strokeWidth={2}
              />
            </div>

            <div className="flex items-center justify-between py-3">
              <div className="flex items-center gap-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-[#ecfccb] text-[#4d7c0f]">
                  <UserCheck className="h-4 w-4" strokeWidth={1.75} />
                </span>
                <div>
                  <div className="text-[13px] font-medium text-[#171717]">WHOIS Privacy</div>
                  <div className="text-[12px] text-[#737373]">
                    {domains.length === 0
                      ? 'No domains yet'
                      : `${privacyCount} of ${domains.length} enabled`}
                  </div>
                </div>
              </div>
              <CheckCircle2
                className={`h-4 w-4 ${
                  domains.length > 0 && privacyCount === domains.length
                    ? 'text-[#65a30d]'
                    : 'text-[#d4d4d8]'
                }`}
                strokeWidth={2}
              />
            </div>

            <div className="flex items-center justify-between py-3">
              <div className="flex items-center gap-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-[#ecfccb] text-[#4d7c0f]">
                  <ShieldCheck className="h-4 w-4" strokeWidth={1.75} />
                </span>
                <div>
                  <div className="text-[13px] font-medium text-[#171717]">DNSSEC</div>
                  <div className="text-[12px] text-[#737373]">
                    {domains.length === 0
                      ? 'No domains yet'
                      : `${dnssecCount} of ${domains.length} enabled`}
                  </div>
                </div>
              </div>
              <CheckCircle2
                className={`h-4 w-4 ${
                  domains.length > 0 && dnssecCount === domains.length
                    ? 'text-[#65a30d]'
                    : 'text-[#d4d4d8]'
                }`}
                strokeWidth={2}
              />
            </div>

            <div className="flex items-center justify-between py-3">
              <div className="flex items-center gap-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-[#f4f4f5] text-[#525252]">
                  <RotateCw className="h-4 w-4" strokeWidth={1.75} />
                </span>
                <div>
                  <div className="text-[13px] font-medium text-[#171717]">Auto-Renew</div>
                  <div className="text-[12px] text-[#737373]">
                    {domains.length === 0
                      ? 'No domains yet'
                      : `${autoRenewCount} of ${domains.length} enabled`}
                  </div>
                </div>
              </div>
              <CheckCircle2
                className={`h-4 w-4 ${
                  domains.length > 0 && autoRenewCount === domains.length
                    ? 'text-[#65a30d]'
                    : 'text-[#d4d4d8]'
                }`}
                strokeWidth={2}
              />
            </div>
          </div>
        </section>
      </div>

      {/* Bottom 3-Column Row: Quick Actions + Recent Activity + Account & Billing */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Quick Actions */}
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-[#65a30d]" strokeWidth={2} />
            <h2 className="text-[15px] font-semibold text-[#171717]">Quick Actions</h2>
          </div>
          <div className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-2">
            <Link
              href="/domains/search"
              className="flex flex-col items-center justify-center gap-1.5 rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] px-2.5 py-3 text-center transition-colors hover:border-[#65a30d] hover:bg-[#f4f9ec]"
            >
              <Globe className="h-4 w-4 text-[#4d7c0f]" strokeWidth={1.75} />
              <span className="text-[12px] font-medium text-[#171717]">Register Domain</span>
            </Link>
            <Link
              href="/domains"
              className="flex flex-col items-center justify-center gap-1.5 rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] px-2.5 py-3 text-center transition-colors hover:border-[#65a30d] hover:bg-[#f4f9ec]"
            >
              <ShieldCheck className="h-4 w-4 text-[#4d7c0f]" strokeWidth={1.75} />
              <span className="text-[12px] font-medium text-[#171717]">Manage Domains</span>
            </Link>
            <Link
              href="/renewals"
              className="flex flex-col items-center justify-center gap-1.5 rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] px-2.5 py-3 text-center transition-colors hover:border-[#65a30d] hover:bg-[#f4f9ec]"
            >
              <RotateCw className="h-4 w-4 text-[#4d7c0f]" strokeWidth={1.75} />
              <span className="text-[12px] font-medium text-[#171717]">Renewals</span>
            </Link>
            <Link
              href="/billing/orders"
              className="flex flex-col items-center justify-center gap-1.5 rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] px-2.5 py-3 text-center transition-colors hover:border-[#65a30d] hover:bg-[#f4f9ec]"
            >
              <Receipt className="h-4 w-4 text-[#4d7c0f]" strokeWidth={1.75} />
              <span className="text-[12px] font-medium text-[#171717]">Billing &amp; Orders</span>
            </Link>
          </div>
        </section>

        {/* Recent Activity */}
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-[#4d7c0f]" strokeWidth={2} />
              <h2 className="text-[15px] font-semibold text-[#171717]">Recent Activity</h2>
            </div>
            <Link
              href="/notifications"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-[#4d7c0f] hover:underline underline-offset-4"
            >
              <span>View All</span>
              <ArrowRight className="h-3 w-3" strokeWidth={2} />
            </Link>
          </div>

          {recentActivity.length === 0 ? (
            <div className="py-8 text-center text-[12.5px] text-[#737373]">
              No recent activity yet.
            </div>
          ) : (
            <div className="mt-3 divide-y divide-[#f4f4f5]">
              {recentActivity.map((item) => (
                <Link
                  key={item.id}
                  href={item.href}
                  className="flex items-center justify-between gap-3 py-2.5 text-[12.5px] transition-colors hover:text-[#4d7c0f]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {item.kind === 'order' ? (
                      <Receipt className="h-3.5 w-3.5 shrink-0 text-[#4d7c0f]" strokeWidth={1.75} />
                    ) : (
                      <Bell className="h-3.5 w-3.5 shrink-0 text-[#525252]" strokeWidth={1.75} />
                    )}
                    <span className="truncate font-medium text-[#171717]">{item.title}</span>
                  </span>
                  <span className="shrink-0 font-[family-name:var(--font-mono)] text-[11px] text-[#737373]">
                    {formatRelativeTime(item.time)}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* Account & Billing */}
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center gap-2">
            <CreditCard className="h-4 w-4 text-[#4d7c0f]" strokeWidth={2} />
            <h2 className="text-[15px] font-semibold text-[#171717]">
              Account &amp; Billing
            </h2>
          </div>

          <div className="mt-3 divide-y divide-[#f4f4f5] text-[12.5px]">
            <Link
              href="/renewals"
              className="flex items-center justify-between py-2.5 transition-colors hover:text-[#4d7c0f]"
            >
              <span className="flex items-center gap-2 text-[#525252]">
                <Calendar className="h-3.5 w-3.5 text-[#737373]" strokeWidth={1.75} />
                <span>Next Renewal</span>
              </span>
              <span className="flex items-center gap-1 font-[family-name:var(--font-mono)] font-medium text-[#171717]">
                <span>
                  {nextRenewalDomain ? formatShortDate(nextRenewalDomain.expiresAt) : 'None'}
                </span>
                <ChevronRight className="h-3.5 w-3.5 text-[#737373]" strokeWidth={1.75} />
              </span>
            </Link>

            <Link
              href="/billing/orders"
              className="flex items-center justify-between py-2.5 transition-colors hover:text-[#4d7c0f]"
            >
              <span className="flex items-center gap-2 text-[#525252]">
                <Receipt className="h-3.5 w-3.5 text-[#737373]" strokeWidth={1.75} />
                <span>Latest Order</span>
              </span>
              <span className="flex items-center gap-1 font-[family-name:var(--font-mono)] font-medium text-[#171717]">
                <span>
                  {latestOrder
                    ? formatDisplayMoneyMinor(latestOrder.totalMinor, latestOrder.currency, user.defaultCurrency ?? 'USD')
                    : 'No orders'}
                </span>
                <ChevronRight className="h-3.5 w-3.5 text-[#737373]" strokeWidth={1.75} />
              </span>
            </Link>

            <Link
              href="/account"
              className="flex items-center justify-between py-2.5 transition-colors hover:text-[#4d7c0f]"
            >
              <span className="flex items-center gap-2 text-[#525252]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#737373]" strokeWidth={1.75} />
                <span>Account &amp; 2FA</span>
              </span>
              <span className="flex items-center gap-1.5 font-medium text-[#171717]">
                <span className="capitalize">{user.accountType ?? 'personal'}</span>
                <span
                  className={`rounded-full px-2 py-0.5 font-[family-name:var(--font-mono)] text-[10.5px] ${
                    user.twoFactorEnabled
                      ? 'bg-[#ecfccb] text-[#4d7c0f]'
                      : 'bg-[#fef3e2] text-[#9a5b13]'
                  }`}
                >
                  2FA {user.twoFactorEnabled ? 'On' : 'Off'}
                </span>
                <ChevronRight className="h-3.5 w-3.5 text-[#737373]" strokeWidth={1.75} />
              </span>
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}

export default function OverviewPage() {
  return (
    <PortalShell>
      <OverviewContent />
    </PortalShell>
  );
}
