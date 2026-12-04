'use client';

import Link from 'next/link';
import { PageTitle } from '@/components/chrome/PageTitle';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { CardErrorBoundary } from '@/components/ui/CardErrorBoundary';
import { CardErrorNotice } from '@/components/ui/CardErrorNotice';
import { Notice } from '@/components/ui/Notice';
import { RefreshFailedNotice } from '@/components/ui/RefreshFailedNotice';
import { Skeleton } from '@/components/ui/Skeleton';
import { apiErrorCode } from '@/lib/api/errors';
import { useCheckIn, useCheckInNow, useToday } from '@/lib/api/hooks';
import { formatDate } from '@/lib/dates';
import { monthName } from '../spending/spending-format';
import { checkInTitle, offersCheckInNow } from './checkin-format';
import { CheckInNowButton, CheckInNowStatus } from './CheckInNow';
import { DeadlinesCard } from './DeadlinesCard';
import { FindingsCard } from './FindingsCard';
import { NetWorthCard } from './NetWorthCard';
import { PlanLinesCard } from './PlanLinesCard';

const allCheckIns = (
  <Button href="/check-in" size="sm">
    All check-ins
  </Button>
);

/**
 * `/check-in/[checkInId]`, from docs/mockup/CheckIn.dc.html: what changed
 * since the plan was saved (each finding marked done, dismissed or undone),
 * the month's cash flow against the plan beside net worth and holdings (where
 * the mockup puts them), and the dates coming up. This month's open
 * check-in offers "Check in now" (the mockup's "Run again now"), which runs
 * it again and reads it back when the job finishes. A past check-in is a
 * record of its date (`past`, `as_of`; spec 015 rule 9b): it says so, its
 * findings are worded in the past, and it leaves out today's dates coming up.
 * A read that fails once the check-in is on screen (a refresh after a
 * finding is marked, a sync or a time zone change) keeps it there, with a
 * notice that it could not refresh (issue 325); only a first read that fails
 * shows the error in its place, with Try again, which reads it again (issue
 * 281); one that is not there says so and links to the list.
 */
export function CheckInScreen({ checkInId }: { checkInId: string }) {
  const checkIn = useCheckIn(checkInId);
  const checkInNow = useCheckInNow();
  const today = useToday();
  const data = checkIn.data;

  if (!data) {
    if (checkIn.isError) {
      const missing = apiErrorCode(checkIn.error) === 'not_found';
      return (
        <>
          <PageTitle title={missing ? 'Check-in not found' : 'Monthly check-in'} />
          {missing ? (
            <Notice tone="warning" role="alert">
              This check-in is not one of yours, or it no longer exists.{' '}
              <Link href="/check-in">See all check-ins</Link>
            </Notice>
          ) : (
            <CardErrorNotice
              error={checkIn.error}
              fallback="Could not load this check-in."
              onRetry={() => void checkIn.refetch()}
              retrying={checkIn.isFetching}
            />
          )}
        </>
      );
    }
    return (
      <>
        <PageTitle title="Monthly check-in" />
        <Card aria-label="Loading the check-in" aria-busy="true">
          <Skeleton className="w-1/2" />
          <Skeleton className="w-2/3" />
          <Skeleton className="w-1/3" />
        </Card>
      </>
    );
  }

  // Once started, the run's progress and outcome stay, even if the check-in completes meanwhile.
  const offered = offersCheckInNow(data, today) || checkInNow.jobId !== null;
  const lead = data.past
    ? `This is ${monthName(data.period)}’s record: we compared your pay stubs and spending with your plan on ${formatDate(data.as_of)}, and it is not checked again. You can still mark each finding done.`
    : `We compared your pay stubs and spending with your plan on ${formatDate(data.last_run_at)}. Mark each finding done once you have dealt with it.`;
  return (
    <>
      <PageTitle
        title={checkInTitle(data.period)}
        lead={lead}
        aside={
          offered ? (
            <div className="flex flex-wrap gap-2">
              <CheckInNowButton state={checkInNow} />
              {allCheckIns}
            </div>
          ) : (
            allCheckIns
          )
        }
      />
      {checkIn.isError && (
        <RefreshFailedNotice
          error={checkIn.error}
          onRetry={() => void checkIn.refetch()}
          retrying={checkIn.isFetching}
        />
      )}
      {offered && <CheckInNowStatus state={checkInNow} from="check-in" />}
      <CardErrorBoundary title="What changed">
        <FindingsCard checkIn={data} />
      </CardErrorBoundary>
      <div className="flex flex-wrap items-start gap-6">
        <CardErrorBoundary title="Cash flow against your plan" className="flex-[1_1_440px]">
          <PlanLinesCard cashFlow={data.cash_flow} past={data.past} className="flex-[1_1_440px]" />
        </CardErrorBoundary>
        <CardErrorBoundary title="Net worth" className="flex-[1_1_320px]">
          <NetWorthCard className="flex-[1_1_320px]" />
        </CardErrorBoundary>
      </div>
      {!data.past && (
        <CardErrorBoundary title="Coming up">
          <DeadlinesCard period={data.period} />
        </CardErrorBoundary>
      )}
    </>
  );
}
