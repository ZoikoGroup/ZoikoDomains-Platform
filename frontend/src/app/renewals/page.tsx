'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatMoneyMinor } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import {
  createQuote,
  listManagedDomains,
  listOperations,
  reconcileOperation,
  type ManagedDomainDto,
  type OperationDto,
} from '@/lib/domain-api';

function RenewalsContent() {
  const router = useRouter();
  const { refreshNotifications } = usePortal();

  const [domains, setDomains] = useState<ManagedDomainDto[]>([]);
  const [operations, setOperations] = useState<OperationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [renewingDomainId, setRenewingDomainId] = useState<string | null>(null);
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

  async function handleReconcile(opId: string) {
    setReconcilingId(opId);
    setError(null);
    try {
      await reconcileOperation(opId);
      await Promise.all([refresh(), refreshNotifications()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reconcile operation');
    } finally {
      setReconcilingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#e5e5e5] pb-3.5">
        <div>
          <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[#171717]">
            Renewals &amp; operations
          </h1>
          <p className="mt-0.5 text-[13px] text-[#525252]">
            Manage upcoming domain expirations and reconcile pending registrar operations
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          className="inline-flex h-9 items-center rounded-[6px] border border-[#e5e5e5] bg-white px-3.5 text-[13px] font-medium text-[#171717] hover:bg-[#f4f4f5] cursor-pointer"
        >
          Refresh
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-[10px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#dc2626]"
        >
          {error}
        </div>
      )}

      {/* Upcoming Renewals */}
      <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <h2 className="border-b border-[#eeeeee] pb-3 text-[16px] font-semibold text-[#171717]">
          Domain renewals
        </h2>
        {loading ? (
          <p className="py-8 text-center text-[13.5px] text-[#737373]">Loading domains</p>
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
          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#eeeeee] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7280]">
                  <th className="py-2.5 pr-4">Domain</th>
                  <th className="py-2.5 pr-4">Expiration date</th>
                  <th className="py-2.5 pr-4">Auto-renew</th>
                  <th className="py-2.5 pr-4">Sponsor</th>
                  <th className="py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {domains.map((d) => (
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
                    <td className="py-3 pr-4 font-[family-name:var(--font-mono)] text-[12.5px] text-[#525252]">
                      {d.sponsorId ?? '—'}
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
                {operations.map((op) => (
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
                      {formatMoneyMinor(op.price.amountMinor, op.price.currency)}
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
          </div>
        )}
      </section>
    </div>
  );
}

export default function RenewalsPage() {
  return (
    <PortalShell>
      <RenewalsContent />
    </PortalShell>
  );
}
