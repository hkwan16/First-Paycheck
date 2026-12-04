import type { Route } from 'next';
import { liveNeighbors, STEP_TEXT } from '@/lib/decision-steps';
import type { CalculatorId } from '@/lib/features';
import { decisionStepRoute } from '@/lib/routes';

export interface StepFooterLinks {
  back: { href: Route; label: string };
  /**
   * Secondary while the step has something to save: the card's save is its one
   * primary action (spec 018 rule 5b). Primary only for "See your plan" once
   * the last step's decision is settled, when the way on is the one action left.
   */
  next: { label: string; href: Route; primary: boolean };
}

export interface StepFooterOptions {
  /** The step's decision is saved and needs no review (spec 018 rule 8). */
  settled?: boolean;
}

/**
 * A decision step's Back and next (spec 018 rule 6): the live steps on either
 * side, else Spending before the first and the plan after the last, every
 * label in the one pattern "Back to {name}" and "Next: {name}".
 */
export function stepFooter(
  calculator: CalculatorId,
  live: readonly CalculatorId[],
  { settled = false }: StepFooterOptions = {},
): StepFooterLinks {
  const { previous, next } = liveNeighbors(calculator, live);
  return {
    back: previous
      ? { href: decisionStepRoute(previous), label: `Back to ${STEP_TEXT[previous].name}` }
      : { href: '/setup/spending', label: 'Back to Spending' },
    next: next
      ? { label: `Next: ${STEP_TEXT[next].name}`, href: decisionStepRoute(next), primary: false }
      : { label: 'See your plan', href: '/plan', primary: settled },
  };
}
