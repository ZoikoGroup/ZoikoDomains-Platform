'use client';

import React from 'react';

/**
 * Shows a starter website while the customer edits it.
 *
 * The frame is fully sandboxed: `sandbox=""` switches on every restriction, so nothing inside it can
 * run scripts, submit forms, open windows, navigate this page, or read this app's cookies and storage
 * (it has no access to our origin at all). Do not add `allow-same-origin` or `allow-scripts`: together
 * they would let a page undo its own sandbox. The page is passed in as `srcDoc`, so nothing is
 * fetched from another address, and no referrer is sent.
 */
export function StarterPagePreview({ html, device }: { html: string; device: 'desktop' | 'mobile' }) {
  return (
    <div className="flex justify-center rounded-[10px] border border-[#e5e5e5] bg-[#f4f5f4] p-3">
      <iframe
        title="Website preview"
        sandbox=""
        srcDoc={html}
        referrerPolicy="no-referrer"
        loading="lazy"
        className="h-[640px] rounded-[6px] border border-[#d4d4d4] bg-white"
        style={{ width: device === 'mobile' ? 390 : '100%', maxWidth: '100%' }}
      />
    </div>
  );
}
