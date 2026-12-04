'use client';

import Link from 'next/link';
import { PageTitle } from '@/components/chrome/PageTitle';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { IconTile } from '@/components/ui/IconTile';
import { Notice } from '@/components/ui/Notice';
import { Skeleton } from '@/components/ui/Skeleton';
import { apiErrorCode, apiErrorMessage } from '@/lib/api/errors';
import { useDecisions, useExplain, useExplanation, useJob, useProfile } from '@/lib/api/hooks';
import type { CalculatorKind } from '@/lib/api/types';
import { calculatorIdOf, CALCULATOR_LABELS, savedDateText } from '@/lib/decisions';
import type { Tone } from '@/lib/design/tone';
import { explanationState, isExplained, type ExplanationState } from '@/lib/explanations';
import { firstDecisionRoute, whyRoute } from '@/lib/routes';
import { CALCULATOR_CARDS } from '../decisions/DecisionCard';

/** Each explanation state in words (spec 008 rule 19c): stale is a note, not an alarm. */
const STATE_BADGES: Record<ExplanationState, { text: string; tone: Tone }> = {
  current: { text: 'Explanation up to date', tone: 'confirmed' },
  stale: { text: 'Explanation out of date', tone: 'blue' },
  fallback: { text: 'Explanation could not be written', tone: 'warning' },
  none: { text: 'Explanation not written yet', tone: 'neutral' },
};

/**
 * The state of a decision's latest explanation; nothing until it is known. An
 * out-of-date one offers its update here (spec 008 rule 19b, issue 266): the
 * same `POST /explain` without `force` as the Why page's "Write it again", so
 * a row another tab already wrote comes back instead of a second run. While
 * the job the save or the scheduler queued is still writing it (rule 20a), the
 * row says so and offers nothing (rule 19b, issue 283); `useJob` reads the
 * explanation again when the job ends.
 */
function ExplanationState({
  decisionId,
  calculator,
  explainJobId,
}: {
  decisionId: string;
  calculator: CalculatorKind;
  explainJobId: string | null;
}) {
  const explanation = useExplanation(decisionId);
  const explain = useExplain();
  const job = useJob(explainJobId);
  const writing = Boolean(explainJobId) && !job.isTerminal && !job.isFailed;
  if (writing) {
    return (
      <div role="status" aria-busy="true" className="ml-auto">
        <Badge tone="blue">Writing the explanation</Badge>
      </div>
    );
  }
  const missing = apiErrorCode(explanation.error) === 'not_found';
  if (!explanation.data && !missing) return null;
  const state = explanationState(explanation.data ?? null);
  const { text, tone } = STATE_BADGES[state];
  return (
    <div className="ml-auto flex flex-col items-end gap-2">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {state === 'stale' && (
          <Button
            size="sm"
            loading={explain.isPending}
            onClick={() => explain.mutate({ decisionId, force: false })}
          >
            Update the {CALCULATOR_LABELS[calculator]} explanation
          </Button>
        )}
        <Badge tone={tone}>{text}</Badge>
      </div>
      {explain.isError && (
        <p role="alert" className="m-0 text-small text-ink-3">
          {apiErrorMessage(explain.error, 'We could not update the explanation. Try again.')}
        </p>
      )}
    </div>
  );
}

/**
 * `/why`: every current decision, each linking to its page and saying what
 * state its explanation is in (spec 008 rule 19c, issue 227), that it is being
 * written while its job runs (rule 19b, issue 283), with the way to update one
 * that is out of date (rule 19b, issue 266), or for an emergency fund, which is
 * never explained, linking to its saved numbers (spec 011 rule 18).
 */
export function WhyIndexScreen() {
  const decisions = useDecisions();
  const items = decisions.data?.items;
  // Every "Saved" date is the person's day in the profile's zone (spec 019 rule 6).
  const timeZone = useProfile().data?.time_zone;

  return (
    <>
      <PageTitle
        title="Why each decision"
        lead="What each saved decision means for your money. An emergency fund has no tax rules to explain, so its page shows the numbers you saved."
      />
      {decisions.isError ? (
        <Notice tone="warning" role="alert">
          {apiErrorMessage(
            decisions.error,
            'We could not load your decisions. Reload the page to try again.',
          )}
        </Notice>
      ) : !items ? (
        <Card aria-label="Loading your decisions" aria-busy="true">
          <Skeleton className="w-1/2" />
          <Skeleton className="w-2/3" />
        </Card>
      ) : items.length === 0 ? (
        <Card gap={14} aria-label="Saved decisions">
          <p className="m-0">No decisions saved yet.</p>
          <div>
            <Button href={firstDecisionRoute()} variant="primary">
              Go to decisions
            </Button>
          </div>
        </Card>
      ) : (
        <Card padding={20} gap={0}>
          <ul aria-label="Saved decisions" className="m-0 list-none p-0">
            {items.map(({ calculator, current }) => {
              const { icon, tone } = CALCULATOR_CARDS[calculatorIdOf(calculator)];
              return (
                <li
                  key={calculator}
                  className="flex items-center gap-3 border-t border-line py-3 first:border-t-0 first:pt-0 last:pb-0"
                >
                  <IconTile tone={tone}>{icon}</IconTile>
                  <div className="min-w-0">
                    <Link href={whyRoute(current.id)} className="font-semibold">
                      {CALCULATOR_LABELS[calculator]}
                    </Link>
                    <div className="text-small text-ink-3">
                      Saved {savedDateText(current, timeZone)}
                      {!isExplained(calculator) && ' · No written explanation'}
                    </div>
                  </div>
                  {isExplained(calculator) && (
                    <ExplanationState
                      decisionId={current.id}
                      calculator={calculator}
                      explainJobId={current.explain_job_id}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </>
  );
}
