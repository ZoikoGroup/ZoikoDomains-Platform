'use client';
// One domain's workspace. The app already has the main sidebar, so the domain's areas are tabs
// under its name (one row), with a second row only where an area has several pages (DNS,
// Activity). Every page has its own URL.
import { BackButton } from '@/components/ui/PageBackButton';
import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ExternalLink, Lock, Unlock } from 'lucide-react';
import { listManagedDomains, type ManagedDomainDto } from '@/lib/domain-api';

export type DomainSection =
  | 'overview'
  | 'records'
  | 'subdomains'
  | 'templates'
  | 'nameservers'
  | 'dnssec'
  | 'redirects'
  | 'email'
  | 'addons'
  | 'history'
  | 'activity';

/** Path of a section, relative to /domains/<id>. */
export const SECTION_PATH: Record<DomainSection, string> = {
  overview: '',
  records: '/dns',
  subdomains: '/dns/subdomains',
  templates: '/dns/setup',
  nameservers: '/nameservers',
  dnssec: '/dnssec',
  redirects: '/redirects',
  email: '/email',
  addons: '/addons',
  history: '/history',
  activity: '/activity',
};

export const domainSectionHref = (domainId: string, section: DomainSection) => `/domains/${domainId}${SECTION_PATH[section]}`;

type Item = { id: DomainSection; label: string };
const TABS: Array<{ label: string; items: Item[] }> = [
  { label: 'Overview', items: [{ id: 'overview', label: 'Overview' }] },
  {
    label: 'DNS',
    items: [
      { id: 'records', label: 'Records' },
      { id: 'subdomains', label: 'Subdomains' },
      { id: 'templates', label: 'One-click setup' },
      { id: 'nameservers', label: 'Nameservers' },
      { id: 'dnssec', label: 'DNSSEC' },
    ],
  },
  { label: 'Redirects', items: [{ id: 'redirects', label: 'Redirects & forwarding' }] },
  { label: 'Email', items: [{ id: 'email', label: 'Email' }] },
  { label: 'Add-ons', items: [{ id: 'addons', label: 'Add-ons' }] },
  {
    label: 'Activity',
    items: [
      { id: 'activity', label: 'Activity log' },
      { id: 'history', label: 'DNS history' },
    ],
  },
];

const DNS_SECTIONS: DomainSection[] = ['records', 'subdomains', 'templates', 'nameservers', 'dnssec', 'history'];

export const SECTION_TITLE: Record<DomainSection, string> = Object.fromEntries(
  TABS.flatMap((t) => t.items.map((i) => [i.id, i.label])),
) as Record<DomainSection, string>;

export function DomainShell({ domainId, active, children }: { domainId: string; active: DomainSection; children: React.ReactNode }) {
  const [domains, setDomains] = useState<ManagedDomainDto[] | null>(null);

  useEffect(() => {
    listManagedDomains()
      .then(setDomains)
      .catch(() => setDomains([]));
  }, []);

  const domain = useMemo(() => domains?.find((d) => d.domainId === domainId) ?? null, [domains, domainId]);
  const daysLeft = domain?.expiresAt ? Math.ceil((Date.parse(domain.expiresAt) - Date.now()) / 864e5) : null;
  const current = TABS.find((t) => t.items.some((i) => i.id === active)) ?? TABS[0]!;
  // Back goes to the area the page belongs to (same as the highlighted main menu item).
  const back = DNS_SECTIONS.includes(active)
    ? { href: '/dns-security?list=1', label: 'DNS' }
    : active === 'email'
      ? { href: '/email?tab=domains', label: 'Email domains' }
      : { href: '/domains', label: 'My Domains' };

  return (
    <div className="mx-auto w-full max-w-[1100px] px-6 py-6">
      <header>
        <div className="flex items-center gap-2">
          <BackButton href={back.href} label={`Back to ${back.label}`} />
          <h1 className="truncate text-[24px] font-semibold tracking-[-0.02em] text-[#171717]">
            {domain?.nameULabel ?? (domains === null ? '…' : 'Domain')}
          </h1>
          {domain && (
            <a href={`https://${domain.nameALabel}`} target="_blank" rel="noreferrer" aria-label="Open website" className="text-[#737373] hover:text-[#171717]">
              <ExternalLink className="h-4 w-4" />
            </a>
          )}
        </div>
        {domain && (
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px]">
            <span
              className={`rounded-full px-2.5 py-0.5 font-medium ${
                domain.lifecycleState === 'ACTIVE' ? 'bg-[#ecfccb] text-[#4d7c0f]' : 'bg-[#fef3c7] text-[#92400e]'
              }`}
            >
              {domain.lifecycleState === 'ACTIVE' ? 'Active' : domain.lifecycleState}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#f4f4f5] px-2.5 py-0.5 font-medium text-[#525252]">
              {domain.registrarLock ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
              {domain.registrarLock ? 'Locked' : 'Unlocked'}
            </span>
            <span className="rounded-full bg-[#f4f4f5] px-2.5 py-0.5 font-medium text-[#525252]">
              {(domain.nameservers?.length ?? 0) === 0 ? 'Zoiko DNS' : 'Custom nameservers'}
            </span>
            {daysLeft !== null && (
              <span className={`font-medium ${daysLeft <= 30 ? 'text-[#b45309]' : 'text-[#737373]'}`}>
                {daysLeft > 0 ? `Expires in ${daysLeft} days` : 'Expired'}
              </span>
            )}
          </div>
        )}
      </header>

      <nav aria-label="Domain areas" className="mt-4 flex gap-1 overflow-x-auto border-b border-[#e5e5e5]">
        {TABS.map((t) => {
          const on = t === current;
          return (
            <Link
              key={t.label}
              href={domainSectionHref(domainId, t.items[0]!.id)}
              aria-current={on ? 'page' : undefined}
              className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-[13.5px] font-medium whitespace-nowrap ${
                on ? 'border-[#84cc16] text-[#171717]' : 'border-transparent text-[#737373] hover:text-[#171717]'
              }`}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>

      {current.items.length > 1 && (
        <nav aria-label={`${current.label} pages`} className="mt-3 flex flex-wrap gap-1.5">
          {current.items.map((i) => (
            <Link
              key={i.id}
              href={domainSectionHref(domainId, i.id)}
              aria-current={i.id === active ? 'page' : undefined}
              className={`rounded-full px-3 py-1 text-[12.5px] font-medium ${
                i.id === active ? 'bg-[#171717] text-white' : 'bg-[#f4f4f5] text-[#525252] hover:bg-[#e5e5e5] hover:text-[#171717]'
              }`}
            >
              {i.label}
            </Link>
          ))}
        </nav>
      )}

      <main className="mt-5 min-w-0">
        {domains !== null && !domain ? (
          <div className="rounded-[10px] border border-[#fecaca] bg-[#fef2f2] px-4 py-3 text-[13.5px] text-[#b91c1c]">
            Domain not found in your account.{' '}
            <Link href="/domains" className="font-medium underline">
              Back to My Domains
            </Link>
          </div>
        ) : (
          children
        )}
      </main>
    </div>
  );
}
