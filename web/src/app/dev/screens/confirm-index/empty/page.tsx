import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SampleScreen } from '@/components/screens/dev-screens/SampleScreen';
import { HydrationMarker } from '@/app/hydration-marker';

export const metadata: Metadata = {
  title: 'Sample: Confirm, no pay stub yet',
  robots: { index: false },
};

/** /setup/confirm before any document is added. Development only. */
export default function SampleConfirmIndexEmptyPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <>
      <SampleScreen screen="confirm-index-empty" />
      <HydrationMarker />
    </>
  );
}
