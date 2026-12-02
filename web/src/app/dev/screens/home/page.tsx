import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SampleScreen } from '@/components/screens/dev-screens/SampleScreen';
import { HydrationMarker } from '@/app/hydration-marker';

export const metadata: Metadata = {
  title: 'Sample: Home, loading',
  robots: { index: false },
};

/** The home screen while its reads load (issue 313): the loading card, before it sends the person on. Development only. */
export default function SampleHomePage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <>
      <SampleScreen screen="home" />
      <HydrationMarker />
    </>
  );
}
