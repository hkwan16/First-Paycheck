import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SampleScreen } from '@/components/screens/dev-screens/SampleScreen';
import { HydrationMarker } from '@/app/hydration-marker';

export const metadata: Metadata = {
  title: 'Sample: Plan, a load the API never answered',
  robots: { index: false },
};

/** The Plan page after a first read the API never answered, with Try again in the chrome (issue 312). Development only. */
export default function SamplePlanUnansweredPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <>
      <SampleScreen screen="plan-unanswered" />
      <HydrationMarker />
    </>
  );
}
