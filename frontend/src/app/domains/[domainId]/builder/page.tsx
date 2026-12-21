'use client';

import React from 'react';
import { useParams } from 'next/navigation';
import { PortalShell } from '@/features/portal/PortalShell';
import { WebsiteBuilderWorkspace } from '@/features/builder/WebsiteBuilderWorkspace';

export default function DomainBuilderPage() {
  const params = useParams<{ domainId: string }>();
  const domainId = typeof params?.domainId === 'string' ? params.domainId : undefined;

  return (
    <PortalShell>
      <WebsiteBuilderWorkspace initialDomainId={domainId} />
    </PortalShell>
  );
}
