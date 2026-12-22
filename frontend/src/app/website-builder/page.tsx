import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProjectOverview } from '@/features/builder/ProjectOverview';

export const metadata: Metadata = {
  title: 'Website Builder | Zoiko Domains',
};

export default function WebsiteBuilderOverviewPage() {
  return (
    <Suspense fallback={null}>
      <ProjectOverview />
    </Suspense>
  );
}
