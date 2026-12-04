import { delay, http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SideNav } from '@/components/chrome/SideNav';
import { Wordmark } from '@/components/chrome/Wordmark';
import { CALC_DEBOUNCE_MS } from '@/lib/api/hooks';
import { CALCULATORS } from '@/lib/features';
import { resetUnsavedGuard } from '@/lib/unsaved-guard';
import { SCHEDULE_CHANGED } from '@/test/fixtures/decisions';
import { EMERGENCY_DECISION_ID } from '@/test/fixtures/planning';
import { SAMPLE_NOW } from '@/test/fixtures/sample';
import { db, decisionsReady, salaryQuestionOpen, savedDecision } from '@/test/msw/db';
import { apiUrl } from '@/test/msw/handlers';
import {
  benefitsConfirmed,
  savedEmergencyFund,
  savedHealthPlan,
  savedW4,
} from '@/test/msw/planning-handlers';
import { server } from '@/test/msw/server';
import { act, fireEvent, renderWithProviders, screen, waitFor, within } from '@/test/render';
import { DecisionStepScreen } from './DecisionStepScreen';

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(SAMPLE_NOW) }));
afterEach(() => {
  vi.useRealTimers();
  server.events.removeAllListeners();
  resetUnsavedGuard();
});

const CARD_NAMES = ['Emergency fund', '401(k) match', 'Health plan', 'W-4, federal only'];

/** Every decision card region on the page, by name. */
const cardsOnPage = () =>
  screen
    .queryAllByRole('region')
    .map((region) => region.getAttribute('aria-labelledby'))
    .filter((id) => id !== null)
    .map((id) => document.getElementById(id)?.textContent)
    .filter((name) => name !== undefined && CARD_NAMES.includes(name));

describe('DecisionStepScreen (spec 018)', () => {
  it('names the decision, its place in the order and how many are saved, with one card', async () => {
    savedDecision();
    renderWithProviders(<DecisionStepScreen calculator="401k_match" calculators={CALCULATORS} />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'How much to put in your 401(k)' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Decision 2 of 4')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/of 4 saved/)).toHaveTextContent('1 of 4 saved'));
    expect(await screen.findByRole('region', { name: '401(k) match' })).toBeInTheDocument();
    expect(cardsOnPage()).toEqual(['401(k) match']);
  });

  it.each([
    ['emergency_fund', 'Emergency fund', 'How much to keep for emergencies', 'Decision 1 of 4'],
    ['health_plan', 'Health plan', 'Which health plan to choose', 'Decision 3 of 4'],
    ['w4', 'W-4, federal only', 'What to put on your W-4', 'Decision 4 of 4'],
  ] as const)('renders only the %s card', async (calculator, card, title, eyebrow) => {
    decisionsReady();
    benefitsConfirmed();
    renderWithProviders(<DecisionStepScreen calculator={calculator} calculators={CALCULATORS} />);
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expect(screen.getByText(eyebrow)).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: card })).toBeInTheDocument();
    expect(cardsOnPage()).toEqual([card]);
  });

  it('shows each live card working: the controls a person moves', async () => {
    decisionsReady();
    benefitsConfirmed();
    const { unmount } = renderWithProviders(
      <DecisionStepScreen calculator="emergency_fund" calculators={CALCULATORS} />,
    );
    expect(await screen.findByRole('slider', { name: /Months of essentials/ })).toBeInTheDocument();
    unmount();
    renderWithProviders(<DecisionStepScreen calculator="w4" calculators={CALCULATORS} />);
    expect(await screen.findByRole('group', { name: 'Filing status' })).toBeInTheDocument();
    expect(screen.queryByText('After alpha')).toBeNull();
  });

  it('keeps one card at a comfortable width', () => {
    renderWithProviders(<DecisionStepScreen calculator="w4" calculators={['401k_match']} />);
    expect(screen.getByRole('heading', { level: 1 }).closest('.max-w-3xl')).not.toBeNull();
    const card = screen.getByRole('region', { name: 'W-4, federal only' });
    expect(card.closest('.max-w-3xl')).not.toBeNull();
  });

  it('counts nothing saved for a new user', async () => {
    decisionsReady();
    renderWithProviders(
      <DecisionStepScreen calculator="401k_match" calculators={['401k_match']} />,
    );
    expect(await screen.findByText(/of 4 saved/)).toHaveTextContent('0 of 4 saved');
  });

  it("dates the save badge by the person's day, not the browser's (spec 019 rule 6, issue 328)", async () => {
    // 05:30 UTC on October 17 is 22:30 PDT on October 16; the browser is in UTC here.
    vi.stubEnv('TZ', 'UTC');
    savedDecision();
    db.profile.time_zone = 'America/Los_Angeles';
    db.decisions[0]!.created_at = '2026-10-17T05:30:00Z';
    renderWithProviders(<DecisionStepScreen calculator="401k_match" calculators={CALCULATORS} />);
    const card = screen.getByRole('region', { name: '401(k) match' });
    expect(await within(card).findByText('Saved Oct 16')).toBeInTheDocument();
    expect(within(card).queryByText('Saved Oct 17')).not.toBeInTheDocument();
  });

  it('counts a saved W-4 with the rest: four of four', async () => {
    savedDecision();
    savedEmergencyFund();
    savedHealthPlan();
    savedW4();
    renderWithProviders(<DecisionStepScreen calculator="w4" calculators={CALCULATORS} />);
    await waitFor(() => expect(screen.getByText(/of 4 saved/)).toHaveTextContent('4 of 4 saved'));
    expect(
      await within(screen.getByRole('region', { name: 'W-4, federal only' })).findByText(
        'Saved Oct 17',
      ),
    ).toBeInTheDocument();
  });

  it('counts the decisions that need review with the plan, the card and the nav (issue 257)', async () => {
    savedDecision();
    savedEmergencyFund();
    savedHealthPlan();
    savedW4();
    for (const row of db.decisions) {
      if (row.calculator === 'health_plans' || row.calculator === 'w4') {
        row.review = [SCHEDULE_CHANGED];
      }
    }
    renderWithProviders(<DecisionStepScreen calculator="401k_match" calculators={CALCULATORS} />);
    await waitFor(() =>
      expect(screen.getByText(/of 4 saved/)).toHaveTextContent('4 of 4 saved, 2 need review'),
    );
    // The 401(k) itself needs none, so its card still reads as saved.
    expect(
      await within(screen.getByRole('region', { name: '401(k) match' })).findByText('Saved Oct 17'),
    ).toBeInTheDocument();
  });

  it('says "1 needs review" for one, on the page of the decision that needs it', async () => {
    savedDecision();
    savedEmergencyFund();
    savedHealthPlan();
    savedW4();
    db.decisions.find((row) => row.calculator === 'health_plans')!.review = [SCHEDULE_CHANGED];
    renderWithProviders(<DecisionStepScreen calculator="health_plan" calculators={CALCULATORS} />);
    await waitFor(() =>
      expect(screen.getByText(/of 4 saved/)).toHaveTextContent('4 of 4 saved, 1 needs review'),
    );
    expect(
      await within(screen.getByRole('region', { name: 'Health plan' })).findByText('Needs review'),
    ).toBeInTheDocument();
  });

  it('shows a calculator off in this build as the After alpha placeholder (the alpha flag)', async () => {
    savedDecision();
    renderWithProviders(<DecisionStepScreen calculator="w4" calculators={['401k_match']} />);
    const w4 = screen.getByRole('region', { name: 'W-4, federal only' });
    expect(within(w4).getByText('After alpha')).toBeInTheDocument();
    expect(within(w4).queryByRole('group', { name: 'Filing status' })).toBeNull();
    expect(
      screen.getByRole('heading', { level: 1, name: 'What to put on your W-4' }),
    ).toBeVisible();
    await waitFor(() => expect(screen.getByText(/of 4 saved/)).toHaveTextContent('1 of 4 saved'));
  });

  const lead =
    'Try a few choices and watch the numbers change. Save the one you want, and it goes into your plan.';

  it('leads with how to use the calculator only when there is one', () => {
    const { unmount } = renderWithProviders(
      <DecisionStepScreen calculator="401k_match" calculators={['401k_match']} />,
    );
    expect(screen.getByText(lead)).toBeInTheDocument();
    unmount();
    renderWithProviders(<DecisionStepScreen calculator="w4" calculators={['401k_match']} />);
    expect(screen.queryByText(lead)).toBeNull();
  });

  it('drops the lead while the salary question stands in for the calculator (issue 270)', async () => {
    salaryQuestionOpen();
    const { unmount } = renderWithProviders(
      <DecisionStepScreen calculator="401k_match" calculators={CALCULATORS} />,
    );
    await screen.findByRole('group', { name: 'Which yearly salary should we use?' });
    expect(screen.queryByText(lead)).toBeNull();
    unmount();
    // The emergency fund reads no salary and never asks, so its lead stays.
    renderWithProviders(
      <DecisionStepScreen calculator="emergency_fund" calculators={CALCULATORS} />,
    );
    await screen.findByRole('region', { name: 'Emergency fund' });
    await waitFor(() => expect(screen.getByText(lead)).toBeInTheDocument());
  });

  it('shows the 401(k) as a placeholder too when it is off', () => {
    renderWithProviders(<DecisionStepScreen calculator="401k_match" calculators={[]} />);
    expect(
      within(screen.getByRole('region', { name: '401(k) match' })).getByText('After alpha'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
  });

  it('has one primary action, the save: the footer never looks like it saves (issue 206)', async () => {
    decisionsReady();
    const { container } = renderWithProviders(
      <DecisionStepScreen calculator="401k_match" calculators={CALCULATORS} />,
    );
    const save = await screen.findByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toBeEnabled());
    // The primary variant's fill (components/ui/Button.tsx): the save, and nothing else.
    expect([...container.querySelectorAll('.bg-blue')]).toEqual([save]);
    expect(screen.getByRole('link', { name: 'Next: health plan' })).not.toHaveClass('bg-blue');
    expect(screen.queryByText(/v\d/)).toBeNull();
  });

  it('keeps See your plan secondary while the last step has something to save (rule 5b)', async () => {
    decisionsReady();
    benefitsConfirmed();
    renderWithProviders(<DecisionStepScreen calculator="w4" calculators={CALCULATORS} />);
    await screen.findByRole('group', { name: 'Filing status' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
    expect(screen.getByRole('link', { name: 'See your plan' })).not.toHaveClass('bg-blue');
  });

  it('makes See your plan the primary action once the last step is saved (rule 5b, issue 270)', async () => {
    savedDecision();
    savedEmergencyFund();
    savedHealthPlan();
    savedW4();
    const { container } = renderWithProviders(
      <DecisionStepScreen calculator="w4" calculators={CALCULATORS} />,
    );
    const w4 = screen.getByRole('region', { name: 'W-4, federal only' });
    expect(await within(w4).findByText('Saved Oct 17')).toBeInTheDocument();
    const plan = screen.getByRole('link', { name: 'See your plan' });
    await waitFor(() => expect(plan).toHaveClass('bg-blue'));
    // Nothing else is primary: the saved card's button is the confirmed green.
    expect([...container.querySelectorAll('.bg-blue')]).toEqual([plan]);
  });

  it('goes back to Spending from the first step and on to the next', () => {
    renderWithProviders(
      <DecisionStepScreen calculator="emergency_fund" calculators={CALCULATORS} />,
    );
    expect(screen.getByRole('link', { name: 'Back to Spending' })).toHaveAttribute(
      'href',
      '/setup/spending',
    );
    expect(screen.getByRole('link', { name: 'Next: 401(k)' })).toHaveAttribute(
      'href',
      '/setup/decisions/401k',
    );
  });

  it('goes back a step from the W-4 and on to the plan', () => {
    renderWithProviders(<DecisionStepScreen calculator="w4" calculators={CALCULATORS} />);
    expect(screen.getByRole('link', { name: 'Back to health plan' })).toHaveAttribute(
      'href',
      '/setup/decisions/health-plan',
    );
    expect(screen.getByRole('link', { name: 'See your plan' })).toHaveAttribute('href', '/plan');
  });

  it('walks only the live steps in the alpha: Spending, the 401(k), the plan', () => {
    renderWithProviders(
      <DecisionStepScreen calculator="401k_match" calculators={['401k_match']} />,
    );
    expect(screen.getByRole('link', { name: 'Back to Spending' })).toHaveAttribute(
      'href',
      '/setup/spending',
    );
    expect(screen.getByRole('link', { name: 'See your plan' })).toHaveAttribute('href', '/plan');
  });
});

/** Each link clicked on the page: its name, and whether something stopped the browser following it. */
function linkClicks() {
  const clicks: { name: string; stopped: boolean }[] = [];
  const onClick = (event: Event) => {
    const link = (event.target as Element).closest('a');
    if (!link) return;
    clicks.push({ name: link.textContent ?? '', stopped: event.defaultPrevented });
    // jsdom cannot navigate the document.
    event.preventDefault();
  };
  window.addEventListener('click', onClick);
  return { clicks, stop: () => window.removeEventListener('click', onClick) };
}

/** The bodies of each decision save, in order. */
function saves() {
  const bodies: Record<string, unknown>[] = [];
  server.events.on('request:start', async ({ request }) => {
    if (request.method === 'POST' && new URL(request.url).pathname === '/decisions') {
      bodies.push(await request.clone().json());
    }
  });
  return bodies;
}

const NEXT = 'Next: 401(k)';
const dialog = () => screen.getByRole('dialog', { name: 'Save your changes?' });
const inDialog = (name: string) => within(dialog()).getByRole('button', { name });
const transferField = () =>
  within(screen.getByRole('region', { name: 'Emergency fund' })).getByLabelText(
    'Monthly transfer to savings',
  );
const settle = () => act(() => vi.advanceTimersByTimeAsync(CALC_DEBOUNCE_MS));

/** The emergency fund step on its saved decision ($300 a month), with the side nav beside it. */
async function renderSavedStep() {
  decisionsReady();
  savedEmergencyFund();
  const rendered = renderWithProviders(
    <>
      <SideNav current="emergency_fund" calculators={CALCULATORS} />
      <DecisionStepScreen calculator="emergency_fund" calculators={CALCULATORS} />
    </>,
    { advanceTimers: vi.advanceTimersByTime },
  );
  await waitFor(() => expect(transferField()).toHaveValue('300.00'));
  return rendered;
}

/** Change the monthly transfer, as a paste would, so no half-typed value is sent. */
const editTransfer = () => fireEvent.change(transferField(), { target: { value: '500' } });

describe('leaving a step with unsaved edits (issue 259)', () => {
  let links: ReturnType<typeof linkClicks>;
  beforeEach(() => {
    links = linkClicks();
  });
  afterEach(() => links.stop());

  it('goes on without asking when nothing was changed', async () => {
    const { user } = await renderSavedStep();
    await user.click(screen.getByRole('link', { name: NEXT }));
    expect(links.clicks).toEqual([{ name: NEXT, stopped: false }]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks before Next leaves an edit behind, and Discard goes on without saving', async () => {
    const saved = saves();
    const { user } = await renderSavedStep();
    editTransfer();
    await user.click(screen.getByRole('link', { name: NEXT }));
    expect(links.clicks).toEqual([{ name: NEXT, stopped: true }]);
    expect(dialog()).toBeVisible();
    expect(within(dialog()).getByRole('heading', { name: 'Save your changes?' })).toBeVisible();

    await user.click(inDialog('Discard'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(links.clicks).toEqual([
      { name: NEXT, stopped: true },
      { name: NEXT, stopped: false },
    ]);
    expect(saved).toEqual([]);
  });

  it('Save saves the step, then goes on', async () => {
    const saved = saves();
    const { user } = await renderSavedStep();
    editTransfer();
    await settle();
    const save = within(screen.getByRole('region', { name: 'Emergency fund' })).getByRole(
      'button',
      { name: 'Save changes' },
    );
    await waitFor(() => expect(save).toBeEnabled());

    await user.click(screen.getByRole('link', { name: NEXT }));
    await user.click(inDialog('Save'));
    await waitFor(() => expect(links.clicks).toHaveLength(2));
    expect(links.clicks[1]).toEqual({ name: NEXT, stopped: false });
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      calculator: 'emergency_fund',
      supersedes_id: EMERGENCY_DECISION_ID,
      inputs: { monthly_contribution_cents: 50_000 },
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('cannot save while the numbers are still on their way, and says so', async () => {
    server.use(http.post(apiUrl('/calc/emergency-fund'), () => delay('infinite')));
    const { user } = await renderSavedStep();
    editTransfer();
    await settle();
    await user.click(screen.getByRole('link', { name: NEXT }));
    expect(inDialog('Save')).toBeDisabled();
    expect(dialog()).toHaveTextContent('Your numbers are not ready to save yet.');
    expect(inDialog('Discard')).toBeEnabled();
    expect(inDialog('Keep editing')).toBeEnabled();
  });

  it('a save that fails stays on the step and shows why', async () => {
    server.use(
      http.post(apiUrl('/decisions'), () =>
        HttpResponse.json(
          { error: { code: 'internal_error', message: 'Database is busy' } },
          { status: 500 },
        ),
      ),
    );
    const { user } = await renderSavedStep();
    editTransfer();
    await settle();
    await user.click(screen.getByRole('link', { name: NEXT }));
    await waitFor(() => expect(inDialog('Save')).toBeEnabled());
    await user.click(inDialog('Save'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(links.clicks).toEqual([{ name: NEXT, stopped: true }]);
    expect(screen.getByRole('alert')).toHaveTextContent('Database is busy');
    expect(transferField()).toHaveValue('500');
  });

  it('Keep editing and Escape close the dialog and keep the edit', async () => {
    const { user } = await renderSavedStep();
    editTransfer();
    await user.click(screen.getByRole('link', { name: NEXT }));
    expect(inDialog('Keep editing')).toHaveFocus();
    await user.click(inDialog('Keep editing'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(transferField()).toHaveValue('500');

    await user.click(screen.getByRole('link', { name: 'Back to Spending' }));
    expect(dialog()).toBeVisible();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(transferField()).toHaveValue('500');
    expect(links.clicks.every((click) => click.stopped)).toBe(true);
  });

  it('the side navigation asks too, and Discard follows its link', async () => {
    const { user } = await renderSavedStep();
    editTransfer();
    const spending = within(screen.getByRole('navigation', { name: 'Setup steps' })).getByRole(
      'link',
      { name: 'Spending map' },
    );
    await user.click(spending);
    expect(links.clicks).toEqual([{ name: '3Spending map', stopped: true }]);
    expect(dialog()).toBeVisible();
    await user.click(inDialog('Discard'));
    expect(links.clicks[1]).toEqual({ name: '3Spending map', stopped: false });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks when a changed 401(k) contribution is still open behind plan details', async () => {
    savedDecision();
    const { user } = renderWithProviders(
      <DecisionStepScreen calculator="401k_match" calculators={CALCULATORS} />,
      { advanceTimers: vi.advanceTimersByTime },
    );
    const card = await screen.findByRole('region', { name: '401(k) match' });
    const slider = await within(card).findByRole('slider', { name: /Your contribution/ });
    fireEvent.change(slider, { target: { value: '7' } });
    await user.click(within(card).getByRole('button', { name: 'Change plan details' }));
    expect(within(card).getByRole('form', { name: 'Your plan details' })).toBeVisible();
    await user.click(screen.getByRole('link', { name: 'Next: health plan' }));
    expect(dialog()).toBeVisible();
    expect(inDialog('Save')).toBeDisabled();
    expect(links.clicks[0]?.stopped).toBe(true);
  });

  it('asks before leaving typed 401(k) plan details, even without touching the slider', async () => {
    savedDecision();
    const { user } = renderWithProviders(
      <DecisionStepScreen calculator="401k_match" calculators={CALCULATORS} />,
      { advanceTimers: vi.advanceTimersByTime },
    );
    const card = await screen.findByRole('region', { name: '401(k) match' });
    await within(card).findByRole('slider', { name: /Your contribution/ });
    await user.click(within(card).getByRole('button', { name: 'Change plan details' }));
    fireEvent.change(within(card).getByLabelText('Yearly salary'), {
      target: { value: '70000' },
    });
    await user.click(screen.getByRole('link', { name: 'Back to emergency fund' }));
    expect(dialog()).toBeVisible();
    expect(links.clicks[0]?.stopped).toBe(true);
  });

  it('lets the person leave after canceling the only plan-details edit', async () => {
    savedDecision();
    const { user } = renderWithProviders(
      <DecisionStepScreen calculator="401k_match" calculators={CALCULATORS} />,
      { advanceTimers: vi.advanceTimersByTime },
    );
    const card = await screen.findByRole('region', { name: '401(k) match' });
    await within(card).findByRole('slider', { name: /Your contribution/ });
    await user.click(within(card).getByRole('button', { name: 'Change plan details' }));
    fireEvent.change(within(card).getByLabelText('Yearly salary'), {
      target: { value: '70000' },
    });
    await user.click(within(card).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('link', { name: 'Next: health plan' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(links.clicks[0]?.stopped).toBe(false);
  });

  it('asks before leaving typed health plan options that were not compared', async () => {
    decisionsReady();
    benefitsConfirmed();
    const { user } = renderWithProviders(
      <DecisionStepScreen calculator="health_plan" calculators={CALCULATORS} />,
      { advanceTimers: vi.advanceTimersByTime },
    );
    const card = await screen.findByRole('region', { name: 'Health plan' });
    await within(card).findByRole('button', { name: 'Edit plans' });
    await user.click(within(card).getByRole('button', { name: 'Edit plans' }));
    const form = within(card).getByRole('form', { name: 'Your health plan options' });
    fireEvent.change(within(form).getAllByLabelText('Plan name')[0]!, {
      target: { value: 'New plan' },
    });
    await user.click(screen.getByRole('link', { name: 'Next: W-4' }));
    expect(dialog()).toBeVisible();
    expect(inDialog('Save')).toBeDisabled();
    expect(links.clicks[0]?.stopped).toBe(true);
  });

  it('asks before the header wordmark leaves the edited decision', async () => {
    const { user } = await renderSavedStep();
    renderWithProviders(<Wordmark />);
    editTransfer();
    await user.click(screen.getByRole('link', { name: 'First Paycheck home' }));
    expect(dialog()).toBeVisible();
    expect(links.clicks[0]?.stopped).toBe(true);
  });

  it('warns before the browser leaves the page, only while an edit is unsaved', async () => {
    const leave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    await renderSavedStep();
    expect(leave()).toBe(true);
    editTransfer();
    expect(leave()).toBe(false);
    fireEvent.change(transferField(), { target: { value: '300.00' } });
    expect(leave()).toBe(true);
  });
});

const W4_TITLE = 'W-4, federal only';
const w4Card = () => screen.getByRole('region', { name: W4_TITLE });
const w4Link = (name: string) => within(w4Card()).getByRole('link', { name });

/** The W-4 step on its inputs; `saved` puts the 401(k), health plan and W-4 decisions in place first. */
async function renderW4Step({ saved }: { saved: boolean }) {
  decisionsReady();
  if (saved) {
    savedDecision();
    savedHealthPlan();
    savedW4();
  }
  const rendered = renderWithProviders(
    <DecisionStepScreen calculator="w4" calculators={CALCULATORS} />,
    { advanceTimers: vi.advanceTimersByTime },
  );
  await within(await screen.findByRole('region', { name: W4_TITLE })).findByRole('group', {
    name: 'Filing status',
  });
  return rendered;
}

/** Change the filing status: an entry the W-4 saves. */
const editW4 = (user: Awaited<ReturnType<typeof renderW4Step>>['user']) =>
  user.click(
    within(within(w4Card()).getByRole('group', { name: 'Filing status' })).getByRole('button', {
      name: 'Married filing jointly',
    }),
  );

describe('links inside a card (issue 282)', () => {
  let links: ReturnType<typeof linkClicks>;
  beforeEach(() => {
    links = linkClicks();
  });
  afterEach(() => links.stop());

  it("asks before the W-4's link to the 401(k) step leaves an edit behind; Discard follows it", async () => {
    const saved = saves();
    const { user } = await renderW4Step({ saved: false });
    await editW4(user);
    const name = 'Save your 401(k) decision';
    await user.click(w4Link(name));
    expect(links.clicks).toEqual([{ name, stopped: true }]);
    expect(dialog()).toBeVisible();

    await user.click(inDialog('Discard'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(links.clicks).toEqual([
      { name, stopped: true },
      { name, stopped: false },
    ]);
    expect(saved).toEqual([]);
  });

  it('follows Why this decision on a saved decision, and asks once it is changed', async () => {
    const { user } = await renderW4Step({ saved: true });
    const name = 'Why this decision';
    await user.click(w4Link(name));
    expect(links.clicks).toEqual([{ name, stopped: false }]);
    expect(screen.queryByRole('dialog')).toBeNull();

    await editW4(user);
    await user.click(w4Link(name));
    expect(links.clicks[1]).toEqual({ name, stopped: true });
    expect(dialog()).toBeVisible();
  });

  it("never holds the link that opens a new tab: the result's source", async () => {
    const { user } = await renderW4Step({ saved: false });
    await settle();
    const result = within(w4Card()).getByRole('group', { name: 'Your numbers' });
    await waitFor(() => expect(result).toHaveTextContent('at tax time'));
    await editW4(user);
    const name = 'IRS Publication 15-T';
    await user.click(within(result).getByRole('link', { name }));
    expect(links.clicks).toEqual([{ name, stopped: false }]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens the plan details in place without asking: a button on the step, not a link out', async () => {
    decisionsReady();
    const { user } = renderWithProviders(
      <DecisionStepScreen calculator="401k_match" calculators={CALCULATORS} />,
      { advanceTimers: vi.advanceTimersByTime },
    );
    const card = await screen.findByRole('region', { name: '401(k) match' });
    const slider = await within(card).findByRole('slider', { name: /Your contribution/ });
    fireEvent.change(slider, { target: { value: '6' } });
    await user.click(within(card).getByRole('button', { name: 'Change plan details' }));
    expect(within(card).getByRole('form', { name: 'Your plan details' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(links.clicks).toEqual([]);
  });
});
