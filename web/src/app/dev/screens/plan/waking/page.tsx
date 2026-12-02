import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SampleScreen } from '@/components/screens/dev-screens/SampleScreen';
import { HydrationMarker } from '@/app/hydration-marker';

export const metadata: Metadata = {
  title: 'Sample: Plan, the app is waking up',
  robots: { index: false },
};

/** The Plan page while the API wakes from sleep: skeletons, then the cold-start notice (issue 312). Development only. */
export default function SamplePlanWakingPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <>
      <SampleScreen screen="plan-waking" />
      <HydrationMarker />
    </>
  );
}
