import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { sampleDecision } from '@/test/fixtures/decisions';
import { NOVEMBER_ID } from '@/test/fixtures/checkins';
import { sampleEmergencyDecision, sampleHealthDecision } from '@/test/fixtures/planning';
import { sampleW4Decision } from '@/test/fixtures/w4';
import { checkinDb } from '@/test/msw/checkin-handlers';
import { db, decisionsReady, emptyDb } from '@/test/msw/db';
import { apiUrl } from '@/test/msw/handlers';
import { server } from '@/test/msw/server';
import { renderWithProviders as render, screen, waitFor } from '@/test/render';
import { HomeScreen } from './HomeScreen';

const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

/** The sample user with every decision saved: setup is behind them. */
function everyDecisionSaved() {
  decisionsReady();
  db.decisions = [
    sampleEmergencyDecision(),
    sampleDecision(),
    sampleHealthDecision(),
    sampleW4Decision(),
  ];
}

describe('HomeScreen (issue 261)', () => {
  it('shows a neutral loading state and decides nothing until the reads answer', () => {
    render(<HomeScreen />);
    const main = screen.getByRole('main');
    expect(main.querySelector('[aria-busy="true"]')).toBeInTheDocument();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('names the page with a heading while it loads, so the page is never without one', () => {
    // Issue 286: the smoke spec's axe run (best-practice) wants an h1 on every page.
    render(<HomeScreen />);
    const heading = screen.getByRole('heading', { level: 1, name: 'Opening First Paycheck' });
    expect(screen.getByRole('region', { name: 'Opening First Paycheck' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(heading).toHaveClass('sr-only');
  });

  it('sends a returning person with saved decisions to their plan', async () => {
    everyDecisionSaved();
    checkinDb.checkIns = [];
    render(<HomeScreen />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith('/plan'));
  });

  it('sends a person with saved decisions and an open check-in with findings to that check-in', async () => {
    everyDecisionSaved();
    render(<HomeScreen />);
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledExactlyOnceWith(`/check-in/${NOVEMBER_ID}`),
    );
  });

  it('sends a new person to the first setup step', async () => {
    emptyDb();
    render(<HomeScreen />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith('/setup/link'));
  });

  it('sends a person mid-setup to their next unfinished step', async () => {
    // Accounts and a document, but no confirmed pay stub: Confirm is next.
    render(<HomeScreen />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith('/setup/confirm'));
  });

  it('falls back to the first setup step when a read fails, never a guess from partial data', async () => {
    everyDecisionSaved();
    server.use(
      http.get(apiUrl('/decisions'), () =>
        HttpResponse.json(
          { error: { code: 'internal_error', message: 'Something went wrong.' } },
          { status: 500 },
        ),
      ),
    );
    render(<HomeScreen />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith('/setup/link'));
  });
});
