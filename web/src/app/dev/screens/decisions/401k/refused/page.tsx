import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SampleScreen } from '@/components/screens/dev-screens/SampleScreen';
import { HydrationMarker } from '@/app/hydration-marker';

export const metadata: Metadata = {
  title: 'Sample: 401(k) match, calculator refused',
  robots: { index: false },
};

/** The 401(k) step when the calculator refuses a 2027 pay stub (issue 324). Development only. */
export default function SampleDecisions401kRefusedPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <>
      <SampleScreen screen="decisions-401k-refused" />
      <HydrationMarker />
    </>
  );
}
