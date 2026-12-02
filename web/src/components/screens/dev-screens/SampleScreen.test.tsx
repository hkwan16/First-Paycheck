import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JOB_POLL_MS, useAccounts, useCalc } from '@/lib/api/hooks';
import { DECISION_V2_ID, sampleK401, sampleK401Inputs } from '@/test/fixtures/decisions';
import { SAMPLE_NOW, sampleAccounts } from '@/test/fixtures/sample';
import { server } from '@/test/msw/server';
import { SampleScreen, seededClient } from './SampleScreen';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('react-plaid-link', () => ({
  usePlaidLink: () => ({ open: vi.fn(), ready: false, error: null, exit: vi.fn() }),
}));

function countRequests() {
  const seen: string[] = [];
  server.events.on('request:start', ({ request }) => {
    seen.push(`${request.method} ${new URL(request.url).pathname}`);
  });
  return seen;
}

describe('SampleScreen', () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(SAMPLE_NOW) }));
  afterEach(() => {
    vi.useRealTimers();
    server.events.removeAllListeners();
  });

  it('renders the Link screen in the app frame from the sample data, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="link" />);
    expect(screen.getByText('Acme Corp · Semi-monthly')).toBeInTheDocument();
    expect(screen.getByText('J. Rivera')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Accounts and documents' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    const checking = await screen.findByRole('group', { name: 'Chase Total Checking' });
    expect(checking).toHaveTextContent('16 transactions since Oct 2026');
    expect(requests).toEqual([]);
  });

  it('renders the Spending screen from the sample data with the Sankey on, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="spending" />);
    const table = await screen.findByRole('table', { name: 'Transactions' });
    // The header and the newest 10 rows; the card opens on those (spec 003 rule 17a).
    expect(within(table).getAllByRole('row')).toHaveLength(11);
    expect(screen.getByRole('link', { name: 'Spending map' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('region', { name: 'October 1 to 17 · 2 pay stubs' })).toHaveTextContent(
      '$3,992.08',
    );
    const flow = screen.getByRole('region', { name: 'Where each dollar of October pay went' });
    expect(within(flow).getByRole('button', { name: 'Take-home $3,992.08' })).toBeInTheDocument();
    const recurring = screen.getByRole('region', { name: 'Recurring charges' });
    expect(within(recurring).getAllByRole('listitem')).toHaveLength(5);
    // The months GET /spending/months lists (spec 010 rule 5d), not just the one shown.
    const picker = screen.getByRole('combobox', { name: 'Period' });
    await waitFor(() => expect(within(picker).getAllByRole('option')).toHaveLength(6));
    expect(requests).toEqual([]);
  });

  it('renders the Confirm screen on the sample stub, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="confirm" />);
    const fields = await screen.findByRole('region', { name: 'What we read' });
    expect(within(fields).getAllByRole('group')).toHaveLength(14);
    expect(screen.getByText('2 numbers hidden')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Confirm pay stub' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(requests).toEqual([]);
  });

  it('renders the benefits summary review, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="confirm-benefits" />);
    const fields = await screen.findByRole('region', { name: 'Plans and 401(k) match' });
    expect(fields).toHaveTextContent('0 of 29 confirmed');
    expect(within(fields).getByRole('heading', { name: 'Plan 2: Gold PPO' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Benefits summary text' })).toBeInTheDocument();
    expect(requests).toEqual([]);
  });

  it('renders the manual entry variant with every field open, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="confirm-manual" />);
    const fields = await screen.findByRole('region', { name: 'Pay stub details' });
    expect(within(fields).getAllByRole('textbox')).toHaveLength(10);
    expect(requests).toEqual([]);
  });
});

describe('SampleScreen states from the hardening work (issue 286)', () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(SAMPLE_NOW) }));
  afterEach(() => {
    vi.useRealTimers();
    server.events.removeAllListeners();
  });

  it('renders the home screen loading, under the header alone, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="home" />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Opening First Paycheck' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Opening First Paycheck' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(screen.queryByRole('navigation', { name: 'Setup steps' })).toBeNull();
    expect(screen.getByRole('button', { name: 'J. Rivera' })).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(requests).toEqual([]);
  });

  it('renders Link with a failed upload to remove and two earlier copies folded, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="link-documents" />);
    const docs = await screen.findByRole('region', { name: 'Documents' });
    expect(
      within(docs).getByRole('button', { name: 'Remove failed pay stub' }),
    ).toBeInTheDocument();
    expect(
      within(docs).getByText(
        'This file could not be opened. Upload it again as a PDF, PNG or JPEG.',
      ),
    ).toBeInTheDocument();
    expect(within(docs).getByRole('button', { name: 'Show 2 earlier copies' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(within(docs).queryByText('Replaced by a newer copy')).toBeNull();
    expect(requests).toEqual([]);
  });

  it('renders the Confirm step with every document confirmed, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="confirm-index" />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Your pay stub is confirmed' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'The pay stub your plan uses' })).toHaveTextContent(
      'Acme Corp',
    );
    expect(screen.getByRole('link', { name: /Continue to spending/ })).toHaveAttribute(
      'href',
      '/setup/spending',
    );
    expect(requests).toEqual([]);
  });

  it('renders the Confirm step before any document, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="confirm-index-empty" />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'No pay stub to check yet' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Add a pay stub/ })).toHaveAttribute(
      'href',
      '/setup/link',
    );
    expect(requests).toEqual([]);
  });

  it('renders Spending after a Load more failed, rows kept, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="spending-load-more-failed" />);
    const table = await screen.findByRole('table', { name: 'Transactions' });
    expect(within(table).getAllByRole('row')).toHaveLength(11);
    const card = screen.getByRole('region', { name: 'Transactions' });
    const alert = within(card).getByRole('alert');
    expect(alert).toHaveTextContent(
      'Could not load more transactions. Something went wrong on our side. Try again in a moment.',
    );
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Show all transactions' })).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(requests).toEqual([]);
  });

  it("renders the 401(k) step with the calculator's refusal of a 2027 stub, with no requests", async () => {
    const requests = countRequests();
    render(<SampleScreen screen="decisions-401k-refused" />);
    const card = await screen.findByRole('region', { name: '401(k) match' });
    expect(await within(card).findByRole('alert')).toHaveTextContent(
      'This calculator has the federal tax figures for 2026 only; it cannot use a 2027 pay stub until the 2027 figures are added.',
    );
    // The new stub changed the inputs under the saved decision.
    expect(card).toHaveTextContent('Your Jan 15 pay stub shows');
    expect(card).toHaveTextContent('Changes not saved');
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(requests).toEqual([]);
  });

  it('renders the Why screen for a decision that could not be read, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="why-not-loaded" />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Could not load this decision' }),
    ).toBeInTheDocument();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Something went wrong on our side. Try again in a moment.');
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See your saved decisions' })).toHaveAttribute(
      'href',
      '/why',
    );
    expect(requests).toEqual([]);
  });
});

describe('SampleScreen after the AI was unavailable', () => {
  it('renders manual entry that offers Read again, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="confirm-unread" />);
    await screen.findByRole('region', { name: 'Pay stub details' });
    expect(screen.getByText(/^Automatic reading was not available then/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Read again' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Your pay stub' })).toBeInTheDocument();
    expect(requests).toEqual([]);
  });
});

describe('SampleScreen after Confirm', () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(SAMPLE_NOW) }));
  afterEach(() => {
    vi.useRealTimers();
    server.events.removeAllListeners();
  });

  it('renders the 401(k) step on the saved decisions, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="decisions-401k" />);
    const card = await screen.findByRole('region', { name: '401(k) match' });
    expect(within(card).getByRole('group', { name: 'Your numbers' })).toHaveTextContent(
      'At 4% you would capture the full $2,600 match',
    );
    expect(within(card).getByText('Saved Oct 17')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Emergency fund' })).toBeNull();
    expect(screen.getByText(/of 4 saved/)).toHaveTextContent('4 of 4 saved');
    expect(screen.getByRole('link', { name: '401(k) match, done' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: 'Decisions, done' })).not.toHaveAttribute(
      'aria-current',
    );
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(requests).toEqual([]);
  });

  it('renders the emergency fund step with its goal, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="decisions-emergency-fund" />);
    const fund = await screen.findByRole('region', { name: 'Emergency fund' });
    expect(within(fund).getByText('Saved Oct 17')).toBeInTheDocument();
    expect(
      within(fund).getByRole('group', { name: 'Your emergency fund goal' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Emergency fund, done' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(requests).toEqual([]);
  });

  it('renders the health plan step with its comparison, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="decisions-health-plan" />);
    const health = await screen.findByRole('region', { name: 'Health plan' });
    expect(within(health).getByText('Saved Oct 17')).toBeInTheDocument();
    expect(
      within(health).getByRole('table', { name: 'Expected yearly cost by plan' }),
    ).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(requests).toEqual([]);
  });

  it('renders the W-4 step reading the other decisions, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="decisions-w4" />);
    const w4 = await screen.findByRole('region', { name: 'W-4, federal only' });
    expect(within(w4).getByText('Saved Oct 17')).toBeInTheDocument();
    expect(within(w4).getByRole('group', { name: 'From your decisions' })).toHaveTextContent(
      '$62.50, Gold PPO',
    );
    expect(within(w4).getByRole('group', { name: 'Your numbers' })).toHaveTextContent(
      'About even at tax time',
    );
    expect(w4).toHaveTextContent(
      'On your calendar for Oct 31, 2026: Give your employer your updated Form W-4.',
    );
    expect(screen.getByRole('link', { name: 'See your plan' })).toHaveAttribute('href', '/plan');
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(requests).toEqual([]);
  });

  it('renders a step that is off in the alpha as its placeholder, muted in the nav', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="decisions-after-alpha" />);
    const fund = screen.getByRole('region', { name: 'Emergency fund' });
    expect(within(fund).getByText('After alpha')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Emergency fund, After alpha' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: '401(k) match, done' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Spending' })).toHaveAttribute(
      'href',
      '/setup/spending',
    );
    expect(screen.getByRole('link', { name: 'Next: 401(k)' })).toHaveAttribute(
      'href',
      '/setup/decisions/401k',
    );
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(requests).toEqual([]);
  });

  it('renders the verified explanation, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="why" />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Why contribute 4% to your 401(k)' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'About this explanation' })).toHaveTextContent(
      'We checked every number here',
    );
    expect(screen.getByRole('region', { name: 'What happens next' })).toHaveTextContent(
      'Oct 31, 2026',
    );
    expect(requests).toEqual([]);
  });

  it('renders the index of saved decisions, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="why-index" />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Why each decision' }),
    ).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Saved decisions' });
    expect(within(list).getByRole('link', { name: '401(k) match' })).toBeInTheDocument();
    expect(list).toHaveTextContent('Saved Oct 17');
    expect(screen.getByRole('link', { name: 'Why each decision' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    // Spec 008 rule 19c: each explained decision's row says its explanation's state.
    expect(list).toHaveTextContent('Explanation up to date');
    expect(list).toHaveTextContent('Explanation out of date');
    expect(list).toHaveTextContent('Explanation could not be written');
    expect(requests).toEqual([]);
  });

  it('renders a decision a newer version replaced, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="why-replaced" />);
    const note = await screen.findByRole('region', { name: 'About this decision' });
    expect(note).toHaveTextContent('You saved a newer version of this decision on Oct 17, 2026.');
    expect(within(note).getByRole('link', { name: 'See the current decision' })).toHaveAttribute(
      'href',
      `/why/${DECISION_V2_ID}`,
    );
    expect(screen.getByText('Replaced', { exact: true })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Change this decision' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'What happens next' })).toBeNull();
    expect(requests).toEqual([]);
  });

  it('renders the fallback, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="why-fallback" />);
    expect(await screen.findByRole('region', { name: 'About this explanation' })).toHaveTextContent(
      'We could not write an explanation',
    );
    expect(screen.getByRole('region', { name: 'Your saved numbers' })).toBeInTheDocument();
    expect(requests).toEqual([]);
  });

  it("renders an emergency fund's result with no explanation, with no requests", async () => {
    const requests = countRequests();
    render(<SampleScreen screen="why-emergency-fund" />);
    expect(await screen.findByRole('region', { name: 'Your saved numbers' })).toHaveTextContent(
      'Still to save',
    );
    expect(screen.queryByRole('region', { name: 'About this explanation' })).toBeNull();
    expect(requests).toEqual([]);
  });

  it('renders an out-of-date explanation, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="why-stale" />);
    const note = await screen.findByRole('region', { name: 'About this explanation' });
    expect(note).toHaveTextContent('may be out of date');
    expect(within(note).getByRole('button', { name: 'Write it again' })).toBeInTheDocument();
    expect(requests).toEqual([]);
  });

  it.each([
    ['confirm-extracting', /Reading pay stub/],
    ['confirm-failed', /This file could not be opened\./],
    ['confirm-confirmed', /Your plan now uses the amounts you checked\./],
  ] as const)(
    'renders the Confirm screen in its %s state, with no requests',
    async (name, text) => {
      const requests = countRequests();
      render(<SampleScreen screen={name} />);
      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(requests).toEqual([]);
    },
  );

  it('never polls the API for the document still being read', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="confirm-extracting" />);
    expect(await screen.findByText(/Reading pay stub/)).toBeInTheDocument();
    // useDocument re-reads an extracting document every JOB_POLL_MS; the sample has no API.
    await act(() => vi.advanceTimersByTimeAsync(JOB_POLL_MS * 3));
    expect(requests).toEqual([]);
  });

  it('renders the account menu in the header for the account sample, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="account" />);
    const menu = screen.getByRole('button', { name: 'J. Rivera' });
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(await screen.findByRole('group', { name: 'Chase Total Checking' })).toBeInTheDocument();
    expect(requests).toEqual([]);
  });
});

describe('seededClient', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    'link',
    'confirm-benefits',
    'decisions-w4',
    'decisions-after-alpha',
    'why',
    'why-fallback',
    'why-stale',
    'why-emergency-fund',
    'why-index',
    'why-replaced',
  ] as const)('seeds every %s query at the sample time without reading the clock', (name) => {
    // It runs while the page renders: next dev prerenders the route to
    // validate it, and reports a Date.now() there as an unstable value.
    const now = vi.spyOn(Date, 'now');
    const client = seededClient(name);
    expect(now).not.toHaveBeenCalled();
    const queries = client.getQueryCache().getAll();
    expect(queries.length).toBeGreaterThan(5);
    for (const query of queries) {
      expect(query.state.dataUpdatedAt, JSON.stringify(query.queryKey)).toBe(
        Date.parse(SAMPLE_NOW),
      );
    }
  });

  it.each([
    'home',
    'link-documents',
    'confirm-index',
    'confirm-index-empty',
    'spending-load-more-failed',
    'decisions-401k-refused',
    'why-not-loaded',
    'check-in-overdue',
    'plan-waking',
    'plan-unanswered',
    'plan-refresh-failed',
  ] as const)('seeds %s, failed or waiting reads included, without reading the clock', (name) => {
    const now = vi.spyOn(Date, 'now');
    const client = seededClient(name);
    expect(now).not.toHaveBeenCalled();
    for (const query of client.getQueryCache().getAll()) {
      const { state } = query;
      const key = JSON.stringify(query.queryKey);
      // A failed read is stamped at the sample time; one still waiting has no stamp yet.
      if (state.status === 'error') expect(state.errorUpdatedAt, key).toBe(Date.parse(SAMPLE_NOW));
      else if (state.fetchStatus === 'fetching') expect(state.dataUpdatedAt, key).toBe(0);
      else expect(state.dataUpdatedAt, key).toBe(Date.parse(SAMPLE_NOW));
    }
  });

  it("serves the calculator's result without asking the clock whether it is stale", () => {
    // useCalc keeps results fresh with staleTime Infinity, which compares the
    // data's age with Date.now(); on the 'static' sample client it is static too.
    const client = seededClient('decisions-401k');
    const now = vi.spyOn(Date, 'now');
    const { result } = renderHook(() => useCalc('/calc/401k-match', sampleK401Inputs(4)), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    expect(result.current.data).toEqual(sampleK401(4).result);
    expect(result.current.isCurrent).toBe(true);
    expect(now).not.toHaveBeenCalled();
  });

  it('serves reads without asking the clock whether the data is stale', () => {
    // A numeric staleTime, even Infinity, makes every useQuery render compare
    // the data's age with Date.now().
    const client = seededClient();
    const now = vi.spyOn(Date, 'now');
    const { result } = renderHook(() => useAccounts(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    expect(result.current.data).toHaveLength(sampleAccounts.length);
    expect(now).not.toHaveBeenCalled();
  });
});
