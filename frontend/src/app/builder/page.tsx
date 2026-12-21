'use client';

import React, { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { Loader } from '@/components/ui/Loader';
import { PortalShell } from '@/features/portal/PortalShell';
import { WebsiteBuilderWorkspace } from '@/features/builder/WebsiteBuilderWorkspace';

function BuilderPageInner() {
  const searchParams = useSearchParams();
  const domainId = searchParams.get('domainId') ?? undefined;
  return <WebsiteBuilderWorkspace initialDomainId={domainId} />;
}

export default function WebsiteBuilderPage() {
  return (
    <PortalShell>
      <Suspense
        fallback={
          <div className="flex min-h-[420px] items-center justify-center">
            <Loader label="Loading Website Builder..." />
          </div>
        }
      >
        <BuilderPageInner />
      </Suspense>
    </PortalShell>
  );
}
