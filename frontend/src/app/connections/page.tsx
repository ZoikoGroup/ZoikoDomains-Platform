'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Globe, Link2 } from 'lucide-react';
import { PortalShell } from '@/features/portal/PortalShell';
import { listManagedDomains, type ManagedDomainDto } from '@/lib/domain-api';

function ConnectionsContent() {
  const [domains, setDomains] = useState<ManagedDomainDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-[#171717]">
          Websites &amp; Email
        </h1>
        <p className="mt-1 text-[13.5px] text-[#525252]">
          Select a domain to review its settings. One-click Zoiko Mail and Zoiko Cloud integrations will appear here in Phase 2.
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
        <div className="flex items-center gap-2 border-b border-[#eeeeee] px-5 py-3.5">
          <Link2 className="h-4 w-4 text-[#4d7c0f]" strokeWidth={2} />
          <h2 className="text-[15px] font-semibold text-[#171717]">
            Registered Domains ({domains.length})
          </h2>
        </div>

        {loading ? (
          <div className="px-5 py-10 text-center text-[13px] text-[#737373]">
            Loading domains...
          </div>
        ) : domains.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <p className="text-[13.5px] font-medium text-[#171717]">No domains registered yet.</p>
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
              <div key={d.domainId} className="flex items-center justify-between px-5 py-3.5">
                <div className="flex items-center gap-3">
                  <Globe className="h-4 w-4 text-[#4d7c0f]" strokeWidth={1.75} />
                  <div>
                    <div className="text-[14px] font-semibold text-[#171717]">
                      {d.nameULabel || d.nameALabel}
                    </div>
                    <div className="text-[12px] text-[#737373]">{d.lifecycleState}</div>
                  </div>
                </div>
                <Link
                  href={`/domains/${d.domainId}`}
                  className="inline-flex items-center gap-1 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-[12px] font-medium text-[#171717] hover:border-[#65a30d] hover:text-[#4d7c0f]"
                >
                  <span>Open Domain</span>
                  <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
                </Link>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default function ConnectionsPage() {
  return (
    <PortalShell>
      <ConnectionsContent />
    </PortalShell>
  );
}
