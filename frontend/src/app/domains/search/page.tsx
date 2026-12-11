'use client';

import React, { Suspense, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { Loader } from '@/components/ui/Loader';
import { ExtensionCatalog } from '@/features/dashboard/ExtensionCatalog';
import { PortalShell } from '@/features/portal/PortalShell';

function DomainSearchInner() {
  const params = useSearchParams();
  const q = params.get('q') ?? '';
  const nonceRef = React.useRef(0);
  const launchQuery = useMemo(() => {
    if (!q) return null;
    nonceRef.current += 1;
    return { query: q, nonce: nonceRef.current };
  }, [q]);

  return (
    <div className="space-y-5">
      <div className="border-b border-[#e5e5e5] pb-3.5">
        <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[#171717]">
          Domain search
        </h1>
        <p className="mt-0.5 text-[13px] text-[#525252]">
          Search a domain or brand name to check live availability, compare supported extensions, and create a checkout quote
        </p>
      </div>
      <ExtensionCatalog launchQuery={launchQuery} />
    </div>
  );
}

export default function DomainSearchPage() {
  return (
    <PortalShell>
      <Suspense fallback={<Loader />}>
        <DomainSearchInner />
      </Suspense>
    </PortalShell>
  );
}
