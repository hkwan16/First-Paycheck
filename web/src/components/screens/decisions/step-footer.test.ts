import { describe, expect, it } from 'vitest';
import { CALCULATORS } from '@/lib/features';
import { stepFooter } from './step-footer';

describe('stepFooter (spec 018 rules 5b and 6)', () => {
  it.each([
    [
      'every live: the first step goes back to Spending',
      CALCULATORS,
      'emergency_fund',
      { href: '/setup/spending', label: 'Back to Spending' },
      { label: 'Next: 401(k)', href: '/setup/decisions/401k', primary: false },
    ],
    [
      'every live: a middle step',
      CALCULATORS,
      'health_plan',
      { href: '/setup/decisions/401k', label: 'Back to 401(k)' },
      { label: 'Next: W-4', href: '/setup/decisions/w4', primary: false },
    ],
    [
      'every live: the last step goes on to the plan',
      CALCULATORS,
      'w4',
      { href: '/setup/decisions/health-plan', label: 'Back to health plan' },
      { label: 'See your plan', href: '/plan', primary: false },
    ],
    [
      'the alpha: the 401(k) is the only step',
      ['401k_match'],
      '401k_match',
      { href: '/setup/spending', label: 'Back to Spending' },
      { label: 'See your plan', href: '/plan', primary: false },
    ],
    [
      'the alpha: a placeholder step has the live steps around it',
      ['401k_match'],
      'health_plan',
      { href: '/setup/decisions/401k', label: 'Back to 401(k)' },
      { label: 'See your plan', href: '/plan', primary: false },
    ],
    [
      'skips a step in the middle that is not live',
      ['emergency_fund', 'w4'],
      'emergency_fund',
      { href: '/setup/spending', label: 'Back to Spending' },
      { label: 'Next: W-4', href: '/setup/decisions/w4', primary: false },
    ],
  ] as const)('%s', (_name, live, step, back, next) => {
    expect(stepFooter(step, live)).toEqual({ back, next });
  });

  it('names the emergency fund in lower case mid-sentence', () => {
    expect(stepFooter('401k_match', CALCULATORS).back).toEqual({
      href: '/setup/decisions/emergency-fund',
      label: 'Back to emergency fund',
    });
  });

  it('makes See your plan primary only once the last step is settled (rule 5b, issue 270)', () => {
    expect(stepFooter('w4', CALCULATORS, { settled: true }).next).toEqual({
      label: 'See your plan',
      href: '/plan',
      primary: true,
    });
    expect(stepFooter('w4', CALCULATORS, { settled: false }).next.primary).toBe(false);
    // A middle step's next never is, saved or not: the card's save is the step's action.
    expect(stepFooter('health_plan', CALCULATORS, { settled: true }).next).toEqual({
      label: 'Next: W-4',
      href: '/setup/decisions/w4',
      primary: false,
    });
    // The alpha: the 401(k) is the last live step.
    expect(stepFooter('401k_match', ['401k_match'], { settled: true }).next.primary).toBe(true);
  });
});
