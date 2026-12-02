'use client';

import { apiErrorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/cn';
import { Button } from './Button';
import { Notice } from './Notice';

export interface CardErrorNoticeProps {
  /** The failed read's error: the API's body, or an `ApiError` with no code when it never answered. */
  error: unknown;
  /** The card's own sentence, shown when the API wrote none for people: "Could not load your dates." */
  fallback: string;
  /** Reads again (the query's `refetch`). */
  onRetry: () => void;
  /** The read is running again: Try again shows it is busy and ignores clicks. */
  retrying?: boolean;
  /** Tighter padding, for a notice inside a card. */
  compact?: boolean;
  className?: string;
}

/**
 * From the mockup's `.notice`, warning. In the place of a card's data when
 * its first read failed (issue 281): the API's sentence when it wrote one for
 * people (`apiErrorMessage`), else the card's own, and Try again, which reads
 * that card again. Before it, the cards ended their sentence with "Reload to
 * try again" and gave nothing to click. A refusal the API answered (a 500
 * `internal_error`) is the card's to show; `LoadStatusNotice` is the chrome's
 * cousin for a read the API never answered, and `RefreshFailedNotice` the one
 * for a refresh that failed after the data loaded, which keeps the data.
 */
export function CardErrorNotice({
  error,
  fallback,
  onRetry,
  retrying = false,
  compact = false,
  className,
}: CardErrorNoticeProps) {
  return (
    <Notice tone="warning" compact={compact} role="alert" className={cn('items-center', className)}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>{apiErrorMessage(error, fallback)}</span>
        <Button size="sm" onClick={onRetry} loading={retrying}>
          Try again
        </Button>
      </div>
    </Notice>
  );
}
