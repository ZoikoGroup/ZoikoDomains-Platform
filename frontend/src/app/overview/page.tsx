'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Globe,
  Receipt,
  RotateCw,
  Search,
} from 'lucide-react';
import { EXTENSIONS_CATALOG, formatMoneyMinor, type OrderDto } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import {
  listManagedDomains,
  listOrders,
  type ManagedDomainDto,
} from '@/lib/domain-api';

const POPULAR_WELCOME_TLDS = ['.com', '.ai', '.io', '.dev', '.app', '.org'];
const POPULAR_EXTENSIONS = POPULAR_WELCOME_TLDS.map((tld) =>
  EXTENSIONS_CATALOG.find((ext) => ext.tld === tld),
).filter((ext): ext is NonNullable<typeof ext> => Boolean(ext));

function getTimeGreeting(now = new Date()): string {
  const hour = now.getHours();
  if (hour >= 5 && hour < 12) return 'Good Morning';
  if (hour >= 12 && hour < 17) return 'Good Afternoon';
  return 'Good Evening';
}

function OverviewContent() {
  const router = useRouter();
  const { user, unreadCount } = usePortal();
  const [greeting, setGreeting] = useState(() => getTimeGreeting());
  const [searchText, setSearchText] = useState('');
  const [domains, setDomains] = useState<ManagedDomainDto[]>([]);
  const [orders, setOrders] = useState<OrderDto[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    setGreeting(getTimeGreeting());
    const timer = window.setInterval(() => setGreeting(getTimeGreeting()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([listManagedDomains(), listOrders()])
      .then(([domainRows, orderRows]) => {
        if (!active) return;
        setDomains(domainRows);
        setOrders(orderRows);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load workspace summary');
      });
    return () => {
      active = false;
    };
  }, []);

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = searchText.trim();
    router.push(
      cleaned ? `/domains/search?q=${encodeURIComponent(cleaned)}` : '/domains/search',
    );
  }

  const firstName = user.displayName ? user.displayName.trim().split(/\s+/)[0] : '';

  return (
    <div className="space-y-8 py-2 sm:py-4">
      <section className="mx-auto max-w-[720px] text-center">
        <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-[#171717] sm:text-[34px]">
          {greeting}{firstName ? `, ${firstName}` : ''}
        </h1>
        <p className="mt-2 text-[15px] leading-[22px] text-[#525252]">
          Grab your domain now — check live availability across 31 extensions and get an instant server quote.
        </p>

        <form
          onSubmit={handleSearchSubmit}
          className="mx-auto mt-6 flex flex-col gap-2 rounded-[14px] border border-[#e5e5e5] bg-white p-2 shadow-[0_4px_16px_rgba(0,0,0,0.04)] sm:flex-row sm:items-center"
        >
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-[17px] w-[17px] -translate-y-1/2 text-[#8c8c8c]"
              strokeWidth={1.75}
            />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Find your perfect domain (e.g. mybrand.com or .ai)"
              aria-label="Search for a domain"
              className="h-11 w-full rounded-[10px] bg-transparent pl-10 pr-3 text-[14px] text-[#171717] placeholder:text-[#a3a3a3] focus:outline-none"
            />
          </div>
          <Button
            type="submit"
            variant="primary"
            className="h-11 shrink-0 gap-2 rounded-[10px] px-5 text-[14px]"
          >
            <span>Grab your domain</span>
            <ArrowRight className="h-4 w-4" strokeWidth={2} />
          </Button>
        </form>

        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {POPULAR_EXTENSIONS.map((ext) => (
            <Link
              key={ext.tld}
              href={`/domains/search?q=${encodeURIComponent(ext.tld)}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#e5e5e5] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[#171717] transition-colors duration-150 hover:border-[#0a7c78] hover:text-[#0a6662]"
            >
              <span className="font-[family-name:var(--font-mono)] font-semibold">
                {ext.tld}
              </span>
              <span className="font-[family-name:var(--font-mono)] text-[11.5px] tabular-nums text-[#737373]">
                {formatMoneyMinor(ext.registrationMinor)}
              </span>
            </Link>
          ))}
        </div>
      </section>

      {loadError && (
        <div
          role="alert"
          className="rounded-[10px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#dc2626]"
        >
          {loadError}
        </div>
      )}

      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Link
          href="/domains"
          className="group flex flex-col justify-between rounded-[14px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-[border-color,box-shadow] duration-150 hover:border-[#0a7c78]/50 hover:shadow-[0_6px_20px_rgba(0,0,0,0.05)]"
        >
          <div>
            <div className="flex items-center justify-between">
              <div className="flex h-11 w-11 items-center justify-center rounded-[10px] bg-[#e8f5f0] text-[#0a7c78]">
                <Globe className="h-5 w-5" strokeWidth={1.75} />
              </div>
              <span className="font-[family-name:var(--font-mono)] text-[22px] font-semibold tabular-nums text-[#171717]">
                {domains.length}
              </span>
            </div>
            <h2 className="mt-4 text-[16px] font-semibold text-[#171717]">My domains</h2>
            <p className="mt-1 text-[13.5px] leading-[20px] text-[#525252]">
              Manage sponsoring registrar records, transfer locks, DNSSEC, and auto-renew.
            </p>
          </div>
          <span className="mt-5 inline-flex items-center gap-1.5 text-[13px] font-medium text-[#0a6662]">
            Open portfolio
            <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
          </span>
        </Link>

        <Link
          href="/renewals"
          className="group flex flex-col justify-between rounded-[14px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-[border-color,box-shadow] duration-150 hover:border-[#0a7c78]/50 hover:shadow-[0_6px_20px_rgba(0,0,0,0.05)]"
        >
          <div>
            <div className="flex items-center justify-between">
              <div className="flex h-11 w-11 items-center justify-center rounded-[10px] bg-[#2563eb]/10 text-[#2563eb]">
                <RotateCw className="h-5 w-5" strokeWidth={1.75} />
              </div>
              <span className="font-[family-name:var(--font-mono)] text-[22px] font-semibold tabular-nums text-[#171717]">
                {domains.filter((d) => d.autoRenew).length}
              </span>
            </div>
            <h2 className="mt-4 text-[16px] font-semibold text-[#171717]">Renewals</h2>
            <p className="mt-1 text-[13.5px] leading-[20px] text-[#525252]">
              Inspect expiration dates, extend domain terms, and reconcile pending operations.
            </p>
          </div>
          <span className="mt-5 inline-flex items-center gap-1.5 text-[13px] font-medium text-[#0a6662]">
            Manage renewals
            <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
          </span>
        </Link>

        <Link
          href="/billing/orders"
          className="group flex flex-col justify-between rounded-[14px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-[border-color,box-shadow] duration-150 hover:border-[#0a7c78]/50 hover:shadow-[0_6px_20px_rgba(0,0,0,0.05)]"
        >
          <div>
            <div className="flex items-center justify-between">
              <div className="flex h-11 w-11 items-center justify-center rounded-[10px] bg-[#e8f5f0] text-[#0a7c78]">
                <Receipt className="h-5 w-5" strokeWidth={1.75} />
              </div>
              <span className="font-[family-name:var(--font-mono)] text-[22px] font-semibold tabular-nums text-[#171717]">
                {orders.length}
              </span>
            </div>
            <h2 className="mt-4 text-[16px] font-semibold text-[#171717]">Billing &amp; orders</h2>
            <p className="mt-1 text-[13.5px] leading-[20px] text-[#525252]">
              Track independent payment capture and registrar fulfillment states per order.
            </p>
          </div>
          <span className="mt-5 inline-flex items-center gap-1.5 text-[13px] font-medium text-[#0a6662]">
            View orders {unreadCount > 0 ? `· ${unreadCount} unread alerts` : ''}
            <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
          </span>
        </Link>
      </section>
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
