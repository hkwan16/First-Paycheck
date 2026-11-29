import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CALCULATORS } from '@/lib/features';
import { SCHEDULE_CHANGED } from '@/test/fixtures/decisions';
import { SAMPLE_NOW } from '@/test/fixtures/sample';
import { db, decisionsReady, salaryQuestionOpen, savedDecision } from '@/test/msw/db';
import {
  benefitsConfirmed,
  savedEmergencyFund,
  savedHealthPlan,
  savedW4,
} from '@/test/msw/planning-handlers';
import { server } from '@/test/msw/server';
import { renderWithProviders, screen, waitFor, within } from '@/test/render';
import { DecisionStepScreen } from './DecisionStepScreen';

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(SAMPLE_NOW) }));
afterEach(() => {
  vi.useRealTimers();
  server.events.removeAllListeners();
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
