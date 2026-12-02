import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SampleScreen } from '@/components/screens/dev-screens/SampleScreen';
import { HydrationMarker } from '@/app/hydration-marker';

export const metadata: Metadata = {
  title: 'Sample: Plan, refresh failed',
  robots: { index: false },
};

/** The Plan page after a refresh failed: what loaded before stays, under a notice (issue 325). Development only. */
export default function SamplePlanRefreshFailedPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <>
      <SampleScreen screen="plan-refresh-failed" />
      <HydrationMarker />
    </>
  );
}
