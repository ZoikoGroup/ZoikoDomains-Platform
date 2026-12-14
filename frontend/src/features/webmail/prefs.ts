'use client';

import { useCallback, useEffect, useState } from 'react';

/** Webmail display preferences, kept in this browser only. */
export interface WebmailPrefs {
  theme: 'light' | 'dark';
  readingPane: boolean;
  /** Group messages that share a subject (conversation view). */
  grouped: boolean;
  /** Sidebar "More" section expanded. */
  moreFolders: boolean;
}

const KEY = 'zoiko_webmail_prefs';
const DEFAULTS: WebmailPrefs = { theme: 'light', readingPane: true, grouped: true, moreFolders: false };

export function useWebmailPrefs(): [WebmailPrefs, (change: Partial<WebmailPrefs>) => void] {
  const [prefs, setPrefs] = useState<WebmailPrefs>(DEFAULTS);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) setPrefs({ ...DEFAULTS, ...(JSON.parse(raw) as Partial<WebmailPrefs>) });
    } catch {
      /* ignore broken storage */
    }
  }, []);

  const update = useCallback((change: Partial<WebmailPrefs>) => {
    setPrefs((p) => {
      const next = { ...p, ...change };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* storage full or blocked */
      }
      return next;
    });
  }, []);

  return [prefs, update];
}

/**
 * Colour tokens for light and dark mode. Components use `bg-[var(--wm-panel)]` etc. so one
 * attribute (`data-theme`) switches the whole mailbox. Lime accent matches Zoiko Domains.
 */
export const WEBMAIL_THEME_CSS = `
.wm{--wm-bg:#f5f5f4;--wm-panel:#ffffff;--wm-line:#e5e5e5;--wm-line2:#f1f1f1;--wm-text:#171717;--wm-text2:#404040;
--wm-muted:#737373;--wm-faint:#a3a3a3;--wm-hover:#fafafa;--wm-hover2:#f4f4f5;--wm-sel:#f7fee7;--wm-accent:#D8EC36;
--wm-accent-hover:#cce02a;--wm-ink:#4d7c0f;--wm-dot:#65a30d;--wm-chip:#ecfccb;--wm-overlay:rgba(0,0,0,.3);color-scheme:light}
.wm[data-theme=dark]{--wm-bg:#0c0c0d;--wm-panel:#151517;--wm-line:#2a2a2e;--wm-line2:#1f1f22;--wm-text:#f4f4f5;
--wm-text2:#d4d4d8;--wm-muted:#a1a1aa;--wm-faint:#71717a;--wm-hover:#1c1c1f;--wm-hover2:#25252a;--wm-sel:#1d2610;
--wm-ink:#bef264;--wm-dot:#a3e635;--wm-chip:#24301a;--wm-overlay:rgba(0,0,0,.55);color-scheme:dark}
`;

/** Email signature for one mailbox, kept in this browser. */
export interface Signature {
  text: string;
  /** Add it automatically to new messages, replies and forwards. */
  auto: boolean;
}

const sigKey = (address: string) => `zoiko_webmail_signature:${address.toLowerCase()}`;

export function loadSignature(address: string): Signature {
  try {
    const raw = localStorage.getItem(sigKey(address));
    if (raw) return { text: '', auto: true, ...(JSON.parse(raw) as Partial<Signature>) };
  } catch {
    /* ignore */
  }
  return { text: '', auto: true };
}

export function saveSignature(address: string, sig: Signature) {
  try {
    localStorage.setItem(sigKey(address), JSON.stringify(sig));
  } catch {
    /* storage blocked */
  }
}
