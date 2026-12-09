'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { formatMoneyMinor, type AdminAuditLogDto, type AuthUser, type OrderDto, type PricingRoundingMode, type TldPricingRuleDto } from '@zoiko/shared';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { AddonCommissionSection } from '@/features/admin/AddonCommissionSection';
import {
  fetchAdminAuditLogs,
  fetchAdminCustomers,
  fetchAdminDomains,
  fetchAdminOrders,
  fetchReconciliation,
  refundAdminOrder,
  type ReconciliationReport,
  fetchAdminOverview,
  fetchAdminPricingRules,
  reconcileAdminOperation,
  updateAdminPricingRule,
  type AdminOverviewDto,
} from '@/lib/admin-api';
import type { ManagedDomainDto } from '@/lib/domain-api';

type AdminTab = 'pricing' | 'overview' | 'orders' | 'reconciliation' | 'directory' | 'audit';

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
  const [tab, setTab] = useState<AdminTab>('pricing');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [overview, setOverview] = useState<AdminOverviewDto | null>(null);
  const [rules, setRules] = useState<TldPricingRuleDto[]>([]);
  const [orders, setOrders] = useState<OrderDto[]>([]);
  const [customers, setCustomers] = useState<AuthUser[]>([]);
  const [domains, setDomains] = useState<ManagedDomainDto[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLogDto[]>([]);

  // Per-TLD edit drafts
  const [drafts, setDrafts] = useState<
    Record<
      string,
      {
        commissionPct: string;
        minMarginUsd: string;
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
        roundingMode: r.roundingMode,
        active: r.active,
      };
    }
    setDrafts(next);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, pr, ord, cust, dom, logs] = await Promise.all([
        fetchAdminOverview(),
        fetchAdminPricingRules(),
        fetchAdminOrders(),
        fetchAdminCustomers(),
        fetchAdminDomains(),
        fetchAdminAuditLogs(),
      ]);
      setOverview(ov);
      setRules(pr);
      syncDrafts(pr);
      setOrders(ord);
      setCustomers(cust);
      setDomains(dom);
      setAuditLogs(logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin console');
    } finally {
      setLoading(false);
    }
  }, [syncDrafts]);

  useEffect(() => {
    if (user.role === 'admin' && user.twoFactorEnabled && user.totpConfigured) {
      void loadAll();
    } else {
      setLoading(false);
    }
  }, [user.role, user.twoFactorEnabled, user.totpConfigured, loadAll]);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.email.toLowerCase().includes(q) ||
        c.displayName.toLowerCase().includes(q) ||
        c.tenantId.toLowerCase().includes(q),
    );
  }, [customers, searchQuery]);

  const filteredDomains = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return domains;
    return domains.filter(
      (d) => d.nameALabel.toLowerCase().includes(q) || d.tenantId.toLowerCase().includes(q),
    );
  }, [domains, searchQuery]);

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

  if (!user.twoFactorEnabled || !user.totpConfigured) {
    return (
      <div className="mx-auto max-w-2xl rounded-[10px] border border-[#fde68a] bg-[#fffbeb] p-8 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-[#b45309]" />
        <h1 className="mt-3 text-[20px] font-semibold text-[#171717]">Two-factor authentication required</h1>
        <p className="mt-2 text-[14px] text-[#525252]">
          Administrator access needs an authenticator app paired with your account.
        </p>
        <a
          href="/account"
          className="mt-4 inline-block rounded-[8px] bg-[#171717] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#262626]"
        >
          Set up an authenticator app
        </a>
      </div>
    );
  }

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
    setSavingTld(tld);
    setError(null);
    setNotice(null);
    try {
      await updateAdminPricingRule(tld, {
        commissionBps: Math.round(pct * 100),
        minMarginMinor: Math.round(minMargin * 100),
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
      await refundAdminOrder(order.orderId, reason.trim());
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

  useEffect(() => {
    if (tab === 'reconciliation' && !recon && !reconLoading) void runReconciliation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const tabs: Array<{ id: AdminTab; label: string }> = [
    { id: 'pricing', label: 'Pricing & Commissions' },
    { id: 'overview', label: 'Overview & Registrar' },
    { id: 'orders', label: 'Orders & Payments' },
    { id: 'reconciliation', label: 'Reconciliation' },
    { id: 'directory', label: 'Customers & Domains' },
    { id: 'audit', label: 'Audit Log' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[#e6f5f4] px-2.5 py-1 text-[11.5px] font-semibold text-[#0a7c78]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Admin Console · 2FA Verified
          </div>
          <h1 className="mt-2 text-[22px] font-semibold tracking-[-0.02em] text-[#171717]">
            Pricing, Registrar & Order Controls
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

      <div className="flex flex-wrap gap-2 border-b border-[#e5e5e5] pb-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`cursor-pointer rounded-[6px] px-3.5 py-2 text-[13.5px] font-medium transition-colors ${
              tab === t.id
                ? 'bg-[#0a7c78] text-white'
                : 'bg-white text-[#525252] hover:bg-[#f4f4f5] hover:text-[#171717]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'pricing' && (
        <div className="space-y-6">
          <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
            <h2 className="text-[16px] font-semibold text-[#171717]">Dynamic Per-TLD Commission Rules</h2>
            <p className="mt-1 text-[13px] text-[#525252]">
              Retail price is computed automatically from live Openprovider wholesale cost: wholesale × (1 + commission %). Applies to registrations, renewals and inbound transfers.
              If Openprovider raises a TLD from $10.00 to $11.00, a 30% rule updates retail from $13.00 to $14.30 automatically.
            </p>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-[13.5px]">
                <thead>
                  <tr className="border-b border-[#e5e5e5] text-[12px] uppercase tracking-wide text-[#737373]">
                    <th className="py-2.5 pr-3">TLD</th>
                    <th className="py-2.5 pr-3">Commission %</th>
                    <th className="py-2.5 pr-3">Min Margin (USD)</th>
                    <th className="py-2.5 pr-3">Rounding</th>
                    <th className="py-2.5 pr-3">Live Preview ($10 / $11 wholesale)</th>
                    <th className="py-2.5 pr-3">Active</th>
                    <th className="py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f0f0f0]">
                  {rules.map((r) => {
                    const d = drafts[r.tld] ?? {
                      commissionPct: (r.commissionBps / 100).toString(),
                      minMarginUsd: (r.minMarginMinor / 100).toFixed(2),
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
                          <select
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
                          </select>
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
                            className="h-4 w-4 accent-[#0a7c78]"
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
                <select
                  value={newRounding}
                  onChange={(e) => setNewRounding(e.target.value as PricingRoundingMode)}
                  className="h-10 w-full rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[14px]"
                >
                  <option value="EXACT">Exact %</option>
                  <option value="CEIL_99">Round to .99</option>
                </select>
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
            <p className="mt-1 text-[22px] font-semibold text-[#0a7c78]">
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
            <div className="mt-4 rounded-[8px] border border-[#f59e0b]/30 bg-[#fffbeb] p-4 text-[12.5px] leading-[19px] text-[#525252]">
              <p className="font-medium text-[#171717]">Set up the Stripe webhook so refunds and disputes made in Stripe sync here:</p>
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
                {orders.map((o) => {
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
                      <td className="py-3 pr-3 font-medium text-[#0a7c78]">{formatMoneyMinor(margin, o.currency)}</td>
                      <td className="py-3 pr-3">{humanPaymentLabel(o.paymentState)}</td>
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
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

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
                  {recon.issues.map((i, idx) => (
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
            </div>
          )}
        </div>
      )}

      {tab === 'directory' && (
        <div className="space-y-4">
          <div className="max-w-md">
            <Input
              label="Search customers or domains"
              placeholder="Filter by email, domain, or tenant..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
              <h2 className="text-[15px] font-semibold text-[#171717]">
                Customers ({filteredCustomers.length})
              </h2>
              <ul className="mt-3 divide-y divide-[#f0f0f0] text-[13.5px]">
                {filteredCustomers.map((c) => (
                  <li key={c.userId} className="flex items-center justify-between py-2.5">
                    <div>
                      <p className="font-medium text-[#171717]">{c.displayName}</p>
                      <p className="text-[12.5px] text-[#525252]">{c.email}</p>
                    </div>
                    <span className="rounded-full bg-[#f4f4f5] px-2.5 py-0.5 text-[11.5px] font-medium text-[#525252]">
                      {c.role === 'admin' ? 'Admin' : 'Customer'} · {c.twoFactorEnabled ? '2FA' : 'No 2FA'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
              <h2 className="text-[15px] font-semibold text-[#171717]">
                Domains ({filteredDomains.length})
              </h2>
              <ul className="mt-3 divide-y divide-[#f0f0f0] text-[13.5px]">
                {filteredDomains.map((d) => (
                  <li key={d.domainId} className="flex items-center justify-between py-2.5">
                    <div>
                      <p className="font-medium text-[#171717]">{d.nameALabel}</p>
                      <p className="text-[12.5px] text-[#525252]">
                        Expires {d.expiresAt ? new Date(d.expiresAt).toLocaleDateString() : '—'}
                      </p>
                    </div>
                    <span className="rounded-full bg-[#ecfdf5] px-2.5 py-0.5 text-[11.5px] font-medium text-[#047857]">
                      {d.lifecycleState}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
          <h2 className="text-[16px] font-semibold text-[#171717]">Immutable Admin Audit Log</h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-[13.5px]">
              <thead>
                <tr className="border-b border-[#e5e5e5] text-[12px] uppercase tracking-wide text-[#737373]">
                  <th className="py-2.5 pr-3">When</th>
                  <th className="py-2.5 pr-3">Admin</th>
                  <th className="py-2.5 pr-3">Action</th>
                  <th className="py-2.5 pr-3">Target</th>
                  <th className="py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f0f0]">
                {auditLogs.map((log) => (
                  <tr key={log.auditId}>
                    <td className="py-3 pr-3 text-[#525252]">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3 pr-3 font-medium text-[#171717]">{log.actorEmail}</td>
                    <td className="py-3 pr-3">{log.action}</td>
                    <td className="py-3 pr-3 font-medium">{log.target}</td>
                    <td className="py-3 text-[12.5px] text-[#525252]">{JSON.stringify(log.detail)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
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
