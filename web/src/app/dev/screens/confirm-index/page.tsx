import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SampleScreen } from '@/components/screens/dev-screens/SampleScreen';
import { HydrationMarker } from '@/app/hydration-marker';

export const metadata: Metadata = {
  title: 'Sample: Confirm, every document confirmed',
  robots: { index: false },
};

/** /setup/confirm with nothing left to review: the stub the plan uses (issue 263). Development only. */
export default function SampleConfirmIndexPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <>
      <SampleScreen screen="confirm-index" />
      <HydrationMarker />
    </>
  );
}
