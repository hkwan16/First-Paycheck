import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CALC_DEBOUNCE_MS } from '@/lib/api/hooks';
import { formatMoney } from '@/lib/money';
import {
  BRONZE_HSA,
  GOLD_PPO,
  HEALTH_DECISION_ID,
  sampleBenefitsPlans,
  sampleHealthDecision,
  sampleHealthPlans,
  sampleHealthPlansInputs,
  SAVER_HDHP,
  SILVER_HMO,
} from '@/test/fixtures/planning';
import { SCHEDULE_CHANGED } from '@/test/fixtures/decisions';
import { SAMPLE_NOW } from '@/test/fixtures/sample';
import { db, decisionsReady, salaryQuestionOpen } from '@/test/msw/db';
import { apiUrl } from '@/test/msw/handlers';
import { benefitsConfirmed, planningDb, savedHealthPlan } from '@/test/msw/planning-handlers';
import { server } from '@/test/msw/server';
import { act, fireEvent, renderWithProviders, screen, waitFor, within } from '@/test/render';
import { HealthPlanCard } from './HealthPlanCard';

/** Request bodies by route, in order. */
function requests() {
  const seen = {
    calc: [] as Record<string, unknown>[],
    calcAt: [] as number[],
    save: [] as Record<string, unknown>[],
  };
  server.events.on('request:start', async ({ request }) => {
    const path = new URL(request.url).pathname;
    if (path === '/calc/health-plans') {
      seen.calcAt.push(Date.now());
      seen.calc.push(await request.clone().json());
    }
    if (path === '/decisions' && request.method === 'POST') {
      seen.save.push(await request.clone().json());
    }
  });
  return seen;
}

const card = () => screen.getByRole('region', { name: 'Health plan' });
const result = () => within(card()).getByRole('group', { name: 'Your numbers' });
const usage = () => within(card()).getByRole('group', { name: 'Expected healthcare use' });
const choice = () => within(card()).getByRole('group', { name: 'The plan you will enroll in' });
/** The choice once Compare's check has answered and the comparison is back (rule 18b). */
const compared = () => within(card()).findByRole('group', { name: 'The plan you will enroll in' });
const table = () => within(card()).getByRole('table', { name: 'Expected yearly cost by plan' });
// "Save", "Save changes" or "Saved"; not the plan named "Saver HDHP".
const saveButton = () =>
  within(card()).getByRole('button', { name: /^(Save|Save changes|Saved)$/ });
const badge = () => within(card()).getByText(/^(Not saved|Changes not saved|Saved \w+ \d+)$/);
const settle = () => act(() => vi.advanceTimersByTimeAsync(CALC_DEBOUNCE_MS));
/** The API's refusal of a pay stub dated a year it has no tables for (issue 324). */
const NO_TABLES_FOR_2027 =
  'This calculator has the federal tax figures for 2026 only; it cannot use a 2027 pay stub until the 2027 figures are added.';

function renderCard() {
  return renderWithProviders(<HealthPlanCard />, { advanceTimers: vi.advanceTimersByTime });
}

/** Rendered with the comparison in place. */
async function renderReady() {
  const rendered = renderCard();
  await within(await screen.findByRole('region', { name: 'Health plan' })).findByRole('group', {
    name: 'Expected healthcare use',
  });
  await settle();
  await waitFor(() => expect(result()).toHaveTextContent('costs the least'));
  await waitFor(() => expect(result()).not.toHaveAttribute('aria-busy', 'true'));
  return rendered;
}

/** The table's rows as [row header, ...cells]. */
const rows = () =>
  within(table())
    .getAllByRole('row')
    .map((row) => Array.from(row.querySelectorAll('th, td'), (cell) => cell.textContent));

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(SAMPLE_NOW) }));
afterEach(() => {
  vi.useRealTimers();
  server.events.removeAllListeners();
});

describe('HealthPlanCard from a confirmed benefits summary', () => {
  it('compares the summary plans at the expected use, with the cheapest marked', async () => {
    decisionsReady();
    benefitsConfirmed();
    const seen = requests();
    await renderReady();

    expect(card()).toHaveTextContent(
      '3 plans from your benefits summary. Enrollment closes Nov 14, 2026.',
    );
    expect(seen.calc).toEqual([sampleHealthPlans().inputs]);
    expect(within(usage()).getByRole('button', { name: 'Medium · about $3,000' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(result()).toHaveTextContent('Gold PPO costs the least at medium use: $2,025 a year');
    expect(rows()).toEqual([
      [
        '',
        'Bronze HSAHigh deductible (HDHP)',
        'Gold PPOPPOCheapest at medium use',
        'Saver HDHPHigh deductible (HDHP)',
      ],
      ['Premium per year', '$750', '$1,500', '$240'],
      ['Deductible', '$1,800', '$250', '$3,200'],
      ['Coinsurance', '20%', '10%', '20%'],
      ['Out-of-pocket maximum', '$3,500', '$3,000', '$6,500'],
      ['Employer HSA money', '$600', 'None', '$1,000'],
      ['Your HSA tax savings', '$0', 'No HSA', '$0'],
      // Saver HDHP's low cost is negative in the API's result (spec 012 rule 17).
      ['Low use · about $500', '$650', '$1,775', '$260 ahead'],
      ['Medium use · about $3,000', '$2,190', '$2,025', '$2,240'],
      ['High use · about $10,000', '$3,590', '$2,725', '$3,800'],
      ['Worst case', '$3,650', '$4,500', '$5,740'],
    ]);
    expect(
      within(result()).getByText(/The cheaper plan changes at \$1,800 and \$19,300/),
    ).toBeInTheDocument();
    expect(result()).toHaveTextContent('Bronze HSA lets you put money into an HSA before tax.');
    // Nothing is chosen yet, so nothing can be saved.
    expect(
      within(choice())
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-pressed')),
    ).toEqual(['false', 'false', 'false']);
    expect(saveButton()).toBeDisabled();
    expect(card()).toHaveTextContent('Choose the plan you will enroll in to save.');
    expect(within(card()).getByLabelText('Enrollment deadline')).toHaveValue('2026-11-14');
  });

  it('says a plan that comes out ahead is ahead, with no minus sign (spec 012 rule 17)', async () => {
    decisionsReady();
    benefitsConfirmed();
    const { user } = await renderReady();
    await user.click(within(usage()).getByRole('button', { name: 'Low · about $500' }));
    await settle();
    await waitFor(() =>
      expect(result()).toHaveTextContent(
        'Saver HDHP costs the least at low use and leaves you $260 ahead a year',
      ),
    );
    expect(within(table()).getAllByRole('columnheader')[2]).toHaveTextContent(
      'Cheapest at low use',
    );
    expect(rows()[7]).toEqual(['Low use · about $500', '$650', '$1,775', '$260 ahead']);
    expect(result()).not.toHaveTextContent('-$');
  });

  it('sends one request when the usage changes and measures the debounce', async () => {
    decisionsReady();
    benefitsConfirmed();
    const seen = requests();
    const { user } = await renderReady();
    await user.click(within(usage()).getByRole('button', { name: 'High · about $10,000' }));
    const stoppedAt = Date.now();
    expect(result()).toHaveAttribute('aria-busy', 'true');
    await settle();
    await waitFor(() => expect(result()).toHaveTextContent('Gold PPO costs the least at high use'));
    await waitFor(() => expect(seen.calc).toHaveLength(2));
    expect(seen.calc.map((body) => body.expected_usage)).toEqual(['medium', 'high']);
    expect(seen.calcAt[1]! - stoppedAt).toBeGreaterThanOrEqual(CALC_DEBOUNCE_MS);
  });

  it('shows what an HSA contribution saves, and when the limit caps it', async () => {
    decisionsReady();
    benefitsConfirmed();
    await renderReady();
    fireEvent.change(within(card()).getByLabelText('Your own HSA contribution this year'), {
      target: { value: '1,000' },
    });
    await settle();
    await waitFor(() =>
      expect(result()).toHaveTextContent(
        'With Bronze HSA, putting $1,000.00 into your HSA saves $120.00 in federal income tax at your 12% marginal rate.',
      ),
    );

    fireEvent.change(within(card()).getByLabelText('Your own HSA contribution this year'), {
      target: { value: '5,000' },
    });
    await settle();
    await waitFor(() => expect(result()).toHaveTextContent('capped at $3,800.00'));
    expect(result()).toHaveTextContent('Bronze HSA costs the least at medium use');
  });

  it("shows the calculator's refusal as a sentence", async () => {
    // Issue 324: the API's sentence for a pay stub dated a year it has no tables for.
    decisionsReady();
    benefitsConfirmed();
    server.use(
      http.post(apiUrl('/calc/health-plans'), () =>
        HttpResponse.json(
          { error: { code: 'validation_error', message: NO_TABLES_FOR_2027 } },
          { status: 422 },
        ),
      ),
    );
    renderCard();
    await within(await screen.findByRole('region', { name: 'Health plan' })).findByRole('group', {
      name: 'Expected healthcare use',
    });
    await settle();
    expect(await within(result()).findByRole('alert')).toHaveTextContent(NO_TABLES_FOR_2027);
    expect(result()).not.toHaveTextContent('costs the least');
    expect(saveButton()).toBeDisabled();
  });

  it('warns about a plan labeled high-deductible that misses the HSA rules', async () => {
    decisionsReady();
    planningDb.benefitsPlans = sampleBenefitsPlans.map((plan) =>
      plan.name === BRONZE_HSA.name ? { ...plan, deductible_cents: 150_000 } : { ...plan },
    );
    renderCard();
    // The results fixture has this plan only with a $1,000 HSA contribution.
    await within(await screen.findByRole('region', { name: 'Health plan' })).findByRole('group', {
      name: 'Expected healthcare use',
    });
    fireEvent.change(within(card()).getByLabelText('Your own HSA contribution this year'), {
      target: { value: '1,000' },
    });
    await settle();
    await waitFor(() =>
      expect(within(card()).getByText(/is labeled a high-deductible plan/)).toHaveTextContent(
        'Bronze HSA is labeled a high-deductible plan but does not meet the 2026 HSA rules',
      ),
    );
  });
});

describe('HealthPlanCard saving', () => {
  it('saves the chosen plan with the deadline, and says the deadline is on the calendar', async () => {
    decisionsReady();
    benefitsConfirmed();
    const seen = requests();
    const { user } = await renderReady();
    await user.click(within(choice()).getByRole('button', { name: 'Bronze HSA' }));
    await settle();
    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(within(table()).getAllByText('Your choice')).toHaveLength(1);

    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toHaveTextContent(/^Saved$/));
    const { inputs, result: computed } = sampleHealthPlans({ selected_plan_index: 0 });
    expect(seen.save).toEqual([
      { calculator: 'health_plans', inputs, result: computed, supersedes_id: null },
    ]);
    expect(
      await within(card()).findByText(
        'On your calendar for Nov 14, 2026: Health plan enrollment deadline.',
      ),
    ).toBeInTheDocument();
    expect(within(card()).getByRole('link', { name: 'Why this decision' })).toHaveAttribute(
      'href',
      `/why/${db.decisions[0]!.id}`,
    );
  });

  it('opens on the saved choice and saves the next version when it changes', async () => {
    decisionsReady();
    benefitsConfirmed();
    savedHealthPlan();
    const seen = requests();
    const { user } = await renderReady();
    expect(within(choice()).getByRole('button', { name: 'Gold PPO' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(saveButton()).toHaveTextContent(/^Saved$/);

    await user.click(within(choice()).getByRole('button', { name: 'Bronze HSA' }));
    await settle();
    await waitFor(() => expect(saveButton()).toHaveTextContent('Save changes'));
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toHaveTextContent(/^Saved$/));
    expect(seen.save[0]).toMatchObject({
      supersedes_id: HEALTH_DECISION_ID,
      inputs: sampleHealthPlansInputs({ selected_plan_index: 0 }),
    });
  });

  it('recalculates and asks to save again when the server finds the result out of date', async () => {
    decisionsReady();
    benefitsConfirmed();
    const seen = requests();
    server.use(
      http.post(
        apiUrl('/decisions'),
        () =>
          HttpResponse.json(
            {
              error: {
                code: 'result_mismatch',
                message: "The result does not match the calculator's result",
                details: { fields: ['plans'] },
              },
            },
            { status: 422 },
          ),
        { once: true },
      ),
    );
    const { user } = await renderReady();
    await user.click(within(choice()).getByRole('button', { name: 'Gold PPO' }));
    await settle();
    await waitFor(() => expect(saveButton()).toBeEnabled());
    const calcsBefore = seen.calc.length;
    await user.click(saveButton());
    expect(
      await within(card()).findByText(/Your numbers changed after they were shown/),
    ).toBeInTheDocument();
    await waitFor(() => expect(seen.calc.length).toBe(calcsBefore + 1));
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toHaveTextContent(/^Saved$/));
  });

  it('keeps the chosen plan when the benefits summary has it again (issue 168)', async () => {
    decisionsReady();
    benefitsConfirmed();
    savedHealthPlan();
    const { user } = await renderReady();
    await user.click(within(card()).getByRole('button', { name: 'Edit plans' }));
    await user.click(within(card()).getByRole('button', { name: 'Use your benefits summary' }));

    expect(within(choice()).getByRole('button', { name: 'Gold PPO' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await settle();
    await waitFor(() => expect(saveButton()).toHaveTextContent(/^Saved$/));
    expect(within(card()).queryByText('Choose the plan you will enroll in to save.')).toBeNull();
  });

  it('follows the chosen plan to its new place when another plan is removed', async () => {
    decisionsReady();
    benefitsConfirmed();
    savedHealthPlan();
    const seen = requests();
    const { user } = await renderReady();
    await user.click(within(card()).getByRole('button', { name: 'Edit plans' }));
    await user.click(within(card()).getByRole('button', { name: 'Remove plan 1' }));
    await user.click(within(card()).getByRole('button', { name: 'Compare these plans' }));

    expect(within(await compared()).getByRole('button', { name: 'Gold PPO' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await settle();
    await waitFor(() => expect(seen.calc.at(-1)).toMatchObject({ selected_plan_index: 0 }));
    expect(seen.calc.at(-1)).toMatchObject({ plans: [GOLD_PPO, SAVER_HDHP] });
  });

  it('drops the choice when the chosen plan has other terms now, even under its name', async () => {
    decisionsReady();
    benefitsConfirmed();
    savedHealthPlan();
    const seen = requests();
    const { user } = await renderReady();
    await user.click(within(card()).getByRole('button', { name: 'Edit plans' }));
    const gold = within(card()).getByRole('group', { name: 'Plan 2' });
    fireEvent.change(within(gold).getByLabelText('Premium per paycheck'), {
      target: { value: '70.00' },
    });
    await user.click(within(card()).getByRole('button', { name: 'Compare these plans' }));

    expect(within(await compared()).getByRole('button', { name: 'Gold PPO' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(
      within(card()).getByText('Choose the plan you will enroll in to save.'),
    ).toBeInTheDocument();
    await settle();
    await waitFor(() => expect(seen.calc.at(-1)).toMatchObject({ selected_plan_index: null }));
  });

  it('reloads and offers the next version when another save got there first', async () => {
    decisionsReady();
    benefitsConfirmed();
    savedHealthPlan();
    const { user } = await renderReady();
    db.decisions.push(
      sampleHealthDecision({
        id: 'dec00000-0000-4000-8000-0000000000c2',
        version: 2,
        supersedes_id: HEALTH_DECISION_ID,
      }),
    );
    await user.click(within(choice()).getByRole('button', { name: 'Bronze HSA' }));
    await settle();
    await waitFor(() => expect(saveButton()).toHaveTextContent('Save changes'));
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    expect(await within(card()).findByText(/saved in another tab or window/)).toBeInTheDocument();
    await waitFor(() => expect(saveButton()).toHaveTextContent('Save changes'));
  });
});

describe('HealthPlanCard and what changed since the save (spec 018 rules 5c and 5d)', () => {
  it('says what changed and saves again (issue 222)', async () => {
    decisionsReady();
    benefitsConfirmed();
    savedHealthPlan();
    db.decisions.at(-1)!.review = [SCHEDULE_CHANGED];
    const seen = requests();
    const { user } = await renderReady();
    expect(within(card()).getByText('Needs review')).toBeInTheDocument();
    expect(within(card()).getByRole('group', { name: 'What changed' })).toHaveTextContent(
      SCHEDULE_CHANGED.text,
    );
    const again = within(card()).getByRole('button', { name: 'Save again' });
    await user.click(again);
    await waitFor(() => expect(saveButton()).toHaveTextContent(/^Saved$/));
    expect(seen.save[0]).toMatchObject({ supersedes_id: HEALTH_DECISION_ID });
  });

  it('asks which salary to use before it compares anything (issue 221)', async () => {
    salaryQuestionOpen();
    benefitsConfirmed();
    const seen = requests();
    const { user } = renderCard();
    const region = await screen.findByRole('region', { name: 'Health plan' });
    const question = await within(region).findByRole('group', {
      name: 'Which yearly salary should we use?',
    });
    expect(within(region).queryByRole('group', { name: 'Expected healthcare use' })).toBeNull();
    await settle();
    expect(seen.calc).toEqual([]);

    await user.click(within(question).getByRole('button', { name: 'Keep $65,000.00' }));
    await within(region).findByRole('group', { name: 'Expected healthcare use' });
  });
});

describe('HealthPlanCard save state (spec 012 rules 18 and 18a, issue 206)', () => {
  it('treats the usage as a what-if: trying another amount of care changes nothing saved', async () => {
    decisionsReady();
    benefitsConfirmed();
    savedHealthPlan();
    const { user } = await renderReady();
    expect(badge()).toHaveTextContent('Saved Oct 17');
    expect(saveButton()).toHaveTextContent('Saved');

    await user.click(within(usage()).getByRole('button', { name: 'High · about $10,000' }));
    await settle();
    await waitFor(() => expect(result()).toHaveTextContent('Gold PPO costs the least at high use'));
    expect(badge()).toHaveTextContent('Saved Oct 17');
    expect(saveButton()).toHaveTextContent('Saved');
  });

  it('saves the usage on screen with a change to what was decided', async () => {
    decisionsReady();
    benefitsConfirmed();
    savedHealthPlan();
    const seen = requests();
    const { user } = await renderReady();
    await user.click(within(usage()).getByRole('button', { name: 'High · about $10,000' }));
    await user.click(within(choice()).getByRole('button', { name: 'Bronze HSA' }));
    await settle();
    await waitFor(() => expect(saveButton()).toHaveTextContent('Save changes'));
    expect(badge()).toHaveTextContent('Changes not saved');
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toHaveTextContent('Saved'));
    expect(seen.save[0]).toMatchObject({
      inputs: sampleHealthPlansInputs({ selected_plan_index: 0, expected_usage: 'high' }),
    });
  });

  it('holds the badge while the plan table is open', async () => {
    decisionsReady();
    benefitsConfirmed();
    savedHealthPlan();
    const { user } = await renderReady();
    await user.click(within(choice()).getByRole('button', { name: 'Bronze HSA' }));
    await settle();
    await waitFor(() => expect(badge()).toHaveTextContent('Changes not saved'));

    await user.click(within(card()).getByRole('button', { name: 'Edit plans' }));
    expect(within(card()).getByRole('form', { name: 'Your health plan options' })).toBeVisible();
    expect(badge()).toHaveTextContent('Changes not saved');
    await user.click(within(card()).getByRole('button', { name: 'Cancel' }));
    expect(badge()).toHaveTextContent('Changes not saved');
  });
});

describe('HealthPlanCard terms (spec 012 rule 19, issue 207)', () => {
  it('explains every term the comparison uses, in a disclosure above the table', async () => {
    decisionsReady();
    benefitsConfirmed();
    const { user } = await renderReady();
    const terms = within(card()).getByRole('group', { name: 'What these terms mean' });
    await user.click(within(terms).getByText('What these terms mean'));
    const named = within(terms)
      .getAllByRole('term')
      .map((term) => [term.textContent, term.nextElementSibling?.textContent ?? '']);
    expect(named.map(([term]) => term)).toEqual([
      'Premium',
      'Deductible',
      'Coinsurance',
      'Out-of-pocket maximum',
      'HDHP',
      'HSA',
    ]);
    for (const [, definition] of named) expect(definition).not.toBe('');
    expect(
      within(card()).getByLabelText('Your own HSA contribution this year'),
    ).toHaveAccessibleDescription(/health savings account/);
  });

  it('gives each field of a typed plan its plain meaning', async () => {
    decisionsReady();
    renderCard();
    const form = await within(
      await screen.findByRole('region', { name: 'Health plan' }),
    ).findByRole('form', { name: 'Your health plan options' });
    const plan = within(form).getByRole('group', { name: 'Plan 1' });
    for (const label of [
      'Premium per paycheck',
      'Deductible',
      'Coinsurance, %',
      'Out-of-pocket maximum',
    ]) {
      expect(within(plan).getByLabelText(label)).toHaveAccessibleDescription(/\w/);
    }
  });
});

describe('HealthPlanCard without a benefits summary', () => {
  it('compares plans typed by hand, then saves the one chosen', async () => {
    decisionsReady();
    const seen = requests();
    const { user } = renderCard();
    const form = await within(
      await screen.findByRole('region', { name: 'Health plan' }),
    ).findByRole('form', { name: 'Your health plan options' });
    expect(card()).toHaveTextContent('No benefits summary is confirmed');

    const plan = within(form).getByRole('group', { name: 'Plan 1' });
    await user.type(within(plan).getByLabelText('Plan name'), 'Silver HMO');
    await user.selectOptions(within(plan).getByLabelText('Plan type'), 'hmo');
    expect(within(plan).queryByLabelText('Employer HSA money per year')).toBeNull();
    await user.type(within(plan).getByLabelText('Premium per paycheck'), '40');
    await user.type(within(plan).getByLabelText('Deductible'), '1,000');
    await user.type(within(plan).getByLabelText('Coinsurance, %'), '0');
    await user.type(within(plan).getByLabelText('Out-of-pocket maximum'), '2,500');
    await user.click(within(form).getByRole('button', { name: 'Compare these plans' }));

    await settle();
    await waitFor(() => expect(result()).toHaveTextContent('Silver HMO costs the least'));
    expect(seen.calc[0]).toEqual(
      sampleHealthPlansInputs({ plans: [SILVER_HMO], enrollment_deadline: null }),
    );
    await user.click(within(choice()).getByRole('button', { name: 'Silver HMO' }));
    await settle();
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toHaveTextContent(/^Saved$/));
  });

  it('says what to fix in a typed plan, and allows up to eight', async () => {
    decisionsReady();
    const seen = requests();
    const { user } = renderCard();
    const form = await within(
      await screen.findByRole('region', { name: 'Health plan' }),
    ).findByRole('form', { name: 'Your health plan options' });
    await user.click(within(form).getByRole('button', { name: 'Compare these plans' }));
    expect(within(form).getByLabelText('Plan name')).toHaveAccessibleDescription(
      'Enter the plan name.',
    );
    expect(seen.calc).toEqual([]);

    for (let i = 1; i < 8; i += 1) {
      await user.click(within(form).getByRole('button', { name: 'Add a plan' }));
    }
    expect(within(form).getAllByRole('group', { name: /^Plan \d$/ })).toHaveLength(8);
    expect(within(form).queryByRole('button', { name: 'Add a plan' })).toBeNull();
    await user.click(within(form).getByRole('button', { name: 'Remove plan 8' }));
    expect(within(form).getAllByRole('group', { name: /^Plan \d$/ })).toHaveLength(7);
  });

  it('edits the compared plans, starting from what is on screen', async () => {
    decisionsReady();
    benefitsConfirmed();
    const { user } = await renderReady();
    await user.click(within(card()).getByRole('button', { name: 'Edit plans' }));
    const form = within(card()).getByRole('form', { name: 'Your health plan options' });
    expect(
      within(form)
        .getAllByLabelText('Plan name')
        .map((input) => (input as HTMLInputElement).value),
    ).toEqual([BRONZE_HSA.name, GOLD_PPO.name, SAVER_HDHP.name]);
    await user.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(within(card()).queryByRole('form', { name: 'Your health plan options' })).toBeNull();
  });
});

describe('HealthPlanCard checks edited plans with the API (spec 012 rule 18b, issue 228)', () => {
  const editPlans = async (user: Awaited<ReturnType<typeof renderReady>>['user']) => {
    await user.click(within(card()).getByRole('button', { name: 'Edit plans' }));
    return within(card()).getByRole('form', { name: 'Your health plan options' });
  };

  it('keeps the table open with the refusal beside its field, naming the plan', async () => {
    decisionsReady();
    benefitsConfirmed();
    savedHealthPlan();
    const { user } = await renderReady();
    const before = rows();
    const form = await editPlans(user);
    const gold = within(form).getByRole('group', { name: 'Plan 2' });
    fireEvent.change(within(gold).getByLabelText('Out-of-pocket maximum'), {
      target: { value: '100' },
    });
    await user.click(within(form).getByRole('button', { name: 'Compare these plans' }));

    await waitFor(() =>
      expect(within(gold).getByLabelText('Out-of-pocket maximum')).toHaveAccessibleDescription(
        `Gold PPO: enter an out-of-pocket maximum of at least the deductible, ${formatMoney(GOLD_PPO.deductible_cents)}.`,
      ),
    );
    expect(within(card()).getByRole('form', { name: 'Your health plan options' })).toBe(form);
    // The badge holds (rule 18a): nothing changed until the API took the plans.
    expect(badge()).toHaveTextContent(/^Saved /);

    // Cancel goes back to the comparison and the choice as they were.
    await user.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(rows()).toEqual(before);
    expect(within(choice()).getByRole('button', { name: 'Gold PPO' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(badge()).toHaveTextContent(/^Saved /);
  });

  it("names the year's HSA limit beside an employer's HSA money above it", async () => {
    decisionsReady();
    benefitsConfirmed();
    savedHealthPlan();
    const { user } = await renderReady();
    const form = await editPlans(user);
    const bronze = within(form).getByRole('group', { name: 'Plan 1' });
    fireEvent.change(within(bronze).getByLabelText('Employer HSA money per year'), {
      target: { value: '99,999' },
    });
    await user.click(within(form).getByRole('button', { name: 'Compare these plans' }));

    await waitFor(() =>
      expect(
        within(bronze).getByLabelText('Employer HSA money per year'),
      ).toHaveAccessibleDescription(
        'Bronze HSA: enter an employer HSA contribution up to $4,400.00, the 2026 HSA limit for one person.',
      ),
    );
    expect(within(card()).queryByRole('table')).toBeNull();
  });

  it('asks once and compares the plans the API took, with no second request', async () => {
    decisionsReady();
    benefitsConfirmed();
    savedHealthPlan();
    const seen = requests();
    const { user } = await renderReady();
    const asked = seen.calc.length;
    const form = await editPlans(user);
    await user.click(within(form).getByRole('button', { name: 'Remove plan 1' }));
    await user.click(within(form).getByRole('button', { name: 'Compare these plans' }));

    await waitFor(() => expect(table()).toBeInTheDocument());
    await settle();
    await waitFor(() => expect(result()).not.toHaveAttribute('aria-busy', 'true'));
    expect(seen.calc.slice(asked)).toHaveLength(1);
    expect(seen.calc.at(-1)).toMatchObject({ plans: [GOLD_PPO, SAVER_HDHP] });
  });

  it('says the plans could not be checked, and keeps them, when the API does not answer', async () => {
    decisionsReady();
    benefitsConfirmed();
    savedHealthPlan();
    const { user } = await renderReady();
    const form = await editPlans(user);
    server.use(
      http.post(apiUrl('/calc/health-plans'), () => HttpResponse.json(null, { status: 500 })),
    );
    await user.click(within(form).getByRole('button', { name: 'Compare these plans' }));

    expect(await within(form).findByRole('alert')).toHaveTextContent(
      'Could not check these plans. Try again.',
    );
    expect(within(card()).getByRole('form', { name: 'Your health plan options' })).toBe(form);
  });
});

describe('HealthPlanCard focus (issue 167)', () => {
  const editPlans = () => within(card()).getByRole('button', { name: 'Edit plans' });
  const form = () => within(card()).getByRole('form', { name: 'Your health plan options' });
  const planName = (n: number) =>
    within(within(form()).getByRole('group', { name: `Plan ${n}` })).getByLabelText('Plan name');

  it('opens the plans on the first name and returns to Edit plans however the table closes', async () => {
    decisionsReady();
    benefitsConfirmed();
    savedHealthPlan();
    const { user } = await renderReady();
    for (const close of ['Cancel', 'Use your benefits summary', 'Compare these plans']) {
      await user.click(editPlans());
      expect(planName(1)).toHaveFocus();
      await user.click(within(form()).getByRole('button', { name: close }));
      // Compare closes the table once the API has taken the plans (rule 18b).
      await waitFor(() => expect(editPlans()).toHaveFocus());
    }
  });

  it('closes the plan table with Escape, back on Edit plans, keeping the plans (issue 184)', async () => {
    decisionsReady();
    benefitsConfirmed();
    savedHealthPlan();
    const { user } = await renderReady();
    await user.click(editPlans());
    await user.type(planName(1), ' Plus{Escape}');
    expect(within(card()).queryByRole('form', { name: 'Your health plan options' })).toBeNull();
    expect(editPlans()).toHaveFocus();

    await user.click(editPlans());
    expect(planName(1)).toHaveValue(BRONZE_HSA.name);
  });

  it('keeps the first typed plan table open on Escape, with nothing to go back to', async () => {
    decisionsReady();
    const { user } = renderCard();
    const typed = await within(
      await screen.findByRole('region', { name: 'Health plan' }),
    ).findByRole('form', { name: 'Your health plan options' });
    await user.type(within(typed).getByLabelText('Plan name'), 'Silver{Escape}');
    expect(within(card()).getByRole('form', { name: 'Your health plan options' })).toBeVisible();
    expect(within(typed).getByLabelText('Plan name')).toHaveValue('Silver');
  });

  it('hands focus to the usage once the first typed plans are compared', async () => {
    decisionsReady();
    const { user } = renderCard();
    const typed = await within(
      await screen.findByRole('region', { name: 'Health plan' }),
    ).findByRole('form', { name: 'Your health plan options' });
    const plan = within(typed).getByRole('group', { name: 'Plan 1' });
    await user.type(within(plan).getByLabelText('Plan name'), 'Silver HMO');
    await user.selectOptions(within(plan).getByLabelText('Plan type'), 'hmo');
    await user.type(within(plan).getByLabelText('Premium per paycheck'), '40');
    await user.type(within(plan).getByLabelText('Deductible'), '1,000');
    await user.type(within(plan).getByLabelText('Coinsurance, %'), '0');
    await user.type(within(plan).getByLabelText('Out-of-pocket maximum'), '2,500');
    await user.click(within(typed).getByRole('button', { name: 'Compare these plans' }));
    await waitFor(() =>
      expect(within(usage()).getByRole('button', { pressed: true })).toHaveFocus(),
    );
  });

  it('focuses a new plan, and the plan that takes the place of one removed', async () => {
    decisionsReady();
    benefitsConfirmed();
    const { user } = await renderReady();
    await user.click(editPlans());
    await user.click(within(form()).getByRole('button', { name: 'Add a plan' }));
    expect(planName(4)).toHaveFocus();

    await user.click(within(form()).getByRole('button', { name: 'Remove plan 2' }));
    expect(planName(2)).toHaveFocus();
    expect(planName(2)).toHaveValue(SAVER_HDHP.name);
    await user.click(within(form()).getByRole('button', { name: 'Remove plan 3' }));
    expect(planName(2)).toHaveFocus();
  });
});

describe('HealthPlanCard before it can compare', () => {
  it('sends a person without a confirmed pay stub to confirm one', async () => {
    renderCard();
    const region = await screen.findByRole('region', { name: 'Health plan' });
    expect(
      await within(region).findByRole('link', { name: 'Confirm your pay stub' }),
    ).toHaveAttribute('href', '/setup/confirm');
  });

  it('asks for the salary and filing status the tax effect needs', async () => {
    decisionsReady();
    db.profile = { ...db.profile, salary_cents: null };
    renderCard();
    const region = await screen.findByRole('region', { name: 'Health plan' });
    expect(
      await within(region).findByText(/needs your yearly salary, filing status and pay schedule/),
    ).toBeInTheDocument();
  });
});
