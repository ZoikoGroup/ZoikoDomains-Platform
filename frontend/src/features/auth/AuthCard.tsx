'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BrandMark } from '@/components/ui/BrandMark';

interface AuthCardProps {
  maxWidthClass?: string;
  children: React.ReactNode;
}

const AUTH_TABS = [
  { href: '/login', label: 'Login', match: (p: string) => p === '/login' },
  { href: '/signup', label: 'Register', match: (p: string) => p === '/signup' },
  {
    href: '/forgot-password',
    label: 'Forgot password',
    match: (p: string) => p === '/forgot-password' || p === '/reset-password',
  },
];

/**
 * Shared auth card with centered BrandMark and segmented Login / Register / Forgot password tabs.
 */
export function AuthCard({ maxWidthClass = 'max-w-[583px]', children }: AuthCardProps) {
  const pathname = usePathname() ?? '';

  return (
    <div
      className={`w-full ${maxWidthClass} rounded-[28px] bg-white px-5 py-[18px] shadow-[0px_0px_0px_1px_rgba(14,26,18,0.05),0px_30px_70px_0px_rgba(30,50,20,0.12)] transition-[max-width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] sm:px-[40px] sm:py-[18px]`}
    >
      <div className="mb-2.5 flex h-[36px] items-start pl-[4px] sm:h-[40px]">
        <img
          src="/figma-auth/zoiko-logo.png"
          alt="Zoiko Domains"
          className="h-[26px] w-auto sm:h-[30px] dark:hidden"
        />
        <span className="hidden dark:inline-flex">
          <BrandMark size="md" />
        </span>
      </div>

      {/* Segmented Login / Register / Forgot password tabs */}
      <div
        role="tablist"
        aria-label="Authentication mode"
        className="mb-2.5 grid h-[48px] grid-cols-[1fr_1fr_1.30fr] rounded-[14px] bg-[#f3f5f0] p-[4px]"
      >
        {AUTH_TABS.map((tab, idx) => {
          const active = tab.match(pathname);
          const showRightDivider = idx < AUTH_TABS.length - 1 && !active && !AUTH_TABS[idx + 1]!.match(pathname);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              role="tab"
              aria-selected={active}
              className={`relative flex min-h-[40px] items-center justify-center whitespace-nowrap rounded-[10px] px-2.5 py-[10px] text-center text-[14.5px] leading-none transition-all sm:text-[16px] ${
                active
                  ? 'bg-white font-bold text-[#0e1a12] shadow-[inset_0px_-3px_0px_0px_#cff104]'
                  : 'font-medium text-[#3c4a3f] hover:text-[#0e1a12]'
              }`}
            >
              <span>{tab.label}</span>
              {showRightDivider && (
                <span
                  aria-hidden="true"
                  className="absolute right-0 top-[13px] bottom-[13px] w-px bg-[#cdd3c8]"
                />
              )}
            </Link>
          );
        })}
      </div>

      {children}
    </div>
  );
}
