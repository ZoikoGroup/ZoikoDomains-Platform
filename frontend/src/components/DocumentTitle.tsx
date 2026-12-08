'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

const EXACT_TITLES: Record<string, string> = {
  '/': 'Zoiko Domains',
  '/login': 'Sign in',
  '/signup': 'Create account',
  '/forgot-password': 'Reset password',
  '/onboarding': 'Account setup',
  '/overview': 'Overview',
  '/dashboard': 'Overview',
  '/domains': 'My Domains',
  '/domains/search': 'Find a Domain',
  '/renewals': 'Renewals & Recovery',
  '/transfers': 'Transfers',
  '/dns-security': 'DNS & Security',
  '/connections': 'Websites & Email',
  '/billing/orders': 'Billing & Orders',
  '/cart': 'Cart',
  '/checkout': 'Checkout',
  '/account': 'Account',
  '/notifications': 'Notifications',
  '/docs': 'Documentation',
  '/email-preview': 'Email Templates',
  '/support': 'Help & Support',
  '/status': 'Service Status',
  '/admin': 'Admin Console',
  '/admin/signin': 'Admin Sign in',
};

function resolvePageTitle(pathname: string): string {
  const normalized = pathname !== '/' && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  const exact = EXACT_TITLES[normalized];
  if (exact) {
    return normalized === '/' ? exact : `Zoiko Domains — ${exact}`;
  }
  if (normalized.startsWith('/domains/')) return 'Zoiko Domains — Domain Details';
  if (normalized.startsWith('/billing/orders/')) return 'Zoiko Domains — Order Details';
  if (normalized.startsWith('/checkout/')) return 'Zoiko Domains — Checkout';
  if (normalized.startsWith('/admin/')) return 'Zoiko Domains — Admin Console';
  return 'Zoiko Domains';
}

export function DocumentTitle() {
  const pathname = usePathname();

  useEffect(() => {
    document.title = resolvePageTitle(pathname ?? '/');
  }, [pathname]);

  return null;
}
