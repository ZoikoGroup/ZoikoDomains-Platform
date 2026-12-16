'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';

const LazySupportChatbot = dynamic(
  () => import('./SupportChatbot').then((mod) => mod.SupportChatbot),
  { ssr: false },
);

const AUTH_PATHS = new Set(['/login', '/admin/signin', '/signup', '/forgot-password', '/reset-password']);

export function DeferredSupportChatbot() {
  const pathname = usePathname() ?? '/';
  const [ready, setReady] = useState(false);

  const isAuthPage = AUTH_PATHS.has(pathname);

  useEffect(() => {
    if (isAuthPage) return;
    if (typeof window === 'undefined') return;

    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(() => setReady(true), { timeout: 600 });
      return () => w.cancelIdleCallback?.(id);
    }

    const timer = window.setTimeout(() => setReady(true), 120);
    return () => window.clearTimeout(timer);
  }, [isAuthPage]);

  if (isAuthPage || !ready) {
    return null;
  }

  return <LazySupportChatbot />;
}
