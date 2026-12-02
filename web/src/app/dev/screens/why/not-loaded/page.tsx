import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SampleScreen } from '@/components/screens/dev-screens/SampleScreen';
import { HydrationMarker } from '@/app/hydration-marker';

export const metadata: Metadata = {
  title: 'Sample: Decision could not be loaded',
  robots: { index: false },
};

/** The Why screen when the decision could not be read (issue 327). Development only. */
export default function SampleWhyNotLoadedPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <>
      <SampleScreen screen="why-not-loaded" />
      <HydrationMarker />
    </>
  );
}
