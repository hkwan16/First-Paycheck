import { apiErrorCode, apiErrorMessage } from '@/lib/api/errors';
import { ResultMismatch } from '@/lib/api/hooks';
import { percentInput, savedDateText, type DecisionSaveState } from '@/lib/decisions';
import type {
  CalendarEvent,
  Decision,
  K401MatchInput,
  K401MatchResult,
  MatchTier,
  MatchTierIn,
  SalaryReview,
} from '@/lib/api/types';
import { formatDate } from '@/lib/dates';
import type { Tone } from '@/lib/design/tone';
import { formatMoney, formatRate, parseMoney } from '@/lib/money';

/** The save badge: not saved yet, changed since the saved version or needing review, or saved. */
export function saveBadgeTone(status: DecisionSaveState['status']): Tone {
  switch (status) {
    case 'saved':
      return 'confirmed';
    case 'dirty':
    case 'review':
      return 'warning';
    case 'unsaved':
      return 'neutral';
  }
}

export interface ReviewChanges {
  /** "Since you saved this on Oct 21, 2026:" */
  since: string;
  /** The API's sentence for each input that changed (spec 007 rule 19d), in its order. */
  changes: string[];
}

/**
 * What a card's "What changed" notice lists for a saved decision that needs
 * review (spec 018 rule 5c): the reasons of kind `changed`, in the API's
 * words. Null when none changed: an open salary question is the card's own
 * question (rule 5d), not a change to list. The save is dated by the person's
 * day in `timeZone`, the profile's (spec 019 rule 6).
 */
export function reviewChanges(decision: Decision, timeZone?: string | null): ReviewChanges | null {
  const changes = decision.review
    .filter((reason) => reason.kind === 'changed')
    .map((reason) => reason.text);
  if (changes.length === 0) return null;
  return { since: `Since you saved this on ${savedDateText(decision, timeZone)}:`, changes };
}

const dollars = (cents: number) => formatMoney(cents, { decimals: 0 });

/** How often a stub pays, inside a sentence: "twice a month". */
const PAYS: Record<SalaryReview['frequency'], string> = {
  weekly: 'every week',
  biweekly: 'every two weeks',
  semimonthly: 'twice a month',
  monthly: 'once a month',
};

export interface SalaryQuestionText {
  lead: string;
  /** The primary action: take the stub's yearly pay. */
  use: string;
  /** Keep the salary in the plan details. */
  keep: string;
}

/**
 * The salary question's words (spec 005 rule 24c, spec 018 rule 5d), every
 * figure a field the API sent: the stub's gross and its yearly pay, and the
 * saved salary. Nothing is multiplied here. The yearly pay is the API's
 * whole-dollar figure (issue 270), so it reads "$65,000", not "$65,000.00";
 * the saved salary reads as it was saved.
 */
export function salaryQuestionText(question: SalaryReview): SalaryQuestionText {
  const yearly = dollars(question.annual_salary_cents);
  const saved = formatMoney(question.salary_cents);
  return {
    lead:
      `Your ${formatDate(question.pay_stub_date)} pay stub pays ${formatMoney(question.gross_cents)}` +
      ` ${PAYS[question.frequency]}, which comes to ${yearly} a year.` +
      ` The salary in your plan details is ${saved}.`,
    use: `Use ${yearly}`,
    keep: `Keep ${saved}`,
  };
}

export interface ReadAmount {
  /** Integer cents, or null when nothing usable is typed. */
  cents: number | null;
  /** What to fix, or null when the field is empty or reads. */
  error: string | null;
}

export interface ReadAmountOptions {
  /** What to type, in the messages: "1,823.25". */
  example: string;
  /** The most the API takes for the field, in cents (`lib/entry-limits.ts`). */
  max: number;
  /** Refuse $0, for amounts the calculator needs above zero. */
  positive?: boolean;
}

/** An amount's shape, however many digits follow the point: sign, dollars, cents. */
const AMOUNT_SHAPE = /^-?\$?(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d*))?$/;

/**
 * An amount a person typed on a card, as cents (`parseMoney`), or what to fix,
 * naming the actual problem (spec 018 rule 5e, issue 238): not an amount, more
 * than two digits after the point, or outside the field's range, which the
 * message states. Empty is not an error: the field is not filled in yet.
 * Comparing what was typed with the range the API publishes is the only
 * comparison a card makes with an amount.
 */
export function readAmount(
  text: string,
  { example, max, positive = false }: ReadAmountOptions,
): ReadAmount {
  const typed = text.trim();
  if (typed === '') return { cents: null, error: null };
  const shape = AMOUNT_SHAPE.exec(typed);
  const [, dollarsTyped = '', centsTyped] = shape ?? [];
  if (!shape || centsTyped === '' || (dollarsTyped === '' && centsTyped === undefined)) {
    return { cents: null, error: `Enter an amount, like ${example}.` };
  }
  if ((centsTyped ?? '').length > 2) {
    return {
      cents: null,
      error: `Enter at most two digits after the decimal point, like ${example}.`,
    };
  }
  // Null here is only a number too large to hold exactly: out of range too.
  const cents = parseMoney(typed);
  if (cents !== null && cents <= max && (positive ? cents > 0 : cents >= 0)) {
    return { cents, error: null };
  }
  const range = positive
    ? `above $0 and up to ${formatMoney(max)}`
    : `from $0 to ${formatMoney(max)}`;
  return { cents: null, error: `Enter an amount ${range}.` };
}

/**
 * A placeholder for a field nothing on hand can fill: "for example 300.00".
 * A bare figure reads as a value already entered, and the person then wonders
 * why the card asks for it; the words say it is only an example. A field the
 * API can fill takes the API's value instead, never a placeholder.
 */
export const examplePlaceholder = (example: string) => `for example ${example}`;

/**
 * The line under a card that names the calendar event its save made: the
 * date first, then the event's title as it stands, because a title can be
 * an instruction ("Give your employer your updated Form W-4") that cannot be
 * the subject of a sentence (issue 169).
 */
export const calendarNote = (event: Pick<CalendarEvent, 'title' | 'due_at'>) =>
  `On your calendar for ${formatDate(event.due_at)}: ${event.title}.`;

/** Cents as a person types them in an amount field: `182325` is `"1,823.25"`; null is empty. */
export const amountText = (cents: number | null | undefined) =>
  cents == null ? '' : formatMoney(cents).replace('$', '');

/** Why a decision did not save, as a sentence, for every calculator card. */
export function saveErrorText(error: unknown): string {
  if (error instanceof ResultMismatch) {
    return 'Your numbers changed after they were shown. They are up to date now, so check them and save again.';
  }
  switch (apiErrorCode(error)) {
    case 'decision_conflict':
      return 'This decision was saved in another tab or window after you opened it, so that one is shown now. Save again to keep these numbers instead.';
    case 'plan_not_selected':
      return 'Choose the plan you will enroll in, then save.';
    default:
      return apiErrorMessage(error, 'Could not save this decision. Try again.');
  }
}

/**
 * Inputs that describe payroll today, not the decision: the rate the newest
 * pay stub shows (spec 006 rule 8a), which the result compares against. A
 * saved decision stays saved when only it differs, so a newer stub alone never
 * makes the 401(k) look changed.
 */
export const K401_CONTEXT_INPUTS = [
  'pay_stub_contribution_pct',
] as const satisfies readonly (keyof K401MatchInput)[];

/**
 * A signed per-paycheck change the API computed (spec 006 rule 8a) as a
 * person reads it: "$108.33 more", "$54.17 less", or "No change". The sign is
 * the API's, read from `formatMoney`'s own text; this only picks the words.
 */
export function paycheckChangeText(cents: number): string {
  const text = formatMoney(cents);
  if (text.startsWith('-')) return `${text.slice(1)} less`;
  return cents === 0 ? 'No change' : `${text} more`;
}

/** The two rates a 401(k) headline weighs, as the two-place strings the API sends. */
export interface HeadlineRates {
  /** The contribution the result is for, as sent to the calculator (`"5.00"`). */
  chosen: K401MatchInput['contribution_pct'];
  /** What the newest pay stub shows going in now (spec 005 rule 24b), or null. */
  payStub: string | null;
}

/**
 * The 401(k) result panel's headline, from the calculator's own amounts. It
 * only asks whether an amount the API returned is zero; it never derives one.
 * It speaks in the present only at the rate the pay stub shows, the one in
 * effect; any other rate is a choice (spec 006 rule 14, issue 132), so a
 * person whose stub shows a contribution is never told they leave the whole
 * match behind. The rates are compared as the API's strings, never as numbers.
 */
export function matchHeadline(result: K401MatchResult, rates: HeadlineRates): string {
  if (result.employer_match_cents_full === 0) return 'Your plan has no employer match';
  const chosen = typeof rates.chosen === 'string' ? rates.chosen : percentInput(rates.chosen);
  const inEffect = rates.payStub !== null && rates.payStub === chosen;
  const lead = inEffect ? 'You' : `At ${formatRate(chosen)} you would`;
  if (result.missed_cents === 0) {
    return `${lead} capture the full ${dollars(result.employer_match_cents_full)} match`;
  }
  if (result.employer_match_cents_current === 0) {
    return `${lead} leave the whole ${dollars(result.missed_cents)} match behind`;
  }
  return `${lead} leave ${dollars(result.missed_cents)} of match behind`;
}

/**
 * The match formula in words. Tiers are cumulative bounds (spec 006), so each
 * is read as "up to" its bound rather than as a width worked out here.
 */
export function tiersText(tiers: readonly (MatchTier | MatchTierIn)[]): string {
  return tiers
    .map(({ employer_pct, employee_pct_upto }, index) =>
      index === 0
        ? `${formatRate(employer_pct)} of the first ${formatRate(employee_pct_upto)}`
        : `${formatRate(employer_pct)} up to ${formatRate(employee_pct_upto)}`,
    )
    .join(', then ');
}
