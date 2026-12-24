'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Inter, Montserrat } from 'next/font/google';
import type { AuthUser } from '@zoiko/shared';
import { Loader } from '@/components/ui/Loader';
import { authAdapter } from '@/lib/auth-adapter';
import { PortalContext, type ToastMessage } from '@/features/portal/PortalShell';
import { WebsiteBuilderWorkspace } from '@/features/builder/WebsiteBuilderWorkspace';
import { getStarterPage, listManagedDomains, type ManagedDomainDto, type StarterPageStateResponse } from '@/lib/domain-api';

/**
 * Website Builder overview, built from the Figma design (Zoiko Domains, node 1051:583).
 * It opens in its own window and shows the signed-in customer's real account, domains and website.
 * Images and icons are served from /public/website-builder.
 */

const inter = Inter({ subsets: ['latin'], weight: ['400', '600', '700', '800', '900'], display: 'swap' });
const montserrat = Montserrat({ subsets: ['latin'], weight: ['700', '800'], display: 'swap' });

const A = '/website-builder';
/** The whole window is drawn a little smaller than the design so the editor fits without sideways scrolling. */
const ZOOM = 0.85;
/** The editor itself is drawn slightly larger than the surrounding header and menu. */
const EDITOR_ZOOM = 1.08;
const windowStyle = { zoom: ZOOM, minHeight: `${100 / ZOOM}vh` } as React.CSSProperties;
const ink = '#252820';
const inkSoft = '#3b4236';
const inkMuted = '#53604e';
const line = '#dde1d7';
const lineSoft = '#e8ebe3';
const heading = `${montserrat.className} font-extrabold`;

/**
 * Pages of this window (overview and editor) open in place. Every other platform page opens in a new tab,
 * so the Website Builder window is never replaced by the rest of the platform.
 */
function NavLink({ href, ...rest }: React.ComponentProps<typeof Link>) {
  const inWindow = typeof href === 'string' && href.startsWith('/website-builder');
  return <Link href={href} {...(inWindow ? {} : { target: '_blank', rel: 'noopener noreferrer' })} {...rest} />;
}

const Icon = ({ n, size }: { n: number; size: number }) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img src={`${A}/svg${n}.svg`} alt="" width={size} height={size} className="shrink-0" style={{ width: size, height: size }} />
);

/** The editor, shown inside this window's own layout. */
function editorHref(domainId: string | null): string {
  return domainId ? `/website-builder/editor?domainId=${encodeURIComponent(domainId)}` : '/website-builder/editor';
}

function initialsOf(user: AuthUser): string {
  const source = user.displayName?.trim() || user.email;
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

type Tone = 'green' | 'amber' | 'grey';

function Pill({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  const t = {
    green: { bg: '#e3f2c9', fg: '#1f4d1a' },
    amber: { bg: '#fbefc8', fg: '#6b4a00' },
    grey: { bg: '#eceee7', fg: inkSoft },
  }[tone];
  return (
    <span
      className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-[11px] text-[14px] font-bold leading-[1.5]"
      style={{ background: t.bg, color: t.fg }}
    >
      <span className="size-2 rounded-[4px]" style={{ background: t.fg }} />
      {children}
    </span>
  );
}

function Card({ className = '', children }: { className?: string; children: React.ReactNode }) {
  return (
    <section className={`rounded-[14px] border bg-white px-5 py-[18px] ${className}`} style={{ borderColor: line }}>
      {children}
    </section>
  );
}

function CardTitle({ title, aside }: { title: string; aside?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 className={`${heading} text-[22px] leading-[1.5] tracking-[-0.22px]`} style={{ color: ink }}>
        {title}
      </h2>
      {aside}
    </div>
  );
}

function Aside({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-[13.5px] font-normal leading-[1.5]" style={{ color: inkMuted }}>
      {children}
    </span>
  );
}

function DarkButton({ children, href }: { children: React.ReactNode; href: string }) {
  return (
    <NavLink
      href={href}
      className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-[10px] px-[18px] text-[15.5px] font-bold leading-[1.5] text-white"
      style={{ background: ink }}
    >
      {children}
    </NavLink>
  );
}

/* ------------------------------ Sidebar ------------------------------ */

function Sidebar({
  workspaceName,
  domains,
  selectedId,
  onSelect,
  builderHref,
  domainHref,
  activeLabel,
  projectCategory,
  mobileOpen = false,
  onCloseMobile,
}: {
  activeLabel: string;
  workspaceName: string;
  domains: ManagedDomainDto[];
  selectedId: string | null;
  onSelect: (domainId: string) => void;
  builderHref: string;
  domainHref: string;
  projectCategory?: string | null;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}) {
  const [note, setNote] = useState('');
  const showNote = (text: string) => {
    setNote(text);
    window.setTimeout(() => setNote(''), 2600);
  };
  const selectedDomain = domains.find((d) => d.domainId === selectedId) ?? null;
  const projectInboxHref = selectedId ? `/domains/${selectedId}/email` : '/email';
  const operationsItems: Array<{ label: string; icon: number; href: string; soon?: boolean }> =
    projectCategory === 'coming_soon'
      ? [{ label: 'Inbox', icon: 13, href: projectInboxHref }]
      : projectCategory === 'blog'
        ? [
          { label: 'Inbox', icon: 13, href: projectInboxHref },
          { label: 'Members', icon: 16, href: '/account', soon: true },
        ]
        : projectCategory === 'portfolio'
          ? [
            { label: 'Inbox', icon: 13, href: projectInboxHref },
            { label: 'Bookings', icon: 14, href: '/notifications', soon: true },
          ]
          : [
            { label: 'Inbox', icon: 13, href: projectInboxHref },
            { label: 'Bookings', icon: 14, href: '/notifications', soon: true },
            { label: 'Store', icon: 15, href: '/billing/orders', soon: true },
            { label: 'Members', icon: 16, href: '/account', soon: true },
          ];
  const groups: Array<{ title: string; items: Array<{ label: string; icon: number; href: string; soon?: boolean }> }> = [
    {
      title: 'Workspace',
      items: [
        { label: 'Overview', icon: 4, href: '/website-builder' },
        { label: 'Websites', icon: 5, href: builderHref },
        { label: 'Applications', icon: 6, href: '/connections', soon: true },
      ],
    },
    {
      title: 'Current project',
      items: [
        { label: 'Editor', icon: 7, href: builderHref },
        { label: 'Content', icon: 8, href: builderHref },
        { label: 'Domains', icon: 9, href: domainHref },
        { label: 'Releases', icon: 10, href: builderHref },
        { label: 'Insights', icon: 11, href: '/overview', soon: true },
        { label: 'Trust & Recovery', icon: 12, href: '/dns-security' },
      ],
    },
    {
      title: 'Operations',
      items: operationsItems,
    },
  ];

  const sidebarInner = (
    <>
      <label
        className="relative flex min-h-[52px] w-full cursor-pointer items-center justify-between gap-4 rounded-[10px] border px-3.5 py-1.5 hover:bg-[#f1f3ed]"
        style={{ borderColor: '#c9cec1' }}
      >
        <span className="flex min-w-0 flex-col">
          <span className="text-[11.5px] font-semibold uppercase leading-[1.3] tracking-[0.92px]" style={{ color: inkMuted }}>
            Workspace
          </span>
          <span className="truncate text-[16px] leading-6" style={{ color: ink }}>
            {workspaceName}
          </span>
        </span>
        <Icon n={2} size={18} />
        {domains.length > 0 && (
          <select
            aria-label="Choose a domain"
            value={selectedId ?? ''}
            onChange={(e) => onSelect(e.target.value)}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          >
            {domains.map((d) => (
              <option key={d.domainId} value={d.domainId}>
                {d.nameULabel}
              </option>
            ))}
          </select>
        )}
      </label>

      <div className="pt-1.5">
        <NavLink
          href="/domains/search"
          className="flex min-h-[46px] w-full items-center gap-2.5 rounded-[10px] border px-3.5 py-2.5 text-[16px] font-semibold leading-6 hover:bg-[#f1f3ed]"
          style={{ borderColor: '#c9cec1', color: ink }}
        >
          <Icon n={3} size={20} />
          Create project
        </NavLink>
      </div>

      {groups.map((group, gi) => (
        <nav key={group.title} aria-label={group.title} className="flex flex-col gap-1 pt-3">
          <div className={gi === 0 ? 'px-2' : 'border-t px-2 pt-3'} style={{ borderColor: lineSoft }}>
            <p className="text-[13px] font-bold uppercase leading-[1.5] tracking-[1.3px]" style={{ color: inkSoft }}>
              {group.title}
            </p>
          </div>
          <ul className="flex flex-col gap-0.5">
            {group.items.map((it) => (
              <li key={it.label}>
                {it.soon ? (
                  <button
                    type="button"
                    onClick={() =>
                      showNote(`${it.label}${selectedDomain ? ` for ${selectedDomain.nameULabel}` : ''} isn’t available yet.`)
                    }
                    className="relative flex min-h-[36px] w-full items-center gap-3 rounded-[10px] px-3 py-1.5 text-left text-[15.5px] leading-[1.5] hover:bg-[#f1f3ed]"
                    style={{ color: ink }}
                  >
                    <Icon n={it.icon} size={21} />
                    <span className="whitespace-nowrap">{it.label}</span>
                    <span className="ml-auto rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide" style={{ background: '#eceee7', color: inkMuted }}>
                      Soon
                    </span>
                  </button>
                ) : (
                  <NavLink
                    href={it.href}
                    aria-current={it.label === activeLabel ? 'page' : undefined}
                    className={`relative flex min-h-[36px] items-center gap-3 rounded-[10px] px-3 py-1.5 text-[15.5px] leading-[1.5] ${it.label === activeLabel ? 'font-bold' : 'hover:bg-[#f1f3ed]'
                      }`}
                    style={{
                      color: ink,
                      background: it.label === activeLabel ? '#eaf4b5' : undefined,
                      boxShadow: it.label === activeLabel ? 'inset 3px 0 0 0 #252820' : undefined,
                    }}
                  >
                    <Icon n={it.icon} size={21} />
                    <span className="whitespace-nowrap">{it.label}</span>
                  </NavLink>
                )}
              </li>
            ))}
          </ul>
        </nav>
      ))}

      <div className="mt-2 border-t pt-2" style={{ borderColor: lineSoft }}>
        <NavLink
          href="/account"
          className="flex min-h-[36px] items-center gap-3 rounded-[10px] px-3 py-1.5 text-[15.5px] hover:bg-[#f1f3ed]"
          style={{ color: ink }}
        >
          <Icon n={17} size={21} />
          Settings
        </NavLink>
      </div>

      <div className="mt-2 border-t px-2 pt-3" style={{ borderColor: lineSoft }}>
        <NavLink href="/billing/orders" className="text-[14px] font-semibold leading-[1.5] underline" style={{ color: ink }}>
          Usage &amp; billing
        </NavLink>
      </div>
      {note && (
        <div role="status" className="fixed bottom-16 left-5 z-[60] rounded-[10px] border bg-white px-4 py-3 text-[14px] font-medium shadow-[0_10px_25px_rgba(0,0,0,0.08)]" style={{ borderColor: line, color: ink }}>
          {note}
        </div>
      )}
    </>
  );

  return (
    <>
      <aside
        aria-label="Project navigation"
        className="sticky top-[76px] hidden w-[248px] shrink-0 flex-col gap-1.5 self-start overflow-y-auto overscroll-contain overflow-x-hidden border-r bg-white px-[18px] pb-6 pt-4 lg:static lg:flex lg:h-full"
        style={{ borderColor: line, maxHeight: `calc(${100 / ZOOM}vh - 76px)` }}
      >
        {sidebarInner}
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/40"
          />
          <aside
            aria-label="Mobile project navigation"
            className="relative z-10 flex h-full w-[280px] max-w-[85vw] flex-col gap-1.5 overflow-y-auto bg-white px-[18px] pb-6 pt-4 shadow-xl"
            onClick={(e) => {
              if ((e.target as HTMLElement).closest('a')) onCloseMobile?.();
            }}
          >
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[12px] font-bold uppercase tracking-wider" style={{ color: inkMuted }}>
                Menu
              </span>
              <button
                type="button"
                aria-label="Close menu"
                onClick={onCloseMobile}
                className="flex size-8 items-center justify-center rounded-lg text-lg font-bold hover:bg-[#f1f3ed]"
                style={{ color: ink }}
              >
                ×
              </button>
            </div>
            {sidebarInner}
          </aside>
        </div>
      )}
    </>
  );
}

/* ------------------------------- Header ------------------------------ */

function Header({ user, onOpenMenu }: { user: AuthUser; onOpenMenu?: () => void }) {
  return (
    <header className="sticky top-0 z-20 flex h-[76px] shrink-0 items-center gap-3 border-b bg-white px-4 sm:gap-[18px] sm:px-7" style={{ borderColor: line }}>
      {onOpenMenu && (
        <button
          type="button"
          onClick={onOpenMenu}
          aria-label="Open navigation menu"
          className="flex size-10 shrink-0 items-center justify-center rounded-[10px] border hover:bg-[#f1f3ed] lg:hidden"
          style={{ borderColor: line, color: ink }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line x1="4" y1="6" x2="20" y2="6" />
            <line x1="4" y1="12" x2="20" y2="12" />
            <line x1="4" y1="18" x2="20" y2="18" />
          </svg>
        </button>
      )}
      <NavLink href="/dashboard" aria-label="Zoiko Domains home" className="block h-6 w-[170px] shrink-0 sm:w-[204.8px]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`${A}/logo.png`} alt="Zoiko Domains" className="h-6 w-auto max-w-none" />
      </NavLink>
      <span className="hidden h-[34px] w-px shrink-0 sm:block" style={{ background: line }} />
      <div className="hidden shrink-0 items-center gap-3 md:flex">
        <span className="relative inline-flex" style={{ color: ink }}>
          <span className={`${montserrat.className} text-[28px] font-extrabold leading-none tracking-[-0.56px]`}>Zalfie</span>
          <span className={`${montserrat.className} absolute -right-3 top-0 text-[11px] font-bold leading-none`}>™</span>
        </span>
        <span className="pl-3 text-[17px] leading-[25.5px]" style={{ color: inkSoft }}>
          Digital Development &amp; Operations
        </span>
      </div>
      <div className="flex-1" />
      <div className="flex shrink-0 items-center gap-1.5">
        <NavLink href="/notifications" aria-label="Notifications" className="flex size-11 items-center justify-center rounded-[10px] hover:bg-[#f1f3ed]">
          <Icon n={1} size={22} />
        </NavLink>
        <NavLink href="/support" className="flex h-11 items-center rounded-[10px] px-3 text-[16px] font-semibold hover:bg-[#f1f3ed]" style={{ color: ink }}>
          Help
        </NavLink>
        <NavLink
          href="/account"
          aria-label={`Account: ${user.displayName || user.email}`}
          title={user.displayName || user.email}
          className="ml-1.5 flex size-11 items-center justify-center rounded-full text-[15px] font-extrabold"
          style={{ background: '#d8ec36', color: ink }}
        >
          {initialsOf(user)}
        </NavLink>
      </div>
    </header>
  );
}

/* ------------------------------ Small parts -------------------------- */

function Stat({ label, value, first, href }: { label: string; value: string; first?: boolean; href: string }) {
  return (
    <NavLink
      href={href}
      className={`flex min-w-0 flex-col justify-center px-4 py-4 hover:bg-[#fbfcf9] sm:px-6 sm:py-5 border-t border-l lg:border-t-0 [&:nth-child(-n+2)]:border-t-0 [&:nth-child(odd)]:border-l-0 lg:[&:nth-child(odd)]:border-l ${first ? 'lg:border-l-0' : ''}`}
      style={{ borderColor: lineSoft }}
    >
      <span className="text-[14px] leading-[20px] sm:text-[15px] sm:leading-[22.5px]" style={{ color: inkSoft }}>
        {label}
      </span>
      <span className={`${heading} truncate text-[24px] leading-[1.2] tracking-[-0.3px] sm:text-[30px]`} style={{ color: ink }}>
        {value}
      </span>
    </NavLink>
  );
}

function HealthRow({ icon, title, sub, pill, first, href }: { icon: number; title: string; sub: string; pill: React.ReactNode; first?: boolean; href: string }) {
  return (
    <li className={first ? '' : 'border-t'} style={{ borderColor: lineSoft }}>
      <NavLink href={href} className="flex w-full items-center gap-3.5 rounded-[12px] px-3.5 py-3 text-left hover:bg-[#fbfcf9]">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px]" style={{ background: '#f4f5ef' }}>
          <Icon n={icon} size={21} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[16.5px] font-bold leading-[1.5]" style={{ color: ink }}>
            {title}
          </span>
          <span className="block break-words text-[14.5px] leading-[1.5]" style={{ color: inkSoft }}>
            {sub}
          </span>
        </span>
        {pill}
        <Icon n={26} size={20} />
      </NavLink>
    </li>
  );
}

function ActivityRow({ icon, strong, rest, sub, last, href }: { icon: number; strong: string; rest: string; sub: string; last?: boolean; href: string }) {
  return (
    <li className={`border-t ${last ? 'border-b' : ''}`} style={{ borderColor: lineSoft }}>
      <NavLink href={href} className="grid grid-cols-[36px_1fr] items-center gap-x-3.5 py-[11px] hover:bg-[#fbfcf9]">
        <span className="row-span-2 flex size-9 items-center justify-center">
          <Icon n={icon} size={21} />
        </span>
        <p className="text-[16px] leading-6" style={{ color: ink }}>
          <span className="font-bold">{strong}</span>
          <span>{rest}</span>
        </p>
        <p className="text-[13.5px] leading-[1.5]" style={{ color: inkMuted }}>
          {sub}
        </p>
      </NavLink>
    </li>
  );
}

/* -------------------------------- Page ------------------------------- */

interface Loaded {
  user: AuthUser;
  domains: ManagedDomainDto[];
}

export function ProjectOverview() {
  const router = useRouter();
  const params = useSearchParams();
  const wantedId = params.get('domainId');

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [site, setSite] = useState<StarterPageStateResponse | null>(null);
  const [siteError, setSiteError] = useState(false);
  const [siteLoading, setSiteLoading] = useState(false);
  const [question, setQuestion] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // 1. Who is signed in, and which domains they own.
  useEffect(() => {
    let active = true;
    void (async () => {
      const session = await authAdapter.getSession().catch(() => null);
      if (!active) return;
      if (!session || !session.emailVerified) {
        router.replace('/login');
        return;
      }
      if (!session.onboardingCompleted) {
        router.replace('/onboarding');
        return;
      }
      const domains = await listManagedDomains().catch(() => [] as ManagedDomainDto[]);
      if (!active) return;
      setLoaded({ user: session, domains });
    })();
    return () => {
      active = false;
    };
  }, [router]);

  const domain = useMemo(() => {
    if (!loaded) return null;
    return (
      loaded.domains.find((d) => d.domainId === wantedId) ??
      loaded.domains.find((d) => d.lifecycleState === 'ACTIVE') ??
      loaded.domains[0] ??
      null
    );
  }, [loaded, wantedId]);
  const selectedId = domain?.domainId ?? null;

  // 2. The website for the chosen domain.
  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    setSiteLoading(true);
    setSiteError(false);
    setSite(null);
    getStarterPage(selectedId)
      .then((s) => {
        if (active) setSite(s);
      })
      .catch(() => {
        if (active) setSiteError(true);
      })
      .finally(() => {
        if (active) setSiteLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedId]);

  if (!loaded) {
    return (
      <div className={`${inter.className} flex min-h-screen items-center justify-center`} style={{ background: '#f1f3ed' }}>
        <Loader label="Loading Website Builder..." />
      </div>
    );
  }

  const { user, domains } = loaded;
  const workspaceName = user.companyName?.trim() || user.displayName?.trim() || user.email;
  const builderHref = editorHref(selectedId);
  const domainHref = selectedId ? `/domains/${selectedId}` : '/domains';
  const page = site?.page ?? null;
  const live = Boolean(page && page.status === 'PUBLISHED' && !page.suspended);
  const connection = site?.connection ?? null;
  const connected = connection?.state === 'CONNECTED';
  const siteName = page?.draft.siteTitle || domain?.nameULabel || '';
  const previewHtml = (live ? site?.publishedHtml : null) ?? site?.previewHtml ?? null;

  const daysToRenew = domain?.expiresAt ? Math.ceil((new Date(domain.expiresAt).getTime() - Date.now()) / 86_400_000) : null;
  const siteStatusLabel = !page ? 'Not started' : page.suspended ? 'Disabled' : live ? 'Live' : 'Draft';
  const siteTone: Tone = page?.suspended ? 'amber' : live ? 'green' : !page ? 'grey' : 'amber';

  function selectDomain(id: string) {
    router.replace(`/website-builder?domainId=${encodeURIComponent(id)}`);
  }

  /* No domains yet */
  if (!domain) {
    return (
      <div className={`${inter.className} flex min-h-screen flex-col`} style={{ background: '#f1f3ed', color: ink }}>
        <Header user={user} />
        <main className="mx-auto flex w-full max-w-[720px] flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
          <h1 className={`${heading} text-[30px] leading-[1.2]`}>Add a domain to start your website</h1>
          <p className="text-[17px] leading-[25.5px]" style={{ color: inkSoft }}>
            The Website Builder makes a single-page homepage for one of your domains. You don’t have a domain yet.
          </p>
          <DarkButton href="/domains/search">Find a domain</DarkButton>
        </main>
      </div>
    );
  }

  /* Alert (only shown when there is something real to flag) */
  let alert: { title: string; body: string; linkLabel: string; href: string } | null = null;
  if (page?.suspended) {
    alert = {
      title: 'This website is disabled',
      body: 'It is not visible to visitors. Contact support for help.',
      linkLabel: 'Contact support',
      href: '/support?tab=contact',
    };
  } else if (live && connection && !connected) {
    alert = {
      title: 'Your domain is not pointing to your website yet',
      body: connection.message,
      linkLabel: 'Fix connection',
      href: domainHref,
    };
  } else if (page?.hasUnpublishedChanges) {
    alert = {
      title: 'You have unpublished changes',
      body: `Draft version ${page.draftVersion} has changes visitors can’t see yet.`,
      linkLabel: 'Open editor',
      href: builderHref,
    };
  }

  /* Next action */
  let next: { title: string; body: string; button: string; href: string };
  if (!page) {
    next = { title: 'Create your website', body: `Build a single-page homepage for ${domain.nameULabel}.`, button: 'Start building', href: builderHref };
  } else if (page.suspended) {
    next = { title: 'Contact support', body: 'This website is disabled. Support can tell you what to do next.', button: 'Contact support', href: '/support?tab=contact' };
  } else if (page.hasUnpublishedChanges || !live) {
    next = {
      title: live ? 'Draft changes ready for review' : 'Publish your website',
      body: live
        ? `Changes in draft version ${page.draftVersion}. The live version stays online while you review.`
        : 'Your draft is saved. Review it and publish when you are happy.',
      button: live ? 'Review draft' : 'Open editor',
      href: builderHref,
    };
  } else if (!connected) {
    next = { title: 'Connect your domain', body: connection?.message ?? 'Point your domain at your website.', button: 'Connect domain', href: domainHref };
  } else {
    next = { title: 'Everything is up to date', body: 'Your website is live and has no unpublished changes.', button: 'Edit website', href: builderHref };
  }

  /* Suggestion */
  const suggestion =
    page && !page.draft.contactForm
      ? { title: 'Add a contact form', body: 'Let visitors send you a message from your website.' }
      : { title: 'Refine your page', body: 'Use the chat in the editor to change the headline, colours or layout.' };

  const activity: Array<{ icon: number; strong: string; rest: string; sub: string; href: string }> = [];
  if (page) {
    activity.push({ icon: 24, strong: 'Draft saved', rest: ` · ${fmtDateTime(page.draftUpdatedAt)}`, sub: `Draft version ${page.draftVersion}`, href: builderHref });
    if (page.publishedAt) {
      activity.push({ icon: 29, strong: 'Website published', rest: ` · ${fmtDate(page.publishedAt)}`, sub: 'Live for visitors', href: builderHref });
    }
  }
  if (domain.expiresAt) {
    activity.push({ icon: 30, strong: `${domain.nameULabel} renews`, rest: ` · ${fmtDate(domain.expiresAt)}`, sub: domain.autoRenew ? 'Auto-renew is on' : 'Auto-renew is off', href: '/renewals' });
  }

  return (
    <div className={`${inter.className} flex flex-col overflow-x-clip bg-white`} style={{ color: ink, ...windowStyle }}>
      <div className="flex flex-1 flex-col" style={{ background: '#f1f3ed' }}>
        <Header user={user} onOpenMenu={() => setMobileNavOpen(true)} />
        <div className="flex flex-1">
          <Sidebar
            workspaceName={workspaceName}
            domains={domains}
            selectedId={selectedId}
            onSelect={selectDomain}
            builderHref={builderHref}
            domainHref={domainHref}
            activeLabel="Overview"
            projectCategory={page?.draft?.category ?? page?.published?.category ?? null}
            mobileOpen={mobileNavOpen}
            onCloseMobile={() => setMobileNavOpen(false)}
          />
          <main className="flex min-w-0 flex-1 flex-col gap-2.5 px-4 pb-10 pt-[22px] sm:px-8">
            {/* Title row */}
            <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-5 pb-2">
              <div className="flex min-w-0 flex-col gap-0.5">
                <div className="flex flex-wrap items-center gap-3.5">
                  <h1 className={`${heading} break-words text-[34px] leading-[1.15] tracking-[-0.68px]`} style={{ color: ink }}>
                    {siteName}
                  </h1>
                  <Pill tone={siteTone}>{siteStatusLabel}</Pill>
                </div>
                <p className="pt-px text-[17px] leading-[25.5px]">{domain.nameALabel}</p>
                <p className="text-[13.5px] leading-[1.5]" style={{ color: inkMuted }}>
                  Domain status: {domain.lifecycleState.toLowerCase().replace(/_/g, ' ')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const el = document.getElementById('zalfie-ask');
                    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    el?.focus();
                  }}
                  className="inline-flex min-h-12 items-center justify-center gap-[9px] rounded-[10px] border bg-white px-[22px] py-[11px] text-[16px] leading-6 hover:bg-[#fbfcf9]"
                  style={{ borderColor: '#b9bfb0' }}
                >
                  <Icon n={18} size={18} />
                  Ask Zalfie
                </button>
                {live && (
                  <a
                    href={`https://${domain.nameALabel}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-12 items-center justify-center gap-[9px] rounded-[10px] border bg-white px-[22px] py-[11px] text-[16.5px] font-bold leading-[1.5] hover:bg-[#fbfcf9]"
                    style={{ borderColor: '#b9bfb0' }}
                  >
                    View live site
                    <Icon n={19} size={18} />
                  </a>
                )}
                <NavLink
                  href={builderHref}
                  className="inline-flex min-h-12 items-center justify-center rounded-[10px] px-[22px] py-[11px] text-[16.5px] font-bold leading-[1.5] text-white"
                  style={{ background: ink }}
                >
                  Edit website
                </NavLink>
              </div>
            </div>

            {/* Alert */}
            {alert && (
              <div role="region" aria-label="Notice" className="rounded-[14px] border" style={{ background: '#fdf2cf', borderColor: '#f0d98a' }}>
                <div className="flex flex-wrap items-center gap-4 px-[22px] py-3.5">
                  <Icon n={20} size={26} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[18px] font-bold leading-[1.5]">{alert.title}</p>
                    <p className="text-[14.5px] leading-[1.5]" style={{ color: inkSoft }}>
                      {alert.body}
                    </p>
                  </div>
                  <NavLink href={alert.href} className="text-[16px] leading-[1.5] underline decoration-[1.5px]">
                    {alert.linkLabel}
                  </NavLink>
                </div>
              </div>
            )}

            {/* Stats (real figures from the account) */}
            <section className="grid grid-cols-2 overflow-hidden rounded-[14px] border bg-white lg:grid-cols-4" style={{ borderColor: line }} aria-label="Summary">
              <Stat first label="Your domains" value={String(domains.length)} href="/domains" />
              <Stat label="Website" value={siteStatusLabel} href={builderHref} />
              <Stat label="Draft version" value={page ? String(page.draftVersion) : '—'} href={builderHref} />
              <Stat label="Domain renews in" value={daysToRenew === null ? '—' : daysToRenew < 0 ? 'Expired' : `${daysToRenew} days`} href="/renewals" />
            </section>

            {siteLoading && (
              <div className="flex justify-center py-6">
                <Loader label="Loading website..." />
              </div>
            )}
            {siteError && !siteLoading && (
              <div className="rounded-[14px] border bg-white px-5 py-4 text-[15px]" style={{ borderColor: line }}>
                We couldn’t load this website just now. Reload the page to try again.
              </div>
            )}

            {!siteLoading && !siteError && (
              <>
                {/* Preview + health */}
                <div className="grid gap-[18px] pt-2 xl:grid-cols-[minmax(0,1.42fr)_minmax(0,1fr)]">
                  <Card className="self-start">
                    <div className="pb-3">
                      <CardTitle
                        title="Website preview"
                        aside={<Aside>{live ? `Live · published ${fmtDate(page?.publishedAt)}` : page ? 'Draft preview' : 'Nothing to preview yet'}</Aside>}
                      />
                    </div>
                    {previewHtml ? (
                      <div className="overflow-hidden rounded-[12px]" style={{ boxShadow: '0 0 0 1px #dde1d7, 0 10px 26px 0 #25282014' }}>
                        <div className="flex items-center gap-[7px] border-b px-3.5 py-[9px]" style={{ background: '#f3f4f0', borderColor: lineSoft }}>
                          {[0, 1, 2].map((d) => (
                            <span key={d} className="size-[11px] rounded-full" style={{ background: '#cdd1c6' }} />
                          ))}
                          <span className="ml-2.5 flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-full px-3 text-[14px] leading-[21px]" style={{ background: '#e7e9e2' }}>
                            <Icon n={22} size={13} />
                            <span className="truncate">{domain.nameALabel}</span>
                          </span>
                        </div>
                        <iframe title={`Preview of ${domain.nameALabel}`} sandbox="" srcDoc={previewHtml} className="block h-[360px] w-full border-0 bg-white" />
                      </div>
                    ) : (
                      <div className="flex h-[240px] flex-col items-center justify-center gap-3 rounded-[12px] border border-dashed text-center" style={{ borderColor: '#c9cec1' }}>
                        <p className="max-w-[320px] text-[15px]" style={{ color: inkSoft }}>
                          You haven’t built a website for {domain.nameULabel} yet.
                        </p>
                        <DarkButton href={builderHref}>Start building</DarkButton>
                      </div>
                    )}
                    {page && (
                      <div className="mt-3 flex flex-col gap-3 pb-1">
                        {live && (
                          <div className="flex flex-wrap items-center gap-2.5">
                            <Icon n={23} size={20} />
                            <span className="text-[15.5px] font-semibold leading-[1.5]">Live version</span>
                            <Pill tone="green">Live</Pill>
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-2.5 border-l pl-5" style={{ borderColor: line }}>
                          <Icon n={24} size={21} />
                          <span className="text-[15.5px] font-semibold leading-[1.5]">Draft version {page.draftVersion}</span>
                          {page.hasUnpublishedChanges || !live ? <Pill tone="amber">Unpublished changes</Pill> : <Pill tone="green">Up to date</Pill>}
                        </div>
                      </div>
                    )}
                  </Card>

                  <div className="flex min-w-0 flex-col gap-[18px] self-start">
                    <Card className="flex flex-col gap-3">
                      <CardTitle title="Project health" aside={<Aside>Checked just now</Aside>} />
                      <ul className="flex flex-col rounded-[12px] border" style={{ borderColor: lineSoft }}>
                        <HealthRow
                          first
                          href={domainHref}
                          icon={25}
                          title="Domain"
                          sub={domain.nameALabel}
                          pill={domain.lifecycleState === 'ACTIVE' ? <Pill tone="green">Active</Pill> : <Pill tone="amber">{domain.lifecycleState.toLowerCase().replace(/_/g, ' ')}</Pill>}
                        />
                        <HealthRow
                          href={domainHref}
                          icon={27}
                          title="Website connection"
                          sub={connection?.message ?? 'Publish your website to connect it.'}
                          pill={
                            connection === null ? (
                              <Pill tone="grey">Not set up</Pill>
                            ) : connected ? (
                              <Pill tone="green">Connected</Pill>
                            ) : connection.state === 'WAITING_FOR_DNS' ? (
                              <Pill tone="amber">Waiting for DNS</Pill>
                            ) : (
                              <Pill tone="grey">Unavailable</Pill>
                            )
                          }
                        />
                        <HealthRow
                          href="/renewals"
                          icon={28}
                          title="Renewal date"
                          sub={domain.expiresAt ? `Domain renews on ${fmtDate(domain.expiresAt)}.` : 'No renewal date yet.'}
                          pill={<Pill tone="grey">{domain.autoRenew ? 'Auto-renew on' : 'Auto-renew off'}</Pill>}
                        />
                      </ul>
                    </Card>

                    <Card className="flex flex-col gap-3">
                      <CardTitle title="Next action" />
                      <div className="flex flex-wrap items-center gap-3.5 rounded-[12px] border px-3.5 py-3" style={{ borderColor: lineSoft }}>
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px]" style={{ background: '#f4f5ef' }}>
                          <Icon n={8} size={21} />
                        </span>
                        <div className="min-w-[160px] flex-1">
                          <p className="text-[16.5px] font-bold leading-[1.5]">{next.title}</p>
                          <p className="text-[14.5px] leading-[1.5]" style={{ color: inkSoft }}>
                            {next.body}
                          </p>
                        </div>
                        <DarkButton href={next.href}>{next.button}</DarkButton>
                      </div>
                    </Card>
                  </div>
                </div>

                {/* Activity + suggestion */}
                <div className="grid gap-[18px] pt-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
                  <Card className="flex flex-col gap-3">
                    <CardTitle
                      title="Recent activity"
                      aside={
                        <NavLink href="/notifications" className="text-[16px] font-bold leading-[1.5] underline decoration-[1.5px]">
                          View history
                        </NavLink>
                      }
                    />
                    {activity.length === 0 ? (
                      <p className="text-[15px]" style={{ color: inkMuted }}>
                        Nothing yet. Activity appears here once you start building.
                      </p>
                    ) : (
                      <ul>
                        {activity.map((a, i) => (
                          <ActivityRow key={a.strong} last={i === activity.length - 1} {...a} />
                        ))}
                      </ul>
                    )}
                  </Card>

                  <section
                    className="flex flex-col gap-3 rounded-[14px] border px-5 py-[18px]"
                    style={{ borderColor: '#e3ee9e', background: 'linear-gradient(to bottom, #f7faea, #ffffff)' }}
                  >
                    <CardTitle title="Zalfie recommends" aside={<Aside>Suggestion</Aside>} />
                    <div className="flex flex-wrap items-center gap-3.5">
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px]" style={{ background: '#d8ec36' }}>
                        <Icon n={31} size={21} />
                      </span>
                      <div className="min-w-[160px] flex-1">
                        <p className="text-[16.5px] font-bold leading-[1.5]">{suggestion.title}</p>
                        <p className="text-[14.5px] leading-[1.5]" style={{ color: inkSoft }}>
                          {suggestion.body}
                        </p>
                      </div>
                      <DarkButton href={builderHref}>Open editor</DarkButton>
                    </div>
                    <form
                      className="flex items-center rounded-[10px] border bg-white p-1 pl-3.5"
                      style={{ borderColor: '#c9cec1' }}
                      onSubmit={(e) => {
                        e.preventDefault();
                        router.push(builderHref);
                      }}
                    >
                      <label className="sr-only" htmlFor="zalfie-ask">
                        Ask Zalfie about this project
                      </label>
                      <input
                        id="zalfie-ask"
                        type="text"
                        value={question}
                        onChange={(e) => setQuestion(e.target.value)}
                        placeholder="Ask Zalfie about this project..."
                        className="h-10 min-w-0 flex-1 bg-transparent text-[16px] outline-none"
                        style={{ color: ink }}
                      />
                      <button type="submit" aria-label="Open the editor chat" className="flex size-10 items-center justify-center rounded-[8px]" style={{ background: ink }}>
                        <Icon n={32} size={18} />
                      </button>
                    </form>
                    <p className="text-[13.5px] leading-[1.5]" style={{ color: inkMuted }}>
                      Suggestions need your approval. Nothing is published, changed in DNS or paid for without you.
                    </p>
                  </section>
                </div>
              </>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}

/* ------------------------- Editor inside this window ------------------------- */

/** The Website Builder editor, framed by the same header and menu as the overview. */
export function BuilderWindowEditor() {
  const router = useRouter();
  const params = useSearchParams();
  const wantedId = params.get('domainId');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      const session = await authAdapter.getSession().catch(() => null);
      if (!active) return;
      if (!session || !session.emailVerified) {
        router.replace('/login');
        return;
      }
      if (!session.onboardingCompleted) {
        router.replace('/onboarding');
        return;
      }
      const domains = await listManagedDomains().catch(() => [] as ManagedDomainDto[]);
      if (active) setLoaded({ user: session, domains });
    })();
    return () => {
      active = false;
    };
  }, [router]);

  const notify = React.useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-4), { id, ...toast }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), toast.type === 'error' ? 6000 : 4000);
  }, []);

  const ctx = useMemo(
    () =>
      loaded
        ? {
          user: loaded.user,
          notifications: [],
          unreadCount: 0,
          refreshNotifications: async () => { },
          refreshUser: async () => { },
          notify,
          pendingVerifications: [],
          refreshVerifications: async () => { },
        }
        : null,
    [loaded, notify],
  );

  if (!loaded || !ctx) {
    return (
      <div className={`${inter.className} flex min-h-screen items-center justify-center`} style={{ background: '#f1f3ed' }}>
        <Loader label="Loading Website Builder..." />
      </div>
    );
  }

  const { user, domains } = loaded;
  const selected = domains.find((d) => d.domainId === wantedId) ?? null;
  const selectedId = selected?.domainId ?? wantedId;

  return (
    <PortalContext.Provider value={ctx}>
      <div className={`${inter.className} flex flex-col overflow-x-clip bg-white lg:fixed lg:inset-0 lg:overflow-hidden`} style={{ color: ink }}>
        <div className="flex min-h-0 flex-1 flex-col lg:h-full lg:overflow-hidden" style={{ background: '#f1f3ed', zoom: ZOOM }}>
          <Header user={user} onOpenMenu={() => setMobileNavOpen(true)} />
          <div className="flex min-h-0 flex-1 lg:overflow-hidden">
            <Sidebar
              workspaceName={user.companyName?.trim() || user.displayName?.trim() || user.email}
              domains={domains}
              selectedId={selectedId}
              onSelect={(id) => router.replace(editorHref(id))}
              builderHref={editorHref(selectedId)}
              domainHref={selectedId ? `/domains/${selectedId}` : '/domains'}
              activeLabel="Editor"
              mobileOpen={mobileNavOpen}
              onCloseMobile={() => setMobileNavOpen(false)}
            />
            <main className="min-w-0 flex-1 px-4 pb-6 pt-[18px] sm:px-5 lg:h-full lg:overflow-hidden">
              <div className="lg:h-full" style={{ zoom: EDITOR_ZOOM }}>
                <WebsiteBuilderWorkspace initialDomainId={selectedId ?? undefined} />
              </div>
            </main>
          </div>
        </div>
        <div aria-live="polite" className="fixed bottom-4 left-4 right-4 z-50 flex flex-col gap-2.5 sm:left-auto sm:right-5 sm:w-[360px]">
          {toasts.map((t) => (
            <div
              key={t.id}
              role={t.type === 'error' ? 'alert' : 'status'}
              className={`flex items-start gap-3 rounded-[10px] border bg-white px-4 py-3 text-[13.5px] font-medium shadow-[0_10px_25px_rgba(0,0,0,0.08)] ${t.type === 'error' ? 'border-[#fecaca] text-[#991b1b]' : t.type === 'success' ? 'border-[#a7f3d0] text-[#065f46]' : 'border-[#e5e5e5] text-[#171717]'
                }`}
            >
              <p className="flex-1 leading-[19px]">{t.message}</p>
              <button type="button" aria-label="Dismiss" onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}>
                ×
              </button>
            </div>
          ))}
        </div>
      </div>
    </PortalContext.Provider>
  );
}
