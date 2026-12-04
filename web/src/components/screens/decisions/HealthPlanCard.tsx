'use client';

import Link from 'next/link';
import { useId, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { Notice } from '@/components/ui/Notice';
import { Seg } from '@/components/ui/Seg';
import { Skeleton } from '@/components/ui/Skeleton';
import { apiErrorMessage } from '@/lib/api/errors';
import {
  useBenefitsPlans,
  useCalc,
  useCalcCheck,
  useCalendar,
  useDecisions,
  usePayStubs,
  useProfile,
  useSaveDecision,
} from '@/lib/api/hooks';
import type { HealthcareUsage, HealthPlanOption, HealthPlansInput } from '@/lib/api/types';
import { useFocusHandoff } from '@/lib/focus-handoff';
import { formatDate } from '@/lib/dates';
import { asHealthPlansInputs, currentDecision, decisionSaveState } from '@/lib/decisions';
import { decisionStepRoute, whyRoute } from '@/lib/routes';
import { MAX_YEARLY_CENTS } from '@/lib/entry-limits';
import { guardLeaving, useUnsavedGuard } from '@/lib/unsaved-guard';
import { AmountField } from './AmountField';
import { CALCULATOR_CARDS, DecisionCard, SaveButton } from './DecisionCard';
import {
  amountText,
  calendarNote,
  readAmount,
  saveBadgeTone,
  saveErrorText,
} from './decision-format';
import {
  choiceAmong,
  HEALTH_TERMS,
  HEALTH_WHAT_IF_INPUTS,
  planRefusal,
  plansFromBenefits,
  type PlanRefusal,
  USAGE_DEFAULTS,
  usageLabel,
  USAGES,
} from './health-plan-format';
import { HEALTH_CALC_PATH, PlanResult, type Scenarios } from './HealthPlanResult';
import { PlanOptionsForm } from './PlanOptionsForm';
import { ReviewNotice } from './ReviewNotice';
import { SalaryQuestion } from './SalaryQuestion';

type Source = 'benefits' | 'saved' | 'typed';

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/**
 * The health plan card, from docs/mockup/Decisions.dc.html. The plans come
 * from the newest confirmed benefits summary (`GET /benefits-plans`), the
 * saved decision, or a table typed by hand; salary, filing status and pay
 * schedule from the profile and the tax year from the confirmed pay stub.
 * The person picks the usage they expect, their own HSA contribution and the
 * plan they will enroll in. Every cost, saving and break-even is the
 * calculator's (`POST /calc/health-plans` through `useCalc`); saving keeps the
 * chosen plan as a version and puts the enrollment deadline on the calendar.
 */
export function HealthPlanCard() {
  const id = useId();
  const profile = useProfile();
  const payStubs = usePayStubs();
  const decisions = useDecisions();
  const benefits = useBenefitsPlans();
  const calendar = useCalendar();
  const current = currentDecision(decisions.data, 'health_plans');
  const saved = current ? asHealthPlansInputs(current.inputs) : null;
  const save = useSaveDecision('health_plans');
  const fromBenefits = plansFromBenefits(benefits.data);

  // What the person has set; until they do, the saved decision's choices.
  const [override, setOverride] = useState<{ plans: HealthPlanOption[]; source: Source } | null>(
    null,
  );
  const [editing, setEditing] = useState(false);
  // The plan table and the comparison take each other's place (issue 167).
  const focus = useFocusHandoff<'plans-form' | 'edit-plans' | 'usage'>();
  const [usage, setUsage] = useState<HealthcareUsage | null>(null);
  const [hsa, setHsa] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null | undefined>(undefined);
  const [deadline, setDeadline] = useState<string | null>(null);

  const { plans, source } = override ??
    (saved && { plans: saved.plans, source: 'saved' as const }) ??
    (fromBenefits && { plans: fromBenefits.plans, source: 'benefits' as const }) ?? {
      plans: null,
      source: null,
    };

  const scenarios: Scenarios = {
    low: saved?.usage_low_cents ?? USAGE_DEFAULTS.low,
    medium: saved?.usage_medium_cents ?? USAGE_DEFAULTS.medium,
    high: saved?.usage_high_cents ?? USAGE_DEFAULTS.high,
  };
  const usageValue =
    usage ?? saved?.expected_usage ?? profile.data?.expected_healthcare_usage ?? 'medium';
  const hsaValue = hsa ?? amountText(saved?.employee_hsa_cents ?? 0);
  const hsaRead = readAmount(hsaValue, { example: '1,000.00', max: MAX_YEARLY_CENTS });
  const selectedValue = selected !== undefined ? selected : (saved?.selected_plan_index ?? null);
  const deadlineValue =
    deadline ?? (saved ? (saved.enrollment_deadline ?? '') : (fromBenefits?.deadline ?? ''));

  const loaded =
    profile.data !== undefined &&
    payStubs.data !== undefined &&
    decisions.data !== undefined &&
    benefits.data !== undefined;
  const payStub = payStubs.data?.[0];
  const periods = profile.data?.pay_schedule?.periods_per_year ?? null;
  const salary = profile.data?.salary_cents ?? null;
  const filing = profile.data?.filing_status ?? null;
  // The salary question is open (spec 005 rule 24c): nothing is compared until it is answered.
  const question = profile.data?.salary_review ?? null;
  const showForm = editing || plans === null;
  const [planDraftDirty, setPlanDraftDirty] = useState(false);

  // What the comparison reads rather than asks, once it is all there.
  const context =
    loaded &&
    payStub !== undefined &&
    periods !== null &&
    salary !== null &&
    filing !== null &&
    question === null
      ? {
          pay_periods_per_year: periods,
          salary_cents: salary,
          filing_status: filing,
          tax_year: payStub.tax_year,
        }
      : null;
  /** The calculator's inputs for these plans and this choice, with the rest on screen. */
  const inputsFor = (
    compared: HealthPlanOption[],
    choice: number | null,
    employeeHsaCents: number,
  ): HealthPlansInput | null =>
    context && {
      plans: compared,
      ...context,
      employee_hsa_cents: employeeHsaCents,
      expected_usage: usageValue,
      usage_low_cents: scenarios.low,
      usage_medium_cents: scenarios.medium,
      usage_high_cents: scenarios.high,
      selected_plan_index: choice,
      enrollment_deadline: deadlineValue || null,
    };
  // Everything the decision reads is there. The plan table opening in place of the
  // comparison changes none of it (spec 012 rule 18a).
  const decidable = context !== null && plans !== null;
  const decided =
    plans !== null && hsaRead.cents !== null
      ? inputsFor(plans, selectedValue, hsaRead.cents)
      : null;
  // Calculated only while the comparison is on screen.
  const inputs = showForm ? null : decided;
  const calc = useCalc(HEALTH_CALC_PATH, inputs);
  // The badge compares what is decided, the usage left out: it is a what-if (spec 012 rule 18).
  const state = decisionSaveState(current, decidable ? decided : (current?.inputs ?? null), {
    ignore: HEALTH_WHAT_IF_INPUTS,
    timeZone: profile.data?.time_zone,
  });
  const edit = (apply: () => void) => {
    apply();
    if (save.isError) save.reset();
  };
  // Leaving with a decided input changed and not saved asks first (issue 259); the
  // usage is a what-if, so it never counts.
  const edited = override !== null || hsa !== null || selected !== undefined || deadline !== null;
  const { data: result, inputs: sent } = calc;
  useUnsavedGuard({
    dirty: planDraftDirty || (decidable && edited && state.status !== 'saved'),
    save:
      calc.isCurrent && result && sent && selectedValue !== null
        ? () => save.mutateAsync({ inputs: sent, result, current })
        : null,
  });
  const applyPlans = (next: HealthPlanOption[], from: Source) =>
    edit(() => {
      // Back to the button that opened the table, else on to the comparison's first control.
      focus.moveTo(editing ? 'edit-plans' : 'usage');
      setPlanDraftDirty(false);
      setOverride({ plans: next, source: from });
      // The chosen plan stays chosen while the new plans still offer it (issue 168).
      setSelected(choiceAmong(plans, selectedValue, next));
      setEditing(false);
    });
  // Typed plans go on screen only once the API takes them (spec 012 rule 18b, issue
  // 228): until then the table stays open, each refusal beside its field, and the
  // comparison, the choice and the badge are as they were. The answer is the
  // comparison's own result, so showing the plans asks nothing again.
  const check = useCalcCheck(HEALTH_CALC_PATH);
  const comparePlans = async (next: HealthPlanOption[]): Promise<PlanRefusal | null> => {
    const body = inputsFor(next, choiceAmong(plans, selectedValue, next), hsaRead.cents ?? 0);
    if (body !== null) {
      try {
        await check.mutateAsync(body);
      } catch (error) {
        return planRefusal(error, next.length);
      }
    }
    applyPlans(next, 'typed');
    return null;
  };

  const event = calendar.data?.find(
    (e) => e.kind === 'enrollment_deadline' && current && e.decision_id === current.id,
  );

  let body: ReactNode;
  const failed = profile.error ?? payStubs.error ?? decisions.error ?? benefits.error;
  if (failed) {
    body = (
      <Notice tone="warning" compact role="alert">
        {apiErrorMessage(failed, 'Could not load your plans. Reload the page to try again.')}
      </Notice>
    );
  } else if (!loaded) {
    body = (
      <div className="flex flex-col gap-3">
        <Skeleton className="w-full" />
        <Skeleton className="w-3/4" />
        <span className="sr-only">Loading your health plans.</span>
      </div>
    );
  } else if (!payStub) {
    body = (
      <>
        <Notice tone="blue" compact icon={null}>
          This step reads your tax year from a confirmed pay stub.
        </Notice>
        <div>
          <Button href="/setup/confirm" onClick={guardLeaving} variant="primary">
            Confirm your pay stub
          </Button>
        </div>
      </>
    );
  } else if (salary === null || filing === null || periods === null) {
    body = (
      <Notice tone="blue" compact icon={null}>
        This step needs your yearly salary, filing status and pay schedule to work out the tax an
        HSA saves.{' '}
        <Link href={decisionStepRoute('401k_match')} onClick={guardLeaving}>
          Add them on the 401(k) step
        </Link>
        .
      </Notice>
    );
  } else if (question !== null) {
    body = (
      <SalaryQuestion
        profile={profile.data!}
        question={question}
        onAnswered={() => focus.moveTo(showForm ? 'plans-form' : 'usage')}
      />
    );
  } else if (showForm) {
    body = (
      <>
        {plans === null && (
          <p className="m-0 text-small text-ink-3">
            No benefits summary is confirmed yet, so type in the plans your employer offers.
            Confirming your benefits summary fills them in.
          </p>
        )}
        <PlanOptionsForm
          ref={focus.target('plans-form')}
          initial={plans}
          onDirtyChange={setPlanDraftDirty}
          onCompare={comparePlans}
          onCancel={
            plans !== null
              ? () => {
                  focus.moveTo('edit-plans');
                  setPlanDraftDirty(false);
                  setEditing(false);
                }
              : undefined
          }
          onUseBenefits={
            fromBenefits ? () => applyPlans(fromBenefits.plans, 'benefits') : undefined
          }
        />
      </>
    );
  } else {
    let intro: string;
    if (source === 'benefits' && fromBenefits) {
      intro = `${plural(fromBenefits.plans.length, 'plan')} from your benefits summary.`;
      if (fromBenefits.deadline)
        intro += ` Enrollment closes ${formatDate(fromBenefits.deadline)}.`;
      if (fromBenefits.left > 0) {
        intro += ` It lists ${plural(fromBenefits.plans.length + fromBenefits.left, 'plan')}; the first ${fromBenefits.plans.length} are compared.`;
      }
    } else {
      intro = source === 'saved' ? 'The plans in your saved decision.' : 'The plans you entered.';
    }
    body = (
      <>
        <p className="m-0 text-small text-ink-3">{intro}</p>
        <div ref={focus.target('usage')}>
          <div className="mb-1.5 text-small font-semibold text-ink-2">
            How much care do you expect next year?
          </div>
          <Seg
            label="Expected healthcare use"
            options={USAGES.map((u) => ({ value: u, label: usageLabel(u, scenarios[u]) }))}
            value={usageValue}
            onChange={(value) => edit(() => setUsage(value))}
          />
        </div>
        <AmountField
          id={`${id}-hsa`}
          label="Your own HSA contribution this year"
          value={hsaValue}
          error={hsaRead.error}
          hint={`${HEALTH_TERMS.hsa.meaning} Only a plan that qualifies for one can take it, up to the yearly limit.`}
          onChange={(text) => edit(() => setHsa(text))}
        />

        <PlanResult
          inputs={inputs}
          plans={plans}
          calc={calc}
          usage={usageValue}
          scenarios={scenarios}
          selected={selectedValue}
          taxYear={payStub.tax_year}
        />

        {plans !== null && (
          <div>
            <div className="mb-1.5 text-small font-semibold text-ink-2">
              Which plan will you enroll in?
            </div>
            <Seg
              label="The plan you will enroll in"
              options={plans.map((plan, index) => ({ value: String(index), label: plan.name }))}
              value={selectedValue === null ? null : String(selectedValue)}
              onChange={(value) => edit(() => setSelected(Number(value)))}
            />
          </div>
        )}
        <div>
          <Label htmlFor={`${id}-deadline`}>Enrollment deadline</Label>
          <Input
            id={`${id}-deadline`}
            type="date"
            value={deadlineValue}
            aria-describedby={`${id}-deadline-hint`}
            onChange={(e) => {
              const value = e.currentTarget.value;
              edit(() => setDeadline(value));
            }}
            className="w-48"
          />
          <p id={`${id}-deadline-hint`} className="mt-1.5 mb-0 text-tiny text-ink-3">
            Saving puts it on your calendar.
          </p>
        </div>

        {save.isError && (
          <Notice tone="warning" compact role="alert">
            {saveErrorText(save.error)}
          </Notice>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <SaveButton
              state={state}
              canSave={calc.isCurrent && selectedValue !== null}
              saving={save.isPending}
              onSave={() => {
                if (state.status === 'saved' || !calc.isCurrent || !calc.data || !calc.inputs) {
                  return;
                }
                save.mutate({ inputs: calc.inputs, result: calc.data, current });
              }}
            />
            {selectedValue === null && (
              <span className="text-small text-ink-3">
                Choose the plan you will enroll in to save.
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              ref={focus.target('edit-plans')}
              size="sm"
              onClick={() => {
                focus.moveTo('plans-form');
                setEditing(true);
              }}
            >
              Edit plans
            </Button>
            {current && (
              <Link href={whyRoute(current.id)} onClick={guardLeaving} className="text-small">
                Why this decision
              </Link>
            )}
          </div>
        </div>
        {event && <p className="m-0 text-small text-ink-3">{calendarNote(event)}</p>}
      </>
    );
  }

  const { icon, tone } = CALCULATOR_CARDS.health_plan;
  return (
    <DecisionCard
      id="health-plan"
      title="Health plan"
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
