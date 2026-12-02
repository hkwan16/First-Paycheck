import type {
  CalculatorKind,
  Decision,
  DecisionList,
  EmergencyFundInput,
  EmergencyFundResult,
  HealthPlansInput,
  K401MatchInput,
  K401MatchResult,
  W4Input,
} from './api/types';
import { type DateStyle, formatDate } from './dates';
import { deepEqual } from './deep-equal';
import type { Tone } from './design/tone';
import { CALCULATORS, type CalculatorId } from './features';
import { formatNumber } from './money';

/*
 * Saved decisions (spec 007): which calculator is which, and whether what the
 * person has set on a card is the decision they saved. Nothing here computes
 * a result; results come from `POST /calc/*` and are saved as the API
 * recomputes them.
 */

/** The zone the API dates by until the browser reports one (spec 019 rule 1, `api/db/person_day.py`). */
export const DEFAULT_TIME_ZONE = 'America/New_York';

/**
 * A decision with its save: `GET /plan` dates each one in the person's day
 * (`saved_on`); every other read carries only the instant (`created_at`).
 */
export interface SavedDecision {
  created_at: string;
  saved_on?: string;
}

/**
 * The day a decision was saved, in words: the person's day, never the
 * browser's (spec 019 rule 6, issue 328). `saved_on` where the API gives it,
 * otherwise `created_at` dated in the profile's `time_zone`, which is the
 * API's default zone until the browser has reported one (rule 1). Near
 * midnight, or before `TimeZoneSync` has run, the browser's zone can name a
 * day other than the one the Plan page and the PDF print for the same save.
 */
export function savedDateText(
  decision: SavedDecision,
  timeZone?: string | null,
  style: DateStyle = 'medium',
): string {
  if (decision.saved_on) return formatDate(decision.saved_on, style);
  return formatDate(decision.created_at, style, { timeZone: timeZone ?? DEFAULT_TIME_ZONE });
}

/** The feature flag id of each calculator, to its API name (`calculator_kind`). */
export const CALCULATOR_KINDS = {
  '401k_match': 'k401_match',
  emergency_fund: 'emergency_fund',
  health_plan: 'health_plans',
  w4: 'w4',
} as const satisfies Record<CalculatorId, CalculatorKind>;

const IDS = Object.fromEntries(
  Object.entries(CALCULATOR_KINDS).map(([id, kind]) => [kind, id]),
) as Record<CalculatorKind, CalculatorId>;

export const calculatorIdOf = (kind: CalculatorKind): CalculatorId => IDS[kind];

/** What each calculator's decision is called on a badge or in a list. */
export const CALCULATOR_LABELS: Record<CalculatorKind, string> = {
  emergency_fund: 'Emergency fund',
  k401_match: '401(k) match',
  health_plans: 'Health plan',
  w4: 'W-4, federal only',
};

/** A calculator's current decision from `GET /decisions`, if it has one. */
export function currentDecision(
  list: DecisionList | undefined,
  calculator: CalculatorKind,
): Decision | undefined {
  return list?.items.find((item) => item.calculator === calculator)?.current;
}

/**
 * Whether a current decision needs review: the API lists why (`review`, spec
 * 007 rule 19b); nothing here compares the context. The one reading of it the
 * card's badge, the side nav's done marks and the step's saved count share
 * (issue 257).
 */
export const needsReview = (decision: Decision): boolean => decision.review.length > 0;

/** Which calculators `GET /decisions` lists, and which of those need review. */
export interface DecisionProgress {
  /** Every calculator with a saved decision. */
  saved: CalculatorId[];
  /** The saved ones whose decision needs no review: done, in the side nav's sense (spec 018 rule 8). */
  settled: CalculatorId[];
  /** The saved ones whose decision needs review. */
  needsReview: CalculatorId[];
  /** All the calculators, live in this build or not. */
  total: number;
}

/**
 * The saved, settled and needing-review calculators of `GET /decisions`, by
 * their ids, in the API's order. Counting only: the step's "4 of 4 saved, 2
 * need review" chip and the side nav's done marks both read this, so they
 * cannot disagree (issue 257).
 */
export function decisionProgress(list: DecisionList): DecisionProgress {
  const saved: CalculatorId[] = [];
  const settled: CalculatorId[] = [];
  const review: CalculatorId[] = [];
  for (const item of list.items) {
    const id = calculatorIdOf(item.calculator);
    saved.push(id);
    (needsReview(item.current) ? review : settled).push(id);
  }
  return { saved, settled, needsReview: review, total: CALCULATORS.length };
}

/** How many decisions are saved, of how many, and how many of those need review. */
export interface SavedCount {
  saved: number;
  total: number;
  needsReview: number;
}

/** "needs" for one decision, "need" for more: the verb of ", 2 need review". */
export const reviewVerb = (review: number): 'needs' | 'need' => (review === 1 ? 'needs' : 'need');

/**
 * "3 of 4 saved", or "3 of 4 decisions saved" with `noun`, with ", 3 need
 * review" or ", 1 needs review" while any does (spec 016 rule 3a, spec 018
 * rule 5): the Plan's completeness badge and each step's chip
 * (`SavedCountBadge`, which says the same in the same order), worded once.
 * Counting the API's lists, not computing a figure.
 */
export function savedCountText({ saved, total, needsReview: review }: SavedCount, noun?: string) {
  const what = noun ? `${noun} saved` : 'saved';
  const text = `${formatNumber(saved)} of ${formatNumber(total)} ${what}`;
  if (review === 0) return text;
  return `${text}, ${formatNumber(review)} ${reviewVerb(review)} review`;
}

/** The saved count's badge: warning while any needs review, confirmed once every one is saved. */
export function savedCountTone({ saved, total, needsReview: review }: SavedCount): Tone {
  if (review > 0) return 'warning';
  return saved === total ? 'confirmed' : 'neutral';
}

/**
 * The age the 401(k) calculator asks for: the age reached by December 31 of
 * the tax year (spec 006), which is the tax year less the birth year. A
 * difference of years, not money. Null without a birth year, or with one
 * after the tax year (the calculator accepts no negative age).
 */
export function ageAtYearEnd(taxYear: number, birthYear: number | null | undefined): number | null {
  if (birthYear == null || birthYear > taxYear) return null;
  return taxYear - birthYear;
}

/**
 * A whole-number slider value as the API writes a percentage: `4` is
 * `"4.00"`. Sending the stored form keeps a saved decision's inputs and the
 * card's inputs comparable as they are.
 */
export const percentInput = (whole: number): string => whole.toFixed(2);

export interface DecisionSaveState {
  /**
   * unsaved: no decision yet. dirty: the inputs differ from the current
   * version. review: what the current version read has changed since it was
   * saved (its `review`, spec 007 rule 19b).
   */
  status: 'unsaved' | 'dirty' | 'review' | 'saved';
  /** The save button's words. */
  action: string;
  /** The card badge's words. */
  label: string;
}

/**
 * Whether the inputs on a card are the calculator's current decision, in the
 * words a step shows (spec 018 rule 5a): no version number, because a step is
 * about what is saved, not how many times. The comparison is structural and
 * exact: the API stores canonical inputs (integer cents, two-place percentage
 * strings) and the cards send them in that form, so equal means the same
 * decision. `ignore` names inputs that are not what the person decided: the
 * W-4's stub withholding describes payroll today (spec 014 rule 17a), and the
 * health plan's usage is a what-if (spec 012 rule 18). They are left out on
 * both sides, present or not. `timeZone` is the profile's, which dates the
 * "Saved" label by the person's day (`savedDateText`).
 *
 * A current version the API says needs review (spec 018 rule 5c, issue 222)
 * reads "Needs review" whatever is on screen: the person changed nothing, so
 * it is not "Changes not saved", and its numbers were figured for a paycheck
 * or a year that is no longer theirs, so it is not "Saved". The API decides
 * it; nothing here compares the context.
 */
export function decisionSaveState(
  current: Decision | null | undefined,
  inputs: unknown,
  { ignore = [], timeZone }: { ignore?: readonly string[]; timeZone?: string | null } = {},
): DecisionSaveState {
  if (!current) return { status: 'unsaved', action: 'Save', label: 'Not saved' };
  if (needsReview(current)) {
    return { status: 'review', action: 'Save again', label: 'Needs review' };
  }
  const without = (value: unknown) =>
    isRecord(value) && ignore.length > 0
      ? Object.fromEntries(Object.entries(value).filter(([key]) => !ignore.includes(key)))
      : value;
  if (inputs !== null && deepEqual(without(current.inputs), without(inputs))) {
    return {
      status: 'saved',
      action: 'Saved',
      label: `Saved ${savedDateText(current, timeZone, 'short')}`,
    };
  }
  return { status: 'dirty', action: 'Save changes', label: 'Changes not saved' };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isInt = (value: unknown) => Number.isSafeInteger(value);
const isText = (value: unknown) => typeof value === 'string';

const isTier = (value: unknown) =>
  isRecord(value) && isText(value.employee_pct_upto) && isText(value.employer_pct);

/** A saved `k401_match` decision's inputs, or null when they are not that shape. */
export function asK401Inputs(inputs: Record<string, unknown>): K401MatchInput | null {
  const ok =
    isInt(inputs.salary_cents) &&
    isInt(inputs.pay_periods_per_year) &&
    Array.isArray(inputs.match_tiers) &&
    inputs.match_tiers.every(isTier) &&
    isText(inputs.contribution_pct) &&
    isInt(inputs.tax_year) &&
    isText(inputs.filing_status) &&
    isInt(inputs.age);
  return ok ? (inputs as unknown as K401MatchInput) : null;
}

/** A saved `emergency_fund` decision's inputs, or null when they are not that shape. */
export function asEmergencyFundInputs(inputs: Record<string, unknown>): EmergencyFundInput | null {
  const ok = (
    [
      'monthly_essentials_cents',
      'target_months',
      'current_balance_cents',
      'monthly_contribution_cents',
      'pay_periods_per_year',
    ] as const
  ).every((key) => isInt(inputs[key]));
  return ok ? (inputs as unknown as EmergencyFundInput) : null;
}

/** A saved `emergency_fund` decision's result, or null when it is not that shape. */
export function asEmergencyFundResult(result: Record<string, unknown>): EmergencyFundResult | null {
  const ok =
    (
      [
        'target_cents',
        'three_month_target_cents',
        'six_month_target_cents',
        'shortfall_cents',
        'per_paycheck_contribution_cents',
        'horizon_months',
      ] as const
    ).every((key) => isInt(result[key])) &&
    typeof result.funded === 'boolean' &&
    typeof result.reachable === 'boolean' &&
    isText(result.funded_pct) &&
    (result.months_to_target === null || isInt(result.months_to_target));
  return ok ? (result as unknown as EmergencyFundResult) : null;
}

const PLAN_KINDS = new Set(['hdhp', 'ppo', 'hmo']);
const USAGES = new Set(['low', 'medium', 'high']);

const isPlanOption = (value: unknown) =>
  isRecord(value) &&
  isText(value.name) &&
  PLAN_KINDS.has(value.kind as string) &&
  isInt(value.premium_per_period_cents) &&
  isInt(value.deductible_cents) &&
  isText(value.coinsurance_pct) &&
  isInt(value.oop_max_cents) &&
  isInt(value.employer_hsa_cents);

/** A saved `health_plans` decision's inputs, or null when they are not that shape. */
export function asHealthPlansInputs(inputs: Record<string, unknown>): HealthPlansInput | null {
  const ok =
    Array.isArray(inputs.plans) &&
    inputs.plans.length > 0 &&
    inputs.plans.every(isPlanOption) &&
    isInt(inputs.pay_periods_per_year) &&
    isInt(inputs.salary_cents) &&
    isText(inputs.filing_status) &&
    isInt(inputs.tax_year) &&
    isInt(inputs.employee_hsa_cents) &&
    USAGES.has(inputs.expected_usage as string) &&
    (inputs.selected_plan_index === null || isInt(inputs.selected_plan_index)) &&
    (inputs.enrollment_deadline === null || isText(inputs.enrollment_deadline));
  return ok ? (inputs as unknown as HealthPlansInput) : null;
}

const FILING_STATUSES = new Set(['single', 'married_filing_jointly', 'head_of_household']);
const W4_CENTS = [
  'salary_cents',
  'health_premium_per_paycheck_cents',
  'dependents_credit_cents',
  'other_income_cents',
  'deductions_cents',
  'extra_withholding_cents',
  'other_jobs_wages_cents',
  'other_jobs_withholding_cents',
] as const satisfies readonly (keyof W4Input)[];

/** A saved `w4` decision's inputs, or null when they are not that shape. */
export function asW4Inputs(inputs: Record<string, unknown>): W4Input | null {
  const ok =
    W4_CENTS.every((key) => isInt(inputs[key])) &&
    isInt(inputs.pay_periods_per_year) &&
    FILING_STATUSES.has(inputs.filing_status as string) &&
    isInt(inputs.tax_year) &&
    isText(inputs.k401_contribution_pct) &&
    (inputs.age === null || isInt(inputs.age)) &&
    typeof inputs.multiple_jobs === 'boolean' &&
    (inputs.expected_deductions_cents === null || isInt(inputs.expected_deductions_cents)) &&
    // Absent in a decision saved before spec 014 rule 10a.
    (inputs.current_withholding_per_paycheck_cents == null ||
      isInt(inputs.current_withholding_per_paycheck_cents));
  return ok ? (inputs as unknown as W4Input) : null;
}

const RESULT_CENTS = [
  'employer_match_cents_current',
  'employer_match_cents_full',
  'missed_cents',
  'employee_annual_cents_current',
  'employee_annual_cents_full',
  'per_paycheck_cost_delta_cents',
  'per_paycheck_after_tax_cost_cents',
  'deferral_limit_cents',
] as const satisfies readonly (keyof K401MatchResult)[];

/** A saved `k401_match` decision's result, or null when it is not that shape. */
export function asK401Result(result: Record<string, unknown>): K401MatchResult | null {
  const ok =
    RESULT_CENTS.every((key) => isInt(result[key])) &&
    isText(result.full_match_pct) &&
    isText(result.marginal_rate_used) &&
    typeof result.capped === 'boolean' &&
    typeof result.compensation_capped === 'boolean' &&
    Array.isArray(result.citation_keys);
  return ok ? (result as unknown as K401MatchResult) : null;
}
