import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProjectsEntry } from '@/features/builder/ProjectsList';

export const metadata: Metadata = {
  title: 'Website Builder | Zoiko Domains',
};

export default function WebsiteBuilderOverviewPage() {
  return (
    <Suspense fallback={null}>
      <ProjectsEntry />
    </Suspense>
  );
}
