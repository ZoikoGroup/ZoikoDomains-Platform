'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { listManagedDomains, type ManagedDomainDto } from '@/lib/domain-api';

function DomainsListContent() {
  const { user } = usePortal();
  const [domains, setDomains] = useState<ManagedDomainDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      setDomains(await listManagedDomains());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load domains');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#e5e5e5] pb-3.5">
        <div>
          <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[#171717]">
            My domains
          </h1>
          <p className="mt-0.5 text-[13px] text-[#525252]">
            Registered domains for tenant{' '}
            <span className="font-[family-name:var(--font-mono)] text-[#171717]">
              {user.tenantId}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void refresh()}
            className="inline-flex h-9 items-center rounded-[6px] border border-[#e5e5e5] bg-white px-3.5 text-[13px] font-medium text-[#171717] hover:bg-[#f4f4f5] cursor-pointer"
          >
            Refresh
          </button>
          <Link
            href="/domains/search"
            className="inline-flex h-9 items-center rounded-[6px] bg-[#0a7c78] px-3.5 text-[13px] font-medium text-white hover:bg-[#086662]"
          >
            Search domains
          </Link>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-[10px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#dc2626]"
        >
          {error}
        </div>
      )}

      <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        {loading ? (
          <p className="py-8 text-center text-[13.5px] text-[#737373]">Loading domains</p>
        ) : domains.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-[14px] text-[#525252]">No domains registered yet.</p>
            <Link
              href="/domains/search"
              className="mt-2 inline-block text-[13px] font-medium text-[#0a6662] underline underline-offset-4"
            >
              Browse 31 extensions and get a quote
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#eeeeee] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7280]">
                  <th className="py-2.5 pr-4">Domain</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 pr-4">Expires</th>
                  <th className="py-2.5 pr-4">Registrar sponsor</th>
                  <th className="py-2.5 pr-4">Auto-renew</th>
                  <th className="py-2.5 pr-4">Lock / DNSSEC</th>
                  <th className="py-2.5 text-right">Manage</th>
                </tr>
              </thead>
              <tbody>
                {domains.map((d) => (
                  <tr key={d.domainId} className="border-b border-[#f4f4f5] last:border-0">
                    <td className="py-3 pr-4 font-[family-name:var(--font-mono)] font-medium text-[#171717]">
                      {d.nameULabel}
                    </td>
                    <td className="py-3 pr-4">
                      <span className="inline-flex rounded-full bg-[#e8f5f0] px-2.5 py-0.5 text-[12px] font-medium text-[#0a6662]">
                        {d.lifecycleState}
                      </span>
                    </td>
                    <td className="py-3 pr-4 font-[family-name:var(--font-mono)] text-[12.5px] text-[#525252]">
                      {d.expiresAt ? new Date(d.expiresAt).toLocaleDateString() : '—'}
                    </td>
                    <td className="py-3 pr-4 font-[family-name:var(--font-mono)] text-[12.5px] text-[#525252]">
                      {d.sponsorId ?? '—'}
                    </td>
                    <td className="py-3 pr-4 text-[12.5px] text-[#525252]">
                      {d.autoRenew ? 'On' : 'Off'}
                    </td>
                    <td className="py-3 pr-4 font-[family-name:var(--font-mono)] text-[12px] text-[#525252]">
                      {d.registrarLock ? 'Locked' : 'Unlocked'} · {d.dnssecEnabled ? 'DNSSEC' : 'No DNSSEC'}
                    </td>
                    <td className="py-3 text-right">
                      <Link
                        href={`/domains/${d.domainId}`}
                        className="inline-flex items-center gap-1 text-[13px] font-medium text-[#0a6662] hover:underline"
                      >
                        Manage
                        <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
                      </Link>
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

export default function DomainsPage() {
  return (
    <PortalShell>
      <DomainsListContent />
    </PortalShell>
  );
}
