'use client';

import {
  hashKey,
  hydrate,
  QueryClient,
  QueryClientProvider,
  type QueryKey,
  type QueryState,
} from '@tanstack/react-query';
import type { Route } from 'next';
import { useState, type ReactNode } from 'react';
import { Header } from '@/components/chrome/Header';
import { LoadStatusNotice } from '@/components/chrome/LoadStatusNotice';
import { Shell } from '@/components/chrome/Shell';
import { UserMenu } from '@/components/chrome/UserMenu';
import { SideNav, type NavKey } from '@/components/chrome/SideNav';
import { CheckInIndexScreen } from '@/components/screens/check-in/CheckInIndexScreen';
import { CheckInScreen } from '@/components/screens/check-in/CheckInScreen';
import { checkInWindow } from '@/components/screens/check-in/checkin-format';
import { NET_WORTH_MONTHS } from '@/components/screens/check-in/NetWorthCard';
import { ConfirmIndexScreen } from '@/components/screens/confirm/ConfirmIndexScreen';
import { ConfirmScreen } from '@/components/screens/confirm/ConfirmScreen';
import { DecisionStepScreen } from '@/components/screens/decisions/DecisionStepScreen';
import { HomeScreen } from '@/components/screens/home/HomeScreen';
import { LinkScreen } from '@/components/screens/link/LinkScreen';
import { PlanScreen } from '@/components/screens/plan/PlanScreen';
import { SpendingScreen } from '@/components/screens/spending/SpendingScreen';
import { WhyIndexScreen } from '@/components/screens/why/WhyIndexScreen';
import { WhyScreen } from '@/components/screens/why/WhyScreen';
import { NoApiAnswer } from '@/lib/api/answer-middleware';
import { $api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { periodFilters } from '@/lib/api/hooks';
import { queryKeys } from '@/lib/api/keys';
import type { CheckInDetail, Decision } from '@/lib/api/types';
import { CALCULATORS, type CalculatorId } from '@/lib/features';
import { checkInRoute } from '@/lib/routes';
import type { SetupProgress } from '@/lib/setup-progress';
import {
  SAMPLE_PERIOD,
  sampleCashflow,
  sampleRecurring,
  sampleSpendingMonths,
  sampleSpendingSummary,
} from '@/test/fixtures/cashflow';
import {
  completedNovemberCheckIn,
  NOVEMBER_ID,
  NOVEMBER_PERIOD,
  novemberCalendar,
  novemberCheckIn,
  octoberCheckIn,
  overdueNovemberCalendar,
  overdueNovemberCheckIn,
  sampleHoldings,
  sampleNetWorth,
  summaryOf,
} from '@/test/fixtures/checkins';
import {
  DECISION_V1_ID,
  DECISION_V2_ID,
  REPLACED_AT,
  sampleCalendarEvent,
  sampleDecision,
  sampleExplanation,
  sampleFallbackExplanation,
  sampleK401,
  sampleK401Inputs,
  sampleProfile,
} from '@/test/fixtures/decisions';
import {
  BENEFITS_DOC_ID,
  confirmedDocument,
  manualEntryProposal,
  PAY_STUB_DOC_ID,
  sampleBenefitsDocument,
  confirmedDocumentDetail,
  sampleDocument,
  sampleDocumentDetail,
  samplePayStub,
} from '@/test/fixtures/documents';
import {
  EMERGENCY_DECISION_ID,
  HEALTH_DECISION_ID,
  sampleBenefitsPlans,
  sampleBenefitsProposal,
  sampleEmergencyDecision,
  sampleGoal,
  sampleHealthDecision,
  samplePlanningEvents,
} from '@/test/fixtures/planning';
import {
  SAMPLE_NOW,
  SAMPLE_USER,
  sampleAccounts,
  sampleTransactions,
} from '@/test/fixtures/sample';
import { emptyPlan, samplePlan } from '@/test/fixtures/plan';
import { sampleW4Decision, sampleW4Event, W4_DECISION_ID } from '@/test/fixtures/w4';

/*
 * A setup screen in the app frame, rendered from the mockup's sample data
 * (src/test/fixtures/sample.ts) with no API. The data is seeded into a
 * private QueryClient that never refetches, so the page is deterministic for
 * the Playwright visual baselines and the side-by-side check against the
 * mockup. A read can also be seeded as failed (`seed.failed`: the API's
 * refusal, or no answer) or as still waiting (`seed.waiting`), for the states
 * the hardening work added (issue 286). Development only: the /dev/screens
 * pages are 404 in production.
 */

export type SampleScreenName =
  | 'home'
  | 'link'
  | 'link-documents'
  | 'confirm'
  | 'confirm-manual'
  | 'confirm-unread'
  | 'confirm-benefits'
  | 'confirm-extracting'
  | 'confirm-failed'
  | 'confirm-confirmed'
  | 'confirm-index'
  | 'confirm-index-empty'
  | 'account'
  | 'spending'
  | 'spending-load-more-failed'
  | 'decisions-emergency-fund'
  | 'decisions-401k'
  | 'decisions-401k-refused'
  | 'decisions-health-plan'
  | 'decisions-w4'
  | 'decisions-after-alpha'
  | 'why'
  | 'why-fallback'
  | 'why-stale'
  | 'why-emergency-fund'
  | 'why-index'
  | 'why-replaced'
  | 'why-not-loaded'
  | 'check-in'
  | 'check-in-complete'
  | 'check-in-overdue'
  | 'check-in-index'
  | 'plan'
  | 'plan-empty'
  | 'plan-waking'
  | 'plan-unanswered'
  | 'plan-refresh-failed';

/** The manual-entry variant's document: the same stub, which the AI declined to read. */
const MANUAL_DOC_ID = '4d000000-0000-4000-8000-0000000000aa';
/** The same stub uploaded while the AI was unavailable, which can be read again (issue 163). */
const UNREAD_DOC_ID = '4d000000-0000-4000-8000-0000000000ae';
/** The same stub while it is read, after it failed to open, and once confirmed. */
const EXTRACTING_DOC_ID = '4d000000-0000-4000-8000-0000000000ab';
const FAILED_DOC_ID = '4d000000-0000-4000-8000-0000000000ac';
const CONFIRMED_DOC_ID = '4d000000-0000-4000-8000-0000000000ad';
/** A pay stub upload that could not be opened, and two copies a newer confirm superseded (issue 316). */
const BROKEN_DOC_ID = '4d000000-0000-4000-8000-0000000000b0';
const OLDER_DOC_ID = '4d000000-0000-4000-8000-0000000000b1';
const OLDEST_DOC_ID = '4d000000-0000-4000-8000-0000000000b2';

const SEEDED_AT = Date.parse(SAMPLE_NOW);

/** The API's 500, as `api/app/errors.py` writes it. */
const INTERNAL_ERROR = {
  error: {
    code: 'internal_error',
    message: 'Something went wrong on our side. Try again in a moment.',
  },
};

/** The API's refusal of a pay stub dated a year it has no tables for (issue 324). */
const NO_TABLES_FOR_2027 = {
  error: {
    code: 'validation_error',
    message:
      'This calculator has the federal tax figures for 2026 only; it cannot use a 2027 pay stub until the 2027 figures are added.',
  },
};

/** The next page's cursor in a transactions read that has one (issue 326). */
const NEXT_PAGE_CURSOR = 'eyJvZmZzZXQiOjUwfQ';

interface Seed {
  /** A read that answered: `GET` data under its key. */
  (queryKey: QueryKey, data: unknown): void;
  /**
   * A read that failed, as TanStack keeps it: the error the hook's queryFn
   * threw (the API's body from `$api.useQuery`, an `ApiError` from `unwrap`,
   * a `NoApiAnswer` when the API never answered), with the data it still
   * holds from before, if any, and what the fetch was (a next page). The
   * read stays enabled, so the chrome counts it as on screen, and nothing
   * reads it again on mount: the page shows the failure, and Try again is the
   * person's.
   */
  failed: (
    queryKey: QueryKey,
    error: unknown,
    data?: unknown,
    fetchMeta?: QueryState['fetchMeta'],
  ) => void;
  /**
   * A first read the API has not answered yet: its fetch is in flight and
   * never settles, as while the API wakes from sleep (issue 312). The hook's
   * own read on mount joins it, so nothing goes on the network.
   */
  waiting: (queryKey: QueryKey) => void;
}

/** `GET /decisions` with each decision as its calculator's only version. */
const decisionList = (decisions: readonly Decision[]) => ({
  items: decisions.map((decision) => ({
    calculator: decision.calculator,
    current: decision,
    versions: [
      {
        id: decision.id,
        version: decision.version,
        supersedes_id: null,
        created_at: decision.created_at,
      },
    ],
  })),
});

/** After Confirm: the stub confirmed, the plan details saved and the 401(k) decision v1 at 4%. */
function seedDecided(seed: Seed) {
  const decision = sampleDecision();
  seed(queryKeys.payStubs(), [samplePayStub()]);
  seed(queryKeys.profile(), sampleProfile);
  seed(queryKeys.decisions(), decisionList([decision]));
  seed(queryKeys.decision(DECISION_V1_ID), decision);
  seed(queryKeys.calendar(), [sampleCalendarEvent()]);
  const { inputs, result } = sampleK401(4);
  seed(queryKeys.calc('/calc/401k-match', inputs), { inputs, result });
}

/**
 * Every calculator saved: the 401(k) at 4%, the emergency fund at three
 * months with its goal, the Gold PPO from the confirmed benefits summary, and
 * the W-4 reading those two. Each card's result is seeded under the inputs it
 * builds from these.
 */
function seedAllDecided(seed: Seed) {
  seedDecided(seed);
  const fund = sampleEmergencyDecision();
  const health = sampleHealthDecision();
  const w4 = sampleW4Decision();
  seed(queryKeys.decisions(), decisionList([sampleDecision(), fund, health, w4]));
  // Upcoming events in `GET /calendar` order: by due date.
  seed(queryKeys.calendar(), [sampleCalendarEvent(), sampleW4Event(), ...samplePlanningEvents()]);
  seed(queryKeys.spendingSummary(), sampleSpendingSummary);
  seed(queryKeys.goals(), [sampleGoal()]);
  seed(queryKeys.benefitsPlans(), [...sampleBenefitsPlans]);
  seed(queryKeys.calc('/calc/emergency-fund', fund.inputs), {
    inputs: fund.inputs,
    result: fund.result,
  });
  seed(queryKeys.calc('/calc/health-plans', health.inputs), {
    inputs: health.inputs,
    result: health.result,
  });
  seed(queryKeys.calc('/calc/w4', w4.inputs), { inputs: w4.inputs, result: w4.result });
}

/** Spec 015's November user, a month after the decisions: one check-in open (or done), October's done. */
function seedCheckIns(seed: Seed, november: CheckInDetail) {
  // The sample's today (October 17) is the profile's, never the browser's
  // clock (spec 019 rule 6), so November is not this month's to check again.
  seed(queryKeys.profile(), sampleProfile);
  seed(queryKeys.checkIns(), [summaryOf(november), summaryOf(octoberCheckIn())]);
  seed(queryKeys.checkIn(NOVEMBER_ID), november);
  const { queryKey } = $api.queryOptions('get', '/calendar', {
    params: { query: checkInWindow(NOVEMBER_PERIOD) },
  });
  seed(queryKey, novemberCalendar());
  seed(
    $api.queryOptions('get', '/net-worth', { params: { query: { months: NET_WORTH_MONTHS } } })
      .queryKey,
    sampleNetWorth(),
  );
  seed(queryKeys.holdings(), sampleHoldings());
}

/** Issues 260 and 315: two dates passed, one marked done; the open one is overdue. */
function seedOverdueCheckIn(seed: Seed) {
  seedCheckIns(seed, overdueNovemberCheckIn());
  const { queryKey } = $api.queryOptions('get', '/calendar', {
    params: { query: checkInWindow(NOVEMBER_PERIOD) },
  });
  seed(queryKey, overdueNovemberCalendar());
}

/**
 * Issue 324: a January 2027 pay stub confirmed after the 401(k) decision was
 * saved from the October 2026 one. The card works its inputs out from the new
 * stub, and the calculator refuses the year it has no tables for.
 */
function seedRefusedCalc(seed: Seed) {
  seedDecided(seed);
  seed(queryKeys.payStubs(), [
    samplePayStub({
      tax_year: 2027,
      pay_date: '2027-01-15',
      period_start: '2027-01-01',
      period_end: '2027-01-15',
    }),
  ]);
  const inputs = { ...sampleK401Inputs(4), tax_year: 2027, age: 31 };
  seed.failed(queryKeys.calc('/calc/401k-match', inputs), new ApiError(422, NO_TABLES_FOR_2027));
}

const CHECK_IN_HREFS = { checkIn: checkInRoute(NOVEMBER_ID) };

const ALPHA: readonly CalculatorId[] = ['401k_match'];

/** Every saved decision's step done, and Decisions with them. */
const ALL_DECIDED: Partial<SetupProgress> = {
  decisions: true,
  ...Object.fromEntries(CALCULATORS.map((id) => [id, true])),
};

/** A decision step with every calculator live and saved. */
const decisionStep = (calculator: CalculatorId) => ({
  nav: calculator,
  render: () => <DecisionStepScreen calculator={calculator} calculators={CALCULATORS} />,
  seed: seedAllDecided,
  done: ALL_DECIDED,
});

const SCREENS: Record<
  SampleScreenName,
  {
    nav: NavKey;
    render: () => ReactNode;
    /** The frame `/` renders (`app/page.tsx`): the header with the account menu, no side nav. */
    frame?: 'home';
    /** The header's account menu (UserMenu) in place of the person's name chip. */
    accountMenu?: boolean;
    seed?: (seed: Seed) => void;
    /** Id-bound nav links, as AppSideNav gives them from API data. */
    hrefs?: Partial<Record<NavKey, Route>>;
    /** Done marks, as AppSideNav reads them from API data. */
    done?: Partial<SetupProgress>;
    /** Live calculators, for the nav's decision steps; every one unless given. */
    calculators?: readonly CalculatorId[];
  }
> = {
  // Issue 313: the home screen while its reads load (the setup reads and the
  // check-ins; here they never answer, so the card stays).
  home: { nav: 'link', frame: 'home', accountMenu: true, render: () => <HomeScreen /> },
  link: { nav: 'link', render: () => <LinkScreen showSandboxLink={false} /> },
  // Issue 316: a failed upload with Remove, and the copies a newer confirm
  // superseded folded under "Show 2 earlier copies".
  'link-documents': {
    nav: 'link',
    render: () => <LinkScreen showSandboxLink={false} />,
    seed: (seed) =>
      seed(queryKeys.documents(), [
        sampleDocument({
          id: BROKEN_DOC_ID,
          status: 'failed',
          status_reason: 'unreadable_file',
          page_count: null,
          redaction_count: 0,
          uploaded_at: '2026-10-17T15:59:00Z',
        }),
        confirmedDocument(),
        sampleBenefitsDocument,
        confirmedDocument({
          id: OLDER_DOC_ID,
          superseded: true,
          uploaded_at: '2026-10-17T15:55:00Z',
        }),
        confirmedDocument({
          id: OLDEST_DOC_ID,
          superseded: true,
          uploaded_at: '2026-10-17T15:50:00Z',
        }),
      ]),
  },
  // The Link screen with the header's account menu, for the account deletion flow.
  account: {
    nav: 'link',
    render: () => <LinkScreen showSandboxLink={false} />,
    accountMenu: true,
  },
  confirm: { nav: 'confirm', render: () => <ConfirmScreen documentId={PAY_STUB_DOC_ID} /> },
  'confirm-manual': { nav: 'confirm', render: () => <ConfirmScreen documentId={MANUAL_DOC_ID} /> },
  'confirm-unread': { nav: 'confirm', render: () => <ConfirmScreen documentId={UNREAD_DOC_ID} /> },
  'confirm-benefits': {
    nav: 'confirm',
    render: () => <ConfirmScreen documentId={BENEFITS_DOC_ID} />,
  },
  'confirm-extracting': {
    nav: 'confirm',
    render: () => <ConfirmScreen documentId={EXTRACTING_DOC_ID} />,
  },
  'confirm-failed': { nav: 'confirm', render: () => <ConfirmScreen documentId={FAILED_DOC_ID} /> },
  'confirm-confirmed': {
    nav: 'confirm',
    render: () => <ConfirmScreen documentId={CONFIRMED_DOC_ID} />,
  },
  // /setup/confirm with nothing left to review (issue 263): every document
  // confirmed, so the step shows the stub the plan uses.
  'confirm-index': {
    nav: 'confirm',
    render: () => <ConfirmIndexScreen />,
    seed: (seed) => {
      seed(queryKeys.documents(), [
        confirmedDocument(),
        confirmedDocument({
          ...sampleBenefitsDocument,
          status: 'confirmed',
          employer_name: null,
          pay_date: null,
          plan_names: ['Bronze HSA', 'Gold PPO', 'Saver HDHP'],
        }),
      ]);
      seed(queryKeys.payStubs(), [samplePayStub()]);
    },
  },
  // /setup/confirm before any document: where to add one.
  'confirm-index-empty': {
    nav: 'confirm',
    render: () => <ConfirmIndexScreen />,
    seed: (seed) => {
      seed(queryKeys.documents(), []);
      seed(queryKeys.payStubs(), []);
    },
  },
  spending: {
    nav: 'spending',
    render: () => <SpendingScreen showSankey initialPeriod={SAMPLE_PERIOD} />,
    // The picker counts its months from the profile's today (spec 019 rule 6).
    seed: (seed) => seed(queryKeys.profile(), sampleProfile),
  },
  // Issue 326: the list's first page is on screen and the next one failed to
  // load; the rows stay and the error sits under them with its own Try again.
  'spending-load-more-failed': {
    nav: 'spending',
    render: () => <SpendingScreen showSankey initialPeriod={SAMPLE_PERIOD} />,
    seed: (seed) => {
      seed(queryKeys.profile(), sampleProfile);
      seed.failed(
        queryKeys.transactionPages(periodFilters(SAMPLE_PERIOD)),
        new ApiError(500, INTERNAL_ERROR),
        {
          pages: [{ items: [...sampleTransactions], next_cursor: NEXT_PAGE_CURSOR }],
          pageParams: [null],
        },
        { fetchMore: { direction: 'forward' } },
      );
    },
  },
  // Every calculator live and saved: one sample per step.
  'decisions-emergency-fund': decisionStep('emergency_fund'),
  'decisions-401k': decisionStep('401k_match'),
  // Issue 324: the calculator refuses a pay stub dated a year it has no tables for.
  'decisions-401k-refused': {
    nav: '401k_match',
    render: () => <DecisionStepScreen calculator="401k_match" calculators={CALCULATORS} />,
    seed: seedRefusedCalc,
    done: { '401k_match': true, decisions: true },
  },
  'decisions-health-plan': decisionStep('health_plan'),
  'decisions-w4': decisionStep('w4'),
  // The alpha (calculators=401k_match) with its 401(k) saved: a step that is off.
  'decisions-after-alpha': {
    nav: 'emergency_fund',
    render: () => <DecisionStepScreen calculator="emergency_fund" calculators={ALPHA} />,
    seed: seedDecided,
    done: { '401k_match': true, decisions: true },
    calculators: ALPHA,
  },
  why: {
    nav: 'why',
    render: () => <WhyScreen decisionId={DECISION_V1_ID} />,
    seed: (seed) => {
      seedDecided(seed);
      seed(queryKeys.explanation(DECISION_V1_ID), sampleExplanation());
    },
  },
  'why-fallback': {
    nav: 'why',
    render: () => <WhyScreen decisionId={DECISION_V1_ID} />,
    seed: (seed) => {
      seedDecided(seed);
      seed(queryKeys.explanation(DECISION_V1_ID), sampleFallbackExplanation());
    },
  },
  // Issue 161: verified, but written from figures that have changed since.
  'why-stale': {
    nav: 'why',
    render: () => <WhyScreen decisionId={DECISION_V1_ID} />,
    seed: (seed) => {
      seedDecided(seed);
      seed(queryKeys.explanation(DECISION_V1_ID), sampleExplanation({ stale: true }));
    },
  },
  // Spec 011 rule 18: never explained, so its page is the saved result.
  'why-emergency-fund': {
    nav: 'why',
    render: () => <WhyScreen decisionId={EMERGENCY_DECISION_ID} />,
    seed: (seed) => {
      seedAllDecided(seed);
      seed(queryKeys.decision(EMERGENCY_DECISION_ID), sampleEmergencyDecision());
    },
    done: ALL_DECIDED,
  },
  // Every decision saved, so the index shows the emergency fund's row too, and
  // each explained decision's explanation in a different state (spec 008 rule 19c).
  'why-index': {
    nav: 'why',
    render: () => <WhyIndexScreen />,
    seed: (seed) => {
      seedAllDecided(seed);
      seed(queryKeys.explanation(DECISION_V1_ID), sampleExplanation());
      seed(
        queryKeys.explanation(HEALTH_DECISION_ID),
        sampleExplanation({ decision_id: HEALTH_DECISION_ID, stale: true }),
      );
      seed(
        queryKeys.explanation(W4_DECISION_ID),
        sampleFallbackExplanation({ decision_id: W4_DECISION_ID }),
      );
    },
    done: ALL_DECIDED,
  },
  // Issue 227: the 401(k) at 4% after a 5% version replaced it.
  'why-replaced': {
    nav: 'why',
    render: () => <WhyScreen decisionId={DECISION_V1_ID} />,
    seed: (seed) => {
      seedDecided(seed);
      const replaced = sampleDecision({ is_current: false });
      const { inputs, result } = sampleK401(5);
      const current = sampleDecision({
        id: DECISION_V2_ID,
        version: 2,
        supersedes_id: DECISION_V1_ID,
        inputs: { ...inputs },
        result: { ...result },
        created_at: REPLACED_AT,
      });
      seed(queryKeys.decision(DECISION_V1_ID), replaced);
      seed(queryKeys.decisions(), {
        items: [
          {
            calculator: current.calculator,
            current,
            versions: [current, replaced].map(({ id, version, supersedes_id, created_at }) => ({
              id,
              version,
              supersedes_id,
              created_at,
            })),
          },
        ],
      });
      seed(queryKeys.explanation(DECISION_V1_ID), sampleExplanation());
    },
  },
  // Issue 327: the decision could not be read (the API's 500), said with Try again.
  'why-not-loaded': {
    nav: 'why',
    render: () => <WhyScreen decisionId={DECISION_V1_ID} />,
    seed: (seed) => {
      seedDecided(seed);
      seed.failed(queryKeys.decision(DECISION_V1_ID), INTERNAL_ERROR);
    },
  },
  'check-in': {
    nav: 'checkIn',
    render: () => <CheckInScreen checkInId={NOVEMBER_ID} />,
    seed: (seed) => seedCheckIns(seed, novemberCheckIn()),
    hrefs: CHECK_IN_HREFS,
  },
  // Issues 260 and 315: an Overdue card apart from Coming up, and a handled
  // date finding worded by what the person did.
  'check-in-overdue': {
    nav: 'checkIn',
    render: () => <CheckInScreen checkInId={NOVEMBER_ID} />,
    seed: seedOverdueCheckIn,
    hrefs: CHECK_IN_HREFS,
  },
  'check-in-complete': {
    nav: 'checkIn',
    render: () => <CheckInScreen checkInId={NOVEMBER_ID} />,
    seed: (seed) => seedCheckIns(seed, completedNovemberCheckIn()),
    hrefs: CHECK_IN_HREFS,
  },
  'check-in-index': {
    nav: 'checkIn',
    render: () => <CheckInIndexScreen />,
    seed: (seed) => seedCheckIns(seed, novemberCheckIn()),
    hrefs: CHECK_IN_HREFS,
  },
  // Every decision saved: the same decisions, goal, dates and pay stub as the other samples.
  plan: {
    nav: 'plan',
    render: () => <PlanScreen />,
    seed: (seed) => seed(queryKeys.plan(), samplePlan()),
  },
  'plan-empty': {
    nav: 'plan',
    render: () => <PlanScreen />,
    seed: (seed) => seed(queryKeys.plan(), emptyPlan()),
  },
  // Issue 312: the API is waking from sleep, so the plan's first read has not
  // answered; after SLOW_LOAD_MS the chrome says so above the skeletons.
  'plan-waking': {
    nav: 'plan',
    render: () => <PlanScreen />,
    seed: (seed) => seed.waiting(queryKeys.plan()),
  },
  // Issue 312: the first read came back as the host's 502 page, not the API's
  // answer; the chrome offers Try again and the plan shows its own fallback.
  'plan-unanswered': {
    nav: 'plan',
    render: () => <PlanScreen />,
    seed: (seed) => seed.failed(queryKeys.plan(), new NoApiAnswer(502)),
  },
  // Issue 325: a refresh of the plan failed; what loaded before stays, under a notice.
  'plan-refresh-failed': {
    nav: 'plan',
    render: () => <PlanScreen />,
    seed: (seed) => seed.failed(queryKeys.plan(), INTERNAL_ERROR, samplePlan()),
  },
};

/**
 * The sample data in a QueryClient. It never reads the clock while the page
 * renders, which `next dev` prerenders to validate the route and where a
 * Date.now() is reported as an unstable value: each entry is stamped with the
 * sample time (TanStack would stamp it with Date.now()), and `'static'` data
 * is never stale (any number, even Infinity, is compared with Date.now()).
 * Reads are off unless a hook turns them on itself (`useJob`, `useCalc`):
 * a hook that polls (`useDocument` while a document is being read) would
 * otherwise ask an API the sample does not have every 1.5 s.
 */
export function seededClient(screen: SampleScreenName = 'link') {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        enabled: false,
        staleTime: 'static',
        gcTime: Infinity,
        retry: false,
        refetchOnMount: false,
      },
      mutations: { retry: 0 },
    },
  });
  const seed: Seed = Object.assign(
    (queryKey: QueryKey, data: unknown) =>
      client.setQueryData(queryKey, data, { updatedAt: SEEDED_AT }),
    {
      failed: (
        queryKey: QueryKey,
        error: unknown,
        data?: unknown,
        fetchMeta: QueryState['fetchMeta'] = null,
      ) => {
        // Enabled, so the read counts as on screen (the chrome's Try again, the
        // card's state); never read again on mount, focus or reconnect, since
        // the sample has no API to answer.
        client.setQueryDefaults(queryKey, {
          enabled: true,
          retryOnMount: false,
          refetchOnWindowFocus: false,
          refetchOnReconnect: false,
        });
        // A seed of the same read answered (the shared seeds below) would keep
        // its data over this older failure: the failure takes its place.
        client.removeQueries({ queryKey, exact: true });
        // TanStack types a query's error as Error; `$api.useQuery` throws the
        // API's body, which the screens read through `apiErrorMessage`.
        const thrown = error as Error;
        const state: QueryState = {
          data,
          dataUpdateCount: data === undefined ? 0 : 1,
          dataUpdatedAt: data === undefined ? 0 : SEEDED_AT,
          error: thrown,
          errorUpdateCount: 1,
          errorUpdatedAt: SEEDED_AT,
          fetchFailureCount: 1,
          fetchFailureReason: thrown,
          fetchMeta,
          isInvalidated: false,
          status: 'error',
          fetchStatus: 'idle',
        };
        hydrate(client, {
          mutations: [],
          queries: [
            {
              queryKey,
              queryHash: hashKey(queryKey),
              state,
              dehydratedAt: SEEDED_AT,
              ...(fetchMeta?.fetchMore ? { queryType: 'infinite' } : {}),
            },
          ],
        });
      },
      waiting: (queryKey: QueryKey) => {
        client.setQueryDefaults(queryKey, { enabled: true });
        // The hook's read on mount joins this one, which never settles.
        void client.prefetchQuery({ queryKey, queryFn: () => new Promise<never>(() => undefined) });
      },
    },
  );

  seed(queryKeys.accounts(), [...sampleAccounts]);
  seed(queryKeys.documents(), [sampleDocument(), sampleBenefitsDocument]);
  seed(queryKeys.payStubs(), []);
  seed(queryKeys.document(PAY_STUB_DOC_ID), sampleDocumentDetail());
  seed(
    queryKeys.document(MANUAL_DOC_ID),
    sampleDocumentDetail(
      { id: MANUAL_DOC_ID, status: 'manual_entry_required', status_reason: 'refused' },
      manualEntryProposal,
    ),
  );
  seed(
    queryKeys.document(UNREAD_DOC_ID),
    sampleDocumentDetail(
      { id: UNREAD_DOC_ID, status: 'manual_entry_required', status_reason: 'no_model' },
      manualEntryProposal,
    ),
  );
  seed(
    queryKeys.document(BENEFITS_DOC_ID),
    sampleDocumentDetail(sampleBenefitsDocument, sampleBenefitsProposal),
  );
  seed(
    queryKeys.document(EXTRACTING_DOC_ID),
    sampleDocumentDetail({ id: EXTRACTING_DOC_ID, status: 'extracting' }, null),
  );
  seed(
    queryKeys.document(FAILED_DOC_ID),
    sampleDocumentDetail(
      { id: FAILED_DOC_ID, status: 'failed', status_reason: 'unreadable_file' },
      null,
    ),
  );
  seed(queryKeys.document(CONFIRMED_DOC_ID), confirmedDocumentDetail({ id: CONFIRMED_DOC_ID }));
  // The Spending screen's list for the sample period (spec 003 rule 17a).
  seed(queryKeys.transactionPages(periodFilters(SAMPLE_PERIOD)), {
    pages: [{ items: [...sampleTransactions], next_cursor: null }],
    pageParams: [null],
  });
  const period = { params: { query: { ...SAMPLE_PERIOD } } };
  seed($api.queryOptions('get', '/cashflow', period).queryKey, sampleCashflow());
  seed(queryKeys.recurring(), [...sampleRecurring]);
  seed(queryKeys.spendingMonths(), sampleSpendingMonths);
  SCREENS[screen].seed?.(seed);
  return client;
}

export function SampleScreen({ screen }: { screen: SampleScreenName }) {
  const [client] = useState(() => seededClient(screen));
  const { nav, render, frame, hrefs, done, calculators, accountMenu = false } = SCREENS[screen];
  const context = `${SAMPLE_USER.employer} · ${SAMPLE_USER.frequency}`;
  const header = accountMenu ? (
    <Header chips={[context]} account={<UserMenu label={SAMPLE_USER.name} />} />
  ) : (
    <Header chips={[context, SAMPLE_USER.name]} />
  );
  if (frame === 'home') {
    return (
      <QueryClientProvider client={client}>
        <div className="flex min-h-screen flex-col">
          {header}
          {render()}
        </div>
      </QueryClientProvider>
    );
  }
  return (
    <QueryClientProvider client={client}>
      <Shell
        header={header}
        nav={<SideNav current={nav} hrefs={hrefs} done={done} calculators={calculators} />}
      >
        {/* As the (app) layout places it: the app is waking up, or a load the API never answered (issue 258). */}
        <LoadStatusNotice />
        {render()}
      </Shell>
    </QueryClientProvider>
  );
}
