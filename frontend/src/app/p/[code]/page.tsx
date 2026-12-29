import type { Metadata } from 'next';
import { SharedPreviewPage } from '@/features/builder/SharedPreviewPage';

export const metadata: Metadata = {
  title: 'Website preview',
  robots: { index: false, follow: false },
};

/** A shared preview link, such as /p/Ab3dE9xKqM. */
export default async function SharedPreviewRoute({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <SharedPreviewPage code={code} />;
}
