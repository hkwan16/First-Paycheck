'use client';

import Link from 'next/link';
import { LogoMark } from '@/components/icons';
import { guardLeaving } from '@/lib/unsaved-guard';

/**
 * From the mockup's `.wordmark`. It links to `/`, home, which takes a signed-in
 * person to where they are (their plan, an open check-in or their next setup
 * step; issue 261), never to one fixed screen.
 */
export function Wordmark() {
  return (
    <Link
      href="/"
      onClick={guardLeaving}
      aria-label="First Paycheck home"
      className="inline-flex flex-none items-center gap-2 text-body font-semibold tracking-[-0.01em] whitespace-nowrap text-ink no-underline hover:text-ink"
    >
      <LogoMark size={22} />
      First Paycheck
    </Link>
  );
}
