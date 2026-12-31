'use client';

import React, { useEffect, useRef, useState } from 'react';
import { normalizeStarterPath } from '@zoiko/shared';

/** The site keeps its content in a column up to 960px wide; for a wide preview the column is made wider. */
function inject(html: string, css: string): string {
  return html.includes('</head>') ? html.replace('</head>', `${css}</head>`) : css + html;
}
const widen = (html: string) => inject(html, '<style>.wrap{max-width:1120px!important;margin-left:auto!important;margin-right:auto!important}</style>');

/** A full-window view of a site: a slim bar on top, then the site, following its own page links. */
export function PreviewViewer({
  title,
  badge,
  pages,
  onClose,
  zoom,
  wide,
}: {
  title: string;
  badge: string;
  pages: Record<string, string>;
  onClose?: () => void;
  /** Shows the page at this scale, e.g. 0.9 for 90%. */
  zoom?: number;
  /** Gives the page more room at the sides on a wide screen (the site itself is centred in a narrow column). */
  wide?: boolean;
}) {
  const [path, setPath] = useState('/');
  // The site scrolls inside this view, so the browser window itself must not scroll too (that gave two scrollbars).
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const before = [html.style.overflow, body.style.overflow];
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    return () => {
      html.style.overflow = before[0] ?? '';
      body.style.overflow = before[1] ?? '';
    };
  }, []);
  const pathRef = useRef('/');
  pathRef.current = path;
  const pagesRef = useRef(pages);
  pagesRef.current = pages;

  return (
    // Fixed to the window, so the bottom of the site is always inside the visible area and can be scrolled to.
    <div className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-white dark:bg-neutral-950">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-neutral-200 bg-white px-5 dark:border-neutral-800 dark:bg-neutral-900">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-neutral-900 dark:text-neutral-100">
          <span>{title}</span>
          <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">{badge}</span>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-neutral-200 px-3 py-1.5 text-[12px] font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
          >
            Close preview
          </button>
        )}
      </div>
      <iframe
        key={path}
        title="Full website preview"
        // No scripts run inside; same-origin only lets this page follow the site's own links.
        sandbox="allow-same-origin"
        onLoad={(e) => {
          const doc = e.currentTarget.contentDocument;
          if (!doc) return;
          doc.addEventListener('click', (ev) => {
            const a = (ev.target as Element | null)?.closest?.('a');
            const href = a?.getAttribute('href');
            if (!a || !href) return;
            ev.preventDefault();
            if (/^(https?:|mailto:|tel:)/i.test(href)) return;
            const m = /^(\/[^#?]*)?(?:#(.*))?$/.exec(href);
            if (!m) return;
            const current = pathRef.current;
            const target = m[1] ? normalizeStarterPath(m[1]) : current;
            const hash = m[2];
            // A tapped menu link closes the phone menu, so it never stays open over the page.
            const menu = doc.getElementById('nav-t') as HTMLInputElement | null;
            if (menu) menu.checked = false;
            // Scroll only the site inside this frame. scrollIntoView would also move the page around the frame.
            const scrollTo = (d: Document, id: string | undefined) => {
              const el = id ? d.getElementById(id) : null;
              const bar = (d.querySelector('header.zh-sticky') as HTMLElement | null)?.offsetHeight ?? 0;
              const top = el ? el.getBoundingClientRect().top + (d.defaultView?.scrollY ?? 0) - bar : 0;
              d.documentElement.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
            };
            if (target !== current && pagesRef.current[target]) {
              setPath(target);
              if (hash) {
                window.setTimeout(() => {
                  const d = (document.querySelector('iframe[title="Full website preview"]') as HTMLIFrameElement | null)?.contentDocument;
                  if (d) scrollTo(d, hash);
                }, 150);
              }
            } else scrollTo(doc, hash);
          });
        }}
        srcDoc={(() => {
          const html = pages[path] ?? pages['/']!;
          const wider = wide ? widen(html) : html;
          // The scale is applied to the site itself, not to the window around it.
          return zoom ? inject(wider, `<style>html{zoom:${zoom}}</style>`) : wider;
        })()}
        referrerPolicy="no-referrer"
        className="min-h-0 w-full flex-1 border-0 bg-white"
      />
    </div>
  );
}
