'use client';

import { useEffect, useId, useState, type FormEvent, type Ref } from 'react';
import { Button } from '@/components/ui/Button';
import { FieldError } from '@/components/ui/FieldError';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { Notice } from '@/components/ui/Notice';
import { Seg } from '@/components/ui/Seg';
import { useUpdateProfile } from '@/lib/api/hooks';
import { apiErrorMessage } from '@/lib/api/errors';
import type { FilingStatus, PayStub, Profile } from '@/lib/api/types';
import { formatDate } from '@/lib/dates';
import { deepEqual } from '@/lib/deep-equal';
import { cancelOnEscape } from '@/lib/escape-cancel';
import { useFocusHandoff } from '@/lib/focus-handoff';
import { examplePlaceholder } from './decision-format';
import { PayScheduleSelect, StubSchedule } from './PaySchedule';
import {
  BIRTH_YEAR_EXAMPLE,
  draftFromProfile,
  MAX_TIERS,
  profileInput,
  readPlanDetails,
  SALARY_EXAMPLE,
  salaryFromStub,
  salaryStubId,
  stubSchedule,
  type PlanDetailsDraft,
  type PlanDetailsField,
  type TierDraft,
} from './plan-details';

const FILING_STATUSES = [
  { value: 'single', label: 'Single' },
  { value: 'married_filing_jointly', label: 'Married filing jointly' },
  { value: 'head_of_household', label: 'Head of household' },
] as const satisfies readonly { value: FilingStatus; label: string }[];

export interface PlanDetailsFormProps {
  profile: Profile;
  payStub: PayStub | undefined;
  /** Called once the profile is saved. */
  onSaved: () => void;
  /** Shown as Cancel when the profile already has everything (changing it); Escape does it too. */
  onCancel?: () => void;
  /** Whether the form has values not yet submitted, including incomplete entries. */
  onDirtyChange?: (dirty: boolean) => void;
  /** The form, which takes focus (its first field) when it opens in place of a button. */
  ref?: Ref<HTMLFormElement>;
}

/**
 * What the 401(k) calculator needs that the pay stub does not say: salary,
 * filing status, the employer's match formula and the birth year. The pay
 * schedule is always shown: the newest stub's, read-only with how to change
 * it, or asked when no stub states it (spec 005 rule 25a). Saved to the
 * profile with PUT /profile, which the API validates again, so each is asked
 * for once.
 */
export function PlanDetailsForm({
  profile,
  payStub,
  onSaved,
  onCancel,
  onDirtyChange,
  ref,
}: PlanDetailsFormProps) {
  const id = useId();
  // A tier added or removed: focus the tier in its place (issue 167).
  const focus = useFocusHandoff<`tier-${number}`>();
  const [draft, setDraft] = useState<PlanDetailsDraft>(() => draftFromProfile(profile, payStub));
  const [initialDraft] = useState(draft);
  useEffect(
    () => onDirtyChange?.(!deepEqual(draft, initialDraft)),
    [draft, initialDraft, onDirtyChange],
  );
  const [errors, setErrors] = useState<Partial<Record<PlanDetailsField, string>>>({});
  const fromStub = stubSchedule(profile);
  // Where the starting salary came from, while it is still the stub's.
  const [stubSalary] = useState(() => (salaryFromStub(profile, payStub) ? draft.salary : null));
  const salaryHint =
    payStub && fromStub && stubSalary !== null && draft.salary === stubSalary
      ? `Your ${formatDate(payStub.pay_date)} paycheck times ${fromStub.periods_per_year} paychecks a year. Change it if that paycheck had overtime or a bonus.`
      : null;
  const update = useUpdateProfile();

  const change = (next: Partial<PlanDetailsDraft>) => setDraft((d) => ({ ...d, ...next }));
  const changeTier = (index: number, next: Partial<TierDraft>) =>
    change({ tiers: draft.tiers.map((tier, i) => (i === index ? { ...tier, ...next } : tier)) });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const read = readPlanDetails(draft, {
      // The person's year, from the today GET /profile answers (spec 019 rule 6),
      // as PUT /profile counts it.
      currentYear: Number(profile.today.slice(0, 4)),
      askSchedule: fromStub === null,
    });
    if (!read.ok) {
      setErrors(read.errors);
      return;
    }
    setErrors({});
    update.mutate(
      {
        ...profileInput(profile),
        ...read.values,
        salary_pay_stub_id: salaryStubId(profile, payStub, read.values.salary_cents),
      },
      { onSuccess: onSaved },
    );
  };

  const fieldId = (name: string) => `${id}-${name}`;
  const several = draft.tiers.length > 1;
  const tierLabel = (index: number, text: string) =>
    several ? `Tier ${index + 1}: ${text}` : text;

  return (
    <form
      ref={ref}
      aria-label="Your plan details"
      noValidate
      onSubmit={submit}
      onKeyDown={cancelOnEscape(onCancel)}
      className="flex flex-col gap-4"
    >
      <p className="m-0 text-small text-ink-3">
        Your pay stub does not show these. Your offer letter or benefits summary explains the match.
      </p>

      <div>
        <Label htmlFor={fieldId('salary')}>Yearly salary</Label>
        <Input
          id={fieldId('salary')}
          inputMode="decimal"
          autoComplete="off"
          placeholder={examplePlaceholder(SALARY_EXAMPLE)}
          value={draft.salary}
          invalid={Boolean(errors.salary)}
          aria-describedby={
            errors.salary
              ? fieldId('salary-error')
              : salaryHint
                ? fieldId('salary-hint')
                : undefined
          }
          onChange={(event) => change({ salary: event.currentTarget.value })}
          className="tabular-nums"
        />
        {salaryHint && !errors.salary && (
          <p id={fieldId('salary-hint')} className="mt-1.5 mb-0 text-tiny text-ink-3">
            {salaryHint}
          </p>
        )}
        <FieldError id={fieldId('salary-error')}>{errors.salary}</FieldError>
      </div>

      <div>
        <div className="mb-1.5 text-small font-semibold text-ink-2">Filing status</div>
        <Seg
          label="Filing status"
          options={FILING_STATUSES}
          value={draft.filingStatus}
          onChange={(filingStatus) => change({ filingStatus })}
        />
        <FieldError id={fieldId('filing-error')}>{errors.filingStatus}</FieldError>
      </div>

      {fromStub ? (
        <StubSchedule schedule={fromStub} />
      ) : (
        <PayScheduleSelect
          id={fieldId('frequency')}
          label="How often you are paid"
          value={draft.payFrequency}
          error={errors.payFrequency}
          onChange={(payFrequency) => change({ payFrequency })}
        />
      )}

      <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
        <legend className="mb-1.5 p-0 text-small font-semibold text-ink-2">Employer match</legend>
        <p id={fieldId('tiers-hint')} className="m-0 text-tiny text-ink-3">
          Enter each part of the match as what your employer adds and how much of your pay it
          covers, counted from the start of your pay. &ldquo;100% of the first 3%, then 50% of the
          next 2%&rdquo; is two tiers: 100 up to 3, then 50 up to 5.
        </p>
        {draft.tiers.map((tier, index) => (
          <div key={index} className="flex flex-wrap items-end gap-3">
            <div className="min-w-36 flex-1">
              <Label htmlFor={fieldId(`employer-${index}`)}>
                {tierLabel(index, 'Employer adds, as a % of what you put in')}
              </Label>
              <Input
                ref={focus.target(`tier-${index}`)}
                id={fieldId(`employer-${index}`)}
                inputMode="decimal"
                autoComplete="off"
                value={tier.employerPct}
                invalid={Boolean(errors.tiers)}
                aria-describedby={fieldId(errors.tiers ? 'tiers-error' : 'tiers-hint')}
                onChange={(event) => changeTier(index, { employerPct: event.currentTarget.value })}
                className="tabular-nums"
              />
            </div>
            <div className="min-w-36 flex-1">
              <Label htmlFor={fieldId(`upto-${index}`)}>
                {tierLabel(index, 'Up to this % of your pay')}
              </Label>
              <Input
                id={fieldId(`upto-${index}`)}
                inputMode="decimal"
                autoComplete="off"
                value={tier.uptoPct}
                invalid={Boolean(errors.tiers)}
                aria-describedby={fieldId(errors.tiers ? 'tiers-error' : 'tiers-hint')}
                onChange={(event) => changeTier(index, { uptoPct: event.currentTarget.value })}
                className="tabular-nums"
              />
            </div>
            {several && (
              <Button
                size="sm"
                onClick={() => {
                  focus.moveTo(`tier-${Math.min(index, draft.tiers.length - 2)}`);
                  change({ tiers: draft.tiers.filter((_, i) => i !== index) });
                }}
                aria-label={`Remove tier ${index + 1}`}
              >
                Remove
              </Button>
            )}
          </div>
        ))}
        <FieldError id={fieldId('tiers-error')}>{errors.tiers}</FieldError>
        {draft.tiers.length < MAX_TIERS && (
          <div>
            <Button
              size="sm"
              onClick={() => {
                focus.moveTo(`tier-${draft.tiers.length}`);
                change({ tiers: [...draft.tiers, { employerPct: '', uptoPct: '' }] });
              }}
            >
              Add a tier
            </Button>
          </div>
        )}
      </fieldset>

      <div>
        <Label htmlFor={fieldId('birth-year')}>Year you were born</Label>
        <Input
          id={fieldId('birth-year')}
          inputMode="numeric"
          autoComplete="bday-year"
          placeholder={examplePlaceholder(BIRTH_YEAR_EXAMPLE)}
          maxLength={4}
          value={draft.birthYear}
          invalid={Boolean(errors.birthYear)}
          aria-describedby={fieldId(errors.birthYear ? 'birth-year-error' : 'birth-year-hint')}
          onChange={(event) => change({ birthYear: event.currentTarget.value })}
          className="w-44 tabular-nums"
        />
        <p id={fieldId('birth-year-hint')} className="mt-1.5 mb-0 text-tiny text-ink-3">
          Only used to check for the extra amount you can put in at 50 and over.
        </p>
        <FieldError id={fieldId('birth-year-error')}>{errors.birthYear}</FieldError>
      </div>

      {update.isError && (
        <Notice tone="warning" compact role="alert">
          {apiErrorMessage(update.error, 'Could not save your plan details. Try again.')}
        </Notice>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" loading={update.isPending}>
          Save plan details
        </Button>
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}
