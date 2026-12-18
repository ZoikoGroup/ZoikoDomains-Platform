'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

interface AuthCardProps {
  maxWidthClass?: string;
  children: React.ReactNode;
}

const AUTH_TABS = [
  { href: '/login', label: 'Sign in', match: (p: string) => p === '/login' },
  { href: '/signup', label: 'Register', match: (p: string) => p === '/signup' },
  {
    href: '/forgot-password',
    label: 'Reset Password',
    match: (p: string) => p === '/forgot-password' || p === '/reset-password',
  },
];

/**
 * Shared Figma auth card with Sign in / Register / Reset Password tabs and legal footer.
 */
export function AuthCard({ maxWidthClass = 'max-w-[460px]', children }: AuthCardProps) {
  const pathname = usePathname() ?? '';

  return (
    <div
      className={`zoiko-auth-light-card w-full ${maxWidthClass} rounded-[24px] bg-[#e9ecef] px-3 pb-[14px] shadow-[0px_0px_0px_6px_rgba(255,255,255,0.08),0px_0px_60px_0px_rgba(214,245,60,0.4),0px_30px_60px_0px_rgba(0,0,0,0.45)] sm:px-[14px]`}
    >
      {/* Top Tablist */}
      <div
        role="tablist"
        aria-label="Authentication mode"
        className="grid grid-cols-3 px-2 sm:px-[14px]"
      >
        {AUTH_TABS.map((tab, idx) => {
          const active = tab.match(pathname);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              role="tab"
              aria-selected={active}
              className={`relative flex items-center justify-center whitespace-nowrap border-b-[3px] px-1 pt-[14px] pb-[11px] text-center text-[13px] transition-colors sm:px-2 sm:text-[16px] ${
                active
                  ? 'border-[#14336e] font-semibold text-[#14336e]'
                  : 'border-transparent font-medium text-[#333c4b] hover:text-[#14336e]'
              }`}
            >
              {idx > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-[15px] h-[18px] w-px bg-[#c9ced6]"
                />
              )}
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </div>

      {/* Inner Content Panel */}
      <div className="rounded-[18px] bg-[#f5f6f7] px-5 pt-5 pb-4 text-[#17203a] sm:px-[28px] sm:pt-[22px] sm:pb-[16px]">
        {children}
      </div>

      {/* Card Footer */}
      <footer className="flex flex-wrap items-center justify-between gap-2 px-2.5 pt-[10px] text-[12.5px] text-[#5a6474] sm:text-[13px]">
        <nav aria-label="Auth footer links" className="flex flex-wrap items-center gap-x-[6px] gap-y-1">
          <Link href="/docs" className="hover:text-[#17203a] hover:underline">
            Privacy
          </Link>
          <span aria-hidden="true">•</span>
          <Link href="/docs" className="hover:text-[#17203a] hover:underline">
            Terms
          </Link>
          <span aria-hidden="true">•</span>
          <Link href="/status" className="hover:text-[#17203a] hover:underline">
            Accessibility
          </Link>
          <span aria-hidden="true">•</span>
          <Link href="/support" className="hover:text-[#17203a] hover:underline">
            Help
          </Link>
        </nav>
        <span>© 2026 Zoiko Tech Inc.</span>
      </footer>
    </div>
  );
}
