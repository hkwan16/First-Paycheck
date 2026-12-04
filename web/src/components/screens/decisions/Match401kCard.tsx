'use client';

import Link from 'next/link';
import { useState, type ReactNode, type Ref } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { KVList } from '@/components/ui/KV';
import { Money } from '@/components/ui/Money';
import { Notice } from '@/components/ui/Notice';
import { Range } from '@/components/ui/Range';
import { Skeleton } from '@/components/ui/Skeleton';
import { Tile } from '@/components/ui/Tile';
import { apiErrorMessage } from '@/lib/api/errors';
import {
  useCalc,
  useDecisions,
  usePayStubs,
  useProfile,
  useSaveDecision,
  type CalcState,
} from '@/lib/api/hooks';
import type { K401MatchInput, PayStub, Profile } from '@/lib/api/types';
import { cn } from '@/lib/cn';
import { useFocusHandoff } from '@/lib/focus-handoff';
import { formatDate } from '@/lib/dates';
import {
  ageAtYearEnd,
  asK401Inputs,
  currentDecision,
  decisionSaveState,
  percentInput,
  type DecisionSaveState,
} from '@/lib/decisions';
import { toneText } from '@/lib/design/tone';
import { formatRate } from '@/lib/money';
import { whyRoute } from '@/lib/routes';
import { guardLeaving, useUnsavedGuard } from '@/lib/unsaved-guard';
import { CALCULATOR_CARDS, DecisionCard, SaveButton } from './DecisionCard';
import {
  K401_CONTEXT_INPUTS,
  matchHeadline,
  saveBadgeTone,
  saveErrorText,
  tiersText,
} from './decision-format';
import { K401Notices, K401ResultRows } from './K401Result';
import { needsPlanDetails } from './plan-details';
import { PlanDetailsForm } from './PlanDetailsForm';
import { ResultStatus } from './ResultStatus';
import { ReviewNotice } from './ReviewNotice';
import { SalaryQuestion } from './SalaryQuestion';

const CALC_PATH = '/calc/401k-match';
const SLIDER_MAX = 15;

interface Ready {
  profile: Profile;
  payStub: PayStub;
}

/**
 * The calculator's inputs from the profile, the pay stub and the contribution
 * the person set, or null until they can be sent. The age is the tax year
 * less the profile's birth year. Percentages go in the API's stored form, so
 * they compare equal to a saved decision's inputs. The stub's own rate goes
 * along for the comparison against today's paycheck (spec 006 rule 8a), null
 * when the stub has none.
 */
function k401Inputs(ready: Ready | null, pct: number): K401MatchInput | null {
  if (!ready) return null;
  const { profile, payStub } = ready;
  const age = ageAtYearEnd(payStub.tax_year, profile.birth_year);
  if (age === null || !profile.pay_schedule || !profile.filing_status) return null;
  if (profile.salary_cents == null) return null;
  return {
    salary_cents: profile.salary_cents,
    pay_periods_per_year: profile.pay_schedule.periods_per_year,
    match_tiers: profile.match_tiers ?? [],
    contribution_pct: percentInput(pct),
    tax_year: payStub.tax_year,
    filing_status: profile.filing_status,
    age,
    pay_stub_contribution_pct: payStub.retirement_contribution_pct,
  };
}

/**
 * Where the contribution starts (spec 006 rule 14): the saved decision's rate,
 * else the rate the newest pay stub shows going in now, else 0. Starting at 0
 * for someone whose stub shows a contribution told them they left the whole
 * match behind (issue 132). The strings are read as numbers, never computed.
 */
function startingContribution(saved: K401MatchInput | null, payStub: PayStub | undefined) {
  const rate = saved?.contribution_pct ?? payStub?.retirement_contribution_pct ?? null;
  return rate === null ? 0 : Number(rate);
}

/**
 * The 401(k) match card, from docs/mockup/Decisions.dc.html. Salary, pay
 * schedule, filing status, the match formula and the birth year come from the
 * profile (asked for here when missing), the tax year from the confirmed pay
 * stub, and the person sets their contribution. Every number in the result is the
 * calculator's (`POST /calc/401k-match` through `useCalc`); saving sends that
 * result back for the server to recompute and keep as the next version.
 */
export function Match401kCard() {
  const profile = useProfile();
  const payStubs = usePayStubs();
  const decisions = useDecisions();
  const current = currentDecision(decisions.data, 'k401_match');
  const payStub = payStubs.data?.[0];
  const saved = current ? asK401Inputs(current.inputs) : null;

  const [editing, setEditing] = useState(false);
  const [planFormDirty, setPlanFormDirty] = useState(false);
  // Focus when the plan details form and the calculator take each other's place (issue 167).
  const focus = useFocusHandoff<'plan-form' | 'change-plan' | 'contribution'>();
  // What the person has set; until they touch the slider, where it starts.
  const [contribution, setContribution] = useState<number | null>(null);
  const pct = contribution ?? startingContribution(saved, payStub);
  const save = useSaveDecision('k401_match');

  const loaded = profile.data !== undefined && payStubs.data !== undefined && decisions.data;
  // The salary question is open (spec 005 rule 24c): nothing is calculated until it is answered.
  const question = loaded ? (profile.data.salary_review ?? null) : null;
  const ready: Ready | null =
    loaded && payStub && !editing && !needsPlanDetails(profile.data) && question === null
      ? { profile: profile.data, payStub }
      : null;

  const inputs = k401Inputs(ready, pct);
  const calc = useCalc(CALC_PATH, inputs);

  // On the calculator, the badge compares what is set; elsewhere, only whether a version exists.
  // The stub's rate is payroll today, not the decision (spec 006 rule 8a).
  const state = decisionSaveState(current, ready ? inputs : (current?.inputs ?? null), {
    ignore: K401_CONTEXT_INPUTS,
    timeZone: profile.data?.time_zone,
  });
  const edit = (apply: () => void) => {
    apply();
    if (save.isError) save.reset();
  };
  // Leaving with the slider moved and not saved asks first (issue 259).
  const { data: result, inputs: sent } = calc;
  useUnsavedGuard({
    dirty:
      // A profile save can retire the form before its final dirty notification
      // settles. Only edits in a form still on screen can block navigation.
      (planFormDirty && (editing || (loaded && !!payStub && needsPlanDetails(profile.data)))) ||
      (contribution !== null &&
        (state.status !== 'saved' || (editing && Number(saved?.contribution_pct) !== pct))),
    save:
      calc.isCurrent && result && sent
        ? () => save.mutateAsync({ inputs: sent, result, current })
        : null,
  });

  let body: ReactNode;
  const failed = profile.error ?? payStubs.error ?? decisions.error;
  if (failed) {
    body = (
      <Notice tone="warning" compact role="alert">
        {apiErrorMessage(failed, 'Could not load your plan details. Reload the page to try again.')}
      </Notice>
    );
  } else if (!loaded) {
    body = (
      <div className="flex flex-col gap-3">
        <Skeleton className="w-full" />
        <Skeleton className="w-3/4" />
        <span className="sr-only">Loading your 401(k) details.</span>
      </div>
    );
  } else if (!payStub) {
    body = (
      <>
        <Notice tone="blue" compact icon={null}>
          This step reads your tax year and pay schedule from a confirmed pay stub.
        </Notice>
        <div>
          <Button href="/setup/confirm" onClick={guardLeaving} variant="primary">
            Confirm your pay stub
          </Button>
        </div>
      </>
    );
  } else if (question !== null && !editing && !needsPlanDetails(profile.data)) {
    body = (
      <SalaryQuestion
        profile={profile.data}
        question={question}
        onAnswered={() => focus.moveTo('contribution')}
      />
    );
  } else if (!ready) {
    const complete = !needsPlanDetails(profile.data);
    body = (
      <PlanDetailsForm
        ref={focus.target('plan-form')}
        profile={profile.data}
        payStub={payStub}
        onDirtyChange={setPlanFormDirty}
        onSaved={() => {
          // Back to the button that opened the form, else on to the contribution.
          focus.moveTo(editing ? 'change-plan' : 'contribution');
          setPlanFormDirty(false);
          setEditing(false);
        }}
        onCancel={
          complete
            ? () => {
                focus.moveTo('change-plan');
                setPlanFormDirty(false);
                setEditing(false);
              }
            : undefined
        }
      />
    );
  } else {
    body = (
      <Calculator
        {...ready}
        pct={pct}
        inputs={inputs}
        calc={calc}
        state={state}
        saving={save.isPending}
        saveError={save.isError ? saveErrorText(save.error) : null}
        whyHref={current ? whyRoute(current.id) : null}
        onContribution={(value) => edit(() => setContribution(value))}
        onSave={() => {
          if (state.status === 'saved' || !calc.isCurrent || !calc.data || !calc.inputs) return;
          save.mutate({ inputs: calc.inputs, result: calc.data, current });
        }}
        onEditPlan={() => {
          focus.moveTo('plan-form');
          setEditing(true);
        }}
        changePlanRef={focus.target('change-plan')}
        contributionRef={focus.target('contribution')}
      />
    );
  }

  const { icon, tone } = CALCULATOR_CARDS['401k_match'];
  return (
    <DecisionCard
      id="k401"
      title="401(k) match"
      icon={icon}
      tone={tone}
      busy={!loaded && !failed}
      badge={loaded ? <Badge tone={saveBadgeTone(state.status)}>{state.label}</Badge> : undefined}
    >
      {loaded && !failed && current && <ReviewNotice decision={current} />}
      {body}
    </DecisionCard>
  );
}

interface CalculatorProps extends Ready {
  pct: number;
  inputs: K401MatchInput | null;
  calc: CalcState<typeof CALC_PATH>;
  state: DecisionSaveState;
  saving: boolean;
  saveError: string | null;
  whyHref: ReturnType<typeof whyRoute> | null;
  onContribution: (value: number) => void;
  onSave: () => void;
  onEditPlan: () => void;
  changePlanRef: Ref<HTMLButtonElement>;
  /** Around the contribution slider, which takes focus after the first plan details. */
  contributionRef: Ref<HTMLDivElement>;
}

/** The controls, the result panel and the save row. */
function Calculator({
  profile,
  payStub,
  pct,
  inputs,
  calc,
  state,
  saving,
  saveError,
  whyHref,
  onContribution,
  onSave,
  onEditPlan,
  changePlanRef,
  contributionRef,
}: CalculatorProps) {
  const employer = payStub.employer_name ?? 'Your employer';
  const result = calc.data;
  const stubRate = payStub.retirement_contribution_pct;
  // The headline of the result on screen, at the rate it was calculated at,
  // kept with it while the next one loads.
  const headline =
    result && inputs !== null
      ? matchHeadline(result, {
          chosen: calc.inputs?.contribution_pct ?? inputs.contribution_pct,
          payStub: stubRate,
        })
      : null;

  return (
    <>
      <p className="m-0 text-small text-ink-3">
        {employer} matches{' '}
        <strong className="text-ink-2">{tiersText(profile.match_tiers ?? [])}</strong> of your{' '}
        <Money cents={profile.salary_cents ?? 0} decimals={0} /> salary. Your{' '}
        {formatDate(payStub.pay_date, 'short')} pay stub shows{' '}
        <Money cents={payStub.retirement_contribution_cents} /> a paycheck
        {stubRate !== null && `, ${formatRate(stubRate)} of your pay before taxes,`} going to your
        401(k).
      </p>

      <div ref={contributionRef}>
        <Range
          id="k401-contribution"
          label="Your contribution"
          valueLabel={`${formatRate(pct)} of salary`}
          min={0}
          max={Math.max(SLIDER_MAX, Math.ceil(pct))}
          step={1}
          value={pct}
          onChange={onContribution}
        />
      </div>

      <Tile
        tone="plum"
        role="group"
        aria-label="Your numbers"
        aria-busy={(inputs !== null && calc.isBusy) || undefined}
      >
        {inputs === null ? (
          <p className="m-0 text-small text-ink-3">Add your plan details to see your numbers.</p>
        ) : calc.isError ? (
          <Notice tone="warning" compact role="alert">
            {apiErrorMessage(calc.error, 'Could not work out your numbers. Try again in a moment.')}
          </Notice>
        ) : result ? (
          <>
            <div className={cn('text-headline font-bold', toneText.plum)}>{headline}</div>
            <KVList rules="all" spacing="panel">
              <K401ResultRows result={result} employer={employer} payStubDate={payStub.pay_date} />
            </KVList>
          </>
        ) : (
          <div className="flex flex-col gap-2.5">
            <Skeleton className="w-3/4" />
            <Skeleton className="w-full" />
            <Skeleton className="w-full" />
            <span className="sr-only">Working out your numbers.</span>
          </div>
        )}
      </Tile>
      <ResultStatus text={calc.isError ? null : headline} current={calc.isCurrent} />

      {result && inputs !== null && !calc.isError && (
        <K401Notices result={result} taxYear={payStub.tax_year} />
      )}

      {saveError && (
        <Notice tone="warning" compact role="alert">
          {saveError}
        </Notice>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SaveButton state={state} canSave={calc.isCurrent} saving={saving} onSave={onSave} />
        <div className="flex flex-wrap items-center gap-3">
          <Button ref={changePlanRef} size="sm" onClick={onEditPlan}>
            Change plan details
          </Button>
          {whyHref && (
            <Link href={whyHref} onClick={guardLeaving} className="text-small">
              Why this decision
            </Link>
          )}
        </div>
      </div>
    </>
  );
}
