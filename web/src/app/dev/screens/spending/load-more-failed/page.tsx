import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SampleScreen } from '@/components/screens/dev-screens/SampleScreen';
import { HydrationMarker } from '@/app/hydration-marker';

export const metadata: Metadata = {
  title: 'Sample: Spending, Load more failed',
  robots: { index: false },
};

/** The Spending screen after a Load more that failed: the rows stay, the error sits under them (issue 326). Development only. */
export default function SampleSpendingLoadMoreFailedPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <>
      <SampleScreen screen="spending-load-more-failed" />
      <HydrationMarker />
    </>
  );
}
