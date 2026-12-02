import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SampleScreen } from '@/components/screens/dev-screens/SampleScreen';
import { HydrationMarker } from '@/app/hydration-marker';

export const metadata: Metadata = {
  title: 'Sample: Documents with a failed upload and earlier copies',
  robots: { index: false },
};

/** Link with a failed upload that can be removed and two superseded copies folded away (issue 316). Development only. */
export default function SampleLinkDocumentsPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <>
      <SampleScreen screen="link-documents" />
      <HydrationMarker />
    </>
  );
}
