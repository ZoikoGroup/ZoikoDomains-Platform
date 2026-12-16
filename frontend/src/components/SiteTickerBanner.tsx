'use client';

import React, { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Megaphone, X } from 'lucide-react';
import type { SiteTickerDto } from '@zoiko/shared';

const API_BASE = process.env.NEXT_PUBLIC_API_URL
  ? `${process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '')}/v1`
  : '/api/v1';

const DISMISS_STORAGE_KEY = 'zoiko_ticker_dismissed';
const HIDDEN_PATHS = new Set(['/login', '/admin/signin', '/signup', '/forgot-password', '/reset-password']);
const TICKER_CACHE_TTL_MS = 60_000;
let cachedTickerData: { ticker: SiteTickerDto | null } | null = null;
let cachedTickerAt = 0;
let inFlightTicker: Promise<{ ticker: SiteTickerDto | null } | null> | null = null;

function fetchTickerCached(): Promise<{ ticker: SiteTickerDto | null } | null> {
  if (cachedTickerData && Date.now() - cachedTickerAt < TICKER_CACHE_TTL_MS) {
    return Promise.resolve(cachedTickerData);
  }
  if (inFlightTicker) return inFlightTicker;
  inFlightTicker = fetch(`${API_BASE}/ticker`, { cache: 'no-store' })
    .then((res) => (res.ok ? (res.json() as Promise<{ ticker: SiteTickerDto | null }>) : null))
    .then((data) => {
      if (data) {
        cachedTickerData = data;
        cachedTickerAt = Date.now();
      }
      return data;
    })
    .catch(() => null)
    .finally(() => {
      inFlightTicker = null;
    });
  return inFlightTicker;
}

export function SiteTickerBanner() {
  const pathname = usePathname();
  const [ticker, setTicker] = useState<SiteTickerDto | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (pathname && HIDDEN_PATHS.has(pathname)) {
      return;
    }
    let active = true;
    const loadTicker = () => {
      void fetchTickerCached()
        .then((data: { ticker: SiteTickerDto | null } | null) => {
          if (!active) return;
          if (!data?.ticker) {
            setTicker(null);
            return;
          }
          const item = data.ticker;
          const msgs =
            item.messages && item.messages.length > 0
              ? item.messages
              : item.message.trim()
                ? [item.message.trim()]
                : [];
          if (!item.enabled || msgs.length === 0) {
            setTicker(null);
            return;
          }
          if (item.expiresAt && new Date(item.expiresAt).getTime() <= Date.now()) {
            setTicker(null);
            return;
          }
          try {
            if (sessionStorage.getItem(DISMISS_STORAGE_KEY) === item.updatedAt) {
              setDismissed(true);
              return;
            }
          } catch {
            // Ignore storage errors
          }
          setDismissed(false);
          setTicker({ ...item, messages: msgs });
        })
        .catch(() => undefined);
    };

    loadTicker();
    window.addEventListener('zoiko-ticker-updated', loadTicker);
    return () => {
      active = false;
      window.removeEventListener('zoiko-ticker-updated', loadTicker);
    };
  }, []);

  useEffect(() => {
    if (!ticker?.expiresAt) return;
    const msLeft = new Date(ticker.expiresAt).getTime() - Date.now();
    if (msLeft <= 0) {
      setTicker(null);
      return;
    }
    const timer = window.setTimeout(() => setTicker(null), Math.min(msLeft, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [ticker]);

  useEffect(() => {
    if (!ticker || dismissed) return;
    const checkOverflow = () => {
      const container = containerRef.current;
      const measure = measureRef.current;
      if (!container || !measure) return;
      setIsOverflowing(measure.scrollWidth > container.clientWidth);
    };

    checkOverflow();
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      const observer = new ResizeObserver(checkOverflow);
      observer.observe(containerRef.current);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', checkOverflow);
    return () => window.removeEventListener('resize', checkOverflow);
  }, [ticker, dismissed]);

  if (HIDDEN_PATHS.has(pathname) || !ticker || dismissed) return null;

  const items =
    ticker.messages && ticker.messages.length > 0
      ? ticker.messages
      : ticker.message
        ? [ticker.message]
        : [];
  if (items.length === 0) return null;

  function handleDismiss() {
    setDismissed(true);
    try {
      if (ticker) {
        sessionStorage.setItem(DISMISS_STORAGE_KEY, ticker.updatedAt);
      }
    } catch {
      // Ignore storage errors
    }
  }

  return (
    <div
      role="status"
      className="relative z-50 border-b border-[#3a3f33] bg-[#252820] px-4 py-2 text-white"
    >
      <style>{`
        @keyframes zoiko-ticker-marquee {
          0% { transform: translateX(100%); }
          100% { transform: translateX(-100%); }
        }
        .zoiko-ticker-marquee {
          display: inline-flex;
          width: max-content;
          animation: zoiko-ticker-marquee 18s linear infinite;
        }
        .zoiko-ticker-wrap:hover .zoiko-ticker-marquee {
          animation-play-state: paused;
        }
      `}</style>
      <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-3">
        <div className="zoiko-ticker-wrap flex min-w-0 flex-1 items-center gap-2 overflow-hidden text-[13px] leading-[18px]">
          <Megaphone className="h-3.5 w-3.5 shrink-0 text-[#D8EC36]" strokeWidth={2} />
          <div
            ref={containerRef}
            className={`relative min-w-0 flex-1 overflow-hidden whitespace-nowrap ${
              isOverflowing ? '' : 'flex justify-center'
            }`}
          >
            {/* Hidden single-line measurement element to detect overflow accurately */}
            <div
              ref={measureRef}
              aria-hidden="true"
              className="pointer-events-none invisible absolute top-0 left-0 inline-flex w-max items-center whitespace-nowrap"
            >
              {items.map((msg, idx) => (
                <span key={idx} className="inline-flex items-center font-medium">
                  <span className="px-3">{msg}</span>
                  {idx < items.length - 1 && (
                    <span className="text-[#D8EC36]">•</span>
                  )}
                </span>
              ))}
            </div>

            <div className={isOverflowing ? 'zoiko-ticker-marquee' : 'inline-flex items-center'}>
              {items.map((msg, idx) => (
                <span key={idx} className="inline-flex items-center font-medium">
                  <span className="px-3">{msg}</span>
                  {idx < items.length - 1 && (
                    <span className="text-[#D8EC36]" aria-hidden="true">•</span>
                  )}
                </span>
              ))}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss announcement"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-[#d4d4d8] transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
        >
          <X className="h-3.5 w-3.5" strokeWidth={2} />
        </button>
      </div>
    </div>
  );
}
