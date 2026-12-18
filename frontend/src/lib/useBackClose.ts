'use client';

import { useEffect, useRef } from 'react';

/**
 * Makes the hardware/browser Back button (and Android back gesture) close a transient
 * overlay — a drawer, modal, reader pane, bottom sheet — instead of navigating away.
 *
 * While `open` is true we push one history entry tagged with `key`. Pressing Back pops it
 * and calls `onClose`. If the overlay is closed some other way (a button, Esc), we consume
 * the entry we added so the user's Back button still points where they expect.
 *
 * Stack several of these (nested overlays) and each gets its own entry, so Back peels them
 * off one at a time — the native app behaviour people expect on mobile.
 *
 * `onClose` may be an inline function; it is read through a ref so the history entry is not
 * pushed/popped on every render.
 */
export function useBackClose(open: boolean, onClose: () => void, key = 'overlay') {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    if (typeof window === 'undefined') return;

    const tag = `${key}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`;
    window.history.pushState({ __overlay: tag }, '');

    let closedByBack = false;
    const onPop = () => {
      closedByBack = true;
      onCloseRef.current();
    };
    window.addEventListener('popstate', onPop);

    return () => {
      window.removeEventListener('popstate', onPop);
      // Closed programmatically (not via Back): remove the entry we pushed so history stays clean.
      if (!closedByBack && window.history.state?.__overlay === tag) {
        window.history.back();
      }
    };
  }, [open, key]);
}
