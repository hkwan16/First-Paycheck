import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DECISION_V1_ID,
  DECISION_V2_ID,
  sampleCitations,
  sampleExplanation,
  sampleFallbackExplanation,
} from '@/test/fixtures/decisions';
import { EMERGENCY_DECISION_ID } from '@/test/fixtures/planning';
import { SAMPLE_NOW } from '@/test/fixtures/sample';
import { db, replacedDecision, savedDecision } from '@/test/msw/db';
import { savedEmergencyFund } from '@/test/msw/planning-handlers';
import { apiUrl, explainJobStates, scriptJob } from '@/test/msw/handlers';
import { server } from '@/test/msw/server';
import { act, renderWithProviders, screen, waitFor, within } from '@/test/render';
import { JOB_POLL_MS } from '@/lib/api/hooks';
import { WhyScreen } from './WhyScreen';

function explainBodies() {
  const bodies: unknown[] = [];
  server.events.on('request:start', async ({ request }) => {
    if (new URL(request.url).pathname === '/explain') bodies.push(await request.clone().json());
  });
  return bodies;
}

/** Spec 008 rule 19b: the one note that says what state the explanation is in. */
const note = () => screen.getByRole('region', { name: 'About this explanation' });

/** Words that describe how the app works rather than the person's money (issues 204, 209). */
const INTERNALS =
  /\b(prompt|explain\/v\d+|v\d+|plain code|retr(?:y|ies)|verifier|calculator|language model|AI|curated|fallback)\b/i;

const CHECKED =
  'We checked every number here against the decision you saved, and each source links to the IRS page it quotes.';

function renderWhy(decisionId = DECISION_V1_ID) {
  return renderWithProviders(<WhyScreen decisionId={decisionId} />, {
    advanceTimers: vi.advanceTimersByTime,
  });
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(SAMPLE_NOW) });
  savedDecision();
});
afterEach(() => {
  vi.useRealTimers();
  server.events.removeAllListeners();
});

describe('WhyScreen, verified', () => {
  it('names the decision and says once, in plain words, that its numbers were checked', async () => {
    const { container } = renderWhy();
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Why contribute 4% to your 401(k)' }),
    ).toBeInTheDocument();
    expect(screen.getByText('401(k) match')).toBeInTheDocument();
    expect(screen.getByText('Saved Oct 17, 2026')).toBeInTheDocument();

    await waitFor(() => expect(note()).toHaveTextContent(`${CHECKED} Written Oct 17, 2026.`));
    // Issue 204: no prompt version, retry count or check tiles.
    expect(container).not.toHaveTextContent(INTERNALS);
    expect(screen.queryByText(/Retries/)).not.toBeInTheDocument();
  });

  it('links back to the list of saved decisions (issue 266)', async () => {
    renderWhy();
    expect(await screen.findByRole('link', { name: 'All saved decisions' })).toHaveAttribute(
      'href',
      '/why',
    );
  });

  it('shows the explanation, its numbers and what would change it', async () => {
    renderWhy();
    const meaning = await screen.findByRole('region', { name: 'What this means' });
    expect(meaning).toHaveTextContent(
      'An employer match is pay you receive only when you contribute',
    );
    expect(within(meaning).getAllByText(/./, { selector: 'p' })).toHaveLength(3);

    const numbers = screen.getByRole('region', { name: 'Your numbers' });
    const rows = within(numbers)
      .getAllByRole('term')
      .map((term) => [term.textContent, term.nextElementSibling?.textContent]);
    // The note says once that every figure matched, so no row carries a mark.
    expect(rows).toEqual([
      ['Salary', '$65,000'],
      ['You put in per year', '$2,600'],
      ["Acme's match per year", '$2,600'],
      ['Your marginal rate', '12%'],
      ['2026 limit on your contributions', '$24,500'],
    ]);

    const whatIfs = screen.getByRole('region', { name: 'What would change this' });
    expect(within(whatIfs).getAllByRole('listitem')).toHaveLength(3);
  });

  it('links each IRS source out, with the passage it quotes behind a disclosure', async () => {
    const { user } = renderWhy();
    const sources = await screen.findByRole('region', { name: 'Sources' });
    const items = within(sources).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    const [first] = sampleCitations;
    const link = within(items[0]!).getByRole('link', { name: /Matching contributions/ });
    expect(link).toHaveAttribute('href', first!.url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveAccessibleName(`${first!.title} (opens in a new tab)`);
    expect(items[0]).toHaveTextContent('IRS, Retirement Plans, tax year 2026.');

    const passage = within(items[0]!).getByText(/Many retirement plans, such as SIMPLE IRAs/);
    expect(passage).not.toBeVisible();
    await user.click(within(items[0]!).getByText('What it says'));
    expect(passage).toBeVisible();
  });

  it('says when the saved decision will be checked against a pay stub', async () => {
    renderWhy();
    const next = await screen.findByRole('region', { name: 'What happens next' });
    await waitFor(() => expect(next).toHaveTextContent('Oct 31, 2026'));
    expect(next).toHaveTextContent(
      'Check that your next pay stub shows your new 401(k) contribution',
    );
    expect(next).toHaveTextContent(
      'Your monthly check-in will tell you if your pay stub does not show the change.',
    );
    expect(within(next).getByRole('link', { name: 'Change this decision' })).toHaveAttribute(
      'href',
      '/setup/decisions/401k',
    );
    expect(within(next).getByRole('link', { name: 'See your plan' })).toHaveAttribute(
      'href',
      '/plan',
    );
  });
});

describe('WhyScreen, when no explanation could be written', () => {
  beforeEach(() => {
    db.explanations = new Map([[DECISION_V1_ID, [sampleFallbackExplanation()]]]);
  });

  it('says so and shows the numbers saved instead', async () => {
    const { container } = renderWhy();
    await waitFor(() =>
      expect(note()).toHaveTextContent(
        'We could not write an explanation that matches your numbers, so here are the numbers you saved.',
      ),
    );
    expect(within(note()).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(container).not.toHaveTextContent(INTERNALS);

    const saved = screen.getByRole('region', { name: 'Your saved numbers' });
    expect(saved).toHaveTextContent(
      'Based onSalary $65,000 · match 100% of the first 4% · your rate 4%',
    );
    expect(saved).toHaveTextContent('Acme Corp adds per year$2,600');
    expect(saved).toHaveTextContent('Match you miss per year$0');
    expect(screen.queryByRole('region', { name: 'Your numbers' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Change this decision' })).toHaveAttribute(
      'href',
      '/setup/decisions/401k',
    );
  });

  it('has the progress region in place, empty, before Try again, and fills it while it runs (issue 398)', async () => {
    db.explainOutcomes = ['verified'];
    let finish = () => {};
    const running = new Promise<void>((resolve) => (finish = resolve));
    server.use(
      http.post(apiUrl('/explain'), async () => {
        await running;
        return undefined;
      }),
    );
    const { user } = renderWhy();
    const retry = await screen.findByRole('button', { name: 'Try again' });
    // The polite region is on the page before anything happens, with nothing in it.
    const status = screen.getByRole('status');
    expect(status).toBeEmptyDOMElement();

    await user.click(retry);
    expect(status).toHaveTextContent(
      'Writing the explanation and checking its numbers. This can take up to half a minute.',
    );

    finish();
    expect(await screen.findByText(new RegExp(CHECKED))).toBeInTheDocument();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('tries again with force, waits for the run, and shows the checked explanation', async () => {
    db.explainOutcomes = ['verified'];
    const bodies = explainBodies();
    // Hold the run open until the test has seen the waiting state.
    let finish = () => {};
    const running = new Promise<void>((resolve) => (finish = resolve));
    server.use(
      http.post(apiUrl('/explain'), async () => {
        await running;
        return undefined;
      }),
    );
    const { user } = renderWhy();
    const retry = await screen.findByRole('button', { name: 'Try again' });
    await user.click(retry);
    expect(retry).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('status')).toHaveTextContent(
      'Writing the explanation and checking its numbers.',
    );

    finish();
    expect(await screen.findByText(new RegExp(CHECKED))).toBeInTheDocument();
    expect(bodies).toEqual([{ decision_id: DECISION_V1_ID, force: true }]);
    expect(screen.queryByText(/We could not write an explanation/)).not.toBeInTheDocument();
  });

  it('keeps the numbers saved and says calmly when explanations are off', async () => {
    db.llmConfigured = false;
    const { user } = renderWhy();
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/Explanations are not available right now/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Your saved numbers' })).toBeInTheDocument();
  });
});

describe('WhyScreen, out of date (spec 008 rule 19b)', () => {
  beforeEach(() => {
    // Issue 161: verified, but written from figures that have changed since.
    db.explanations = new Map([[DECISION_V1_ID, [sampleExplanation({ stale: true })]]]);
  });

  it('never calls it checked, says so in a note, and still shows what it said', async () => {
    const { container } = renderWhy();
    await waitFor(() =>
      expect(note()).toHaveTextContent(
        'Written Oct 17, 2026. Some of what it was written from has changed since, so a number here may be out of date.',
      ),
    );
    expect(screen.queryByText(new RegExp(CHECKED))).not.toBeInTheDocument();
    // Issue 204: a note with the way to write it again, not an alarm.
    expect(screen.queryByText('Out of date')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(within(note()).getByRole('button', { name: 'Write it again' })).toBeInTheDocument();
    expect(container).not.toHaveTextContent(INTERNALS);
    expect(screen.getByRole('region', { name: 'What this means' })).toHaveTextContent(
      'An employer match is pay you receive only when you contribute',
    );
  });

  it('writes it again without force and shows the current one', async () => {
    db.explainOutcomes = ['verified'];
    const bodies = explainBodies();
    const { user } = renderWhy();
    const again = await screen.findByRole('button', { name: 'Write it again' });
    await user.click(again);
    expect(await screen.findByText(new RegExp(CHECKED))).toBeInTheDocument();
    expect(bodies).toEqual([{ decision_id: DECISION_V1_ID, force: false }]);
    expect(screen.queryByText(/may be out of date/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Write it again' })).not.toBeInTheDocument();
  });

  it('says the same on one that could not be written', async () => {
    db.explanations = new Map([[DECISION_V1_ID, [sampleFallbackExplanation({ stale: true })]]]);
    renderWhy();
    await waitFor(() =>
      expect(note()).toHaveTextContent('Some of your information has changed since.'),
    );
  });
});

describe('WhyScreen with no explanation yet', () => {
  beforeEach(() => {
    db.explanations = new Map();
  });

  it('offers to write one, and shows it once checked', async () => {
    const bodies = explainBodies();
    const { user } = renderWhy();
    const card = await screen.findByRole('region', { name: 'No explanation yet' });
    expect(card).toHaveTextContent(
      'We write it from the decision you saved and the IRS rules behind it, and check every number before you see it.',
    );
    await user.click(within(card).getByRole('button', { name: 'Write the explanation' }));
    expect(await screen.findByText(new RegExp(CHECKED))).toBeInTheDocument();
    expect(bodies).toEqual([{ decision_id: DECISION_V1_ID, force: false }]);
  });

  it('says it is being written when a save queued its job, then shows it (spec 008 rule 20a)', async () => {
    const bodies = explainBodies();
    const jobId = scriptJob(
      explainJobStates('5e000000-0000-4000-8000-00000000ee01', DECISION_V1_ID),
      () => db.explanations.set(DECISION_V1_ID, [sampleExplanation()]),
    );
    db.decisions[0]!.explain_job_id = jobId;
    renderWhy();

    const card = await screen.findByRole('region', { name: 'No explanation yet' });
    const write = within(card).getByRole('button', { name: 'Write the explanation' });
    await waitFor(() => expect(write).toHaveAttribute('aria-busy', 'true'));
    expect(within(card).getByRole('status')).toHaveTextContent(
      'Writing the explanation and checking its numbers. This can take up to half a minute.',
    );

    await act(() => vi.advanceTimersByTimeAsync(JOB_POLL_MS));
    await act(() => vi.advanceTimersByTimeAsync(JOB_POLL_MS));
    expect(await screen.findByText(new RegExp(CHECKED))).toBeInTheDocument();
    // The worker wrote it; the page asked for nothing.
    expect(bodies).toEqual([]);
  });

  it('keeps Write busy before the saved job has answered its first poll', async () => {
    const bodies = explainBodies();
    const jobId = scriptJob(
      explainJobStates('5e000000-0000-4000-8000-00000000ee03', DECISION_V1_ID),
    );
    db.decisions[0]!.explain_job_id = jobId;
    let answer = () => {};
    const firstPoll = new Promise<void>((resolve) => (answer = resolve));
    server.use(
      http.get(apiUrl('/jobs/:job_id'), async () => {
        await firstPoll;
        return undefined;
      }),
    );
    const { user } = renderWhy();
    const card = await screen.findByRole('region', { name: 'No explanation yet' });
    const write = within(card).getByRole('button', { name: 'Write the explanation' });

    await waitFor(() => expect(write).toHaveAttribute('aria-busy', 'true'));
    await user.click(write);
    expect(bodies).toEqual([]);
    answer();
  });

  it('offers to write one once the job it followed is dead', async () => {
    const bodies = explainBodies();
    const jobId = scriptJob([
      {
        ...explainJobStates('5e000000-0000-4000-8000-00000000ee02', DECISION_V1_ID)[0]!,
        status: 'dead',
        last_error: 'OperationalError: connection lost',
      },
    ]);
    db.decisions[0]!.explain_job_id = jobId;
    let answer = () => {};
    const firstPoll = new Promise<void>((resolve) => (answer = resolve));
    server.use(
      http.get(apiUrl('/jobs/:job_id'), async () => {
        await firstPoll;
        return undefined;
      }),
    );
    const { user } = renderWhy();
    const card = await screen.findByRole('region', { name: 'No explanation yet' });
    const write = within(card).getByRole('button', { name: 'Write the explanation' });
    expect(write).toHaveAttribute('aria-busy', 'true');
    await act(async () => {
      answer();
      await firstPoll;
    });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Write the explanation' })).not.toHaveAttribute(
        'aria-busy',
      ),
    );
    await user.click(await screen.findByRole('button', { name: 'Write the explanation' }));
    await waitFor(() => expect(bodies).toEqual([{ decision_id: DECISION_V1_ID, force: false }]));
    expect(await screen.findByText(new RegExp(CHECKED))).toBeInTheDocument();
  });

  it('says calmly that explanations are off, and still shows the numbers saved', async () => {
    db.llmConfigured = false;
    const { user } = renderWhy();
    const card = await screen.findByRole('region', { name: 'No explanation yet' });
    await user.click(within(card).getByRole('button', { name: 'Write the explanation' }));
    const notice = await screen.findByText(/Explanations are not available right now/);
    expect(notice.closest('[role="status"]')).not.toBeNull();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Your saved numbers' })).toHaveTextContent(
      'Contribution for the full match4% of salary',
    );
  });
});

describe('WhyScreen for an emergency fund (spec 011 rule 18, issue 162)', () => {
  beforeEach(() => savedEmergencyFund());

  it('says in its lead why there is none, offers none, and shows the numbers saved', async () => {
    const bodies = explainBodies();
    const { container } = renderWhy(EMERGENCY_DECISION_ID);
    expect(
      await screen.findByText(
        'An emergency fund has no tax rules behind it, so this page shows the numbers you saved.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /explanation/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/emergency_fund/)).not.toBeInTheDocument();
    expect(container).not.toHaveTextContent(INTERNALS);

    const result = await screen.findByRole('region', { name: 'Your saved numbers' });
    const rows = within(result)
      .getAllByRole('term')
      .map((term) => [term.textContent, term.nextElementSibling?.textContent]);
    expect(rows).toEqual([
      ['Target, 3 months of essentials', '$5,469.75'],
      ['Suggested range, 3 to 6 months', '$5,469.75 to $10,939.50'],
      ['Already saved', '39% of the target'],
      ['Still to save', '$3,329.75'],
      ['Months to reach it', '12 months'],
      ['Per paycheck, 24 paychecks a year', '$150.00'],
    ]);
    expect(screen.getByRole('link', { name: 'Change this decision' })).toHaveAttribute(
      'href',
      '/setup/decisions/emergency-fund',
    );
    expect(bodies).toEqual([]);
  });
});

describe('WhyScreen, "Your numbers" (spec 008 rule 19d, issue 243)', () => {
  it('shows every label in sentence case, leaving names as they are', async () => {
    db.explanations = new Map([
      [
        DECISION_V1_ID,
        [
          sampleExplanation({
            numbers: [
              { value: '4%', label: 'rate you chose' },
              { value: '0%', label: '401(k) rate on your pay stub now' },
              { value: '$2,600', label: "acme's match per year" },
              { value: '12%', label: 'Your marginal rate' },
            ],
          }),
        ],
      ],
    ]);
    renderWhy();
    const numbers = await screen.findByRole('region', { name: 'Your numbers' });
    expect(
      within(numbers)
        .getAllByRole('term')
        .map((term) => term.textContent),
    ).toEqual([
      'Rate you chose',
      '401(k) rate on your pay stub now',
      "Acme's match per year",
      'Your marginal rate',
    ]);
  });
});

describe("WhyScreen dates a save by the person's day (spec 019 rule 6, issue 328)", () => {
  // Version 1 saved at 22:30 PDT on October 16 and version 2 fifteen minutes
  // later, both October 17 in UTC, the browser's zone here.
  beforeEach(() => {
    vi.stubEnv('TZ', 'UTC');
    replacedDecision();
    db.profile.time_zone = 'America/Los_Angeles';
    db.decisions[0]!.created_at = '2026-10-17T05:30:00Z';
    db.decisions[1]!.created_at = '2026-10-17T05:45:00Z';
  });

  it("shows the profile's day on the chip and in the replaced note", async () => {
    renderWhy();
    expect(await screen.findByText('Saved Oct 16, 2026')).toBeInTheDocument();
    expect(screen.queryByText('Saved Oct 17, 2026')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'About this decision' })).toHaveTextContent(
        'You saved a newer version of this decision on Oct 16, 2026. This page keeps the one you saved on Oct 16, 2026 as it was.',
      ),
    );
  });
});

describe('WhyScreen, a replaced decision (spec 008 rule 19c, issue 227)', () => {
  beforeEach(() => replacedDecision());

  /** The note about the decision, in place of the one about its explanation. */
  const replacedNote = () => screen.getByRole('region', { name: 'About this decision' });

  const REPLACED =
    'You saved a newer version of this decision on Oct 17, 2026. This page keeps the one you saved on Oct 17, 2026 as it was.';

  it('says a newer version replaced it and links to the current one', async () => {
    renderWhy();
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Why contribute 4% to your 401(k)' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(replacedNote()).toHaveTextContent(REPLACED));
    expect(screen.getByText('Replaced')).toBeInTheDocument();
    expect(
      within(replacedNote()).getByRole('link', { name: 'See the current decision' }),
    ).toHaveAttribute('href', `/why/${DECISION_V2_ID}`);
    // The checked note would make it look current: the replaced note takes its place.
    expect(screen.queryByText(new RegExp(CHECKED))).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'About this explanation' }),
    ).not.toBeInTheDocument();
    // What it said is kept, with its sources.
    expect(screen.getByRole('region', { name: 'What this means' })).toHaveTextContent(
      'An employer match is pay you receive only when you contribute',
    );
    expect(screen.getByRole('region', { name: 'Sources' })).toBeInTheDocument();
  });

  it('offers nothing that acts on the current decision', async () => {
    renderWhy();
    await waitFor(() => expect(replacedNote()).toHaveTextContent(REPLACED));
    expect(screen.queryByRole('link', { name: 'Change this decision' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'What happens next' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'See your plan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('keeps a stale explanation without offering to write it again', async () => {
    db.explanations = new Map([[DECISION_V1_ID, [sampleExplanation({ stale: true })]]]);
    renderWhy();
    await waitFor(() => expect(replacedNote()).toHaveTextContent(REPLACED));
    expect(screen.queryByRole('button', { name: 'Write it again' })).not.toBeInTheDocument();
  });

  it('shows the saved numbers of one that could not be written, without Try again', async () => {
    db.explanations = new Map([[DECISION_V1_ID, [sampleFallbackExplanation()]]]);
    renderWhy();
    await waitFor(() => expect(replacedNote()).toHaveTextContent(REPLACED));
    expect(screen.getByRole('region', { name: 'Your saved numbers' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Change this decision' })).not.toBeInTheDocument();
  });

  it('says none was written, and offers to write none', async () => {
    db.explanations = new Map();
    renderWhy();
    await waitFor(() => expect(replacedNote()).toHaveTextContent(REPLACED));
    expect(
      await screen.findByText(
        'No explanation was written for this decision before it was replaced.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Write the explanation' })).not.toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Your saved numbers' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Change this decision' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All saved decisions' })).toHaveAttribute(
      'href',
      '/why',
    );
  });

  it('says an emergency fund was replaced, above its saved numbers', async () => {
    savedEmergencyFund();
    const fund = db.decisions.find((d) => d.id === EMERGENCY_DECISION_ID)!;
    db.decisions.push({
      ...fund,
      id: 'dec00000-0000-4000-8000-0000000000e2',
      version: 2,
      supersedes_id: EMERGENCY_DECISION_ID,
      created_at: '2026-10-18T15:00:00Z',
    });
    renderWhy(EMERGENCY_DECISION_ID);
    await waitFor(() =>
      expect(replacedNote()).toHaveTextContent(
        'You saved a newer version of this decision on Oct 18, 2026.',
      ),
    );
    expect(
      within(replacedNote()).getByRole('link', { name: 'See the current decision' }),
    ).toHaveAttribute('href', '/why/dec00000-0000-4000-8000-0000000000e2');
    expect(await screen.findByRole('region', { name: 'Your saved numbers' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Change this decision' })).not.toBeInTheDocument();
  });

  it('shows the current one as current', async () => {
    renderWhy(DECISION_V2_ID);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Why contribute 5% to your 401(k)' }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'Write the explanation' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Replaced')).not.toBeInTheDocument();
    expect(screen.queryByText(/You saved a newer version/)).not.toBeInTheDocument();
  });
});

describe('WhyScreen for a decision that is not there', () => {
  it('says so and links to the saved decisions', async () => {
    renderWhy('dec00000-0000-4000-8000-00000000ffff');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Decision not found' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See your saved decisions' })).toHaveAttribute(
      'href',
      '/why',
    );
  });
});

describe('WhyScreen when the decision cannot be read (issue 327)', () => {
  const decisionUrl = apiUrl('/decisions/:id');
  const failedPage = async () => {
    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'Could not load this decision',
    });
    // One titled h1, not a nameless skeleton; nothing of an explanation without its decision.
    expect(screen.getAllByRole('heading', { level: 1 })).toEqual([heading]);
    expect(screen.queryByRole('region', { name: 'What this means' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See your saved decisions' })).toHaveAttribute(
      'href',
      '/why',
    );
    return screen.getByRole('alert');
  };

  it("says so with the API's sentence on a 500, and Try again reads the decision again", async () => {
    server.use(
      http.get(
        decisionUrl,
        () =>
          HttpResponse.json(
            { error: { code: 'internal_error', message: 'Database is busy' } },
            { status: 500 },
          ),
        { once: true },
      ),
    );
    const { user } = renderWhy();
    const alert = await failedPage();
    expect(alert).toHaveTextContent('Database is busy');

    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Why contribute 4% to your 401(k)' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says to check the connection when the read got no answer, and Try again reads it again', async () => {
    server.use(http.get(decisionUrl, () => HttpResponse.error(), { once: true }));
    const { user } = renderWhy();
    const alert = await failedPage();
    expect(alert).toHaveTextContent('Check your connection and try again.');

    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Why contribute 4% to your 401(k)' }),
    ).toBeInTheDocument();
  });
});
