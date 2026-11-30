'use client';

import { useId } from 'react';
import { ClockIcon } from '@/components/icons';
import { apiErrorMessage, isUnanswered } from '@/lib/api/errors';
import { cn } from '@/lib/cn';
import { Button } from './Button';
import { Notice } from './Notice';

export interface RefreshFailedNoticeProps {
  /** The failed read's error: the API's body, or an `ApiError` with no code when it never answered. */
  error: unknown;
  /** Reads again (the query's `refetch`). */
  onRetry: () => void;
  /** The read is running again: Try again shows it is busy and ignores clicks. */
  retrying?: boolean;
  className?: string;
}

/**
 * From the mockup's `.notice`, compact. Under a page or card that still shows
 * what it loaded before, after a read of it failed (issue 325): a refresh
 * after a save, a sync or a time zone change can fail while the page is open,
 * and what is on screen is still what the person saw a moment ago, so it
 * stays. Polite (`role="status"`), with the API's sentence when it wrote one
 * for people (or the cold start's words when it never answered) and Try
 * again, which reads again. A first read that fails is the page's own error
 * to show; `LoadStatusNotice` is the chrome's cousin for one the API never
 * answered.
 */
export function RefreshFailedNotice({
  error,
  onRetry,
  retrying = false,
  className,
}: RefreshFailedNoticeProps) {
  const titleId = useId();
  const detail = apiErrorMessage(
    error,
    isUnanswered(error) ? 'The app did not answer. It may still be waking up.' : '',
  );
  return (
    <Notice
      tone="blue"
      compact
      role="status"
      aria-labelledby={titleId}
      icon={<ClockIcon className="text-blue-text" />}
      title={<span id={titleId}>Could not refresh.</span>}
      className={cn('items-center', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>
          Showing what loaded before.
          {detail !== '' && ` ${detail}`}
        </span>
        <Button size="sm" onClick={onRetry} loading={retrying}>
          Try again
        </Button>
      </div>
    </Notice>
  );
}
