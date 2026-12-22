'use client';

import React, { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { PortalShell } from '@/features/portal/PortalShell';
import { BuilderWindowNotice } from '@/features/builder/BuilderWindowNotice';

function BuilderPageInner() {
  const domainId = useSearchParams().get('domainId');
  return <BuilderWindowNotice href={domainId ? `/builder?domainId=${encodeURIComponent(domainId)}` : '/builder'} />;
}

// The editor lives in its own window (/website-builder/editor); this address only points people there.
export default function WebsiteBuilderPage() {
  return (
    <PortalShell>
      <Suspense fallback={null}>
        <BuilderPageInner />
      </Suspense>
    </PortalShell>
  );
}
