import type { Metadata } from 'next';
import { Suspense } from 'react';
import { FullPreviewPage } from '@/features/builder/FullPreviewPage';

export const metadata: Metadata = {
  title: 'Preview | Zoiko Domains',
};

export default function WebsiteBuilderPreviewPage() {
  return (
    <Suspense fallback={null}>
      <FullPreviewPage />
    </Suspense>
  );
}
