'use client';

import Link from 'next/link';
import { PageTitle } from '@/components/chrome/PageTitle';
import { StepFooter } from '@/components/chrome/StepFooter';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { CardErrorBoundary } from '@/components/ui/CardErrorBoundary';
import { Notice } from '@/components/ui/Notice';
import { RefreshFailedNotice } from '@/components/ui/RefreshFailedNotice';
import { Skeleton } from '@/components/ui/Skeleton';
import { apiErrorMessage } from '@/lib/api/errors';
import { usePlan } from '@/lib/api/hooks';
import type { PlanCompleteness } from '@/lib/api/types';
import { formatDate } from '@/lib/dates';
import { CALCULATOR_LABELS } from '@/lib/decisions';
import { DecisionSummary } from './DecisionSummary';
import { ExportCard } from './ExportCard';
import { GoalsCard } from './GoalsCard';
import { PaycheckCard } from './PaycheckCard';
import { PlanCalendarCard } from './PlanCalendarCard';
import { completenessText, completenessTone } from './plan-format';
import { decisionKindRoute, firstDecisionRoute, lastDecisionRoute } from '@/lib/routes';

const TITLE = 'Your plan, on one page';
const LEAD = 'Everything you decided, with the dates that matter next.';

/** The calculators the API lists as missing, each linked to its card on Decisions. */
function StillToDecide({ completeness }: { completeness: PlanCompleteness }) {
  if (completeness.missing.length === 0) return null;
  return (
    <Notice tone="blue" title="Still to decide:">
      <ul aria-label="Still to decide" className="m-0 inline list-none p-0">
        {completeness.missing.map((calculator, index) => (
          <li key={calculator} className="inline">
            {index > 0 && ', '}
            <Link href={decisionKindRoute(calculator)}>{CALCULATOR_LABELS[calculator]}</Link>
          </li>
        ))}
      </ul>
      . Each one you save joins this plan.
    </Notice>
  );
}

/**
 * `/plan`, from docs/mockup/Plan.dc.html: every saved decision with the
 * figures the API chose for it and the state of its explanation,
 * the pay stub it is built on, the goals, the next 90 days, and the PDF and
 * calendar exports. One read (`GET /plan`); every number is a field of it.
 * A read that fails once the plan is on screen (a refresh after a save or a
 * time zone change) keeps it there, with a notice that it could not refresh
 * (issue 325); only a first read that fails shows the error in its place.
 */
export function PlanScreen() {
  const plan = usePlan();
  const data = plan.data;

  if (!data) {
    if (plan.isError) {
      return (
        <>
          <PageTitle title={TITLE} />
          <Notice tone="warning" role="alert">
            {apiErrorMessage(
              plan.error,
              'We could not load your plan. Reload the page to try again.',
            )}
          </Notice>
        </>
      );
    }
    return (
      <>
        <PageTitle title={TITLE} />
        <Card aria-label="Loading your plan" aria-busy="true">
          <Skeleton className="w-1/2" />
          <Skeleton className="w-2/3" />
          <Skeleton className="w-1/3" />
        </Card>
      </>
    );
  }

  const refreshFailed = plan.isError && (
    <RefreshFailedNotice
      error={plan.error}
      onRetry={() => void plan.refetch()}
      retrying={plan.isFetching}
    />
  );

  if (data.decisions.length === 0) {
    return (
      <>
        <PageTitle title={TITLE} lead={LEAD} />
        {refreshFailed}
        <Card gap={14} aria-label="Your plan">
          <p className="m-0">No decisions saved yet.</p>
          <p className="m-0 text-small text-ink-3">
            Save a decision on any of the four steps and it shows up here, ready to print or add to
            your calendar.
          </p>
          <div>
            <Button href={firstDecisionRoute()} variant="primary">
              Go to decisions
            </Button>
          </div>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageTitle
        title={TITLE}
        lead={`${LEAD} As of ${formatDate(data.as_of)}.`}
        aside={
          <Badge tone={completenessTone(data.completeness)}>
            {completenessText(data.completeness)}
          </Badge>
        }
      />
      {refreshFailed}
      <StillToDecide completeness={data.completeness} />
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[1_1_520px] flex-col gap-6">
          <CardErrorBoundary title="Your paycheck">
            <PaycheckCard payStub={data.pay_stub} />
          </CardErrorBoundary>
          <ul aria-label="Saved decisions" className="m-0 flex list-none flex-col gap-6 p-0">
            {data.decisions.map((decision) => (
              <li key={decision.id}>
                <CardErrorBoundary title={CALCULATOR_LABELS[decision.calculator]}>
                  <DecisionSummary decision={decision} />
                </CardErrorBoundary>
              </li>
            ))}
          </ul>
          <CardErrorBoundary title="Goals">
            <GoalsCard goals={data.goals} />
          </CardErrorBoundary>
        </div>
        <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-6">
          <CardErrorBoundary title="Export">
            <ExportCard />
          </CardErrorBoundary>
          <CardErrorBoundary title="Next 90 days">
            <PlanCalendarCard plan={data} />
          </CardErrorBoundary>
        </div>
      </div>
      <StepFooter
        back={{ href: lastDecisionRoute(), label: 'Back to decisions' }}
        next={{ label: 'Monthly check-in', href: '/check-in' }}
      />
    </>
  );
}
