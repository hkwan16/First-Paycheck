import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SampleScreen } from '@/components/screens/dev-screens/SampleScreen';
import { HydrationMarker } from '@/app/hydration-marker';

export const metadata: Metadata = {
  title: 'Sample: Monthly check-in, overdue dates',
  robots: { index: false },
};

/** The November check-in with an overdue date apart from the ones coming up, and a handled date finding (issues 260, 315). Development only. */
export default function SampleOverdueCheckInPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <>
      <SampleScreen screen="check-in-overdue" />
      <HydrationMarker />
    </>
  );
}
