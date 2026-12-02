import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DECISION_V1_ID,
  DECISION_V2_ID,
  sampleExplanation,
  sampleFallbackExplanation,
} from '@/test/fixtures/decisions';
import { EMERGENCY_DECISION_ID } from '@/test/fixtures/planning';
import { SAMPLE_NOW } from '@/test/fixtures/sample';
import { http, HttpResponse } from 'msw';
import { db, replacedDecision, savedDecision } from '@/test/msw/db';
import { savedEmergencyFund } from '@/test/msw/planning-handlers';
import { apiUrl } from '@/test/msw/handlers';
import { server } from '@/test/msw/server';
import { renderWithProviders, screen, waitFor, within } from '@/test/render';
import { WhyIndexScreen } from './WhyIndexScreen';

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(SAMPLE_NOW) }));
afterEach(() => {
  vi.useRealTimers();
  server.events.removeAllListeners();
});

/** Each `POST /explain` body, in order. */
function explainBodies() {
  const bodies: unknown[] = [];
  server.events.on('request:start', async ({ request }) => {
    if (new URL(request.url).pathname === '/explain') bodies.push(await request.clone().json());
  });
  return bodies;
}

describe('WhyIndexScreen', () => {
  it('lists each current decision with a link to why', async () => {
    savedDecision();
    renderWithProviders(<WhyIndexScreen />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Why each decision' }),
    ).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Saved decisions' });
    const [item] = within(list).getAllByRole('listitem');
    expect(item).toHaveTextContent('401(k) match');
    expect(item).toHaveTextContent('Saved Oct 17, 2026');
    expect(item).not.toHaveTextContent(/\bv1\b/);
    expect(within(item!).getByRole('link', { name: '401(k) match' })).toHaveAttribute(
      'href',
      `/why/${DECISION_V1_ID}`,
    );
  });

  it('never says every decision has an explanation (spec 011 rule 18)', async () => {
    savedDecision();
    savedEmergencyFund();
    renderWithProviders(<WhyIndexScreen />);
    expect(screen.queryByText(/Each saved decision has a plain-language explanation/)).toBeNull();
    expect(
      screen.getByText(
        'What each saved decision means for your money. An emergency fund has no tax rules to explain, so its page shows the numbers you saved.',
      ),
    ).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Saved decisions' });
    const fund = within(list)
      .getAllByRole('listitem')
      .find((item) => item.textContent?.includes('Emergency fund'));
    expect(fund).toHaveTextContent('Saved Oct 17, 2026 · No written explanation');
    expect(within(fund!).getByRole('link', { name: 'Emergency fund' })).toHaveAttribute(
      'href',
      `/why/${EMERGENCY_DECISION_ID}`,
    );
    const k401 = within(list)
      .getAllByRole('listitem')
      .find((item) => item.textContent?.includes('401(k) match'));
    expect(k401).not.toHaveTextContent('no written explanation');
  });

  describe("each explanation's state (spec 008 rule 19c, issue 227)", () => {
    async function k401Row() {
      const list = await screen.findByRole('list', { name: 'Saved decisions' });
      return within(list)
        .getAllByRole('listitem')
        .find((item) => item.textContent?.includes('401(k) match'))!;
    }

    it.each([
      ['up to date', () => sampleExplanation(), 'Explanation up to date', ''],
      [
        'out of date',
        () => sampleExplanation({ stale: true }),
        'Explanation out of date',
        // Its update sits with the badge (rule 19b, issue 266).
        'Update the 401(k) match explanation',
      ],
      [
        'could not be written',
        () => sampleFallbackExplanation(),
        'Explanation could not be written',
        '',
      ],
    ])('says one is %s', async (_, explanation, text, action) => {
      savedDecision();
      db.explanations = new Map([[DECISION_V1_ID, [explanation()]]]);
      renderWithProviders(<WhyIndexScreen />);
      const row = await k401Row();
      await waitFor(() => expect(row).toHaveTextContent(text));
      expect(row).toHaveTextContent(`Saved Oct 17, 2026${action}${text}`);
    });

    it('says one is not written yet', async () => {
      savedDecision();
      db.explanations = new Map();
      renderWithProviders(<WhyIndexScreen />);
      const row = await k401Row();
      await waitFor(() => expect(row).toHaveTextContent('Explanation not written yet'));
    });

    it("reads the current version's explanation, not a replaced one's", async () => {
      replacedDecision();
      renderWithProviders(<WhyIndexScreen />);
      const row = await k401Row();
      await waitFor(() => expect(row).toHaveTextContent('Explanation not written yet'));
      expect(within(row).getByRole('link', { name: '401(k) match' })).toHaveAttribute(
        'href',
        `/why/${DECISION_V2_ID}`,
      );
    });

    it('reads nothing for an emergency fund, which is never explained', async () => {
      savedEmergencyFund();
      renderWithProviders(<WhyIndexScreen />);
      const list = await screen.findByRole('list', { name: 'Saved decisions' });
      const fund = within(list).getByRole('listitem');
      expect(fund).toHaveTextContent('No written explanation');
      expect(fund).not.toHaveTextContent(/Explanation (up to date|out of date|not written)/);
    });
  });

  it("dates each save by the person's day, not the browser's (spec 019 rule 6, issue 328)", async () => {
    // 05:30 UTC on October 17 is 22:30 PDT on October 16; the browser is in UTC here.
    vi.stubEnv('TZ', 'UTC');
    savedDecision();
    db.profile.time_zone = 'America/Los_Angeles';
    db.decisions[0]!.created_at = '2026-10-17T05:30:00Z';
    renderWithProviders(<WhyIndexScreen />);
    const list = await screen.findByRole('list', { name: 'Saved decisions' });
    const [item] = within(list).getAllByRole('listitem');
    await waitFor(() => expect(item).toHaveTextContent('Saved Oct 16, 2026'));
    expect(item).not.toHaveTextContent('Oct 17');
  });

  describe('an out-of-date explanation offers its update (spec 008 rule 19b, issue 266)', () => {
    const k401Row = async () => {
      const list = await screen.findByRole('list', { name: 'Saved decisions' });
      return within(list)
        .getAllByRole('listitem')
        .find((item) => item.textContent?.includes('401(k) match'))!;
    };
    const update = (row: HTMLElement) =>
      within(row).getByRole('button', { name: 'Update the 401(k) match explanation' });

    it('writes it again, without force, and the badge reads the new state', async () => {
      savedDecision();
      db.explanations = new Map([[DECISION_V1_ID, [sampleExplanation({ stale: true })]]]);
      const bodies = explainBodies();
      const { user } = renderWithProviders(<WhyIndexScreen />, {
        advanceTimers: vi.advanceTimersByTime,
      });
      const row = await k401Row();
      await waitFor(() => expect(row).toHaveTextContent('Explanation out of date'));
      await user.click(update(row));
      await waitFor(() => expect(row).toHaveTextContent('Explanation up to date'));
      expect(bodies).toEqual([{ decision_id: DECISION_V1_ID, force: false }]);
      expect(
        within(row).queryByRole('button', { name: 'Update the 401(k) match explanation' }),
      ).toBeNull();
    });

    it('is busy while the run lasts', async () => {
      savedDecision();
      db.explanations = new Map([[DECISION_V1_ID, [sampleExplanation({ stale: true })]]]);
      let release: (() => void) | undefined;
      server.use(
        http.post(apiUrl('/explain'), async () => {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          return HttpResponse.json(
            sampleExplanation({ id: 'e0000000-0000-4000-8000-00000000feed' }),
          );
        }),
      );
      const { user } = renderWithProviders(<WhyIndexScreen />, {
        advanceTimers: vi.advanceTimersByTime,
      });
      const row = await k401Row();
      await waitFor(() => expect(row).toHaveTextContent('Explanation out of date'));
      await user.click(update(row));
      await waitFor(() => expect(update(row)).toHaveAttribute('aria-busy', 'true'));
      await waitFor(() => expect(release).toBeTypeOf('function'));
      release?.();
      await waitFor(() => expect(row).toHaveTextContent('Explanation up to date'));
    });

    it("shows the API's sentence when the run fails", async () => {
      savedDecision();
      db.explanations = new Map([[DECISION_V1_ID, [sampleExplanation({ stale: true })]]]);
      db.llmConfigured = false;
      const { user } = renderWithProviders(<WhyIndexScreen />, {
        advanceTimers: vi.advanceTimersByTime,
      });
      const row = await k401Row();
      await waitFor(() => expect(row).toHaveTextContent('Explanation out of date'));
      await user.click(update(row));
      const alert = await within(row).findByRole('alert');
      expect(alert).toHaveTextContent('Explanations are not available right now.');
      expect(row).toHaveTextContent('Explanation out of date');
    });

    it.each([
      ['up to date', () => sampleExplanation()],
      ['could not be written', () => sampleFallbackExplanation()],
    ])('offers no update for one that is %s', async (_, explanation) => {
      savedDecision();
      db.explanations = new Map([[DECISION_V1_ID, [explanation()]]]);
      renderWithProviders(<WhyIndexScreen />);
      const row = await k401Row();
      await waitFor(() => expect(row).toHaveTextContent(/Explanation (up to date|could not)/));
      expect(within(row).queryByRole('button')).toBeNull();
    });
  });

  it('sends someone with nothing saved to the decisions', async () => {
    renderWithProviders(<WhyIndexScreen />);
    expect(await screen.findByText('No decisions saved yet.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to decisions' })).toHaveAttribute(
      'href',
      '/setup/decisions/emergency-fund',
    );
  });
});
