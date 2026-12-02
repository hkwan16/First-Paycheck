'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';
import { ClockIcon } from '@/components/icons';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/ui/Notice';
import { retryUnansweredLoads, useLoadStatus, useSlowLoad } from '@/lib/api/load-status';

/**
 * Shown above the screen while its first loads are slow or failed (issue
 * 258). The API sleeps when idle, and its first answer can take up to a
 * minute; a screen shows skeletons and a disabled Continue the whole time,
 * which reads as a hang. Once a load has waited `SLOW_LOAD_MS` this says the
 * app is waking up, politely (`role="status"`), and goes away when the load
 * answers. A load that failed because the API never answered (`isUnanswered`:
 * no response, or the host's page in its place) gets Try again, which reads
 * exactly those again; a refusal the API did answer is the screen's to show.
 * A session that cannot be read has its own notice (issue 225).
 */
export function LoadStatusNotice() {
  const titleId = useId();
  const queryClient = useQueryClient();
  const { pending, failed } = useLoadStatus();
  const slow = useSlowLoad();

  if (slow) {
    return (
      <Notice
        tone="blue"
        role="status"
        aria-labelledby={titleId}
        icon={<ClockIcon className="text-blue-text" />}
        title={<span id={titleId}>The app is waking up.</span>}
      >
        This can take up to a minute.
      </Notice>
    );
  }
  if (failed && !pending) {
    return (
      <Notice
        tone="blue"
        role="status"
        aria-labelledby={titleId}
        icon={<ClockIcon className="text-blue-text" />}
        title={<span id={titleId}>Something on this page did not load.</span>}
        className="items-center"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>The app did not answer. It may still be waking up.</span>
          <Button size="sm" onClick={() => void retryUnansweredLoads(queryClient)}>
            Try again
          </Button>
        </div>
      </Notice>
    );
  }
  return null;
}
