'use client';

import React, { useEffect, useState } from 'react';
import { Loader } from '@/components/ui/Loader';
import { getSharedPreview } from '@/lib/domain-api';
import { PreviewViewer } from './PreviewViewer';

/** Opened from a shared preview link or its QR code. Public: no sign-in, read only. */
export function SharedPreviewPage({ code }: { code: string }) {
  const [state, setState] = useState<
    { status: 'loading' } | { status: 'error' } | { status: 'ready'; title: string; pages: Record<string, string> }
  >({ status: 'loading' });

  useEffect(() => {
    let active = true;
    getSharedPreview(code)
      .then((res) => active && setState({ status: 'ready', title: res.title, pages: res.pages }))
      .catch(() => active && setState({ status: 'error' }));
    return () => {
      active = false;
    };
  }, [code]);

  if (state.status === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white">
        <Loader label="Opening the preview..." />
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-2 bg-white px-6 text-center">
        <p className="text-[18px] font-bold text-neutral-900">This preview link has expired</p>
        <p className="text-[14px] text-neutral-600">Ask the owner of the website to share a new link.</p>
      </div>
    );
  }
  return <PreviewViewer title={state.title} badge="Preview" pages={state.pages} />;
}
