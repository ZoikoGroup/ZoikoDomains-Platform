'use client';

import React from 'react';
import Link from 'next/link';

interface AuthPageShellProps {
  children: React.ReactNode;
}

const HERO_FEATURES = [
  { icon: '/figma-signin/icon-find-register.svg', top: 'Find & Register', bottom: 'Domains' },
  { icon: '/figma-signin/icon-dns-management.svg', top: 'Powerful DNS', bottom: 'Management' },
  { icon: '/figma-signin/icon-security-protection.svg', top: 'Built-in Security', bottom: '& Protection' },
  { icon: '/figma-signin/icon-easy-transfers.svg', top: 'Easy Transfers', bottom: '& Domain Lock' },
  { icon: '/figma-signin/icon-enterprises.svg', top: 'For Individuals,', bottom: 'Businesses & Enterprises' },
];

const TRUST_ITEMS = [
  'Transparent Pricing',
  'Reliable Infrastructure',
  'Domain Protection',
  'Simple Management',
  'World-class Support',
];

const LAPTOP_BARS = [
  { month: 'Jan', h1: 12, h2: 6 },
  { month: 'Feb', h1: 16, h2: 8 },
  { month: 'Mar', h1: 23, h2: 12 },
  { month: 'Apr', h1: 29, h2: 15 },
  { month: 'May', h1: 32, h2: 17 },
  { month: 'Jun', h1: 44, h2: 24 },
  { month: 'Jul', h1: 40, h2: 22 },
  { month: 'Aug', h1: 23, h2: 12 },
  { month: 'Sep', h1: 48, h2: 27 },
  { month: 'Oct', h1: 32, h2: 17 },
  { month: 'Nov', h1: 37, h2: 20 },
  { month: 'Dec', h1: 40, h2: 22 },
];

function MiniBrandLogo({ size = 'md' }: { size?: 'md' | 'sm' }) {
  const isSm = size === 'sm';
  return (
    <span className={`inline-flex items-center select-none ${isSm ? 'text-[13px] tracking-[-0.3px]' : 'text-[15px] tracking-[-0.34px]'}`}>
      <span className="font-extrabold text-[#1c1c1c]">Z</span>
      <img
        src={isSm ? '/figma-signin/zoiko-o-mark-sm.svg' : '/figma-signin/zoiko-o-mark.svg'}
        alt=""
        className={isSm ? 'mx-[0.5px] h-[11px] w-[11px]' : 'mx-[0.5px] h-[12.5px] w-[12.5px]'}
      />
      <span className="font-extrabold text-[#2e7dd7]">i</span>
      <span className="font-extrabold text-[#1c1c1c]">KO</span>
      <span className="ml-[2.5px] font-medium text-[#1c1c1c]">Domains</span>
      <span className="ml-[1px] self-start text-[5px] font-normal text-[#1c1c1c]">™</span>
    </span>
  );
}

export function AuthPageShell({ children }: AuthPageShellProps) {
  return (
    <main data-no-ui-zoom className="relative flex min-h-screen w-full items-center justify-center overflow-x-hidden bg-[#050803] text-[#f4f4f0] lg:h-screen lg:overflow-hidden">
      {/* Radial + conic chartreuse ambient background */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 65% 60% at 58% 45%, rgba(140,200,20,0.45) 0%, rgba(100,155,14,0.28) 28%, rgba(60,110,8,0.12) 55%, transparent 75%), radial-gradient(ellipse 45% 40% at 100% 30%, rgba(150,210,30,0.28) 0%, transparent 70%), radial-gradient(ellipse 50% 35% at 30% 100%, rgba(120,180,20,0.25) 0%, transparent 70%), linear-gradient(180deg, #0a0f06 0%, #070a04 100%)',
        }}
      />
      {/* Full-bleed glowing green dot-matrix globe background image */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <img
          src="/figma-signin/hero-bg-globe.png"
          alt=""
          className="h-full w-full object-cover object-center opacity-95"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent" />
      </div>

      {/* Main Responsive Container */}
      <div className="relative z-10 mx-auto grid w-full max-w-[1440px] items-center gap-6 px-4 py-5 sm:px-8 lg:h-full lg:grid-cols-[1.28fr_440px] lg:gap-6 lg:px-8 lg:py-3 xl:grid-cols-[1.32fr_460px] xl:px-[42px]">
        {/* Left Hero Column (Desktop) */}
        <section className="hidden min-w-0 flex-col justify-center gap-7 pr-2 lg:flex xl:gap-8 xl:pr-4">
          <div>
            {/* Eyebrow */}
            <div className="flex items-center gap-5">
              <span className="h-[2px] w-[24px] rounded-[3px] bg-[#c6e82a]" />
              <span className="text-[10px] font-normal uppercase tracking-[2.4px] text-[#e9ece3]">
                GLOBAL DOMAIN SERVICES PLATFORM
              </span>
            </div>

            {/* Hero Headline */}
            <h1 className="mt-3 text-[44px] font-extrabold leading-[0.98] tracking-[-1.8px] text-[#f4f4f0] xl:text-[54px] xl:tracking-[-2.2px] 2xl:text-[60px]">
              Your Place in the
              <br />
              <span className="text-[#cbef2a]">Digital World.</span>
            </h1>

            {/* Subtitle */}
            <p className="mt-3 max-w-[500px] text-[15px] font-medium leading-[1.25] tracking-[-0.2px] text-[#f0f2ea] xl:text-[17px]">
              Find, register, manage and protect your domains — for individuals, businesses and enterprises worldwide.
            </p>

            {/* 5 Feature Icons with Vertical Dividers */}
            <div className="mt-5 -ml-4 grid max-w-[610px] grid-cols-5 divide-x divide-[#ffffffbf] xl:-ml-5">
              {HERO_FEATURES.map((f, idx) => (
                <div
                  key={f.top}
                  className={`flex flex-col items-center text-center ${idx === 0 ? 'pr-2' : 'px-2'}`}
                >
                  <div className="mb-1 flex h-[34px] w-[34px] items-center justify-center">
                    <img src={f.icon} alt="" className="h-[28px] w-[28px] object-contain xl:h-[32px] xl:w-[32px]" />
                  </div>
                  <p className="text-[10px] font-medium leading-[14px] tracking-[-0.2px] text-[#f2f4ec] xl:text-[11px] xl:leading-[15px]">
                    {f.top}
                    <br />
                    {f.bottom}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Bottom Showcase: "A Trusted Domain Partner" on Left + Phone & Laptop Mockups on Right */}
          <div className="flex items-center justify-between gap-6 xl:gap-8">
            {/* LEFT: A Trusted Domain Partner */}
            <div className="shrink-0">
              <div className="border-l-[6px] border-[#84d100] pl-4">
                <h2 className="text-[26px] font-extrabold leading-[1.06] tracking-[-0.6px] text-[#f4f4f0] xl:text-[31px]">
                  A Trusted
                  <br />
                  Domain Partner
                </h2>
              </div>
              <ul className="mt-3.5 space-y-2">
                {TRUST_ITEMS.map((item) => (
                  <li key={item} className="flex items-center gap-2.5 whitespace-nowrap text-[14px] font-semibold leading-[1.4] text-[#f0f2ea] xl:text-[15.5px]">
                    <span className="flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full bg-[#c6e82a]">
                      <img src="/figma-signin/icon-check.svg" alt="" className="h-[11px] w-[11px]" />
                    </span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* RIGHT: Phone + Laptop cluster */}
            <div className="relative flex shrink-0 items-end">
              {/* Phone Mockup */}
              <div className="relative z-20 -mr-3 flex h-[215px] w-[116px] flex-col rounded-[22px] bg-[#0e0e0e] p-[5px] shadow-[0_16px_32px_rgba(0,0,0,0.6),inset_0_0_0_2px_#3a3a3a] xl:h-[245px] xl:w-[132px]">
                <div className="relative flex flex-1 flex-col overflow-hidden rounded-[17px] bg-[#f3f4ef] text-[#1a1a1a]">
                  <div className="mx-auto mt-[4px] h-[10px] w-[42px] rounded-[8px] bg-[#0e0e0e]" />
                  <div className="-mt-[8px] flex items-center justify-between px-2.5 text-[5.5px] font-semibold">
                    <span>9:41</span>
                    <span>▮▮ ◔ ▬</span>
                  </div>
                  <div className="px-2.5 pt-2">
                    <MiniBrandLogo size="sm" />
                  </div>
                  <div className="mt-2 flex-1 space-y-0.5 px-2">
                    {[
                      { icon: '/figma-signin/preview-search.svg', label: 'Find a Domain' },
                      { icon: '/figma-signin/mob-domains.svg', label: 'My Domains' },
                      { icon: '/figma-signin/mob-dns.svg', label: 'DNS & Security' },
                      { icon: '/figma-signin/mob-renewals.svg', label: 'Renewals' },
                      { icon: '/figma-signin/mob-transfers.svg', label: 'Transfers' },
                      { icon: '/figma-signin/mob-billing.svg', label: 'Billing' },
                    ].map((item) => (
                      <div key={item.label} className="flex items-center gap-1.5 px-1 py-[2.5px]">
                        <img src={item.icon} alt="" className="h-[10px] w-[10px] shrink-0" />
                        <span className="text-[7.5px] font-medium text-[#222] xl:text-[8px]">{item.label}</span>
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-3 border-t border-[#e5e5e5] bg-white px-1.5 py-1 text-center">
                    <div className="flex flex-col items-center">
                      <img src="/figma-signin/mob-tab-home.svg" alt="" className="h-[11px] w-[11px]" />
                      <span className="mt-0.5 text-[5.5px] font-medium text-[#2d7d1d]">Home</span>
                    </div>
                    <div className="flex flex-col items-center">
                      <img src="/figma-signin/mob-tab-renewals.svg" alt="" className="h-[11px] w-[11px]" />
                      <span className="mt-0.5 text-[5.5px] font-medium text-[#444]">Renewals</span>
                    </div>
                    <div className="flex flex-col items-center">
                      <img src="/figma-signin/mob-tab-support.svg" alt="" className="h-[11px] w-[11px]" />
                      <span className="mt-0.5 text-[5.5px] font-medium text-[#444]">Support</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Laptop Mockup */}
              <div className="relative z-10 flex flex-col items-center">
                <div className="flex h-[206px] w-[350px] flex-col rounded-t-[12px] rounded-b-[4px] bg-[#111] p-[7px] pb-[6px] shadow-[0_16px_40px_rgba(0,0,0,0.6),inset_0_0_0_2px_#3c3c3c] xl:h-[236px] xl:w-[400px]">
                  <div className="grid flex-1 grid-cols-[90px_1fr] grid-rows-[30px_1fr] overflow-hidden rounded-[4px] bg-[#f4f5f0]">
                    {/* Topbar */}
                    <div className="col-span-2 flex items-center gap-2 border-b border-[#e3e5dc] bg-white px-2.5">
                      <MiniBrandLogo />
                      <div className="mx-1 h-[14px] flex-1 rounded-[7px] bg-[#f0f1ec]" />
                      <img src="/figma-signin/preview-search.svg" alt="" className="h-[10px] w-[10px]" />
                      <img src="/figma-signin/preview-bell.svg" alt="" className="h-[10px] w-[10px]" />
                      <img src="/figma-signin/preview-settings.svg" alt="" className="h-[10px] w-[10px]" />
                      <span className="flex h-[14px] w-[14px] items-center justify-center rounded-full bg-[#1f5e20] text-[5.5px] font-bold text-white">
                        JS
                      </span>
                    </div>
                    {/* Sidebar */}
                    <div className="flex flex-col gap-0.5 bg-[#1e2c16] px-[6px] py-2">
                      <div className="flex items-center gap-1.5 rounded-[4px] bg-[#c9ec2a] px-1.5 py-[3.5px] text-[7.5px] font-semibold text-[#1a1a1a]">
                        <img src="/figma-signin/nav-overview.svg" alt="" className="h-[9px] w-[9px]" />
                        <span>Overview</span>
                      </div>
                      {[
                        { icon: '/figma-signin/nav-domains.svg', label: 'My Domains' },
                        { icon: '/figma-signin/nav-dns.svg', label: 'DNS' },
                        { icon: '/figma-signin/nav-security.svg', label: 'Security' },
                        { icon: '/figma-signin/nav-renewals.svg', label: 'Renewals' },
                        { icon: '/figma-signin/nav-transfers.svg', label: 'Transfers' },
                        { icon: '/figma-signin/nav-billing.svg', label: 'Billing' },
                      ].map((item) => (
                        <div key={item.label} className="flex items-center gap-1.5 px-1.5 py-[3.5px] text-[7.5px] font-semibold text-[#edefe6]">
                          <img src={item.icon} alt="" className="h-[9px] w-[9px]" />
                          <span>{item.label}</span>
                        </div>
                      ))}
                    </div>
                    {/* Dashboard Content */}
                    <div className="flex flex-col gap-1.5 px-2.5 py-2">
                      <div className="text-[10px] font-semibold text-[#1a1a1a]">My Domains</div>
                      <div className="grid grid-cols-4 gap-1">
                        {[
                          { icon: '/figma-signin/stat-active.svg', label: 'Active Domains', val: '12' },
                          { icon: '/figma-signin/stat-expiring.svg', label: 'Expiring Soon', val: '2' },
                          { icon: '/figma-signin/stat-autorenew.svg', label: 'Auto-Renew', val: '10' },
                          { icon: '/figma-signin/stat-protected.svg', label: 'Protected', val: '12' },
                        ].map((s) => (
                          <div key={s.label} className="flex flex-col items-center rounded-[4px] bg-white px-1 py-1 shadow-[0_1px_1px_rgba(0,0,0,0.08)]">
                            <img src={s.icon} alt="" className="h-[11px] w-[11px]" />
                            <span className="mt-0.5 text-[5.5px] font-medium text-[#555]">{s.label}</span>
                            <span className="text-[11px] font-bold leading-tight text-[#1a1a1a]">{s.val}</span>
                          </div>
                        ))}
                      </div>
                      {/* Domain Activity Chart */}
                      <div className="flex flex-1 flex-col justify-between rounded-[4px] bg-white px-2 py-1.5 shadow-[0_1px_1px_rgba(0,0,0,0.08)]">
                        <div className="flex items-center justify-between">
                          <span className="text-[7.5px] font-semibold text-[#1a1a1a]">Domain Activity</span>
                          <span className="text-[5.5px] font-medium text-[#444]">Last 12 months ⌄</span>
                        </div>
                        <div className="mt-1 flex items-end gap-1 pt-0.5">
                          <div className="flex h-[52px] flex-col justify-between pb-2.5 text-[5.5px] text-[#555]">
                            <span>20</span>
                            <span>10</span>
                            <span>5</span>
                            <span>0</span>
                          </div>
                          <div className="grid flex-1 grid-cols-12 items-end gap-0.5">
                            {LAPTOP_BARS.map((b) => (
                              <div key={b.month} className="flex flex-col items-center gap-0.5">
                                <div className="relative flex w-[8px] items-end justify-center rounded-t-[2px] bg-[#c8ef2e]/60" style={{ height: `${b.h1}px` }}>
                                  <div className="w-full rounded-t-[2px] bg-[#64b60b]" style={{ height: `${b.h2}px` }} />
                                </div>
                                <span className="text-[5.5px] text-[#333]">{b.month}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
                {/* Laptop Base */}
                <div className="flex h-[9px] w-[385px] justify-center rounded-b-[12px] bg-gradient-to-b from-[#c9cbc6] to-[#3b3b3b] xl:w-[440px]">
                  <div className="h-[3.5px] w-[66px] rounded-b-[5px] bg-[#777]" />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Mobile Brand Header */}
        <div className="flex flex-col items-center text-center lg:hidden">
          <Link href="/domains/search" className="inline-flex items-center gap-2">
            <span className="text-[10px] uppercase tracking-[2px] text-[#c6e82a]">
              GLOBAL DOMAIN SERVICES PLATFORM
            </span>
          </Link>
          <h1 className="mt-1.5 text-[30px] font-extrabold leading-[1.05] tracking-[-1px] text-[#f4f4f0] sm:text-[38px]">
            Your Place in the <span className="text-[#cbef2a]">Digital World.</span>
          </h1>
        </div>

        {/* Right Auth Card Column */}
        <section className="flex w-full flex-col items-center justify-center lg:items-end">
          {children}
        </section>
      </div>
    </main>
  );
}
