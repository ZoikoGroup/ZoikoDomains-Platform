'use client';

import { AdminLivePricesSection } from '@/features/admin/AdminLivePricesSection';

import { Select } from '@/components/ui/ListSelect';
import dynamic from 'next/dynamic';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  formatMoneyMinor,
  type AdminAuditLogDto,
  type AdminReportsDto,
  type AuthUser,
  type CouponDiscountType,
  type CouponDto,
  type OrderDto,
  type PricingRoundingMode,
  type SiteTickerDto,
  type TldPricingRuleDto,
} from '@zoiko/shared';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Pagination, usePagination } from '@/components/ui/Pagination';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { adminCanOpenTab } from '@/lib/admin-permissions';

const OwnDomainsPanel = dynamic(() => import('@/features/admin/OwnDomainsPanel').then((m) => m.OwnDomainsPanel), { ssr: false });

const AddonCommissionSection = dynamic(() => import('@/features/admin/AddonCommissionSection').then((m) => m.AddonCommissionSection), { ssr: false });
const IntroOffersPanel = dynamic(() => import('@/features/admin/IntroOffersPanel').then((m) => m.IntroOffersPanel), { ssr: false });
const ZalfiePaymentsPanel = dynamic(() => import('@/features/admin/ZalfiePaymentsPanel').then((m) => m.ZalfiePaymentsPanel), { ssr: false });
const ZalfieControlsPanel = dynamic(() => import('@/features/admin/ZalfieControlsPanel').then((m) => m.ZalfieControlsPanel), { ssr: false });
const ZalfieAbusePanel = dynamic(() => import('@/features/admin/ZalfieAbusePanel').then((m) => m.ZalfieAbusePanel), { ssr: false });
const MailPlansPanel = dynamic(() => import('@/features/admin/MailPlansPanel').then((m) => m.MailPlansPanel), { ssr: false });
const AbuseReportsPanel = dynamic(() => import('@/features/admin/AbuseReportsPanel').then((m) => m.AbuseReportsPanel), { ssr: false });
const MonitoringPanel = dynamic(() => import('@/features/admin/MonitoringPanel').then((m) => m.MonitoringPanel), { ssr: false });
const AdminRolesPanel = dynamic(() => import('@/features/admin/AdminRolesPanel').then((m) => m.AdminRolesPanel), { ssr: false });
const CustomerLookupPanel = dynamic(() => import('@/features/admin/CustomerLookupPanel').then((m) => m.CustomerLookupPanel), { ssr: false });
const SupportTicketsPanel = dynamic(() => import('@/features/admin/SupportTicketsPanel').then((m) => m.SupportTicketsPanel), { ssr: false });
const TransfersPanel = dynamic(() => import('@/features/admin/TransfersPanel').then((m) => m.TransfersPanel), { ssr: false });
const SitesPanel = dynamic(() => import('@/features/admin/SitesPanel').then((m) => m.SitesPanel), { ssr: false });
const FraudRiskPanel = dynamic(() => import('@/features/admin/FraudRiskPanel').then((m) => m.FraudRiskPanel), { ssr: false });
const JobsPanel = dynamic(() => import('@/features/admin/JobsPanel').then((m) => m.JobsPanel), { ssr: false });
const RegistrarPanel = dynamic(() => import('@/features/admin/RegistrarPanel').then((m) => m.RegistrarPanel), { ssr: false });
const IcannCompliancePanel = dynamic(() => import('@/features/admin/IcannCompliancePanel').then((m) => m.IcannCompliancePanel), { ssr: false });
import {
  createAdminCoupon,
  deleteAdminTicker,
  disableAdminCustomerTwoFactor,
  fetchAdminAuditLogs,
  fetchAdminCoupons,
  fetchAdminCustomers,
  fetchAdminDomains,
  fetchAdminOrders,
  fetchAdminTicker,
  fetchReconciliation,
  refundAdminOrder,
  downloadAdminEvidence,
  type ReconciliationReport,
  fetchAdminOverview,
  fetchAdminPricingRules,
  fetchAdminReports,
  reconcileAdminOperation,
  updateAdminCoupon,
  updateAdminPricingRule,
  updateAdminTicker,
  type AdminOverviewDto,
} from '@/lib/admin-api';
import type { ManagedDomainDto } from '@/lib/domain-api';
import { SkeletonTable } from '@/components/ui/Skeleton';

type AdminTab = 'sites' | 'pricing' | 'coupons' | 'intro' | 'mail-plans' | 'zalfie-payments' | 'zalfie-controls' | 'zalfie-abuse' | 'mail-domains' | 'tickets' | 'abuse' | 'ticker' | 'reports' | 'overview' | 'orders' | 'fraud' | 'jobs' | 'registrar' | 'icann' | 'reconciliation' | 'directory' | 'customer-lookup' | 'audit' | 'monitoring' | 'transfers' | 'admins';

function previewRetailMinor(
  wholesaleMinor: number,
  commissionBps: number,
  minMarginMinor: number,
  roundingMode: PricingRoundingMode,
): number {
  const markedUp = Math.round((wholesaleMinor * (10_000 + commissionBps)) / 10_000);
  const withFloor = Math.max(markedUp, wholesaleMinor + minMarginMinor);
  if (roundingMode === 'CEIL_99') {
    const dollars = Math.floor(withFloor / 100);
    const candidate = dollars * 100 + 99;
    return candidate >= withFloor ? candidate : (dollars + 1) * 100 + 99;
  }
  return withFloor;
}

function humanPaymentLabel(state: OrderDto['paymentState']): string {
  if (state === 'CAPTURED') return 'Paid';
  if (state === 'AUTHORIZED') return 'Authorized';
  if (state === 'VOIDED') return 'Released';
  if (state === 'REFUNDED') return 'Refunded';
  return state;
}

const RECON_LABELS: Record<string, string> = {
  CHARGED_NOT_DELIVERED: 'Charged, not delivered',
  DELIVERED_NOT_CHARGED: 'Delivered, not charged',
  AT_REGISTRAR_NOT_IN_APP: 'At Openprovider only',
  IN_APP_NOT_AT_REGISTRAR: 'Missing at Openprovider',
  EXPIRY_MISMATCH: 'Expiry mismatch',
};

function humanOrderType(type: OrderDto['orderType']): string {
  if (type === 'TRANSFER') return 'Transfer';
  if (type === 'RENEW') return 'Renewal';
  if (type === 'RESTORE') return 'Restore';
  if (type === 'ADDON') return 'Add-on';
  if (type === 'REGISTER') return 'Registration';
  return '—';
}

function humanFulfillmentLabel(state: OrderDto['fulfillmentState']): string {
  if (state === 'CONFIRMED') return 'Registered';
  if (state === 'PENDING') return 'In progress';
  if (state === 'FAILED') return 'Failed';
  return state;
}

function AdminConsoleContent() {
  const { user } = usePortal();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [loading, setLoading] = useState(true);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [overview, setOverview] = useState<AdminOverviewDto | null>(null);
  const [rules, setRules] = useState<TldPricingRuleDto[]>([]);
  const [orders, setOrders] = useState<OrderDto[]>([]);
  const [customers, setCustomers] = useState<AuthUser[]>([]);
  const [domains, setDomains] = useState<ManagedDomainDto[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLogDto[]>([]);
  const [coupons, setCoupons] = useState<CouponDto[]>([]);

  // New coupon form state (supports creating one or multiple coupons at once)
  type CouponDraftRow = {
    code: string;
    discountType: CouponDiscountType;
    value: string;
    maxDiscountUsd: string;
    minOrderUsd: string;
    maxRedemptions: string;
    expiresAt: string;
  };
  const emptyCouponDraft = (): CouponDraftRow => ({
    code: '',
    discountType: 'PERCENT',
    value: '20',
    maxDiscountUsd: '',
    minOrderUsd: '0',
    maxRedemptions: '',
    expiresAt: '',
  });
  const [couponDrafts, setCouponDrafts] = useState<CouponDraftRow[]>([emptyCouponDraft()]);
  const [creatingCoupon, setCreatingCoupon] = useState(false);
  const [togglingCouponId, setTogglingCouponId] = useState<string | null>(null);

  // Site ticker state
  const [savedTicker, setSavedTicker] = useState<SiteTickerDto | null>(null);
  const [tickerEnabled, setTickerEnabled] = useState(false);
  const [tickerMessages, setTickerMessages] = useState<string[]>(['']);
  const [tickerExpiresLocal, setTickerExpiresLocal] = useState('');
  const [savingTicker, setSavingTicker] = useState(false);
  const [deletingTicker, setDeletingTicker] = useState(false);

  // Admin reports state
  const [reportDays, setReportDays] = useState<7 | 30 | 90 | 365>(30);
  const [reports, setReports] = useState<AdminReportsDto | null>(null);
  const [reportsLoading, setReportsLoading] = useState(false);

  // Per-TLD edit drafts
  const [drafts, setDrafts] = useState<
    Record<
      string,
      {
        commissionPct: string;
        minMarginUsd: string;
        transferUsd: string;
        roundingMode: PricingRoundingMode;
        active: boolean;
      }
    >
  >({});
  const [savingTld, setSavingTld] = useState<string | null>(null);
  const [reconcilingOpId, setReconcilingOpId] = useState<string | null>(null);
  const [refundingId, setRefundingId] = useState<string | null>(null);
  const [recon, setRecon] = useState<ReconciliationReport | null>(null);
  const [reconLoading, setReconLoading] = useState(false);

  // New TLD form
  const [newTld, setNewTld] = useState('');
  const [newCommissionPct, setNewCommissionPct] = useState('30');
  const [newMinMarginUsd, setNewMinMarginUsd] = useState('0');
  const [newRounding, setNewRounding] = useState<PricingRoundingMode>('EXACT');

  // Directory filter
  const [searchQuery, setSearchQuery] = useState('');

  const syncDrafts = useCallback((loadedRules: TldPricingRuleDto[]) => {
    const next: typeof drafts = {};
    for (const r of loadedRules) {
      next[r.tld] = {
        commissionPct: (r.commissionBps / 100).toString(),
        minMarginUsd: (r.minMarginMinor / 100).toFixed(2),
        transferUsd: r.transferPriceMinor == null ? '' : (r.transferPriceMinor / 100).toFixed(2),
        roundingMode: r.roundingMode,
        active: r.active,
      };
    }
    setDrafts(next);
  }, []);

  const loadedTabsRef = useRef<Set<string>>(new Set());

  const loadForTab = useCallback(
    async (targetTab: AdminTab, force = false) => {
      if (!force && loadedTabsRef.current.has(targetTab)) return;
      const optional = <T,>(p: Promise<T>): Promise<T | null> =>
        p.catch((e) => {
          if (e instanceof Error && /role does not allow/i.test(e.message)) return null;
          throw e;
        });

      const applyTicker = (tkr: SiteTickerDto) => {
        setSavedTicker(tkr);
        setTickerEnabled(tkr.enabled);
        setTickerMessages(
          tkr.messages && tkr.messages.length > 0
            ? tkr.messages
            : tkr.message
              ? [tkr.message]
              : [''],
        );
        if (tkr.expiresAt) {
          const d = new Date(tkr.expiresAt);
          const pad = (n: number) => String(n).padStart(2, '0');
          setTickerExpiresLocal(
            `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`,
          );
        } else {
          setTickerExpiresLocal('');
        }
      };

      setLoading(true);
      setError(null);
      try {
        if (targetTab === 'overview') {
          const ov = await optional(fetchAdminOverview());
          if (ov) setOverview(ov);
        } else if (targetTab === 'pricing') {
          const pr = await optional(fetchAdminPricingRules());
          if (pr) {
            setRules(pr);
            syncDrafts(pr);
          }
        } else if (targetTab === 'orders' || targetTab === 'reconciliation') {
          const ord = await optional(fetchAdminOrders());
          if (ord) setOrders(ord);
        } else if (targetTab === 'directory') {
          const [cust, dom] = await Promise.all([
            optional(fetchAdminCustomers()),
            optional(fetchAdminDomains()),
          ]);
          if (cust) setCustomers(cust);
          if (dom) setDomains(dom);
        } else if (targetTab === 'audit') {
          const logs = await optional(fetchAdminAuditLogs());
          if (logs) setAuditLogs(logs);
        } else if (targetTab === 'coupons') {
          const cpns = await optional(fetchAdminCoupons());
          if (cpns) setCoupons(cpns);
        } else if (targetTab === 'ticker') {
          const tkr = await optional(fetchAdminTicker());
          if (tkr) applyTicker(tkr);
        } else if (targetTab === 'reports') {
          const rep = await optional(fetchAdminReports(reportDays));
          if (rep) setReports(rep);
        }
        loadedTabsRef.current.add(targetTab);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load admin console');
      } finally {
        setLoading(false);
      }
    },
    [reportDays, syncDrafts],
  );

  const loadAll = useCallback(async () => {
    loadedTabsRef.current.clear();
    setRefreshNonce((n) => n + 1);
    await loadForTab(tab, true);
  }, [loadForTab, tab]);

  useEffect(() => {
    if (user.role === 'admin') {
      void loadForTab(tab);
    } else {
      setLoading(false);
    }
  }, [user.role, tab, loadForTab]);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const sorted = [...customers].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
    if (!q) return sorted;
    return sorted.filter(
      (c) =>
        c.email.toLowerCase().includes(q) ||
        c.displayName.toLowerCase().includes(q) ||
        c.tenantId.toLowerCase().includes(q) ||
        (c.customerId ?? '').toLowerCase().includes(q) ||
        (c.phone ?? '').toLowerCase().includes(q) ||
        (c.companyName ?? '').toLowerCase().includes(q) ||
        (c.country ?? '').toLowerCase().includes(q) ||
        (c.city ?? '').toLowerCase().includes(q) ||
        domains.some(
          (d) =>
            d.tenantId === c.tenantId &&
            (d.nameALabel.toLowerCase().includes(q) || d.nameULabel.toLowerCase().includes(q)),
        ),
    );
  }, [customers, domains, searchQuery]);

  // Auto-refresh Customers & Domains every 10s while the directory tab is active so new signups appear automatically.
  useEffect(() => {
    if (user.role !== 'admin' || tab !== 'directory') return;
    let cancelled = false;
    const refreshDirectory = async () => {
      try {
        const [freshCustomers, freshDomains] = await Promise.all([
          fetchAdminCustomers(),
          fetchAdminDomains(),
        ]);
        if (!cancelled) {
          setCustomers(freshCustomers);
          setDomains(freshDomains);
        }
      } catch {
        // Silent background refresh
      }
    };
    const timer = window.setInterval(() => void refreshDirectory(), 10_000);
    const onFocus = () => void refreshDirectory();
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [user.role, tab]);

  const filteredDomains = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return domains;
    return domains.filter(
      (d) => d.nameALabel.toLowerCase().includes(q) || d.tenantId.toLowerCase().includes(q),
    );
  }, [domains, searchQuery]);

  // Client-side pagination for the long/growing admin tables.
  const rulesPage = usePagination(rules, 10);
  const ordersPage = usePagination(orders, 10);
  const auditPage = usePagination(auditLogs, 10);
  const customersPage = usePagination(filteredCustomers, 10);
  const couponsPage = usePagination(coupons, 10);
  const reconIssuesPage = usePagination(recon?.issues ?? [], 10);

  async function handleSaveRule(tld: string) {
    const d = drafts[tld];
    if (!d) return;
    const pct = Number(d.commissionPct);
    const minMargin = Number(d.minMarginUsd);
    if (!Number.isFinite(pct) || pct < 0 || pct > 500) {
      setError('Commission must be between 0% and 500%.');
      return;
    }
    if (!Number.isFinite(minMargin) || minMargin < 0) {
      setError('Minimum margin must be $0.00 or greater.');
      return;
    }
    const transferTrim = d.transferUsd.trim();
    const transferNum = transferTrim === '' ? null : Number(transferTrim);
    if (transferNum !== null && (!Number.isFinite(transferNum) || transferNum < 0)) {
      setError('Transfer price must be blank (auto) or $0.00 or greater.');
      return;
    }
    setSavingTld(tld);
    setError(null);
    setNotice(null);
    try {
      await updateAdminPricingRule(tld, {
        commissionBps: Math.round(pct * 100),
        minMarginMinor: Math.round(minMargin * 100),
        transferPriceMinor: transferNum === null ? null : Math.round(transferNum * 100),
        roundingMode: d.roundingMode,
        active: d.active,
      });
      setNotice(`Saved pricing rule for ${tld === '*' ? 'Default (*)' : tld}`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save rule');
    } finally {
      setSavingTld(null);
    }
  }

  async function handleAddRule(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = newTld.trim().toLowerCase();
    if (!cleaned || (cleaned !== '*' && !/^\.?[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(cleaned))) {
      setError('Enter a valid extension such as .com, .ai, or .co.uk');
      return;
    }
    const pct = Number(newCommissionPct);
    const minMargin = Number(newMinMarginUsd);
    if (!Number.isFinite(pct) || pct < 0 || pct > 500) {
      setError('Commission must be between 0% and 500%.');
      return;
    }
    if (!Number.isFinite(minMargin) || minMargin < 0) {
      setError('Minimum margin must be $0.00 or greater.');
      return;
    }
    const normalized = cleaned === '*' ? '*' : cleaned.startsWith('.') ? cleaned : `.${cleaned}`;
    setSavingTld(normalized);
    setError(null);
    setNotice(null);
    try {
      await updateAdminPricingRule(normalized, {
        commissionBps: Math.round(pct * 100),
        minMarginMinor: Math.round(minMargin * 100),
        roundingMode: newRounding,
        active: true,
      });
      setNewTld('');
      setNotice(`Added pricing rule for ${normalized}`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add rule');
    } finally {
      setSavingTld(null);
    }
  }

  async function handleReconcile(operationId: string) {
    setReconcilingOpId(operationId);
    setError(null);
    setNotice(null);
    try {
      const updated = await reconcileAdminOperation(operationId);
      setNotice(`Operation for ${updated.domainName} reconciled (${updated.state}).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reconcile operation');
    } finally {
      setReconcilingOpId(null);
    }
  }

  async function handleRefund(order: OrderDto) {
    const reason = window.prompt(
      `Refund ${formatMoneyMinor(order.totalMinor, order.currency)} for ${order.domainName}?\n\nThe domain stays registered (registrar fees are not returned). Enter a reason:`,
    );
    if (reason === null) return;
    if (reason.trim().length < 3) {
      setError('A refund reason of at least 3 characters is required.');
      return;
    }
    setRefundingId(order.orderId);
    setError(null);
    setNotice(null);
    try {
      try {
        await refundAdminOrder(order.orderId, reason.trim());
      } catch (err) {
        const message = err instanceof Error ? err.message : '';
        // The domain was delivered: only refund with an explicit, logged override.
        if (!/delivered/i.test(message)) throw err;
        if (!window.confirm(`${message}\n\nRefund anyway? This is recorded in the audit log as an override.`)) return;
        await refundAdminOrder(order.orderId, reason.trim(), true);
      }
      setNotice(`Refunded ${formatMoneyMinor(order.totalMinor, order.currency)} for ${order.domainName}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refund order');
    } finally {
      setRefundingId(null);
    }
  }

  async function runReconciliation() {
    setReconLoading(true);
    setError(null);
    try {
      setRecon(await fetchReconciliation());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run reconciliation');
    } finally {
      setReconLoading(false);
    }
  }

  // Deep link from emails or sidebar, e.g. /admin?tab=abuse
  useEffect(() => {
    const syncFromUrl = () => {
      const params = new URLSearchParams(window.location.search);
      const wanted = params.get('tab');
      if (wanted && tabs.some((t) => t.id === wanted)) setTab(wanted as AdminTab);
      const q = params.get('q');
      if (q !== null) setSearchQuery(q);
    };
    const onAdminTabEvent = (event: Event) => {
      const detail = (event as CustomEvent<string | { tab?: string; q?: string }>).detail;
      const tabId = typeof detail === 'string' ? detail : detail?.tab;
      if (tabId && tabs.some((t) => t.id === tabId)) setTab(tabId as AdminTab);
      if (typeof detail === 'object' && detail?.q !== undefined) {
        setSearchQuery(detail.q);
      }
    };
    syncFromUrl();
    window.addEventListener('popstate', syncFromUrl);
    window.addEventListener('zoiko-admin-tab', onAdminTabEvent);
    return () => {
      window.removeEventListener('popstate', syncFromUrl);
      window.removeEventListener('zoiko-admin-tab', onAdminTabEvent);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setNotice(null);
    setError(null);
    if (tab === 'reconciliation' && !recon && !reconLoading) void runReconciliation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const allTabs: Array<{ id: AdminTab; label: string }> = [
    { id: 'overview', label: 'Overview & Registrar' },
    { id: 'customer-lookup', label: 'Customer Lookup' },
    { id: 'pricing', label: 'Pricing & Commissions' },
    { id: 'coupons', label: 'Coupons' },
    { id: 'intro', label: 'Intro Offers' },
    { id: 'mail-plans', label: 'Email Plans' },
    { id: 'zalfie-payments', label: 'Zalfie Payments' },
    { id: 'zalfie-controls', label: 'Zalfie Controls' },
    { id: 'zalfie-abuse', label: 'Zalfie Abuse' },
    { id: 'mail-domains', label: 'Own Email Domains' },
    { id: 'tickets', label: 'Support Tickets' },
    { id: 'abuse', label: 'Abuse Reports' },
    { id: 'sites', label: 'Websites' },
    { id: 'ticker', label: 'Site Ticker' },
    { id: 'reports', label: 'Reports' },
    { id: 'orders', label: 'Orders & Payments' },
    { id: 'fraud', label: 'Fraud & Risk' },
    { id: 'jobs', label: 'Background Jobs' },
    { id: 'registrar', label: 'Registrar' },
    { id: 'icann', label: 'ICANN & Holds' },
    { id: 'transfers', label: 'Transfers' },
    { id: 'reconciliation', label: 'Reconciliation' },
    { id: 'directory', label: 'Customers & Domains' },
    { id: 'audit', label: 'Audit Log' },
    { id: 'monitoring', label: 'Monitoring & Alerts' },
    { id: 'admins', label: 'Administrators' },
  ];
  const tabs = allTabs.filter((t) => adminCanOpenTab(user, t.id));

  if (user.role !== 'admin') {
    return (
      <div className="mx-auto max-w-2xl rounded-[10px] border border-[#e5e5e5] bg-white p-8 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-[#b91c1c]" />
        <h1 className="mt-3 text-[20px] font-semibold text-[#171717]">Administrator access required</h1>
        <p className="mt-2 text-[14px] text-[#525252]">
          Your account does not have administrator permissions for this workspace.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[#ecfccb] px-2.5 py-1 text-[11.5px] font-semibold text-[#4d7c0f]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Admin Console · 2FA Verified
          </div>
          <h1 className="mt-2 text-[22px] font-semibold tracking-[-0.02em] text-[#171717]">
            {tabs.find((t) => t.id === tab)?.label ?? 'Admin Console'}
          </h1>
        </div>
        <Button variant="secondary" onClick={() => void loadAll()} loading={loading} loadingText="Refreshing">
          Refresh data
        </Button>
      </div>

      {error && (
        <div className="rounded-[8px] border border-[#fecaca] bg-[#fef2f2] px-4 py-3 text-[13.5px] text-[#b91c1c]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-[8px] border border-[#a7f3d0] bg-[#ecfdf5] px-4 py-3 text-[13.5px] text-[#047857]">
          {notice}
        </div>
      )}

      {tab === 'pricing' && (
        <div className="space-y-6">
          <AdminLivePricesSection rules={rules} />
          <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
            <h2 className="text-[16px] font-semibold text-[#171717]">Dynamic Per-TLD Commission Rules</h2>
            <p className="mt-1 text-[13px] text-[#525252]">
              Retail price is computed automatically from live Openprovider wholesale cost: wholesale × (1 + commission %). Applies to registrations, renewals and inbound transfers.
              If Openprovider raises a TLD from $10.00 to $11.00, a 30% rule updates retail from $13.00 to $14.30 automatically.
              <br />
              <strong>Transfer price (USD):</strong> leave blank for automatic. Set a fixed value for TLDs where the registry quotes no transfer fee (e.g. .pl returns $0) so transfers aren&apos;t blocked. It never sells below our cost.
            </p>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-[13.5px]">
                <thead>
                  <tr className="border-b border-[#e5e5e5] text-[12px] uppercase tracking-wide text-[#737373]">
                    <th className="py-2.5 pr-3">TLD</th>
                    <th className="py-2.5 pr-3">Commission %</th>
                    <th className="py-2.5 pr-3">Min Margin (USD)</th>
                    <th className="py-2.5 pr-3">Transfer price (USD)</th>
                    <th className="py-2.5 pr-3">Rounding</th>
                    <th className="py-2.5 pr-3">Live Preview ($10 / $11 wholesale)</th>
                    <th className="py-2.5 pr-3">Active</th>
                    <th className="py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f0f0f0]">
                  {rulesPage.pageItems.map((r) => {
                    const d = drafts[r.tld] ?? {
                      commissionPct: (r.commissionBps / 100).toString(),
                      minMarginUsd: (r.minMarginMinor / 100).toFixed(2),
                      transferUsd: r.transferPriceMinor == null ? '' : (r.transferPriceMinor / 100).toFixed(2),
                      roundingMode: r.roundingMode,
                      active: r.active,
                    };
                    const bps = Math.round((Number(d.commissionPct) || 0) * 100);
                    const minM = Math.round((Number(d.minMarginUsd) || 0) * 100);
                    const p10 = previewRetailMinor(1000, bps, minM, d.roundingMode);
                    const p11 = previewRetailMinor(1100, bps, minM, d.roundingMode);
                    return (
                      <tr key={r.tld}>
                        <td className="py-3 pr-3 font-semibold text-[#171717]">
                          {r.tld === '*' ? 'Default (*)' : r.tld}
                        </td>
                        <td className="py-3 pr-3">
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            max="500"
                            value={d.commissionPct}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [r.tld]: { ...d, commissionPct: e.target.value },
                              }))
                            }
                            className="h-9 w-24 rounded-[6px] border border-[#d4d4d4] px-2.5 text-[13.5px]"
                          />
                        </td>
                        <td className="py-3 pr-3">
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            value={d.minMarginUsd}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [r.tld]: { ...d, minMarginUsd: e.target.value },
                              }))
                            }
                            className="h-9 w-24 rounded-[6px] border border-[#d4d4d4] px-2.5 text-[13.5px]"
                          />
                        </td>
                        <td className="py-3 pr-3">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            placeholder="auto"
                            title="Fixed retail transfer price for this TLD. Leave blank for automatic (wholesale × margin, or renewal price when the registry quotes no transfer fee, e.g. .pl)."
                            value={d.transferUsd}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [r.tld]: { ...d, transferUsd: e.target.value },
                              }))
                            }
                            className="h-9 w-24 rounded-[6px] border border-[#d4d4d4] px-2.5 text-[13.5px]"
                          />
                        </td>
                        <td className="py-3 pr-3">
                          <Select
                            value={d.roundingMode}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [r.tld]: { ...d, roundingMode: e.target.value as PricingRoundingMode },
                              }))
                            }
                            className="h-9 rounded-[6px] border border-[#d4d4d4] bg-white px-2 text-[13px]"
                          >
                            <option value="EXACT">Exact %</option>
                            <option value="CEIL_99">Round to .99</option>
                          </Select>
                        </td>
                        <td className="py-3 pr-3 text-[#525252]">
                          {formatMoneyMinor(p10, 'USD')} / {formatMoneyMinor(p11, 'USD')}
                        </td>
                        <td className="py-3 pr-3">
                          <input
                            type="checkbox"
                            checked={d.active}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [r.tld]: { ...d, active: e.target.checked },
                              }))
                            }
                            className="h-4 w-4 accent-[#D8EC36]"
                          />
                        </td>
                        <td className="py-3 text-right">
                          <Button
                            variant="secondary"
                            loading={savingTld === r.tld}
                            loadingText="Saving"
                            onClick={() => void handleSaveRule(r.tld)}
                          >
                            Save
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination
              page={rulesPage.page}
              pageCount={rulesPage.pageCount}
              onPageChange={rulesPage.setPage}
              total={rulesPage.total}
              from={rulesPage.from}
              to={rulesPage.to}
              label="rules"
            />
          </div>

          <form onSubmit={handleAddRule} className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
            <h3 className="text-[15px] font-semibold text-[#171717]">Add or Override TLD Commission</h3>
            <div className="mt-4 grid gap-4 sm:grid-cols-4">
              <Input
                label="Extension (TLD)"
                placeholder=".com or .ai"
                value={newTld}
                onChange={(e) => setNewTld(e.target.value)}
              />
              <Input
                label="Commission %"
                type="number"
                step="0.5"
                min="0"
                max="500"
                value={newCommissionPct}
                onChange={(e) => setNewCommissionPct(e.target.value)}
              />
              <Input
                label="Min Margin (USD)"
                type="number"
                step="0.5"
                min="0"
                value={newMinMarginUsd}
                onChange={(e) => setNewMinMarginUsd(e.target.value)}
              />
              <div>
                <label className="mb-1 block text-[13px] font-medium text-[#171717]">Rounding</label>
                <Select
                  value={newRounding}
                  onChange={(e) => setNewRounding(e.target.value as PricingRoundingMode)}
                  className="h-10 w-full rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[14px]"
                >
                  <option value="EXACT">Exact %</option>
                  <option value="CEIL_99">Round to .99</option>
                </Select>
              </div>
            </div>
            <div className="mt-4">
              <Button type="submit" loading={savingTld !== null && savingTld === newTld.trim().toLowerCase()}>
                Save TLD rule
              </Button>
            </div>
          </form>

          <AddonCommissionSection onSaved={(message) => setNotice(message)} />
        </div>
      )}

      {tab === 'ticker' && (
        <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#eeeeee] pb-4">
            <div>
              <h2 className="text-[16px] font-semibold text-[#171717]">Site-Wide Announcement Ticker</h2>
              <p className="mt-0.5 text-[13px] text-[#737373]">
                Display a dismissible announcement bar across all pages with an optional expiry date and time.
              </p>
            </div>
            <label className="flex items-center gap-3 cursor-pointer select-none">
              <span className="text-[13px] font-medium text-[#525252]">
                {tickerEnabled ? 'Ticker On' : 'Ticker Off'}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={tickerEnabled}
                aria-label="Toggle site ticker"
                onClick={() => setTickerEnabled((v) => !v)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-150 cursor-pointer ${
                  tickerEnabled ? 'bg-[#D8EC36]' : 'bg-[#d4d4d8]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full shadow transition-transform duration-150 ${
                    tickerEnabled ? 'translate-x-[22px] bg-[#181a15]' : 'translate-x-[4px] bg-white'
                  }`}
                />
              </button>
            </label>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              setNotice(null);
              const cleaned = tickerMessages.map((m) => m.trim()).filter(Boolean);
              if (tickerEnabled && cleaned.length === 0) {
                setError('Enter at least one ticker message before enabling it');
                return;
              }
              const expiresAt = tickerExpiresLocal.trim()
                ? new Date(tickerExpiresLocal.trim()).toISOString()
                : null;
              setSavingTicker(true);
              try {
                await updateAdminTicker({
                  enabled: tickerEnabled,
                  message: cleaned[0] ?? '',
                  messages: cleaned,
                  expiresAt,
                });
                setNotice(
                  tickerEnabled
                    ? 'Site ticker saved and enabled.'
                    : 'Site ticker saved (disabled).',
                );
                window.dispatchEvent(new Event('zoiko-ticker-updated'));
                await loadAll();
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Unable to save ticker settings');
              } finally {
                setSavingTicker(false);
              }
            }}
            className="mt-5 space-y-4"
          >
            <div className="space-y-3">
              {tickerMessages.map((msg, idx) => (
                <div key={idx} className="flex items-end gap-2">
                  <div className="flex-1">
                    <Input
                      label={tickerMessages.length > 1 ? `Ticker Message #${idx + 1}` : 'Ticker Message'}
                      value={msg}
                      onChange={(e) =>
                        setTickerMessages((prev) =>
                          prev.map((item, i) => (i === idx ? e.target.value : item)),
                        )
                      }
                      placeholder="e.g. Scheduled maintenance tonight at 11:00 PM UTC — or use code SAVE20 for 20% off!"
                      maxLength={300}
                    />
                  </div>
                  {tickerMessages.length > 1 && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() =>
                        setTickerMessages((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="h-10 px-3 text-[12.5px] text-[#dc2626]"
                    >
                      Remove
                    </Button>
                  )}
                </div>
              ))}
              <div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setTickerMessages((prev) => [...prev, ''])}
                >
                  + Add another message
                </Button>
                {tickerMessages.filter((m) => m.trim()).length > 1 && (
                  <span className="ml-3 text-[12px] text-[#737373]">
                    Multiple messages will scroll across the top banner.
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <div className="w-full min-w-0 sm:min-w-[260px] sm:flex-1">
                <Input
                  label="Expire Date & Time (optional)"
                  type="datetime-local"
                  value={tickerExpiresLocal}
                  onChange={(e) => setTickerExpiresLocal(e.target.value)}
                />
              </div>
              {tickerExpiresLocal && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setTickerExpiresLocal('')}
                >
                  Clear expiry
                </Button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              {savedTicker && (savedTicker.messages.length > 0 || savedTicker.message.trim()) ? (
                <Button
                  type="button"
                  variant="secondary"
                  loading={deletingTicker}
                  loadingText="Deleting"
                  onClick={async () => {
                    setDeletingTicker(true);
                    setError(null);
                    setNotice(null);
                    try {
                      await deleteAdminTicker();
                      setTickerEnabled(false);
                      setTickerMessages(['']);
                      setTickerExpiresLocal('');
                      setNotice('Site ticker deleted.');
                      window.dispatchEvent(new Event('zoiko-ticker-updated'));
                      await loadAll();
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Unable to delete ticker');
                    } finally {
                      setDeletingTicker(false);
                    }
                  }}
                  className="text-[#dc2626]"
                >
                  Delete Ticker
                </Button>
              ) : (
                <span />
              )}
              <Button type="submit" loading={savingTicker} loadingText="Saving">
                {savedTicker && (savedTicker.messages.length > 0 || savedTicker.message.trim())
                  ? 'Update Ticker Settings'
                  : 'Save Ticker Settings'}
              </Button>
            </div>
          </form>

          {savedTicker && (savedTicker.messages.length > 0 || savedTicker.message.trim()) && (
            <div className="mt-6 border-t border-[#eeeeee] pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[14px] font-semibold text-[#171717]">Current Saved Ticker</h3>
                <span
                  className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                    savedTicker.enabled
                      ? 'bg-[#ecfccb] text-[#3f6212]'
                      : 'bg-[#f4f4f5] text-[#525252]'
                  }`}
                >
                  {savedTicker.enabled ? 'Active' : 'Disabled'}
                </span>
              </div>
              <p className="mt-1 text-[12px] text-[#737373]">
                Expires:{' '}
                {savedTicker.expiresAt
                  ? new Date(savedTicker.expiresAt).toLocaleString()
                  : 'Never'}
              </p>
              <div className="mt-3 divide-y divide-[#eeeeee] rounded-[8px] border border-[#e5e5e5]">
                {(savedTicker.messages.length > 0
                  ? savedTicker.messages
                  : [savedTicker.message]
                ).map((msg, idx) => (
                  <div
                    key={idx}
                    className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-[13px]"
                  >
                    <span className="min-w-0 flex-1 text-[#171717]">{msg}</span>
                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          setTickerMessages(
                            savedTicker.messages.length > 0
                              ? [...savedTicker.messages]
                              : [savedTicker.message],
                          );
                          setTickerEnabled(savedTicker.enabled);
                        }}
                        className="h-8 px-2.5 text-[12px]"
                      >
                        Edit
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={async () => {
                          const currentList =
                            savedTicker.messages.length > 0
                              ? savedTicker.messages
                              : [savedTicker.message];
                          const remaining = currentList.filter((_, i) => i !== idx);
                          setError(null);
                          setNotice(null);
                          try {
                            if (remaining.length === 0) {
                              await deleteAdminTicker();
                              setTickerEnabled(false);
                              setTickerMessages(['']);
                              setTickerExpiresLocal('');
                              setNotice('Site ticker deleted.');
                            } else {
                              await updateAdminTicker({
                                enabled: savedTicker.enabled,
                                message: remaining[0] ?? '',
                                messages: remaining,
                                expiresAt: savedTicker.expiresAt,
                              });
                              setNotice('Ticker message removed.');
                            }
                            window.dispatchEvent(new Event('zoiko-ticker-updated'));
                            await loadAll();
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Unable to delete ticker message');
                          }
                        }}
                        className="h-8 px-2.5 text-[12px] text-[#dc2626]"
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'reports' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#e5e5e5] bg-white p-5">
            <div>
              <h2 className="text-[16px] font-semibold text-[#171717]">Revenue, Renewal &amp; Top TLD Reports</h2>
              <p className="mt-0.5 text-[13px] text-[#737373]">
                Live financial and portfolio metrics computed from captured orders and active domains.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {([7, 30, 90, 365] as const).map((d) => (
                <Button
                  key={d}
                  type="button"
                  variant={reportDays === d ? 'primary' : 'secondary'}
                  disabled={reportsLoading}
                  onClick={async () => {
                    setReportDays(d);
                    setReportsLoading(true);
                    try {
                      setReports(await fetchAdminReports(d));
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Unable to load reports');
                    } finally {
                      setReportsLoading(false);
                    }
                  }}
                  className="h-8 px-3 text-[12px]"
                >
                  {d === 365 ? '12M' : `${d}D`}
                </Button>
              ))}
            </div>
          </div>

          {reports && (
            <>
              {/* Renewal Rate & Revenue Summary KPIs */}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-4">
                  <div className="text-[12px] text-[#737373]">Captured Revenue</div>
                  <div className="mt-1 font-[family-name:var(--font-mono)] text-[22px] font-semibold text-[#171717]">
                    {formatMoneyMinor(reports.summary.totalRevenueMinor, reports.currency)}
                  </div>
                  <div className="mt-1 text-[12px] text-[#525252]">
                    Margin: {formatMoneyMinor(reports.summary.totalMarginMinor, reports.currency)} ({reports.summary.capturedOrdersCount} orders)
                  </div>
                </div>
                <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-4">
                  <div className="text-[12px] text-[#737373]">Domain Retention Rate</div>
                  <div className="mt-1 font-[family-name:var(--font-mono)] text-[22px] font-semibold text-[#4d7c0f]">
                    {reports.renewalStats.retainedRatePct}%
                  </div>
                  <div className="mt-1 text-[12px] text-[#525252]">
                    {reports.renewalStats.activeDomains} active · {reports.renewalStats.expiredDomains} expired
                  </div>
                </div>
                <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-4">
                  <div className="text-[12px] text-[#737373]">Auto-Renew Adoption</div>
                  <div className="mt-1 font-[family-name:var(--font-mono)] text-[22px] font-semibold text-[#171717]">
                    {reports.renewalStats.autoRenewRatePct}%
                  </div>
                  <div className="mt-1 text-[12px] text-[#525252]">
                    {reports.renewalStats.autoRenewEnabledCount} of {reports.renewalStats.activeDomains} active domains
                  </div>
                </div>
                <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-4">
                  <div className="text-[12px] text-[#737373]">Renewal Revenue</div>
                  <div className="mt-1 font-[family-name:var(--font-mono)] text-[22px] font-semibold text-[#171717]">
                    {formatMoneyMinor(reports.renewalStats.renewalRevenueMinor, reports.currency)}
                  </div>
                  <div className="mt-1 text-[12px] text-[#525252]">
                    {reports.renewalStats.renewalOrdersCount} completed renewal(s)
                  </div>
                </div>
              </div>

              {/* Revenue Over Time */}
              <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-6">
                <h3 className="text-[15.5px] font-semibold text-[#171717]">
                  Revenue Over Time (Last {reports.days} Days)
                </h3>
                {reports.revenueOverTime.length === 0 ? (
                  <p className="mt-3 text-[13px] text-[#737373]">
                    No captured orders recorded in the last {reports.days} days.
                  </p>
                ) : (
                  (() => {
                    const maxRev = Math.max(...reports.revenueOverTime.map((p) => p.revenueMinor), 1);
                    return (
                      <div className="mt-4 space-y-4">
                        <div className="flex h-36 items-end gap-1.5 overflow-x-auto border-b border-[#eeeeee] pb-2">
                          {reports.revenueOverTime.map((pt) => {
                            const heightPct = Math.max(8, Math.round((pt.revenueMinor / maxRev) * 100));
                            return (
                              <div
                                key={pt.date}
                                className="flex min-w-[28px] flex-1 flex-col items-center justify-end gap-1"
                                title={`${pt.date}: ${formatMoneyMinor(pt.revenueMinor, reports.currency)} (${pt.ordersCount} orders)`}
                              >
                                <div
                                  className="w-full max-w-[36px] rounded-t bg-[#D8EC36] transition-all"
                                  style={{ height: `${heightPct}%` }}
                                />
                                <span className="text-[10px] text-[#737373]">{pt.date.slice(5)}</span>
                              </div>
                            );
                          })}
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-[13px]">
                            <thead className="border-b border-[#e5e5e5] text-[11px] uppercase tracking-[0.06em] text-[#737373]">
                              <tr>
                                <th className="py-2 pr-3">Date</th>
                                <th className="py-2 pr-3">Orders</th>
                                <th className="py-2 pr-3">Revenue</th>
                                <th className="py-2">Margin</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#f0f0f0]">
                              {[...reports.revenueOverTime].reverse().map((pt) => (
                                <tr key={pt.date}>
                                  <td className="py-2 pr-3 font-mono text-[#171717]">{pt.date}</td>
                                  <td className="py-2 pr-3 tabular-nums">{pt.ordersCount}</td>
                                  <td className="py-2 pr-3 font-mono font-semibold text-[#171717]">
                                    {formatMoneyMinor(pt.revenueMinor, reports.currency)}
                                  </td>
                                  <td className="py-2 font-mono text-[#4d7c0f]">
                                    {formatMoneyMinor(pt.marginMinor, reports.currency)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })()
                )}
              </div>

              {/* Top TLDs */}
              <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-6">
                <h3 className="text-[15.5px] font-semibold text-[#171717]">Top TLDs</h3>
                {reports.topTlds.length === 0 ? (
                  <p className="mt-3 text-[13px] text-[#737373]">No TLD activity recorded yet.</p>
                ) : (
                  (() => {
                    const maxTldRev = Math.max(...reports.topTlds.map((t) => t.revenueMinor), 1);
                    return (
                      <div className="mt-4 overflow-x-auto">
                        <table className="w-full text-left text-[13.5px]">
                          <thead className="border-b border-[#e5e5e5] text-[11.5px] uppercase tracking-[0.06em] text-[#737373]">
                            <tr>
                              <th className="py-2.5 pr-3">TLD</th>
                              <th className="py-2.5 pr-3">Active Domains</th>
                              <th className="py-2.5 pr-3">Captured Orders</th>
                              <th className="py-2.5 pr-3">Revenue</th>
                              <th className="py-2.5 pr-3">Margin</th>
                              <th className="py-2.5">Share</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#f0f0f0]">
                            {reports.topTlds.map((row) => {
                              const sharePct = Math.round((row.revenueMinor / maxTldRev) * 100);
                              return (
                                <tr key={row.tld}>
                                  <td className="py-3 pr-3 font-mono font-semibold text-[#171717]">{row.tld}</td>
                                  <td className="py-3 pr-3 tabular-nums">{row.domainCount}</td>
                                  <td className="py-3 pr-3 tabular-nums">{row.ordersCount}</td>
                                  <td className="py-3 pr-3 font-mono font-semibold text-[#171717]">
                                    {formatMoneyMinor(row.revenueMinor, reports.currency)}
                                  </td>
                                  <td className="py-3 pr-3 font-mono text-[#4d7c0f]">
                                    {formatMoneyMinor(row.marginMinor, reports.currency)}
                                  </td>
                                  <td className="py-3 w-40">
                                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#f4f4f5]">
                                      <div
                                        className="h-full rounded-full bg-[#D8EC36]"
                                        style={{ width: `${Math.max(4, sharePct)}%` }}
                                      />
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    );
                  })()
                )}
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'overview' && !overview && loading && (
        <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-6 text-[13px] text-[#737373]">
          <SkeletonTable rows={6} cols={4} />
        </div>
      )}

      {tab === 'overview' && overview && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
            <p className="text-[12.5px] font-medium text-[#737373]">Openprovider Reseller</p>
            <p className="mt-1 text-[18px] font-semibold text-[#171717]">
              {overview.resellerStats.connected ? 'Connected' : 'Unavailable'}
            </p>
            <p className="mt-1 text-[13px] text-[#525252]">
              {overview.resellerStats.activeDomains} active / {overview.resellerStats.totalDomains} total domains ·{' '}
              {overview.resellerStats.totalCustomers} reseller contacts
            </p>
          </div>
          <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
            <p className="text-[12.5px] font-medium text-[#737373]">Collected Retail Revenue</p>
            <p className="mt-1 text-[22px] font-semibold text-[#171717]">
              {formatMoneyMinor(overview.summary.capturedRevenueMinor, 'USD')}
            </p>
            <p className="mt-1 text-[13px] text-[#525252]">
              Wholesale cost: {formatMoneyMinor(overview.summary.totalWholesaleMinor, 'USD')}
            </p>
          </div>
          <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
            <p className="text-[12.5px] font-medium text-[#737373]">Net Commission Margin</p>
            <p className="mt-1 text-[22px] font-semibold text-[#4d7c0f]">
              {formatMoneyMinor(overview.summary.totalMarginMinor, 'USD')}
            </p>
            <p className="mt-1 text-[13px] text-[#525252]">
              {overview.summary.totalOrders} orders · {overview.summary.totalDomains} domains · {overview.summary.totalCustomers} customers
            </p>
          </div>
        </div>
      )}


      {tab === 'overview' && overview?.payments && (
        <div className="mt-4 rounded-[10px] border border-[#e5e5e5] bg-white p-5">
          <h2 className="text-[16px] font-semibold text-[#171717]">Payments &amp; Stripe Webhook</h2>
          <div className="mt-3 grid gap-3 text-[13px] sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <p className="text-[12px] text-[#737373]">Stripe gateway</p>
              <p className={`font-semibold ${overview.payments.stripeConfigured ? 'text-[#4d7c0f]' : 'text-[#dc2626]'}`}>
                {overview.payments.stripeConfigured ? 'Configured' : 'Not configured'}
              </p>
            </div>
            <div>
              <p className="text-[12px] text-[#737373]">Webhook signing secret</p>
              <p className={`font-semibold ${overview.payments.webhookConfigured ? 'text-[#4d7c0f]' : 'text-[#b45309]'}`}>
                {overview.payments.webhookConfigured ? 'Configured' : 'Missing'}
              </p>
            </div>
            <div>
              <p className="text-[12px] text-[#737373]">Awaiting settlement (&gt;24h)</p>
              <p className="font-semibold text-[#171717]">{overview.payments.awaitingSettlement}</p>
            </div>
            <div>
              <p className="text-[12px] text-[#737373]">Pending transfers</p>
              <p className="font-semibold text-[#171717]">{overview.payments.pendingTransfers}</p>
            </div>
            <div>
              <p className="text-[12px] text-[#737373]">Refunded orders</p>
              <p className="font-semibold text-[#171717]">{overview.payments.refundedOrders}</p>
            </div>
          </div>
          {!overview.payments.webhookConfigured && (
            <div className="mt-4 rounded-[8px] border border-[#f59e0b]/30 bg-[#fffbeb] p-4 text-[12.5px] leading-[19px] text-[#525252] dark:border-[#f59e0b]/40 dark:bg-[#272213] dark:text-[#fde68a]">
              <p className="font-medium text-[#171717] dark:text-[#fef3c7]">Set up the Stripe webhook so refunds and disputes made in Stripe sync here:</p>
              <ol className="mt-1.5 list-decimal space-y-1 pl-5">
                <li>Stripe Dashboard → Developers → Webhooks → Add endpoint.</li>
                <li>
                  Endpoint URL: <code className="font-mono">https://&lt;your-api-host&gt;{overview.payments.webhookUrl}</code>
                </li>
                <li>Events: <code className="font-mono">{overview.payments.webhookEvents.join(', ')}</code></li>
                <li>Copy the signing secret (whsec_…) into <code className="font-mono">STRIPE_WEBHOOK_SECRET</code> in the backend environment and restart.</li>
                <li>
                  Local development: <code className="font-mono">stripe listen --forward-to localhost:3000{overview.payments.webhookUrl}</code>
                </li>
              </ol>
            </div>
          )}
        </div>
      )}

      {tab === 'overview' && (
        <div className="mt-6">
          <RegistrarPanel onError={setError} onNotice={setNotice} refreshTrigger={refreshNonce} />
        </div>
      )}

      {tab === 'orders' && (
        <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
          <h2 className="text-[16px] font-semibold text-[#171717]">All Orders & Stripe Payments</h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-[13.5px]">
              <thead>
                <tr className="border-b border-[#e5e5e5] text-[12px] uppercase tracking-wide text-[#737373]">
                  <th className="py-2.5 pr-3">Domain</th>
                  <th className="py-2.5 pr-3">Type</th>
                  <th className="py-2.5 pr-3">Retail</th>
                  <th className="py-2.5 pr-3">Wholesale</th>
                  <th className="py-2.5 pr-3">Margin</th>
                  <th className="py-2.5 pr-3">Payment</th>
                  <th className="py-2.5 pr-3">Fulfillment</th>
                  <th className="py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f0f0]">
                {ordersPage.pageItems.map((o) => {
                  const wholesale = o.wholesaleTotalMinor ?? o.totalMinor;
                  const margin = o.totalMinor - wholesale;
                  return (
                    <tr key={o.orderId}>
                      <td className="py-3 pr-3 font-medium text-[#171717]">
                        {o.domainName} ({o.years}y)
                      </td>
                      <td className="py-3 pr-3 text-[#525252]">{humanOrderType(o.orderType)}</td>
                      <td className="py-3 pr-3">{formatMoneyMinor(o.totalMinor, o.currency)}</td>
                      <td className="py-3 pr-3 text-[#525252]">{formatMoneyMinor(wholesale, o.currency)}</td>
                      <td className="py-3 pr-3 font-medium text-[#4d7c0f]">{formatMoneyMinor(margin, o.currency)}</td>
                      <td className="py-3 pr-3">
                        {humanPaymentLabel(o.paymentState)}
                      </td>
                      <td className="py-3 pr-3">{humanFulfillmentLabel(o.fulfillmentState)}</td>
                      <td className="py-3 text-right">
                        {o.operationId && o.fulfillmentState === 'PENDING' ? (
                          <Button
                            variant="secondary"
                            loading={reconcilingOpId === o.operationId}
                            loadingText="Checking"
                            onClick={() => void handleReconcile(o.operationId!)}
                          >
                            Reconcile
                          </Button>
                        ) : o.paymentState === 'CAPTURED' && o.stripePaymentIntentId ? (
                          <Button
                            variant="secondary"
                            loading={refundingId === o.orderId}
                            loadingText="Refunding"
                            onClick={() => void handleRefund(o)}
                          >
                            Refund
                          </Button>
                        ) : (
                          <span className="text-[12px] text-[#737373]">—</span>
                        )}
                        {o.stripePaymentIntentId && (
                          <button
                            type="button"
                            title="Dispute evidence: consent, registrar and Stripe status, audit trail"
                            onClick={() =>
                              void downloadAdminEvidence(o.orderId, o.domainName).catch((err) =>
                                setError(err instanceof Error ? err.message : 'Unable to build evidence'),
                              )
                            }
                            className="ml-2 text-[12px] font-medium text-[#2563eb] hover:underline"
                          >
                            Evidence
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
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
        </div>
      )}

      {tab === 'fraud' && <FraudRiskPanel onError={setError} onNotice={setNotice} refreshTrigger={refreshNonce} />}
      {tab === 'jobs' && <JobsPanel onError={setError} onNotice={setNotice} refreshTrigger={refreshNonce} />}
      {tab === 'registrar' && <RegistrarPanel onError={setError} onNotice={setNotice} refreshTrigger={refreshNonce} />}
      {tab === 'icann' && <IcannCompliancePanel onError={setError} onNotice={setNotice} refreshTrigger={refreshNonce} />}

      {tab === 'reconciliation' && (
        <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold text-[#171717]">Openprovider &amp; Stripe Reconciliation</h2>
              <p className="mt-0.5 text-[12.5px] text-[#737373]">
                Finds money or domains that slipped between systems: charges without a domain, domains without a charge,
                and domains billed by Openprovider that no customer owns.
                {recon && ` Last checked ${new Date(recon.checkedAt).toLocaleString()}.`}
              </p>
            </div>
            <Button variant="secondary" loading={reconLoading} loadingText="Checking" onClick={() => void runReconciliation()}>
              Run check
            </Button>
          </div>
          {recon && !recon.registrarChecked && (
            <p className="mt-3 rounded-[8px] bg-[#fffbeb] px-3 py-2 text-[12.5px] text-[#92400e]">
              Openprovider could not be checked{recon.registrarError ? `: ${recon.registrarError}` : ''}. Only payment checks ran.
            </p>
          )}
          {recon && recon.issues.length === 0 && (
            <p className="mt-4 flex items-center gap-2 text-[13.5px] font-medium text-[#4d7c0f]">
              <ShieldCheck className="h-4 w-4" /> Everything matches.
            </p>
          )}
          {recon && recon.issues.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-[13.5px]">
                <thead>
                  <tr className="border-b border-[#e5e5e5] text-[12px] uppercase tracking-wide text-[#737373]">
                    <th className="py-2.5 pr-3">Issue</th>
                    <th className="py-2.5 pr-3">Domain</th>
                    <th className="py-2.5">What it means</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f0f0f0]">
                  {reconIssuesPage.pageItems.map((i, idx) => (
                    <tr key={`${i.kind}-${i.subject}-${idx}`}>
                      <td className="py-3 pr-3">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${
                            i.severity === 'high' ? 'bg-[#fef3f2] text-[#dc2626]' : 'bg-[#fef3e2] text-[#9a5b13]'
                          }`}
                        >
                          {RECON_LABELS[i.kind] ?? i.kind}
                        </span>
                      </td>
                      <td className="py-3 pr-3 font-mono text-[#171717]">{i.subject}</td>
                      <td className="py-3 text-[#525252]">{i.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination
                page={reconIssuesPage.page}
                pageCount={reconIssuesPage.pageCount}
                onPageChange={reconIssuesPage.setPage}
                total={reconIssuesPage.total}
                from={reconIssuesPage.from}
                to={reconIssuesPage.to}
                label="issues"
              />
            </div>
          )}
        </div>
      )}

      {tab === 'customer-lookup' && <CustomerLookupPanel adminRole={user.adminRole} />}
      {tab === 'admins' && <AdminRolesPanel currentUserId={user.userId} onNotice={setNotice} onError={setError} />}

      {tab === 'directory' && (
        <div className="space-y-4">
          <div className="max-w-md">
            <Input
              label="Search customers or domains"
              placeholder="Filter by name, email, customer ID, phone, company, or domain..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[15px] font-semibold text-[#171717]">
                Customers ({filteredCustomers.length})
              </h2>
              <span className="text-[11.5px] text-[#737373]">Newest first · auto-updates</span>
            </div>
            <ul className="mt-3 divide-y divide-[#f0f0f0] text-[13.5px]">
              {customersPage.pageItems.map((c) => {
                const isNew =
                  c.createdAt && Date.now() - new Date(c.createdAt).getTime() < 24 * 60 * 60 * 1000;
                const location = [c.city, c.stateRegion, c.country].filter(Boolean).join(', ');
                const owned = domains.filter((d) => d.tenantId === c.tenantId);
                return (
                  <li key={c.userId} className="flex flex-col gap-2 py-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="font-semibold text-[#171717]">{c.displayName}</p>
                          {isNew && (
                            <span className="rounded-full bg-[#ecfccb] px-2 py-0.5 text-[10.5px] font-semibold text-[#3f6212]">
                              New
                            </span>
                          )}
                          {c.customerId && (
                            <span className="rounded bg-[#f4f4f5] px-1.5 py-0.5 font-mono text-[11px] text-[#525252]">
                              #{c.customerId}
                            </span>
                          )}
                          {c.suspendedAt && (
                            <span className="rounded-full bg-[#fef2f2] px-2 py-0.5 text-[10.5px] font-semibold text-[#b91c1c]">
                              Suspended
                            </span>
                          )}
                        </div>
                        <p className="text-[12.5px] text-[#525252]">
                          {c.email}{' '}
                          <span className={c.emailVerified ? 'text-[#166534]' : 'text-[#92400e]'}>
                            ({c.emailVerified ? 'Verified' : 'Unverified'})
                          </span>
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-[#f4f4f5] px-2.5 py-0.5 text-[11.5px] font-medium text-[#525252]">
                          {c.role === 'admin' ? 'Admin' : 'Customer'} · {c.twoFactorEnabled ? '2FA' : 'No 2FA'}
                        </span>
                        {c.role !== 'admin' && c.twoFactorEnabled && (
                          <button
                            type="button"
                            onClick={async () => {
                              setError(null);
                              setNotice(null);
                              try {
                                const updated = await disableAdminCustomerTwoFactor(c.userId);
                                setCustomers((prev) =>
                                  prev.map((item) => (item.userId === updated.userId ? updated : item)),
                                );
                                setNotice(`Turned off 2FA for ${updated.email}.`);
                              } catch (err) {
                                setError(err instanceof Error ? err.message : 'Unable to turn off 2FA');
                              }
                            }}
                            className="rounded-[6px] border border-[#fecaca] bg-[#fef2f2] px-2 py-1 text-[11.5px] font-medium text-[#b91c1c] transition-colors hover:bg-[#fee2e2] cursor-pointer"
                          >
                            Turn off 2FA
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-[#737373]">
                      <span>
                        {c.accountType === 'business'
                          ? `Business${c.companyName ? ` · ${c.companyName}` : ''}`
                          : 'Personal'}
                      </span>
                      {c.phone && <span>Phone: {c.phone}</span>}
                      {location && <span>Location: {location}</span>}
                      {c.defaultCurrency && <span>Currency: {c.defaultCurrency}</span>}
                      {c.createdAt && (
                        <span>Joined: {new Date(c.createdAt).toLocaleString()}</span>
                      )}
                    </div>
                    {owned.length > 0 && (
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span className="text-[11.5px] font-medium text-[#737373]">
                          Domains ({owned.length}):
                        </span>
                        {owned.map((d) => (
                          <span
                            key={d.domainId}
                            className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-[12px] text-[#171717]"
                          >
                            <span className="font-medium">{d.nameALabel}</span>
                            <span className="rounded-full bg-[#ecfdf5] px-1.5 py-0.2 text-[10.5px] font-medium text-[#047857]">
                              {d.lifecycleState}
                            </span>
                            <span className="text-[11px] text-[#737373]">
                              exp {d.expiresAt ? new Date(d.expiresAt).toLocaleDateString() : '—'}
                            </span>
                          </span>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            <Pagination
              page={customersPage.page}
              pageCount={customersPage.pageCount}
              onPageChange={customersPage.setPage}
              total={customersPage.total}
              from={customersPage.from}
              to={customersPage.to}
              label="customers"
            />
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
          <h2 className="text-[16px] font-semibold text-[#171717]">Immutable Admin Audit Log</h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[780px] table-fixed text-left text-[13.5px]">
              <thead>
                <tr className="border-b border-[#e5e5e5] text-[12px] uppercase tracking-wide text-[#737373]">
                  <th className="w-[115px] py-2.5 pr-4">When</th>
                  <th className="w-[185px] py-2.5 pr-4">Admin</th>
                  <th className="w-[225px] py-2.5 pr-4">Action</th>
                  <th className="w-[180px] py-2.5 pr-4">Target</th>
                  <th className="py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f0f0]">
                {auditPage.pageItems.map((log) => (
                  <tr key={log.auditId}>
                    <td className="py-3 pr-4 align-top text-[#525252]">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3 pr-4 align-top font-medium text-[#171717] break-all">{log.actorEmail}</td>
                    <td className="py-3 pr-4 align-top break-all">{log.action}</td>
                    <td className="py-3 pr-4 align-top font-medium break-all">{log.target}</td>
                    <td className="py-3 align-top font-mono text-[12px] text-[#525252] break-all">
                      {JSON.stringify(log.detail)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            page={auditPage.page}
            pageCount={auditPage.pageCount}
            onPageChange={auditPage.setPage}
            total={auditPage.total}
            from={auditPage.from}
            to={auditPage.to}
            label="entries"
          />
        </div>
      )}

      {tab === 'intro' && <IntroOffersPanel onNotice={setNotice} onError={setError} />}
      {tab === 'mail-plans' && <MailPlansPanel onNotice={setNotice} onError={setError} />}
      {tab === 'zalfie-payments' && <ZalfiePaymentsPanel onNotice={setNotice} onError={setError} />}
      {tab === 'zalfie-controls' && <ZalfieControlsPanel onNotice={setNotice} onError={setError} />}
      {tab === 'zalfie-abuse' && <ZalfieAbusePanel onNotice={setNotice} onError={setError} />}
      {tab === 'mail-domains' && <OwnDomainsPanel onNotice={setNotice} onError={setError} />}
      {tab === 'tickets' && <SupportTicketsPanel onNotice={setNotice} onError={setError} refreshTrigger={refreshNonce} />}
      {tab === 'sites' && <SitesPanel onError={setError} onNotice={setNotice} refreshTrigger={refreshNonce} />}
      {tab === 'abuse' && <AbuseReportsPanel onNotice={setNotice} onError={setError} refreshTrigger={refreshNonce} />}
      {tab === 'transfers' && <TransfersPanel onNotice={setNotice} onError={setError} refreshTrigger={refreshNonce} />}
      {tab === 'monitoring' && <MonitoringPanel onNotice={setNotice} onError={setError} refreshTrigger={refreshNonce} />}

      {tab === 'coupons' && (
        <div className="space-y-6">
          <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-6">
            <h2 className="text-[16px] font-semibold text-[#171717]">Create Coupon Code</h2>
            <p className="mt-0.5 text-[13px] text-[#737373]">
              Create one or multiple percentage or fixed-amount promo codes (you can also enter comma-separated codes or add extra rows).
            </p>
            <p className="mt-2 rounded-[8px] bg-[#f7fee7] px-3 py-2 text-[12.5px] text-[#3f6212]">
              Price floor protection is on: a coupon is automatically reduced so no domain sells below cost + $1.70/yr
              reserve + card fee. Customers see &quot;discount reduced&quot; at checkout when this happens.
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                setNotice(null);
                const payloads: Array<Parameters<typeof createAdminCoupon>[0]> = [];

                for (let idx = 0; idx < couponDrafts.length; idx++) {
                  const row = couponDrafts[idx]!;
                  const codes = row.code
                    .split(',')
                    .map((c) => c.trim().toUpperCase())
                    .filter(Boolean);
                  if (codes.length === 0) {
                    setError(`Row ${idx + 1}: enter at least one coupon code`);
                    return;
                  }
                  const parsedVal = Number(row.value);
                  if (!Number.isFinite(parsedVal) || parsedVal <= 0) {
                    setError(`Row ${idx + 1}: enter a valid discount value`);
                    return;
                  }
                  const discountValue =
                    row.discountType === 'PERCENT' ? Math.round(parsedVal) : Math.round(parsedVal * 100);
                  const minOrderMinor = Math.max(0, Math.round((Number(row.minOrderUsd) || 0) * 100));
                  const maxDiscountMinor =
                    row.discountType === 'PERCENT' && row.maxDiscountUsd.trim()
                      ? Math.max(1, Math.round(Number(row.maxDiscountUsd) * 100))
                      : null;
                  const maxRedemptions = row.maxRedemptions.trim()
                    ? Math.max(1, Math.round(Number(row.maxRedemptions)))
                    : null;
                  const expiresAt = row.expiresAt.trim()
                    ? new Date(`${row.expiresAt.trim()}T23:59:59.000Z`).toISOString()
                    : null;

                  for (const code of codes) {
                    payloads.push({
                      code,
                      discountType: row.discountType,
                      discountValue,
                      currency: row.discountType === 'FIXED' ? 'USD' : undefined,
                      minOrderMinor,
                      maxDiscountMinor,
                      maxRedemptions,
                      expiresAt,
                      active: true,
                    });
                  }
                }

                setCreatingCoupon(true);
                try {
                  for (const payload of payloads) {
                    await createAdminCoupon(payload);
                  }
                  setCouponDrafts([emptyCouponDraft()]);
                  setNotice(
                    payloads.length === 1
                      ? `Coupon ${payloads[0]!.code} created.`
                      : `${payloads.length} coupons created (${payloads.map((p) => p.code).join(', ')}).`,
                  );
                  await loadAll();
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Unable to create coupon');
                } finally {
                  setCreatingCoupon(false);
                }
              }}
              className="mt-4 space-y-5"
            >
              {couponDrafts.map((draft, idx) => {
                const updateDraft = (patch: Partial<CouponDraftRow>) => {
                  setCouponDrafts((prev) =>
                    prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)),
                  );
                };
                return (
                  <div
                    key={idx}
                    className="rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] p-4"
                  >
                    <div className="mb-3 flex items-center justify-between">
                      <span className="text-[12.5px] font-semibold text-[#525252]">
                        Coupon #{idx + 1}
                      </span>
                      {couponDrafts.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setCouponDrafts((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-[12px] font-medium text-[#dc2626] hover:underline"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      <Input
                        label="Coupon Code(s)"
                        value={draft.code}
                        onChange={(e) => updateDraft({ code: e.target.value.toUpperCase() })}
                        placeholder="SAVE20 or SAVE20, VIP20"
                        maxLength={120}
                      />
                      <div>
                        <label className="mb-1.5 block text-[13px] font-medium text-[#171717]">
                          Discount Type
                        </label>
                        <Select
                          value={draft.discountType}
                          onChange={(e) =>
                            updateDraft({ discountType: e.target.value as CouponDiscountType })
                          }
                          className="h-10 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-[13.5px] text-[#171717]"
                        >
                          <option value="PERCENT">Percentage (%)</option>
                          <option value="FIXED">Fixed Amount ($ USD)</option>
                        </Select>
                      </div>
                      <Input
                        label={
                          draft.discountType === 'PERCENT'
                            ? 'Discount (%)'
                            : 'Discount Amount ($ USD)'
                        }
                        type="number"
                        min={draft.discountType === 'PERCENT' ? '1' : '0.50'}
                        max={draft.discountType === 'PERCENT' ? '100' : undefined}
                        step={draft.discountType === 'PERCENT' ? '1' : '0.01'}
                        value={draft.value}
                        onChange={(e) => updateDraft({ value: e.target.value })}
                      />
                      {draft.discountType === 'PERCENT' && (
                        <Input
                          label="Up to Max Discount ($ USD, optional)"
                          type="number"
                          min="1"
                          step="0.01"
                          placeholder="e.g. 100 (No cap)"
                          value={draft.maxDiscountUsd}
                          onChange={(e) => updateDraft({ maxDiscountUsd: e.target.value })}
                        />
                      )}
                      <Input
                        label="Min Order ($ USD)"
                        type="number"
                        min="0"
                        step="0.01"
                        value={draft.minOrderUsd}
                        onChange={(e) => updateDraft({ minOrderUsd: e.target.value })}
                      />
                      <Input
                        label="Max Redemptions (optional)"
                        type="number"
                        min="1"
                        step="1"
                        placeholder="Unlimited"
                        value={draft.maxRedemptions}
                        onChange={(e) => updateDraft({ maxRedemptions: e.target.value })}
                      />
                      <Input
                        label="Expires On (optional)"
                        type="date"
                        value={draft.expiresAt}
                        onChange={(e) => updateDraft({ expiresAt: e.target.value })}
                      />
                    </div>
                  </div>
                );
              })}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setCouponDrafts((prev) => [...prev, emptyCouponDraft()])}
                >
                  + Add another coupon
                </Button>
                <Button type="submit" loading={creatingCoupon} loadingText="Creating">
                  {couponDrafts.length > 1 ? `Create ${couponDrafts.length} Coupons` : 'Create Coupon'}
                </Button>
              </div>
            </form>
          </div>

          <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-6">
            <h2 className="text-[16px] font-semibold text-[#171717]">Existing Coupons</h2>
            {coupons.length === 0 ? (
              <p className="mt-3 text-[13px] text-[#737373]">No coupon codes created yet.</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-[13.5px]">
                  <thead className="border-b border-[#e5e5e5] text-[11.5px] uppercase tracking-[0.06em] text-[#737373]">
                    <tr>
                      <th className="py-2.5 pr-3">Code</th>
                      <th className="py-2.5 pr-3">Discount</th>
                      <th className="py-2.5 pr-3">Min Order</th>
                      <th className="py-2.5 pr-3">Uses</th>
                      <th className="py-2.5 pr-3">Expires</th>
                      <th className="py-2.5 pr-3">Status</th>
                      <th className="py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f0f0f0]">
                    {couponsPage.pageItems.map((c) => (
                      <tr key={c.couponId}>
                        <td className="py-3 pr-3 font-[family-name:var(--font-mono)] font-semibold text-[#171717]">
                          {c.code}
                        </td>
                        <td className="py-3 pr-3">
                          {c.discountType === 'PERCENT'
                            ? `${c.discountValue}% off${c.maxDiscountMinor ? ` (up to ${formatMoneyMinor(c.maxDiscountMinor, 'USD')})` : ''}`
                            : `${formatMoneyMinor(c.discountValue, c.currency ?? 'USD')} off`}
                        </td>
                        <td className="py-3 pr-3 text-[#525252]">
                          {c.minOrderMinor > 0
                            ? formatMoneyMinor(c.minOrderMinor, c.currency ?? 'USD')
                            : 'None'}
                        </td>
                        <td className="py-3 pr-3 tabular-nums text-[#525252]">
                          {c.redemptionCount} / {c.maxRedemptions ?? '∞'}
                        </td>
                        <td className="py-3 pr-3 text-[#525252]">
                          {c.expiresAt ? new Date(c.expiresAt).toLocaleDateString() : 'Never'}
                        </td>
                        <td className="py-3 pr-3">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              c.active
                                ? 'bg-[#ecfccb] text-[#3f6212]'
                                : 'bg-[#f4f4f5] text-[#525252]'
                            }`}
                          >
                            {c.active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="py-3 text-right">
                          <Button
                            variant="secondary"
                            loading={togglingCouponId === c.couponId}
                            onClick={async () => {
                              setTogglingCouponId(c.couponId);
                              setError(null);
                              try {
                                await updateAdminCoupon(c.couponId, { active: !c.active });
                                await loadAll();
                              } catch (err) {
                                setError(err instanceof Error ? err.message : 'Unable to update coupon');
                              } finally {
                                setTogglingCouponId(null);
                              }
                            }}
                          >
                            {c.active ? 'Deactivate' : 'Activate'}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Pagination
                  page={couponsPage.page}
                  pageCount={couponsPage.pageCount}
                  onPageChange={couponsPage.setPage}
                  total={couponsPage.total}
                  from={couponsPage.from}
                  to={couponsPage.to}
                  label="coupons"
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function AdminPage() {
  return (
    <PortalShell>
      <AdminConsoleContent />
    </PortalShell>
  );
}
