'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  CreditCard,
  Globe,
  Headphones,
  Lock,
  Mail,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { BrandMark } from '@/components/ui/BrandMark';
import { ThemeToggle } from '@/components/ThemeProvider';

interface DocSection {
  id: string;
  category: string;
  title: string;
  summary: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  highlights: string[];
  steps?: string[];
  table?: {
    headers: string[];
    rows: string[][];
  };
  cta?: { label: string; href: string };
}

const DOC_SECTIONS: DocSection[] = [
  {
    id: 'about',
    category: 'Getting Started',
    title: 'About Zoiko Domains',
    summary:
      'Zoiko Domains is a modern domain registration, DNS management, and lifecycle control platform built for individuals and businesses.',
    icon: BookOpen,
    highlights: [
      'Register and manage domains across major global and specialty extensions with transparent upfront registration and renewal pricing.',
      'Every domain includes CORE security features at $0: registrar transfer lock, 2-provider authoritative DNS, DNSSEC support, and eligible WHOIS privacy protection.',
      'Authorize-first payment protection ensures your card is only charged after the registry confirms your domain registration.',
    ],
    cta: { label: 'Find a Domain', href: '/domains/search' },
  },
  {
    id: 'account-onboarding',
    category: 'Getting Started',
    title: 'Account Setup & Verification',
    summary:
      'Create a personal or business workspace, verify your email via a 6-digit OTP code, and complete registrant contact details.',
    icon: ShieldCheck,
    highlights: [
      'Sign up with your email and a strong password (8+ characters, uppercase letter, and number).',
      'Verify your email address using the one-time verification code sent via email.',
      'Complete your registrant contact address (used for ICANN domain ownership and billing invoices).',
    ],
    steps: [
      'Open the Sign up page and choose Personal or Business account.',
      'Enter the 6-digit verification code sent to your email.',
      'Confirm your contact address and optionally configure two-factor authentication.',
    ],
    cta: { label: 'Open Account Settings', href: '/account' },
  },
  {
    id: 'search-checkout',
    category: 'Domains & Checkout',
    title: 'Domain Search, Cart & Checkout',
    summary:
      'Check live availability, compare extensions, configure registration terms, and download official PDF receipts.',
    icon: Globe,
    highlights: [
      'Search any brand or domain name to view live availability, standard vs. registry-premium pricing, and renewal rates.',
      'Add domains to your Cart with automatic renewal enabled by default (you can toggle it per domain at any time).',
      'Checkout uses authorize-first Stripe payments: if a registration fails, the payment hold is automatically released.',
      'View itemized invoices and download a print-ready PDF receipt from Billing & Orders.',
    ],
    cta: { label: 'Search Domains', href: '/domains/search' },
  },
  {
    id: 'dns-management',
    category: 'DNS & Websites',
    title: 'DNS Records, Nameservers & DNSSEC',
    summary:
      'Full DNS zone control including records, custom nameservers, child nameservers, DNSSEC, and immutable audit logs.',
    icon: Server,
    highlights: [
      'Create, edit, delete, reset, and restore DNS zone records directly from DNS & Security.',
      'Switch between Zoiko authoritative nameservers and custom third-party nameservers.',
      'Enable DNSSEC for your domains, with every change recorded in an immutable activity log.',
    ],
    table: {
      headers: ['Record Type', 'Typical Use'],
      rows: [
        ['A / AAAA', 'Point your domain or subdomain to an IPv4 or IPv6 server address'],
        ['CNAME', 'Alias a subdomain (such as www) to another hostname'],
        ['MX', 'Route incoming email to your mail provider or forwarding host'],
        ['TXT', 'Verify domain ownership and configure SPF, DKIM, and DMARC'],
        ['SRV / CAA / NS', 'Service discovery, certificate authority rules, and delegation'],
      ],
    },
    cta: { label: 'Open DNS & Security', href: '/dns-security' },
  },
  {
    id: 'websites-forwarding',
    category: 'DNS & Websites',
    title: 'Websites, Email & Forwarding',
    summary:
      'Connect domains to websites or email hosts and manage 301/302 domain forwarding and MX email routing.',
    icon: Mail,
    highlights: [
      'Use Connect a Website or Use Another Email Provider (under Connections) for guided DNS configuration.',
      'Create HTTP 301 (permanent) or 302 (temporary) domain redirect rules under Domain Forwarding.',
      'Manage MX mail routing records under Email Forwarding.',
    ],
    cta: { label: 'Open Websites & Email', href: '/connections' },
  },
  {
    id: 'renewals-transfers',
    category: 'Renewals & Transfers',
    title: 'Renewals, Recovery & Transfers',
    summary:
      'Keep registrations active with Auto-Renewal, recover deleted domains, and transfer domains into or out of Zoiko Domains.',
    icon: RefreshCw,
    highlights: [
      'Upcoming Renewals shows expiration dates and lets you renew any domain for additional years.',
      'Expired Domains lets you restore deleted domains in redemption or renew expired registrations.',
      'Auto-Renewal lets you toggle automatic renewal per domain in one place.',
      'Transfers supports both inbound transfers (using an EPP auth code) and outbound transfers (domain lock toggle + auth code retrieval).',
    ],
    cta: { label: 'Manage Renewals', href: '/renewals' },
  },
  {
    id: 'security-sessions',
    category: 'Account & Security',
    title: 'Security, Active Devices & Notifications',
    summary:
      'Protect your account with strong passwords, active device tracking, security alerts, and configurable email preferences.',
    icon: Lock,
    highlights: [
      'Change your password anytime from Account → Security (reusing your current password is blocked, and other active sessions are signed out automatically).',
      'Inspect every signed-in device—including browser/OS name, login timestamp, location, and IP—and revoke individual sessions remotely.',
      'Critical security OTPs, billing receipts, and domain expiry/transfer alerts are Always On; optional registration, DNS, and product alerts can be toggled under Notification Preferences.',
    ],
    cta: { label: 'Open Account Security', href: '/account?tab=security' },
  },
  {
    id: 'billing-support',
    category: 'Billing & Support',
    title: 'Billing, Refunds & Support',
    summary:
      'Access order receipts, payment protection details, billing/tax identity, and submit support or abuse tickets.',
    icon: CreditCard,
    highlights: [
      'Download official Zoiko Domains PDF receipts for any completed order.',
      'Domain registrations are final once confirmed; any failed registration automatically releases its payment hold (listed under Refunds & Credits).',
      'Submit support tickets or abuse reports and track their reference IDs under Help & Support.',
    ],
    cta: { label: 'Open Help & Support', href: '/support' },
  },
];

export default function DocsPage() {
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [activeId, setActiveId] = useState<string>('about');

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(DOC_SECTIONS.map((s) => s.category)))],
    [],
  );

  // Every word typed must appear somewhere in the section. Best matches come first:
  // title hits outrank category, summary, then body text and table cells.
  const filteredSections = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const inCategory = DOC_SECTIONS.filter((s) => selectedCategory === 'All' || s.category === selectedCategory);
    if (words.length === 0) return inCategory;
    const scored: Array<{ section: DocSection; score: number }> = [];
    for (const section of inCategory) {
      const title = section.title.toLowerCase();
      const category = section.category.toLowerCase();
      const summary = section.summary.toLowerCase();
      const body = [...section.highlights, ...(section.steps ?? []), ...(section.table ? [...section.table.headers, ...section.table.rows.flat()] : [])]
        .join(' ')
        .toLowerCase();
      let score = 0;
      let allFound = true;
      for (const w of words) {
        const hit = (title.includes(w) ? 10 : 0) + (category.includes(w) ? 4 : 0) + (summary.includes(w) ? 3 : 0) + (body.includes(w) ? 1 : 0);
        if (hit === 0) allFound = false;
        score += hit;
      }
      if (allFound) scored.push({ section, score });
    }
    return scored.sort((x, y) => y.score - x.score).map((x) => x.section);
  }, [query, selectedCategory]);

  // Keep the side menu on a section that is still in the results.
  useEffect(() => {
    if (filteredSections.length > 0 && !filteredSections.some((x) => x.id === activeId)) {
      setActiveId(filteredSections[0]!.id);
    }
  }, [filteredSections, activeId]);

  return (
    <div data-ui-zoom-off className="min-h-screen bg-[#f4f5f4] text-[#171717]">
      {/* Public Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-[#e5e5e5] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-5 sm:px-8">
          <div className="flex items-center gap-3">
            <Link href="/overview" className="flex items-center">
              <BrandMark size="sm" />
            </Link>
            <span className="hidden rounded-full bg-[#ecfccb] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#4d7c0f] sm:inline-flex">
              Help Center &amp; Docs
            </span>
          </div>

          <div className="flex items-center gap-4 text-[13px] font-medium">
            <Link href="/status" className="hidden text-[#525252] transition-colors hover:text-[#171717] sm:inline">
              Service Status
            </Link>
            <Link href="/support" className="hidden text-[#525252] transition-colors hover:text-[#171717] sm:inline">
              Support
            </Link>
            <ThemeToggle />
            <Link
              href="/overview"
              className="inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[#D8EC36] px-4 text-[13px] font-semibold text-[#181a15] transition-colors hover:bg-[#cbe028]"
            >
              <span>Open Portal</span>
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Banner */}
      <section className="relative overflow-hidden border-b border-[#252820] bg-[#181a15] text-white">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(216,236,54,0.16),transparent_55%)]"
        />
        <div className="relative mx-auto max-w-[1440px] px-5 py-10 sm:px-8 sm:py-12">
          <div className="grid items-center gap-8 lg:grid-cols-[1fr_340px]">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#D8EC36]/30 bg-[#D8EC36]/10 px-3 py-1 font-[family-name:var(--font-mono)] text-[11px] font-semibold uppercase tracking-[0.08em] text-[#D8EC36]">
                <Sparkles className="h-3 w-3" />
                Zoiko Domains Documentation
              </span>
              <h1 className="mt-3 text-[28px] font-semibold tracking-[-0.02em] sm:text-[36px]">
                Everything you need to manage domains with confidence
              </h1>
              <p className="mt-2 max-w-2xl text-[14.5px] leading-[22px] text-[#d4d4d8]">
                Explore step-by-step guides for domain search, checkout, DNS zones, forwarding,
                renewals, transfers, account security, and billing.
              </p>

              {/* Search Input */}
              <div className="mt-6 max-w-2xl">
                <div className="relative flex items-center">
                  <Search
                    className="pointer-events-none absolute left-3.5 h-4 w-4 text-[#737373]"
                    strokeWidth={2}
                  />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && filteredSections[0]) {
                        document.getElementById(filteredSections[0].id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }
                    }}
                    placeholder="Search documentation (e.g., DNS, transfer, PDF receipt, 2FA, auto-renew)..."
                    aria-label="Search documentation"
                    className="h-11 w-full rounded-[10px] border border-white/15 bg-white pl-10 pr-10 text-[13.5px] text-[#171717] shadow-sm placeholder:text-[#737373] focus:border-[#D8EC36] focus:outline-none"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      aria-label="Clear search"
                      className="absolute right-3 text-[#737373] hover:text-[#171717] cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Category Filter Pills */}
              <div className="mt-5 flex flex-wrap gap-2">
                {categories.map((cat) => {
                  const active = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`rounded-full px-3.5 py-1.5 text-[12.5px] font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#D8EC36] font-semibold text-[#181a15]'
                          : 'bg-white/10 text-[#e5e5e5] hover:bg-white/20'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Platform Highlights Card */}
            <div className="hidden rounded-[14px] border border-white/10 bg-white/[0.04] p-5 backdrop-blur-sm lg:block">
              <div className="font-[family-name:var(--font-mono)] text-[11px] font-semibold uppercase tracking-[0.08em] text-[#D8EC36]">
                Included with Every Domain
              </div>
              <ul className="mt-3.5 space-y-2.5 text-[13px] text-[#e5e5e5]">
                {[
                  'CORE Registrar Transfer Lock',
                  '2-Provider Authoritative DNS',
                  'DNSSEC Management',
                  'Authorize-First Stripe Protection',
                  'Downloadable Official PDF Receipts',
                ].map((feature) => (
                  <li key={feature} className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#D8EC36]" strokeWidth={2} />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* Main Docs Grid */}
      <div className="mx-auto grid max-w-[1440px] gap-6 px-5 py-8 sm:px-8 lg:grid-cols-[270px_1fr]">
        {/* Sticky Table of Contents */}
        <aside className="hidden lg:block">
          <div className="sticky top-24 rounded-[12px] border border-[#e5e5e5] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="px-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#737373]">
              On This Page
            </div>
            <nav aria-label="Documentation topics" className="mt-3 space-y-1">
              {filteredSections.map((sec) => {
                const Icon = sec.icon;
                const isActive = activeId === sec.id;
                return (
                  <a
                    key={sec.id}
                    href={`#${sec.id}`}
                    onClick={() => setActiveId(sec.id)}
                    className={`flex items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-[13px] transition-colors ${
                      isActive
                        ? 'bg-[#ecfccb]/70 font-semibold text-[#4d7c0f]'
                        : 'text-[#525252] hover:bg-[#f4f4f5] hover:text-[#171717]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
                    <span className="truncate">{sec.title}</span>
                  </a>
                );
              })}
            </nav>
          </div>
        </aside>

        {/* Articles */}
        <main className="space-y-5">
          {query.trim() && filteredSections.length > 0 && (
            <p className="text-[13px] text-[#525252]" role="status">
              {filteredSections.length} {filteredSections.length === 1 ? 'section matches' : 'sections match'} &ldquo;{query.trim()}&rdquo;, best match first.
            </p>
          )}
          {filteredSections.length === 0 ? (
            <div className="rounded-[12px] border border-[#e5e5e5] bg-white p-10 text-center">
              <p className="text-[15px] font-semibold text-[#171717]">
                No documentation matched &ldquo;{query}&rdquo;
              </p>
              <p className="mt-1 text-[13px] text-[#737373]">
                Try a different keyword or clear the category filter.
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setSelectedCategory('All');
                }}
                className="mt-4 inline-flex items-center rounded-[8px] bg-[#D8EC36] px-4 py-2 text-[13px] font-semibold text-[#181a15] hover:bg-[#cbe028] cursor-pointer"
              >
                Reset filters
              </button>
            </div>
          ) : (
            filteredSections.map((section) => {
              const Icon = section.icon;
              return (
                <article
                  key={section.id}
                  id={section.id}
                  onMouseEnter={() => setActiveId(section.id)}
                  className="scroll-mt-24 rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:border-[#d4d4d8]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#eeeeee] pb-4">
                    <div className="flex items-start gap-3.5">
                      <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-[#ecfccb] text-[#4d7c0f]">
                        <Icon className="h-4.5 w-4.5" strokeWidth={2} />
                      </span>
                      <div>
                        <div className="font-[family-name:var(--font-mono)] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#4d7c0f]">
                          {section.category}
                        </div>
                        <h2 className="mt-0.5 text-[18px] font-semibold text-[#171717]">
                          {section.title}
                        </h2>
                      </div>
                    </div>

                    {section.cta && (
                      <Link
                        href={section.cta.href}
                        className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-3.5 text-[12.5px] font-semibold text-[#171717] transition-colors hover:border-[#65a30d] hover:bg-[#ecfccb]/40 hover:text-[#4d7c0f]"
                      >
                        <span>{section.cta.label}</span>
                        <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
                      </Link>
                    )}
                  </div>

                  <p className="mt-4 text-[14px] leading-[22px] text-[#525252]">
                    {section.summary}
                  </p>

                  <ul className="mt-4 space-y-2.5 text-[13.5px]">
                    {section.highlights.map((item) => (
                      <li key={item} className="flex items-start gap-2.5">
                        <CheckCircle2
                          aria-hidden="true"
                          className="mt-0.5 h-4 w-4 shrink-0 text-[#65a30d]"
                          strokeWidth={2}
                        />
                        <span className="leading-[21px] text-[#404040]">{item}</span>
                      </li>
                    ))}
                  </ul>

                  {section.steps && (
                    <div className="mt-5 rounded-[10px] border border-[#eeeeee] bg-[#fafafa] p-4">
                      <div className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[#737373]">
                        Quick Steps
                      </div>
                      <ol className="mt-3 space-y-2.5 text-[13px] text-[#404040]">
                        {section.steps.map((step, idx) => (
                          <li key={step} className="flex items-start gap-2.5">
                            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#181a15] font-[family-name:var(--font-mono)] text-[11px] font-semibold text-[#D8EC36]">
                              {idx + 1}
                            </span>
                            <span className="pt-0.5">{step}</span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}

                  {section.table && (
                    <div className="mt-5 overflow-x-auto rounded-[10px] border border-[#eeeeee]">
                      <table className="w-full border-collapse text-left text-[13px]">
                        <thead>
                          <tr className="border-b border-[#eeeeee] bg-[#fafafa] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#737373]">
                            {section.table.headers.map((h) => (
                              <th key={h} className="px-4 py-2.5">
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#f4f4f5]">
                          {section.table.rows.map((row) => (
                            <tr key={row[0]}>
                              <td className="px-4 py-2.5 font-[family-name:var(--font-mono)] font-semibold text-[#171717]">
                                {row[0]}
                              </td>
                              <td className="px-4 py-2.5 text-[#525252]">{row[1]}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </article>
              );
            })
          )}

          {/* Bottom Help Callout */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-[12px] border border-[#e5e5e5] bg-[#181a15] p-6 text-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
            <div className="flex items-start gap-3.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-[#252820] text-[#D8EC36]">
                <Headphones className="h-5 w-5" strokeWidth={1.85} />
              </span>
              <div>
                <h2 className="text-[16px] font-semibold text-white">Still need help?</h2>
                <p className="mt-0.5 text-[13px] text-[#d4d4d8]">
                  Submit a support request directly from your account or check live platform status.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <Link
                href="/support?tab=contact"
                className="inline-flex h-9 items-center rounded-[8px] bg-[#D8EC36] px-4 text-[13px] font-semibold text-[#181a15] hover:bg-[#cbe028]"
              >
                Contact Support
              </Link>
              <Link
                href="/status"
                className="inline-flex h-9 items-center rounded-[8px] border border-white/20 bg-white/10 px-4 text-[13px] font-medium text-white hover:bg-white/15"
              >
                Service Status
              </Link>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
