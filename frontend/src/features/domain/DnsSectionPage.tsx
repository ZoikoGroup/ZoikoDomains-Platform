'use client';
import React from 'react';
import { useParams } from 'next/navigation';
import { DnsWorkspace, type DnsSection } from '@/features/dns/DnsWorkspace';
import { PortalShell } from '@/features/portal/PortalShell';
import { DomainShell, type DomainSection } from './DomainShell';

/** A domain workspace page that shows only the given DNS sections. */
export function DnsSectionPage({ section, show }: { section: DomainSection; show: DnsSection[] }) {
  const { domainId } = useParams<{ domainId: string }>();
  return (
    <PortalShell>
      <DomainShell domainId={domainId} active={section}>
        <DnsWorkspace key={domainId} domainId={domainId} sections={show} />
      </DomainShell>
    </PortalShell>
  );
}
