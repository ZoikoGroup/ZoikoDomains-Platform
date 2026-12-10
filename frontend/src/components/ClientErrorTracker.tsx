'use client';

import { useEffect } from 'react';

const API_BASE = process.env.NEXT_PUBLIC_API_URL
  ? `${process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '')}/v1`
  : '/api/v1';

/**
 * Captures unhandled browser errors and promise rejections and forwards them
 * to /v1/monitoring/client-errors (deduplicated per message per session).
 */
export function ClientErrorTracker() {
  useEffect(() => {
    const reported = new Set<string>();

    const sendError = (message: string, stack?: string) => {
      const route = typeof window !== 'undefined' ? window.location.pathname : '/';
      const cleanMessage = message.trim().slice(0, 500);
      if (!cleanMessage) return;
      const key = `${route}:${cleanMessage}`;
      if (reported.has(key)) return;
      reported.add(key);

      void fetch(`${API_BASE}/monitoring/client-errors`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          route,
          message: cleanMessage,
          stack: stack ? stack.slice(0, 2000) : undefined,
        }),
        keepalive: true,
      }).catch(() => undefined);
    };

    const onError = (event: ErrorEvent) => {
      const msg = event.message || (event.error instanceof Error ? event.error.message : 'Uncaught browser error');
      const stack = event.error instanceof Error ? event.error.stack : undefined;
      sendError(msg, stack);
    };

    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const msg =
        reason instanceof Error
          ? reason.message
          : typeof reason === 'string'
            ? reason
            : 'Unhandled promise rejection';
      const stack = reason instanceof Error ? reason.stack : undefined;
      sendError(msg, stack);
    };

    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);

  return null;
}
