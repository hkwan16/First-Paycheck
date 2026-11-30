import type { Route } from 'next';
import type { CheckInSummary } from './api/types';
import { liveSteps } from './decision-steps';
import type { CalculatorId } from './features';
import { checkInRoute, decisionStepRoute, firstDecisionRoute } from './routes';
import type { SetupProgress, SetupStep } from './setup-progress';

/*
 * Where `/` takes a signed-in person (issue 261). The reads are the side
 * nav's (setup-progress) plus the check-ins; this module only compares them.
 */

/** What the home screen knows so far: nothing, a failed read, or everything it reads. */
export type HomeState =
  | { status: 'pending' }
  | { status: 'error' }
  | {
      status: 'ready';
      progress: SetupProgress;
      liveCalculators: readonly CalculatorId[];
      /** `GET /check-ins`, newest first. */
      checkIns: readonly CheckInSummary[];
    };

/** The first setup step: where home always went, and still goes when a read fails. */
export const FIRST_SETUP_ROUTE: Route = '/setup/link';

const STEP_ROUTES: Record<Exclude<SetupStep, 'decisions'>, Route> = {
  link: FIRST_SETUP_ROUTE,
  confirm: '/setup/confirm',
  spending: '/setup/spending',
};

/** The setup steps before Decisions, in the nav's order. */
const STEPS_BEFORE_DECISIONS = ['link', 'confirm', 'spending'] as const;

/**
 * The route for what the home screen knows: null while the reads are still
 * loading. A person whose Decisions step is done (every live calculator saved
 * and needing no review) is past setup: the newest open check-in with
 * findings still to look at, else the plan. Anyone else goes to their first
 * unfinished step in the nav's order, a decision step included. A failed
 * read is no basis for a guess, so it goes where home always went.
 */
export function homeRoute(state: HomeState): Route | null {
  if (state.status === 'pending') return null;
  if (state.status === 'error') return FIRST_SETUP_ROUTE;
  const { progress, liveCalculators, checkIns } = state;

  if (progress.decisions) {
    const open = checkIns.find(
      (checkIn) => checkIn.status === 'open' && checkIn.finding_count > checkIn.handled_count,
    );
    return open ? checkInRoute(open.id) : '/plan';
  }

  const step = STEPS_BEFORE_DECISIONS.find((key) => !progress[key]);
  if (step) return STEP_ROUTES[step];
  const decision = liveSteps(liveCalculators).find((calculator) => !progress[calculator]);
  return decision ? decisionStepRoute(decision) : firstDecisionRoute(liveCalculators);
}
