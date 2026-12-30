import type { Metadata } from 'next';
import { Suspense } from 'react';
import { BuilderWindowEditor } from '@/features/builder/ProjectOverview';

export const metadata: Metadata = {
  title: 'Website Builder | Zoiko Domains',
};

export default function WebsiteBuilderEditorPage() {
  return (
    <Suspense fallback={null}>
      <BuilderWindowEditor />
    </Suspense>
  );
}
