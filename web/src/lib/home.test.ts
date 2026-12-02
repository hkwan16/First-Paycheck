import { describe, expect, it } from 'vitest';
import {
  completedNovemberCheckIn,
  NOVEMBER_ID,
  novemberCheckIn,
  octoberCheckIn,
  summaryOf,
} from '@/test/fixtures/checkins';
import { CALCULATORS } from './features';
import { FIRST_SETUP_ROUTE, homeRoute, type HomeState } from './home';
import type { SetupProgress } from './setup-progress';

const NOTHING_DONE: SetupProgress = {
  link: false,
  confirm: false,
  spending: false,
  decisions: false,
  plan: false,
  emergency_fund: false,
  '401k_match': false,
  health_plan: false,
  w4: false,
};

/** A loaded state: nothing done unless said, every calculator live, no check-ins. */
function ready(
  progress: Partial<SetupProgress> = {},
  rest: Partial<Omit<HomeState & { status: 'ready' }, 'status' | 'progress'>> = {},
): HomeState {
  return {
    status: 'ready',
    progress: { ...NOTHING_DONE, ...progress },
    liveCalculators: CALCULATORS,
    checkIns: [],
    ...rest,
  };
}

const ALL_DECISIONS = {
  decisions: true,
  emergency_fund: true,
  '401k_match': true,
  health_plan: true,
  w4: true,
} as const;

describe('homeRoute (issue 261)', () => {
  it('decides nothing while the reads are still loading', () => {
    expect(homeRoute({ status: 'pending' })).toBeNull();
  });

  it('falls back to the first setup step when a read failed, as home always did', () => {
    expect(homeRoute({ status: 'error' })).toBe('/setup/link');
    expect(FIRST_SETUP_ROUTE).toBe('/setup/link');
  });

  describe('a person with saved decisions', () => {
    const withPlan = { link: true, confirm: true, spending: true, ...ALL_DECISIONS };

    it('opens the newest open check-in that still has findings to look at', () => {
      const checkIns = [summaryOf(novemberCheckIn()), summaryOf(octoberCheckIn())];
      expect(homeRoute(ready(withPlan, { checkIns }))).toBe(`/check-in/${NOVEMBER_ID}`);
    });

    it('goes to the plan when every check-in is completed, or there is none', () => {
      const completed = [summaryOf(completedNovemberCheckIn()), summaryOf(octoberCheckIn())];
      expect(homeRoute(ready(withPlan, { checkIns: completed }))).toBe('/plan');
      expect(homeRoute(ready(withPlan))).toBe('/plan');
    });

    it('goes to the plan when the open check-in has nothing left to look at', () => {
      const quiet = { ...summaryOf(novemberCheckIn()), finding_count: 0, handled_count: 0 };
      expect(homeRoute(ready(withPlan, { checkIns: [quiet] }))).toBe('/plan');
    });

    it('is past setup even with an earlier step open, such as no bank linked', () => {
      expect(homeRoute(ready({ ...ALL_DECISIONS, link: false }))).toBe('/plan');
    });

    it('counts the live calculators only: the alpha with its one calculator saved', () => {
      const alpha = ready(
        { link: true, confirm: true, spending: true, decisions: true, '401k_match': true },
        { liveCalculators: ['401k_match'] },
      );
      expect(homeRoute(alpha)).toBe('/plan');
    });
  });

  describe('a person still in setup', () => {
    it('starts at Link with nothing done', () => {
      expect(homeRoute(ready())).toBe('/setup/link');
    });

    it('goes to the next unfinished step in the nav order', () => {
      expect(homeRoute(ready({ link: true }))).toBe('/setup/confirm');
      expect(homeRoute(ready({ link: true, confirm: true }))).toBe('/setup/spending');
    });

    it('goes to the first live decision step without a saved decision', () => {
      const setupDone = { link: true, confirm: true, spending: true };
      expect(homeRoute(ready(setupDone))).toBe('/setup/decisions/emergency-fund');
      expect(homeRoute(ready({ ...setupDone, emergency_fund: true }))).toBe(
        '/setup/decisions/401k',
      );
      expect(homeRoute(ready({ ...setupDone, emergency_fund: true, '401k_match': true }))).toBe(
        '/setup/decisions/health-plan',
      );
      // A step saved out of order does not skip the ones before it.
      expect(homeRoute(ready({ ...setupDone, w4: true }))).toBe('/setup/decisions/emergency-fund');
    });

    it('skips the calculators that are not live', () => {
      const setupDone = { link: true, confirm: true, spending: true };
      expect(homeRoute(ready(setupDone, { liveCalculators: ['401k_match', 'w4'] }))).toBe(
        '/setup/decisions/401k',
      );
      expect(
        homeRoute(
          ready({ ...setupDone, '401k_match': true }, { liveCalculators: ['401k_match', 'w4'] }),
        ),
      ).toBe('/setup/decisions/w4');
    });

    it('comes before the check-ins: an open check-in does not pull a person out of setup', () => {
      const checkIns = [summaryOf(novemberCheckIn())];
      expect(homeRoute(ready({ link: true }, { checkIns }))).toBe('/setup/confirm');
    });
  });
});
