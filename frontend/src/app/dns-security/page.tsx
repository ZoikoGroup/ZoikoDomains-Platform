'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Globe, Lock, ShieldCheck, UserCheck } from 'lucide-react';
import { PortalShell } from '@/features/portal/PortalShell';
import {
  listManagedDomains,
  updateDomainSettings,
  type ManagedDomainDto,
} from '@/lib/domain-api';

function DnsSecurityContent() {
  const [domains, setDomains] = useState<ManagedDomainDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    listManagedDomains()
      .then((rows) => {
        if (active) setDomains(rows);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load domains');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function toggleSetting(
    domain: ManagedDomainDto,
    field: 'registrarLock' | 'dnssecEnabled' | 'privacyEnabled',
  ) {
    setBusyId(`${domain.domainId}-${field}`);
    setError(null);
    try {
      const updated = await updateDomainSettings(domain.domainId, {
        [field]: !domain[field],
      });
      setDomains((prev) =>
        prev.map((d) => (d.domainId === updated.domainId ? updated : d)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update setting');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-[#171717]">
          DNS &amp; Security
        </h1>
        <p className="mt-1 text-[13.5px] text-[#525252]">
          Manage registrar transfer lock, WHOIS privacy, and DNSSEC for your registered domains.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-[10px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#dc2626]"
        >
          {error}
        </div>
      )}

      <div className="rounded-[12px] border border-[#e5e5e5] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        {loading ? (
          <div className="px-5 py-10 text-center text-[13px] text-[#737373]">
            Loading domains...
          </div>
        ) : domains.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <p className="text-[13.5px] font-medium text-[#171717]">No domains to configure yet.</p>
            <Link
              href="/domains/search"
              className="mt-3 inline-flex items-center gap-1.5 rounded-[8px] bg-[#D8EC36] px-4 py-2 text-[13px] font-semibold text-[#181a15] hover:bg-[#086763]"
            >
              Find a Domain
            </Link>
          </div>
        ) : (
          <div className="divide-y divide-[#f4f4f5]">
            {domains.map((d) => (
              <div
                key={d.domainId}
                className="flex flex-col justify-between gap-4 px-5 py-4 sm:flex-row sm:items-center"
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-[#ecfccb] text-[#4d7c0f]">
                    <Globe className="h-4 w-4" strokeWidth={1.75} />
                  </span>
                  <div>
                    <Link
                      href={`/domains/${d.domainId}`}
                      className="text-[14px] font-semibold text-[#171717] hover:text-[#4d7c0f] hover:underline"
                    >
                      {d.nameULabel || d.nameALabel}
                    </Link>
                    <div className="text-[12px] text-[#737373]">{d.lifecycleState}</div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyId === `${d.domainId}-registrarLock`}
                    onClick={() => void toggleSetting(d, 'registrarLock')}
                    className={`inline-flex items-center gap-1.5 rounded-[8px] border px-3 py-1.5 text-[12px] font-medium cursor-pointer ${
                      d.registrarLock
                        ? 'border-[#65a30d]/30 bg-[#ecfccb] text-[#4d7c0f]'
                        : 'border-[#e5e5e5] bg-[#fafafa] text-[#525252]'
                    }`}
                  >
                    <Lock className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Lock: {d.registrarLock ? 'On' : 'Off'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={busyId === `${d.domainId}-privacyEnabled`}
                    onClick={() => void toggleSetting(d, 'privacyEnabled')}
                    className={`inline-flex items-center gap-1.5 rounded-[8px] border px-3 py-1.5 text-[12px] font-medium cursor-pointer ${
                      d.privacyEnabled
                        ? 'border-[#65a30d]/30 bg-[#ecfccb] text-[#4d7c0f]'
                        : 'border-[#e5e5e5] bg-[#fafafa] text-[#525252]'
                    }`}
                  >
                    <UserCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Privacy: {d.privacyEnabled ? 'On' : 'Off'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={busyId === `${d.domainId}-dnssecEnabled`}
                    onClick={() => void toggleSetting(d, 'dnssecEnabled')}
                    className={`inline-flex items-center gap-1.5 rounded-[8px] border px-3 py-1.5 text-[12px] font-medium cursor-pointer ${
                      d.dnssecEnabled
                        ? 'border-[#65a30d]/30 bg-[#ecfccb] text-[#4d7c0f]'
                        : 'border-[#e5e5e5] bg-[#fafafa] text-[#525252]'
                    }`}
                  >
                    <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>DNSSEC: {d.dnssecEnabled ? 'On' : 'Off'}</span>
                  </button>

                  <Link
                    href={`/domains/${d.domainId}`}
                    className="inline-flex items-center gap-1 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-[12px] font-medium text-[#171717] hover:border-[#65a30d] hover:text-[#4d7c0f]"
                  >
                    <span>Manage</span>
                    <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default function DnsSecurityPage() {
  return (
    <PortalShell>
      <DnsSecurityContent />
    </PortalShell>
  );
}
