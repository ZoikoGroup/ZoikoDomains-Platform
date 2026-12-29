'use client';

import React, { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader } from '@/components/ui/Loader';
import { authAdapter } from '@/lib/auth-adapter';
import { getStarterPage, previewStarterPages } from '@/lib/domain-api';
import { PreviewViewer } from './PreviewViewer';

/** The full-screen preview of a project, on its own page (opened in a new tab from the editor). */
export function FullPreviewPage() {
  const router = useRouter();
  const params = useSearchParams();
  const projectId = params.get('domainId');
  const showPublished = params.get('view') === 'published';
  const [state, setState] = useState<
    { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; title: string; published: boolean; pages: Record<string, string> }
  >({ status: 'loading' });

  useEffect(() => {
    let active = true;
    void (async () => {
      const session = await authAdapter.getSession().catch(() => null);
      if (!active) return;
      if (!session || !session.emailVerified) {
        router.replace('/login');
        return;
      }
      if (!projectId) {
        setState({ status: 'error', message: 'No project was chosen.' });
        return;
      }
      try {
        const res = await getStarterPage(projectId);
        const published = showPublished && Boolean(res.publishedHtml);
        const home = (published ? res.publishedHtml : res.previewHtml) ?? res.publishedHtml;
        if (!res.page || !home) {
          if (active) setState({ status: 'error', message: 'There is nothing to preview yet. Build the page in the editor first.' });
          return;
        }
        const content = published && res.page.published ? res.page.published : res.page.draft;
        let pages: Record<string, string> = {};
        if ((content.pages?.length ?? 0) > 0) {
          pages = await previewStarterPages(projectId, content).catch(() => ({}));
        }
        pages['/'] = pages['/'] ?? home;
        if (active) setState({ status: 'ready', title: content.siteTitle, published, pages });
      } catch (e) {
        if (active) setState({ status: 'error', message: e instanceof Error ? e.message : 'Unable to load the preview.' });
      }
    })();
    return () => {
      active = false;
    };
  }, [projectId, router, showPublished]);

  if (state.status === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white">
        <Loader label="Opening the preview..." />
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white px-6 text-center text-[15px] text-neutral-600">
        {state.message}
      </div>
    );
  }
  return (
    <PreviewViewer
      title={state.title}
      badge={state.published ? 'Published' : 'Draft'}
      pages={state.pages}
      zoom={0.9}
      wide
      onClose={() => {
        window.close();
        // If the browser keeps the tab open (it was not opened by the editor), go back to the editor.
        window.setTimeout(() => router.push(`/website-builder/editor?domainId=${encodeURIComponent(projectId ?? '')}`), 150);
      }}
    />
  );
}
