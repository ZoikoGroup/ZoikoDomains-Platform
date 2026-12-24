'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { ZalfieBillingPanel } from '@/features/zalfie/ZalfieBillingPanel';
import { listManagedDomains, type ManagedDomainDto } from '@/lib/domain-api';

function BillingContent() {
  const router = useRouter();
  const params = useSearchParams();
  const { notify } = usePortal();
  const domainId = params.get('domainId');
  const [domains, setDomains] = useState<ManagedDomainDto[] | null>(null);

  useEffect(() => {
    listManagedDomains().then(setDomains).catch(() => setDomains([]));
  }, []);

  const domain = domains?.find((d) => d.domainId === domainId) ?? null;

  return (
    <div className="mx-auto w-full max-w-[860px] space-y-5 px-4 py-8">
      <div>
        <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#171717]">Website plan &amp; billing</h1>
        <p className="mt-1 text-[13.5px] text-[#525252]">Your Zalfie plan for each website: when it renews, how to change or stop it, and your receipts.</p>
      </div>
      {domains && domains.length > 0 && (
        <label className="block text-[13px] text-[#404040]">
          Website
          <select
            className="mt-1 block h-10 w-full max-w-[360px] rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[14px]"
            value={domainId ?? ''}
            onChange={(e) => router.replace(`/zalfie/billing?domainId=${encodeURIComponent(e.target.value)}`)}
          >
            <option value="" disabled>Choose a domain</option>
            {domains.map((d) => (
              <option key={d.domainId} value={d.domainId}>{d.nameULabel}</option>
            ))}
          </select>
        </label>
      )}
      {domains && domains.length === 0 && <p className="text-[13.5px] text-[#737373]">You do not have any domains yet.</p>}
      {domain ? <ZalfieBillingPanel key={domain.domainId} domainId={domain.domainId} domainName={domain.nameULabel} notify={notify} /> : domainId && domains ? <p className="text-[13.5px] text-[#737373]">That domain was not found in your account.</p> : null}
    </div>
  );
}

export default function ZalfieBillingPage() {
  return (
    <PortalShell>
      <Suspense fallback={null}>
        <BillingContent />
      </Suspense>
    </PortalShell>
  );
}
