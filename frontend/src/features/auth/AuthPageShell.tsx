'use client';

import React from 'react';
import Link from 'next/link';
import { BrandMark } from '@/components/ui/BrandMark';
import DotField from '@/components/ui/DotField';
import { ThemeToggle, useTheme } from '@/components/ThemeProvider';

interface AuthPageShellProps {
  children: React.ReactNode;
}

const FEATURES = [
  {
    iconSrc: '/figma-auth/icon-domain-management.png',
    labelTop: 'Domain',
    labelBottom: 'Management',
  },
  {
    iconSrc: '/figma-auth/icon-dns-control.png',
    labelTop: 'DNS',
    labelBottom: 'Control',
  },
  {
    iconSrc: '/figma-auth/icon-renewals-billing.png',
    labelTop: 'Renewals',
    labelBottom: '& Billing',
  },
  {
    iconSrc: '/figma-auth/icon-security-privacy.png',
    labelTop: 'Security',
    labelBottom: '& Privacy',
  },
];

export function AuthPageShell({ children }: AuthPageShellProps) {
  const { theme } = useTheme();

  return (
    <main className="relative flex min-h-screen items-stretch justify-center overflow-x-hidden bg-[#f6f8f4] px-4 pt-16 pb-6 sm:pt-12 lg:px-12 lg:py-2">
      {/* Whole Figma desktop light-mode background image */}
      <img
        src="/figma-auth/auth-bg.png"
        alt=""
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 hidden h-full w-full object-cover object-left-top [@media(min-aspect-ratio:16/9)]:object-contain [@media(min-aspect-ratio:16/9)]:object-left-bottom lg:block dark:hidden"
      />
      {/* Top-left Digital Citron diagonal accent (mobile & dark mode) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-10 h-16 w-16 bg-[#cff104] [clip-path:polygon(0_0,100%_0,0_100%)] sm:h-24 sm:w-24 lg:hidden dark:lg:block lg:h-28 lg:w-28"
      />

      {/* Top-right theme switcher */}
      <div className="fixed right-4 top-4 z-20">
        <ThemeToggle className="border border-[#e5e5e5] bg-white shadow-sm" />
      </div>

      {/* Subtle interactive dot-field backdrop (mobile & dark mode) */}
      <div className="pointer-events-none fixed inset-0 z-0 opacity-45 lg:hidden dark:lg:block" aria-hidden="true">
        <DotField
          lightMode={theme !== 'dark'}
          pattern="grid"
          dotRadius={1.15}
          dotSpacing={22}
          gradientFrom="#252820"
          gradientTo="#65a30d"
          gradientAngle={135}
          glowColor="#65a30d"
          glowRadius={150}
          glowIntensity={0.28}
          baseOpacity={0.14}
          opacity={0.55}
          cursorRadius={180}
          bulgeStrength={0.30}
          interactive={true}
          holdToZoom={false}
          intro={false}
        />
      </div>

      {/* Split-screen container */}
      <div className="relative z-10 mx-auto grid w-full max-w-[1260px] items-center gap-10 lg:grid-cols-[1.06fr_0.94fr] lg:gap-12">
        {/* Left Hero Spacer in Light Mode (uses whole auth-bg.png) / Full Hero in Dark Mode */}
        <div className="hidden lg:block dark:hidden" aria-hidden="true" />
        <section className="hidden h-full flex-col justify-between pt-6 dark:lg:flex">
          <div>
            <Link href="/domains/search" className="inline-flex items-center">
              <img
                src="/figma-auth/zoiko-logo.png"
                alt="Zoiko Domains"
                className="h-[34px] w-auto dark:hidden"
              />
              <span className="hidden dark:inline-flex">
                <BrandMark size="md" />
              </span>
            </Link>

            <h1 className="mt-7 text-[48px] font-extrabold leading-[1.06] tracking-[-0.03em] text-[#0e1a12] xl:text-[54px]">
              Manage and Protect
              <br />
              Your Digital Identity
              <span className="text-[#cff104]">.</span>
            </h1>

            <p className="mt-4 text-[16.5px] font-normal leading-[25px] text-[#4b564d]">
              Sign in to manage domains, DNS, renewals, billing,
              <br />
              transfers, and security settings in one secure place.
            </p>

            {/* 4 Extracted Figma Duotone Feature Icons with hairline dividers */}
            <div className="mt-8 grid max-w-[540px] grid-cols-4 divide-x divide-[#d5dad2]">
              {FEATURES.map(({ iconSrc, labelTop, labelBottom }) => (
                <div key={labelTop} className="flex flex-col items-center px-2 text-center">
                  <img
                    src={iconSrc}
                    alt={`${labelTop} ${labelBottom}`}
                    className="h-11 w-11 object-contain dark:invert dark:hue-rotate-180"
                  />
                  <span className="mt-2.5 text-[13.5px] font-bold leading-[17px] text-[#0e1a12]">
                    {labelTop}
                    <br />
                    {labelBottom}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <img
            src="/figma-auth/hero-globe.png"
            alt=""
            aria-hidden="true"
            className="pointer-events-none mt-auto w-full max-w-[600px] select-none object-contain object-bottom"
          />
        </section>

        {/* Right Auth Card Column */}
        <section className="flex w-full flex-col items-center justify-center pb-4 lg:items-end lg:pb-0">
          {children}

          <nav
            aria-label="Auth footer links"
            className="mt-[10px] flex w-full max-w-[583px] flex-wrap items-center justify-center gap-x-[20px] gap-y-1 text-[14.5px] text-[#1e2a21]"
          >
            <Link href="/docs" className="hover:text-[#0e1a12] hover:underline">
              Privacy
            </Link>
            <span aria-hidden="true" className="text-[#9aa39b]">|</span>
            <Link href="/docs" className="hover:text-[#0e1a12] hover:underline">
              Terms
            </Link>
            <span aria-hidden="true" className="text-[#9aa39b]">|</span>
            <Link href="/status" className="hover:text-[#0e1a12] hover:underline">
              Security
            </Link>
            <span aria-hidden="true" className="text-[#9aa39b]">|</span>
            <Link href="/support" className="hover:text-[#0e1a12] hover:underline">
              Help
            </Link>
          </nav>
        </section>
      </div>
    </main>
  );
}
