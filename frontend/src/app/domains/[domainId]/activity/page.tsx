'use client';
import { DnsSectionPage } from '@/features/domain/DnsSectionPage';

export default function Page() {
  return <DnsSectionPage section="activity" show={['logs']} />;
}
