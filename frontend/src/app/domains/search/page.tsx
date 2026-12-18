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
    <div className="mx-auto w-full max-w-[1100px] space-y-5 px-0 py-5 sm:px-6 sm:py-8">
      <div>
        <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#171717]">
          Domain search
        </h1>
        <p className="mt-1 text-[14px] text-[#525252]">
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
