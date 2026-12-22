'use client';

import React from 'react';
import { useParams } from 'next/navigation';
import { PortalShell } from '@/features/portal/PortalShell';
import { BuilderWindowNotice } from '@/features/builder/BuilderWindowNotice';

// The editor lives in its own window (/website-builder/editor); this address only points people there.
export default function DomainBuilderPage() {
  const params = useParams<{ domainId: string }>();
  const domainId = typeof params?.domainId === 'string' ? params.domainId : '';
  return (
    <PortalShell>
      <BuilderWindowNotice href={`/domains/${encodeURIComponent(domainId)}/builder`} />
    </PortalShell>
  );
}
