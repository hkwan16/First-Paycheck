import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CALC_DEBOUNCE_MS } from '@/lib/api/hooks';
import { parseMoney } from '@/lib/money';
import { resetUnsavedGuard, useUnsavedGuardState } from '@/lib/unsaved-guard';
import {
  cappedK401,
  RAISE_SALARY_CENTS,
  DECISION_V1_ID,
  SALARY_UNCONFIRMED,
  sampleDecision,
  sampleK401,
  SCHEDULE_CHANGED,
  stub01K401,
} from '@/test/fixtures/decisions';
import {
  emptyProfile,
  SAMPLE_ANNUAL_SALARY_CENTS,
  samplePayStub,
  stub01PayStub,
} from '@/test/fixtures/documents';
import { SAMPLE_NOW } from '@/test/fixtures/sample';
import { db, decisionsReady, salaryQuestionOpen, savedDecision, stub01Ready } from '@/test/msw/db';
import { apiUrl } from '@/test/msw/handlers';
import { server } from '@/test/msw/server';
import { act, fireEvent, renderWithProviders, screen, waitFor, within } from '@/test/render';
import { Match401kCard } from './Match401kCard';

/** Request bodies by path, in order. */
function requests() {
  const seen = {
    calc: [] as { contribution_pct: string }[],
    /** When each calculator request left, on the test clock. */
    calcAt: [] as number[],
    save: [] as Record<string, unknown>[],
  };
  server.events.on('request:start', async ({ request }) => {
    const path = new URL(request.url).pathname;
    if (path === '/calc/401k-match') {
      seen.calcAt.push(Date.now());
      seen.calc.push(await request.clone().json());
    }
    if (path === '/decisions' && request.method === 'POST') {
      seen.save.push(await request.clone().json());
    }
  });
  return seen;
}

const card = () => screen.getByRole('region', { name: '401(k) match' });
const result = () => within(card()).getByRole('group', { name: 'Your numbers' });
const slider = () => within(card()).getByRole('slider', { name: /Your contribution/ });
const saveButton = () => within(card()).getByRole('button', { name: /^Save|^Saved/ });
const settle = () => act(() => vi.advanceTimersByTimeAsync(CALC_DEBOUNCE_MS));
/** The API's refusal of a pay stub dated a year it has no tables for (issue 324). */
const NO_TABLES_FOR_2027 =
  'This calculator has the federal tax figures for 2026 only; it cannot use a 2027 pay stub until the 2027 figures are added.';

function renderCard() {
  return renderWithProviders(<Match401kCard />, { advanceTimers: vi.advanceTimersByTime });
}

/** Rendered with its result in place. */
async function renderReady() {
  const rendered = renderCard();
  await within(await screen.findByRole('region', { name: '401(k) match' })).findByRole('slider');
  await settle();
  await waitFor(() => expect(result()).not.toHaveAttribute('aria-busy', 'true'));
  return rendered;
}

const drag = (percent: number) =>
  fireEvent.change(slider(), { target: { value: String(percent) } });

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(SAMPLE_NOW) }));
afterEach(() => {
  resetUnsavedGuard();
  vi.useRealTimers();
  server.events.removeAllListeners();
});

describe('Match401kCard with a saved decision', () => {
  it('opens on the saved contribution with the calculator result and the saved state', async () => {
    savedDecision();
    await renderReady();
    expect(card()).toHaveTextContent(
      'Acme Corp matches 100% of the first 4% of your $65,000 salary.',
    );
    expect(card()).toHaveTextContent('Your Oct 15 pay stub shows $0.00 a paycheck');
    expect(slider()).toHaveValue('4');
    expect(slider()).toHaveAttribute('aria-valuetext', '4% of salary');
    // The age comes from the profile's birth year; the card no longer asks for it.
    expect(within(card()).queryByLabelText(/age/i)).not.toBeInTheDocument();

    expect(result()).toHaveTextContent('At 4% you would capture the full $2,600 match');
    const rows = within(result())
      .getAllByRole('term')
      .map((term) => [term.textContent, term.nextElementSibling?.textContent]);
    expect(rows).toEqual([
      ['Contribution for the full match', '4% of salary'],
      ['You put in per year', '$2,600'],
      ['Acme Corp adds per year', '$2,600'],
      ['Acme Corp adds at the full match', '$2,600'],
      ['Match you miss per year', '$0'],
      // Against the stub's $0.00 going in, not against the slider (spec 006 rule 8a, issue 270).
      ['Each paycheck against your Oct 15 pay stub, before tax', '$108.33 more'],
      ['Each paycheck against your Oct 15 pay stub, after 12% federal tax', '$95.33 more'],
    ]);

    expect(within(card()).getByText('Saved Oct 17')).toBeInTheDocument();
    expect(saveButton()).toHaveTextContent(/^Saved$/);
    expect(saveButton()).toHaveAttribute('aria-pressed', 'true');
    expect(within(card()).getByRole('link', { name: 'Why this decision' })).toHaveAttribute(
      'href',
      `/why/${DECISION_V1_ID}`,
    );
  });

  it('shows the 402(g) and compensation limit notices when the result says they bind', async () => {
    decisionsReady();
    db.profile = {
      ...db.profile,
      salary_cents: cappedK401.inputs.salary_cents,
      match_tiers: [
        { employee_pct_upto: '3.00', employer_pct: '100.00' },
        { employee_pct_upto: '5.00', employer_pct: '50.00' },
      ],
    };
    // Paid every two weeks: the stub's schedule is the one the card uses (spec 005 rule 25a).
    db.payStubs = db.payStubs.map((stub) => ({ ...stub, pay_frequency: 'biweekly' as const }));
    db.decisions = [
      sampleDecision({ inputs: { ...cappedK401.inputs }, result: { ...cappedK401.result } }),
    ];
    await renderReady();
    expect(card()).toHaveTextContent('100% of the first 3%, then 50% up to 5%');
    expect(result()).toHaveTextContent('At 6% you would capture the full $14,400 match');
    expect(within(card()).getByText(/Over the 2026 limit/)).toBeInTheDocument();
    expect(card()).toHaveTextContent('more than the $24,500 the IRS allows for 2026');
    expect(card()).toHaveTextContent('above the most pay the IRS lets a plan count for 2026');
  });
});

describe('Match401kCard calculating', () => {
  it('calculates from 0% with the age the birth year gives for the tax year', async () => {
    decisionsReady();
    const seen = requests();
    renderCard();
    await within(await screen.findByRole('region', { name: '401(k) match' })).findByRole('slider');
    expect(within(card()).getByText('Not saved')).toBeInTheDocument();

    await settle();
    await waitFor(() =>
      expect(result()).toHaveTextContent('You leave the whole $2,600 match behind'),
    );
    // Born in 1996, so 30 by the end of 2026.
    expect(seen.calc.map((body) => body.contribution_pct)).toEqual(['0.00']);
    expect(seen.calc[0]).toEqual(sampleK401(0).inputs);
    expect(saveButton()).toHaveTextContent(/^Save$/);
    expect(saveButton()).toBeEnabled();
  });

  it('sends one request after a drag settles, and marks the result busy until it lands', async () => {
    savedDecision();
    const seen = requests();
    await renderReady();
    expect(seen.calc).toHaveLength(1);

    // One drag across three stops: no time passes between them.
    drag(1);
    drag(2);
    drag(3);
    const stoppedAt = Date.now();
    expect(result()).toHaveAttribute('aria-busy', 'true');
    // The previous numbers stay while the next ones load.
    expect(result()).toHaveTextContent('At 4% you would capture the full $2,600 match');
    expect(saveButton()).toBeDisabled();
    expect(seen.calc).toHaveLength(1);

    await settle();
    await waitFor(() => expect(result()).not.toHaveAttribute('aria-busy', 'true'));
    expect(seen.calc.map((body) => body.contribution_pct)).toEqual(['4.00', '3.00']);
    // Measured on the test clock, so a slow machine cannot make it pass or fail.
    expect(seen.calcAt[1]! - stoppedAt).toBeGreaterThanOrEqual(CALC_DEBOUNCE_MS);
    expect(result()).toHaveTextContent('At 3% you would leave $650 of match behind');
    // 3% against the stub's 0% going in: $65,000 x 3% / 24 (spec 006 rule 8a).
    expect(within(result()).getByText('$81.25 more')).toBeInTheDocument();
    expect(within(card()).getByText('Changes not saved')).toBeInTheDocument();
    expect(saveButton()).toHaveTextContent('Save changes');
  });
  it('announces a result once it has settled, not at every step of a drag (issue 398)', async () => {
    savedDecision();
    await renderReady();
    const status = within(card()).getByRole('status');
    // The headline itself is not a live region: the status speaks for it.
    expect(within(result()).queryByText(/match/, { selector: '[aria-live]' })).toBeNull();
    // The first result is announced once it has been current for a beat.
    await act(() => vi.advanceTimersByTimeAsync(CALC_DEBOUNCE_MS));
    expect(status).toHaveTextContent('At 4% you would capture the full $2,600 match');

    const announced: { text: string; at: number }[] = [];
    const observer = new MutationObserver(() =>
      announced.push({ text: status.textContent ?? '', at: Date.now() }),
    );
    observer.observe(status, { childList: true, characterData: true, subtree: true });

    // Three moves, each answered before the next, none a beat after its answer.
    let landedAt = 0;
    for (const percent of [1, 2, 3]) {
      drag(percent);
      await settle();
      await waitFor(() => expect(result()).not.toHaveAttribute('aria-busy', 'true'));
      landedAt = Date.now();
      // The headline shows each step as it lands.
      expect(result()).toHaveTextContent(`At ${percent}% you would leave`);
    }
    expect(announced).toEqual([]);
    expect(status).toHaveTextContent('At 4% you would capture the full $2,600 match');

    await act(() => vi.advanceTimersByTimeAsync(CALC_DEBOUNCE_MS));
    observer.disconnect();
    expect(announced.map((a) => a.text)).toEqual(['At 3% you would leave $650 of match behind']);
    // Measured on the test clock: the announcement waited a beat after the last result.
    expect(announced[0]!.at - landedAt).toBeGreaterThanOrEqual(CALC_DEBOUNCE_MS);
  });
});

describe('Match401kCard and the rate the pay stub shows (spec 006 rule 14, issue 132)', () => {
  it('starts from the newest stub rate when nothing is saved, and says what it leaves', async () => {
    // stub-01: $109.62 of $3,653.85 goes to the 401(k), which the API reports as 3.00.
    stub01Ready();
    const seen = requests();
    await renderReady();
    expect(card()).toHaveTextContent(
      'Your Apr 10 pay stub shows $109.62 a paycheck, 3% of your pay before taxes, going to your 401(k).',
    );
    expect(slider()).toHaveValue('3');
    expect(slider()).toHaveAttribute('aria-valuetext', '3% of salary');
    expect(seen.calc).toEqual([stub01K401(3).inputs]);
    expect(result()).toHaveTextContent('You leave $950 of match behind');
    expect(card()).not.toHaveTextContent(/leave the whole/);
    expect(within(card()).getByText('Not saved')).toBeInTheDocument();
  });

  it('speaks of 0% as a choice while the stub shows a contribution', async () => {
    stub01Ready();
    await renderReady();
    drag(0);
    await settle();
    await waitFor(() =>
      expect(result()).toHaveTextContent('At 0% you would leave the whole $3,800 match behind'),
    );
    expect(result()).not.toHaveTextContent(/^You leave the whole/);
  });

  it('opens a saved rate over the stub, as a choice until the stub shows it', async () => {
    stub01Ready();
    db.decisions = [
      sampleDecision({ inputs: { ...stub01K401(5).inputs }, result: { ...stub01K401(5).result } }),
    ];
    await renderReady();
    expect(slider()).toHaveValue('5');
    expect(result()).toHaveTextContent('At 5% you would capture the full $3,800 match');
    expect(saveButton()).toHaveTextContent(/^Saved$/);
  });

  it('says the whole match is left behind only at the rate the stub shows', async () => {
    stub01Ready();
    db.payStubs = [
      stub01PayStub({ retirement_contribution_cents: 0, retirement_contribution_pct: '0.00' }),
    ];
    await renderReady();
    expect(slider()).toHaveValue('0');
    expect(result()).toHaveTextContent('You leave the whole $3,800 match behind');
  });

  it('starts at 0% and speaks conditionally when the stub has no rate', async () => {
    decisionsReady();
    db.payStubs = [samplePayStub({ retirement_contribution_pct: null })];
    await renderReady();
    expect(card()).toHaveTextContent(
      'Your Oct 15 pay stub shows $0.00 a paycheck going to your 401(k).',
    );
    expect(slider()).toHaveValue('0');
    expect(result()).toHaveTextContent('At 0% you would leave the whole $2,600 match behind');
  });
});

describe('Match401kCard and a decision that needs review (spec 018 rule 5c, issue 222)', () => {
  it('says what changed since the save, and saves again from what is on screen now', async () => {
    savedDecision();
    db.decisions[0]!.review = [SCHEDULE_CHANGED];
    const seen = requests();
    const { user } = await renderReady();
    expect(within(card()).getByText('Needs review')).toBeInTheDocument();
    expect(within(card()).queryByText('Changes not saved')).toBeNull();
    const notice = within(card()).getByRole('group', { name: 'What changed' });
    expect(notice).toHaveTextContent('Since you saved this on Oct 17, 2026:');
    expect(within(notice).getByRole('listitem')).toHaveTextContent(SCHEDULE_CHANGED.text);
    expect(notice).toHaveTextContent(
      'The numbers here use what you have now. Check them and save again to update your plan.',
    );

    expect(saveButton()).toHaveTextContent('Save again');
    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toHaveTextContent(/^Saved$/));
    expect(seen.save).toEqual([expect.objectContaining({ supersedes_id: DECISION_V1_ID })]);
    expect(within(card()).queryByRole('group', { name: 'What changed' })).toBeNull();
  });
});

describe('Match401kCard and the salary question (spec 018 rule 5d, issue 221)', () => {
  const question = () =>
    within(card()).getByRole('group', { name: 'Which yearly salary should we use?' });

  /** Every `PUT /profile` body, in order. */
  function profileSaves() {
    const saves: Record<string, unknown>[] = [];
    server.events.on('request:start', async ({ request }) => {
      if (new URL(request.url).pathname === '/profile' && request.method === 'PUT') {
        saves.push(await request.clone().json());
      }
    });
    return saves;
  }

  it('asks in place of the calculator, and works nothing out until it is answered', async () => {
    salaryQuestionOpen();
    const seen = requests();
    renderCard();
    await within(await screen.findByRole('region', { name: '401(k) match' })).findByRole('group', {
      name: 'Which yearly salary should we use?',
    });
    expect(question()).toHaveTextContent(
      'Your Oct 15, 2026 pay stub pays $2,916.67 twice a month, which comes to $70,000 a year. The salary in your plan details is $65,000.00.',
    );
    expect(within(card()).queryByRole('slider')).toBeNull();
    expect(within(card()).queryByRole('group', { name: 'Your numbers' })).toBeNull();
    await settle();
    expect(seen.calc).toEqual([]);
  });

  it('keeps the saved salary, then calculates with it', async () => {
    salaryQuestionOpen();
    const saves = profileSaves();
    const { user } = renderCard();
    await within(await screen.findByRole('region', { name: '401(k) match' })).findByRole('group', {
      name: 'Which yearly salary should we use?',
    });
    await user.click(within(question()).getByRole('button', { name: 'Keep $65,000.00' }));
    await within(card()).findByRole('slider');
    expect(saves).toEqual([
      expect.objectContaining({
        salary_cents: 6_500_000,
        salary_pay_stub_id: samplePayStub().id,
        filing_status: 'single',
        birth_year: 1996,
      }),
    ]);
    expect(card()).toHaveTextContent('of your $65,000 salary');
  });

  it("uses the stub's figure when asked to, as the primary action", async () => {
    salaryQuestionOpen();
    const saves = profileSaves();
    const { user } = renderCard();
    await within(await screen.findByRole('region', { name: '401(k) match' })).findByRole('group', {
      name: 'Which yearly salary should we use?',
    });
    const use = within(question()).getByRole('button', { name: 'Use $70,000' });
    await user.click(use);
    await waitFor(() =>
      expect(
        within(card()).queryByRole('group', { name: 'Which yearly salary should we use?' }),
      ).toBeNull(),
    );
    expect(saves).toEqual([
      expect.objectContaining({
        salary_cents: RAISE_SALARY_CENTS,
        salary_pay_stub_id: samplePayStub().id,
      }),
    ]);
  });

  it('says so when the answer cannot be saved, and keeps asking', async () => {
    salaryQuestionOpen();
    server.use(
      http.put(apiUrl('/profile'), () =>
        HttpResponse.json(
          { error: { code: 'internal_error', message: 'internal_error' } },
          { status: 500 },
        ),
      ),
    );
    const { user } = renderCard();
    await within(await screen.findByRole('region', { name: '401(k) match' })).findByRole('group', {
      name: 'Which yearly salary should we use?',
    });
    await user.click(within(question()).getByRole('button', { name: 'Keep $65,000.00' }));
    expect(await within(question()).findByRole('alert')).toHaveTextContent(
      'Could not save your answer. Try again.',
    );
  });

  it('a decision saved before the question needs review for it too', async () => {
    salaryQuestionOpen();
    db.decisions = [sampleDecision({ review: [SALARY_UNCONFIRMED] })];
    renderCard();
    const region = await screen.findByRole('region', { name: '401(k) match' });
    await within(region).findByRole('group', { name: 'Which yearly salary should we use?' });
    expect(within(region).getByText('Needs review')).toBeInTheDocument();
    // Nothing else changed, so there is nothing to list: the question says it.
    expect(within(region).queryByRole('group', { name: 'What changed' })).toBeNull();
  });
});

describe('Match401kCard saving', () => {
  it('lets Why this decision leave after saving plan details and two decision versions', async () => {
    decisionsReady();
    db.profile = { ...emptyProfile };
    function GuardStatus() {
      const { edits, leaving } = useUnsavedGuardState();
      return (
        <output data-testid="guard-status">
          {edits ? 'dirty' : 'clean'}:{leaving ? 'leaving' : 'idle'}
        </output>
      );
    }
    const { user } = renderWithProviders(
      <>
        <Match401kCard />
        <GuardStatus />
      </>,
      { advanceTimers: vi.advanceTimersByTime },
    );
    const form = await within(
      await screen.findByRole('region', { name: '401(k) match' }),
    ).findByRole('form', { name: 'Your plan details' });
    await user.clear(within(form).getByLabelText('Yearly salary'));
    await user.type(within(form).getByLabelText('Yearly salary'), '65,000');
    await user.click(within(form).getByRole('button', { name: 'Single' }));
    await user.type(within(form).getByLabelText('Employer adds, as a % of what you put in'), '100');
    await user.type(within(form).getByLabelText('Up to this % of your pay'), '4');
    await user.type(within(form).getByLabelText('Year you were born'), '1996');
    await user.click(within(form).getByRole('button', { name: 'Save plan details' }));
    await within(card()).findByRole('slider');
    drag(4);
    await settle();
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toHaveTextContent(/^Saved$/));
    drag(6);
    await settle();
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toHaveTextContent(/^Saved$/));
    expect(screen.getByTestId('guard-status')).toHaveTextContent('clean:idle');
    const why = within(card()).getByRole('link', { name: 'Why this decision' });
    // A real guarded click must not be intercepted once the version is saved.
    const event = {
      currentTarget: why as HTMLAnchorElement,
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
    };
    const { guardLeaving } = await import('@/lib/unsaved-guard');
    guardLeaving(event);
    expect(event.defaultPrevented).toBe(false);
    expect(screen.getByTestId('guard-status')).toHaveTextContent('clean:idle');
  });

  it('saves v1, then v2 over it, with the result the calculator returned', async () => {
    decisionsReady();
    const seen = requests();
    const { user } = renderCard();
    await within(await screen.findByRole('region', { name: '401(k) match' })).findByRole('slider');
    drag(4);
    await settle();
    await waitFor(() => expect(saveButton()).toBeEnabled());

    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toHaveTextContent(/^Saved$/));
    expect(seen.save).toEqual([
      {
        calculator: 'k401_match',
        inputs: sampleK401(4).inputs,
        result: sampleK401(4).result,
        supersedes_id: null,
      },
    ]);
    expect(within(card()).getByText('Saved Oct 17')).toBeInTheDocument();
    const v1 = db.decisions[0]!.id;
    expect(within(card()).getByRole('link', { name: 'Why this decision' })).toHaveAttribute(
      'href',
      `/why/${v1}`,
    );

    drag(6);
    await settle();
    await waitFor(() => expect(saveButton()).toHaveTextContent('Save changes'));
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toHaveTextContent(/^Saved$/));
    expect(seen.save[1]).toMatchObject({ supersedes_id: v1, inputs: sampleK401(6).inputs });
    expect(within(card()).getByText('Saved Oct 17')).toBeInTheDocument();
  });

  it('recalculates and asks to save again when the server finds the result out of date', async () => {
    savedDecision();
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
                details: { fields: ['missed_cents'] },
              },
            },
            { status: 422 },
          ),
        { once: true },
      ),
    );
    const { user } = await renderReady();
    drag(6);
    await settle();
    await waitFor(() => expect(saveButton()).toBeEnabled());
    const calcsBefore = seen.calc.length;

    await user.click(saveButton());
    expect(
      await within(card()).findByText(/Your numbers changed after they were shown/),
    ).toBeInTheDocument();
    await waitFor(() => expect(seen.calc.length).toBe(calcsBefore + 1));
    expect(db.decisions).toHaveLength(1);

    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toHaveTextContent(/^Saved$/));
    expect(
      within(card()).queryByText(/Your numbers changed after they were shown/),
    ).not.toBeInTheDocument();
  });

  it('reloads the decisions and offers the next version when another save got there first', async () => {
    savedDecision();
    const { user } = await renderReady();
    db.decisions.push(
      sampleDecision({
        id: 'dec00000-0000-4000-8000-0000000000b2',
        version: 2,
        supersedes_id: DECISION_V1_ID,
        inputs: { ...sampleK401(5).inputs },
        result: { ...sampleK401(5).result },
      }),
    );
    drag(6);
    await settle();
    await waitFor(() => expect(saveButton()).toHaveTextContent('Save changes'));
    await waitFor(() => expect(saveButton()).toBeEnabled());

    await user.click(saveButton());
    expect(await within(card()).findByText(/saved in another tab or window/)).toBeInTheDocument();
    await waitFor(() => expect(saveButton()).toHaveTextContent('Save changes'));
    expect(within(card()).getByText('Changes not saved')).toBeInTheDocument();
  });
});

describe('Match401kCard plan details', () => {
  it('asks for the match formula when the profile has none, and saves it to the profile', async () => {
    decisionsReady();
    db.profile = { ...emptyProfile };
    const puts: unknown[] = [];
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'PUT') puts.push(await request.clone().json());
    });
    const { user } = renderCard();
    const form = await within(
      await screen.findByRole('region', { name: '401(k) match' }),
    ).findByRole('form', { name: 'Your plan details' });
    expect(within(card()).queryByRole('slider')).not.toBeInTheDocument();

    // The stub's figure starts the field; this person types their offer letter's.
    await user.clear(within(form).getByLabelText('Yearly salary'));
    await user.type(within(form).getByLabelText('Yearly salary'), '65,000');
    await user.click(within(form).getByRole('button', { name: 'Single' }));
    await user.type(within(form).getByLabelText('Employer adds, as a % of what you put in'), '100');
    await user.type(within(form).getByLabelText('Up to this % of your pay'), '4');
    await user.type(within(form).getByLabelText('Year you were born'), '1996');
    await user.click(within(form).getByRole('button', { name: 'Save plan details' }));

    await within(card()).findByRole('slider');
    expect(puts).toEqual([
      {
        birth_year: 1996,
        dependents: 0,
        expected_healthcare_usage: null,
        filing_status: 'single',
        match_tiers: [{ employer_pct: '100', employee_pct_upto: '4' }],
        other_jobs: [],
        // The stub's schedule is the schedule; it is never copied (issue 198).
        pay_frequency: null,
        salary_cents: 6_500_000,
        // Typed beside the newest stub, so that stub's $64,999.92 asks nothing (spec 005 rule 24c).
        salary_pay_stub_id: samplePayStub().id,
        start_date: null,
        vesting_years: null,
      },
    ]);
    expect(card()).toHaveTextContent(
      'Acme Corp matches 100% of the first 4% of your $65,000 salary.',
    );
  });

  it("shows the pay stub's schedule where it is set, with how to change it (issue 198)", async () => {
    decisionsReady();
    db.profile = { ...emptyProfile };
    renderCard();
    const form = await within(
      await screen.findByRole('region', { name: '401(k) match' }),
    ).findByRole('form', { name: 'Your plan details' });
    const schedule = within(form).getByRole('group', { name: 'How often you are paid' });
    expect(schedule).toHaveTextContent('Twice a month, 24 paychecks a year');
    expect(schedule).toHaveTextContent('From your pay stub of Oct 15, 2026.');
    expect(within(schedule).getByRole('link', { name: 'add a newer pay stub' })).toHaveAttribute(
      'href',
      '/setup/link',
    );
    expect(within(form).queryByRole('combobox')).toBeNull();
  });

  it('calculates on the stub schedule when the profile still says every two weeks (issue 198)', async () => {
    decisionsReady();
    db.profile = { ...db.profile, pay_frequency: 'biweekly' };
    const seen = requests();
    const bodies: { pay_periods_per_year?: number }[] = [];
    server.events.on('request:start', async ({ request }) => {
      if (new URL(request.url).pathname === '/calc/401k-match') {
        bodies.push(await request.clone().json());
      }
    });
    await renderReady();
    expect(seen.calc.length).toBeGreaterThan(0);
    expect(bodies.map((body) => body.pay_periods_per_year)).toEqual(bodies.map(() => 24));
  });

  it('asks how often you are paid when the stub prints no schedule, and saves the answer', async () => {
    decisionsReady();
    db.payStubs = [samplePayStub({ pay_frequency: null, annual_salary_cents: null })];
    db.profile = { ...db.profile, pay_frequency: null };
    const { user } = renderCard();
    const form = await within(
      await screen.findByRole('region', { name: '401(k) match' }),
    ).findByRole('form', { name: 'Your plan details' });
    await user.selectOptions(
      within(form).getByLabelText('How often you are paid'),
      'Twice a month',
    );
    await user.click(within(form).getByRole('button', { name: 'Save plan details' }));
    await within(card()).findByRole('slider');
    expect(db.profile.pay_frequency).toBe('semimonthly');
  });

  it('asks once for the birth year a profile saved before it existed, keeping the rest', async () => {
    decisionsReady();
    db.profile = { ...db.profile, birth_year: null };
    const { user } = renderCard();
    const form = await within(
      await screen.findByRole('region', { name: '401(k) match' }),
    ).findByRole('form', { name: 'Your plan details' });
    expect(within(form).getByLabelText('Yearly salary')).toHaveValue('65,000.00');
    await user.type(within(form).getByLabelText('Year you were born'), '1996');
    await user.click(within(form).getByRole('button', { name: 'Save plan details' }));

    await within(card()).findByRole('slider');
    expect(db.profile).toMatchObject({ birth_year: 1996, salary_cents: 6_500_000 });
    await settle();
    await waitFor(() => expect(result()).toHaveTextContent('You leave the whole $2,600 match'));
  });

  it("starts a new user's salary from the confirmed stub, so plan details save without retyping it", async () => {
    // Spec 005 rule 24a: the API reports the yearly salary the stub implies
    // (2,708.33 twice a month is 64,999.92), a real value in the field.
    decisionsReady();
    db.profile = { ...emptyProfile };
    const puts: { salary_cents?: number }[] = [];
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'PUT') puts.push(await request.clone().json());
    });
    const { user } = renderCard();
    const form = await within(
      await screen.findByRole('region', { name: '401(k) match' }),
    ).findByRole('form', { name: 'Your plan details' });
    const salary = within(form).getByLabelText('Yearly salary');
    expect(salary).toHaveValue('64,999.92');
    expect(salary).toHaveAccessibleDescription(
      'Your Oct 15, 2026 paycheck times 24 paychecks a year. Change it if that paycheck had overtime or a bonus.',
    );
    const birthYear = within(form).getByLabelText('Year you were born');
    expect(birthYear).toHaveValue('');
    expect(birthYear).toHaveAttribute('placeholder', 'for example 1996');

    await user.click(within(form).getByRole('button', { name: 'Single' }));
    await user.type(within(form).getByLabelText('Employer adds, as a % of what you put in'), '100');
    await user.type(within(form).getByLabelText('Up to this % of your pay'), '4');
    await user.type(birthYear, '1996');
    await user.click(within(form).getByRole('button', { name: 'Save plan details' }));

    await within(card()).findByRole('slider');
    expect(puts).toHaveLength(1);
    expect(puts[0]?.salary_cents).toBe(SAMPLE_ANNUAL_SALARY_CENTS);
    await settle();
    await waitFor(() => expect(result()).toHaveTextContent('You leave the whole $2,600 match'));
  });

  it('says what to fix before sending anything, with examples that read as examples', async () => {
    // A stub with no pay schedule: the API reports no yearly salary for it,
    // so the field starts empty, and its placeholder must not look like a value.
    decisionsReady();
    db.profile = { ...emptyProfile };
    db.payStubs = [samplePayStub({ pay_frequency: null, annual_salary_cents: null })];
    const { user } = renderCard();
    const form = await within(
      await screen.findByRole('region', { name: '401(k) match' }),
    ).findByRole('form', { name: 'Your plan details' });
    const salary = within(form).getByLabelText('Yearly salary');
    expect(salary).toHaveValue('');
    expect(salary).toHaveAttribute('placeholder', 'for example 65,000.00');
    expect(parseMoney(salary.getAttribute('placeholder') ?? '')).toBeNull();
    expect(within(form).getByLabelText('Year you were born')).toHaveAttribute(
      'placeholder',
      'for example 1996',
    );

    await user.click(within(form).getByRole('button', { name: 'Save plan details' }));
    expect(salary).toHaveAccessibleDescription('Enter your yearly salary, like 65,000.00.');
    expect(within(form).getByLabelText('Year you were born')).toHaveAccessibleDescription(
      'Enter the year you were born, like 1996.',
    );
    expect(within(form).getByText('Choose your filing status.')).toBeInTheDocument();
    expect(within(form).getByText('Choose how often you are paid.')).toBeInTheDocument();
    expect(db.profile.salary_cents).toBeNull();
  });

  it('lets a saved formula be changed', async () => {
    savedDecision();
    const { user } = await renderReady();
    await user.click(within(card()).getByRole('button', { name: 'Change plan details' }));
    const form = within(card()).getByRole('form', { name: 'Your plan details' });
    expect(within(form).getByLabelText('Yearly salary')).toHaveValue('65,000.00');
    await user.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(within(card()).getByRole('slider')).toBeInTheDocument();
  });

  it('refuses a birth year too recent for someone starting a job, saving nothing (issue 238)', async () => {
    savedDecision();
    const before = structuredClone(db.profile);
    const { user } = await renderReady();
    await user.click(within(card()).getByRole('button', { name: 'Change plan details' }));
    const form = within(card()).getByRole('form', { name: 'Your plan details' });
    const birthYear = within(form).getByLabelText('Year you were born');
    await user.clear(birthYear);
    await user.type(birthYear, '2020');
    await user.click(within(form).getByRole('button', { name: 'Save plan details' }));

    // The sample clock reads 2026, so the latest birth year is 2012.
    expect(birthYear).toHaveAccessibleDescription('Enter a year from 1900 to 2012.');
    expect(db.profile).toEqual(before);
  });

  it('counts the latest birth year from the person’s year, not the browser’s or UTC’s (issue 232)', async () => {
    // 21:00 Pacific on New Year's Eve: 2027 in UTC and New York, still 2026 for the
    // person, whose today the API answers (spec 019 rule 6), so 2013 is too recent.
    vi.setSystemTime(new Date('2027-01-01T05:00:00Z'));
    savedDecision();
    db.profile.today = '2026-12-31';
    const before = structuredClone(db.profile);
    const { user } = await renderReady();
    await user.click(within(card()).getByRole('button', { name: 'Change plan details' }));
    const form = within(card()).getByRole('form', { name: 'Your plan details' });
    const birthYear = within(form).getByLabelText('Year you were born');
    await user.clear(birthYear);
    await user.type(birthYear, '2013');
    await user.click(within(form).getByRole('button', { name: 'Save plan details' }));

    expect(birthYear).toHaveAccessibleDescription('Enter a year from 1900 to 2012.');
    expect(db.profile).toEqual(before);
  });
});

describe('Match401kCard focus (issue 167)', () => {
  const changePlan = () => within(card()).getByRole('button', { name: 'Change plan details' });
  const form = () => within(card()).getByRole('form', { name: 'Your plan details' });

  it('opens the plan details on their first field and returns to Change plan details', async () => {
    savedDecision();
    const { user } = await renderReady();
    await user.click(changePlan());
    expect(within(form()).getByLabelText('Yearly salary')).toHaveFocus();

    await user.click(within(form()).getByRole('button', { name: 'Cancel' }));
    expect(changePlan()).toHaveFocus();

    await user.click(changePlan());
    await user.click(within(form()).getByRole('button', { name: 'Save plan details' }));
    await waitFor(() => expect(changePlan()).toHaveFocus());
  });

  it('closes the plan details with Escape from any control, back on Change plan details (issue 184)', async () => {
    savedDecision();
    const puts: unknown[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'PUT') puts.push(request.url);
    });
    const { user } = await renderReady();
    await user.click(changePlan());
    await user.type(within(form()).getByLabelText('Yearly salary'), '1{Escape}');
    expect(within(card()).queryByRole('form', { name: 'Your plan details' })).toBeNull();
    expect(changePlan()).toHaveFocus();

    // From a control that is not a text field, the filing status.
    await user.click(changePlan());
    expect(within(form()).getByLabelText('Yearly salary')).toHaveValue('65,000.00');
    await user.click(within(form()).getByRole('button', { name: 'Head of household' }));
    await user.keyboard('{Escape}');
    expect(within(card()).queryByRole('form', { name: 'Your plan details' })).toBeNull();
    expect(changePlan()).toHaveFocus();
    expect(puts).toEqual([]);
  });

  it('keeps the first plan details open on Escape, with nothing to go back to', async () => {
    decisionsReady();
    db.profile = { ...db.profile, birth_year: null };
    const { user } = renderCard();
    const details = await within(
      await screen.findByRole('region', { name: '401(k) match' }),
    ).findByRole('form', { name: 'Your plan details' });
    await user.type(within(details).getByLabelText('Year you were born'), '19{Escape}');
    expect(within(card()).getByRole('form', { name: 'Your plan details' })).toBeInTheDocument();
    expect(within(details).getByLabelText('Year you were born')).toHaveValue('19');
  });

  it('hands focus to the contribution once the first plan details are saved', async () => {
    decisionsReady();
    db.profile = { ...db.profile, birth_year: null };
    const { user } = renderCard();
    const details = await within(
      await screen.findByRole('region', { name: '401(k) match' }),
    ).findByRole('form', { name: 'Your plan details' });
    await user.type(within(details).getByLabelText('Year you were born'), '1996');
    await waitFor(() =>
      expect(within(details).getByRole('button', { name: 'Save plan details' })).toBeEnabled(),
    );
    await user.click(within(details).getByRole('button', { name: 'Save plan details' }));
    await waitFor(() => expect(db.profile.birth_year).toBe(1996));
    await waitFor(() =>
      expect(within(card()).queryByRole('form', { name: 'Your plan details' })).toBeNull(),
    );
    await waitFor(() => expect(slider()).toHaveFocus());
  });

  it('focuses the tier that a tier added or removed leaves in its place', async () => {
    savedDecision();
    const { user } = await renderReady();
    await user.click(changePlan());
    await user.click(within(form()).getByRole('button', { name: 'Add a tier' }));
    expect(
      within(form()).getByLabelText('Tier 2: Employer adds, as a % of what you put in'),
    ).toHaveFocus();

    await user.click(within(form()).getByRole('button', { name: 'Remove tier 2' }));
    expect(within(form()).getByLabelText('Employer adds, as a % of what you put in')).toHaveFocus();
  });
});

describe('Match401kCard before it can calculate', () => {
  it('sends a person without a confirmed pay stub to confirm one', async () => {
    renderCard();
    const region = await screen.findByRole('region', { name: '401(k) match' });
    expect(
      await within(region).findByRole('link', { name: 'Confirm your pay stub' }),
    ).toHaveAttribute('href', '/setup/confirm');
    expect(within(region).queryByRole('slider')).not.toBeInTheDocument();
  });

  it("shows the calculator's refusal as a sentence", async () => {
    // Issue 324: the API's sentence for a pay stub dated a year it has no tables for.
    savedDecision();
    server.use(
      http.post(apiUrl('/calc/401k-match'), () =>
        HttpResponse.json(
          { error: { code: 'validation_error', message: NO_TABLES_FOR_2027 } },
          { status: 422 },
        ),
      ),
    );
    renderCard();
    expect(await screen.findByRole('alert')).toHaveTextContent(NO_TABLES_FOR_2027);
    expect(result()).not.toHaveTextContent('You capture');
    drag(6);
    await settle();
    await waitFor(() => expect(saveButton()).toHaveTextContent('Save changes'));
    expect(saveButton()).toBeDisabled();
  });
});
