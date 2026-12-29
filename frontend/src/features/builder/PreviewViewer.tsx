'use client';

import React, { useEffect, useRef, useState } from 'react';
import { normalizeStarterPath } from '@zoiko/shared';

/** The site keeps its content in a column up to 960px wide; for a wide preview the column is made wider. */
function widen(html: string): string {
  const css = '<style>.wrap{max-width:1240px!important}</style>';
  return html.includes('</head>') ? html.replace('</head>', `${css}</head>`) : css + html;
}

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
    <div className="flex flex-col overflow-hidden bg-white" style={{ height: zoom ? `${100 / zoom}vh` : '100vh', ...(zoom ? { zoom } : {}) }}>
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-neutral-200 bg-white px-5">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-neutral-900">
          <span>{title}</span>
          <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-600">{badge}</span>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-neutral-200 px-3 py-1.5 text-[12px] font-medium text-neutral-700 hover:bg-neutral-50"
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
            if (target !== current && pagesRef.current[target]) {
              setPath(target);
              if (hash) {
                window.setTimeout(() => (document.querySelector('iframe[title="Full website preview"]') as HTMLIFrameElement | null)?.contentDocument?.getElementById(hash)?.scrollIntoView(), 150);
              }
            } else if (hash) doc.getElementById(hash)?.scrollIntoView({ behavior: 'smooth' });
            else doc.documentElement.scrollTo({ top: 0, behavior: 'smooth' });
          });
        }}
        srcDoc={wide ? widen(pages[path] ?? pages['/']!) : (pages[path] ?? pages['/'])}
        referrerPolicy="no-referrer"
        className="min-h-0 w-full flex-1 border-0 bg-white"
      />
    </div>
  );
}
