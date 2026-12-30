'use client';
// DNS lives inside each domain's workspace (/domains/<id>/dns ...). This page picks the domain,
// and sends old links (?domainId=..&tab=..) to the matching section.
import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronRight, Globe } from 'lucide-react';
import { Loader } from '@/components/ui/Loader';
import { ErrorState } from '@/components/ui/StateViews';
import { PageBackButton } from '@/components/ui/PageBackButton';
import { domainSectionHref, SECTION_TITLE, type DomainSection } from '@/features/domain/DomainShell';
import { PortalShell } from '@/features/portal/PortalShell';
import { listManagedDomains, type ManagedDomainDto } from '@/lib/domain-api';

const FROM_OLD_TAB: Record<string, DomainSection> = {
  dns: 'records',
  records: 'records',
  subdomains: 'subdomains',
  templates: 'templates',
  nameservers: 'nameservers',
  child_ns: 'nameservers',
  dnssec: 'dnssec',
  security: 'dnssec',
  redirects: 'redirects',
  addons: 'addons',
  history: 'history',
  logs: 'activity',
  activity: 'activity',
};

function ChooseDomain() {
  const params = useSearchParams();
  const router = useRouter();
  const [domains, setDomains] = useState<ManagedDomainDto[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const section: DomainSection = FROM_OLD_TAB[params.get('section') ?? params.get('tab') ?? ''] ?? 'records';

  const loadDomains = useCallback(() => {
    setLoadError(null);
    listManagedDomains()
      .then((rows) => {
        const wanted = params.get('domainId');
        // ?list=1: the user came back to the list on purpose, so never jump into a domain.
        const listOnly = params.get('list') === '1';
        const target = rows.find((d) => d.domainId === wanted) ?? (rows.length === 1 && !listOnly ? rows[0] : undefined);
        if (target) router.replace(domainSectionHref(target.domainId, section));
        else setDomains(rows);
      })
      .catch((err) => setLoadError(err instanceof Error ? err.message : 'Unable to load your domains'));
  }, [params, router, section]);

  useEffect(() => {
    loadDomains();
  }, [loadDomains]);

  if (loadError) {
    return (
      <div className="mx-auto w-full max-w-[760px] px-0 py-5 sm:px-6 sm:py-8">
        <ErrorState message={loadError} onRetry={() => loadDomains()} />
      </div>
    );
  }

  if (domains === null) return <Loader />;

  return (
    <div className="mx-auto w-full max-w-[760px] space-y-5 px-0 py-5 sm:px-6 sm:py-8">
      <div>
        <h1 className="flex items-center gap-2 text-[26px] font-semibold tracking-[-0.02em] text-[#171717]">
          <PageBackButton />
          DNS
        </h1>
        <p className="mt-1 text-[14px] text-[#525252]">Choose a domain to open its {SECTION_TITLE[section].toLowerCase()}.</p>
      </div>
      {domains.length === 0 ? (
        <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-8 text-center text-[14px] text-[#525252]">
          Register a domain first to manage its DNS.{' '}
          <Link href="/domains/search" className="font-medium text-[#4d7c0f] hover:underline">
            Find a domain
          </Link>
        </div>
      ) : (
        <ul className="divide-y divide-[#f4f4f5] rounded-[12px] border border-[#e5e5e5] bg-white">
          {domains.map((d) => (
            <li key={d.domainId}>
              <Link href={domainSectionHref(d.domainId, section)} className="flex items-center gap-3 px-5 py-3.5 hover:bg-[#fafafa]">
                <Globe className="h-4 w-4 text-[#737373]" strokeWidth={1.75} />
                <span className="flex-1 font-medium text-[#171717]">{d.nameULabel || d.nameALabel}</span>
                <span className="text-[12px] text-[#737373]">{(d.nameservers?.length ?? 0) === 0 ? 'Zoiko DNS' : 'Custom nameservers'}</span>
                <ChevronRight className="h-4 w-4 text-[#a3a3a3]" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function DnsPage() {
  return (
    <PortalShell>
      <Suspense fallback={<Loader />}>
        <ChooseDomain />
      </Suspense>
    </PortalShell>
  );
}
