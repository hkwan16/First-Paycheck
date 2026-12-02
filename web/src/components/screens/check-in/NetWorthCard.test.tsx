import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it } from 'vitest';
import { emptyNetWorth, sampleHoldings } from '@/test/fixtures/checkins';
import { checkinDb } from '@/test/msw/checkin-handlers';
import { apiUrl } from '@/test/msw/handlers';
import { server } from '@/test/msw/server';
import { queryKeys } from '@/lib/api/keys';
import { act, renderWithProviders as render, screen, waitFor, within } from '@/test/render';
import { NetWorthCard } from './NetWorthCard';

afterEach(() => server.events.removeAllListeners());

async function open() {
  const view = render(<NetWorthCard />);
  const card = screen.getByRole('region', { name: 'Net worth' });
  const asOf = await within(card).findByText('As of Nov 15, 2026');
  // The headline, above the date it was read on.
  expect(asOf.previousElementSibling).toHaveTextContent('$5,477.54');
  return { ...view, card };
}

describe('NetWorthCard', () => {
  it('shows net worth, assets and liabilities and the change over the series, as the API sends them', async () => {
    const asked: string[] = [];
    server.events.on('request:start', ({ request }) => {
      const url = new URL(request.url);
      if (url.pathname === '/net-worth') asked.push(url.search);
    });
    const { card } = await open();
    expect(within(card).getByText('+$977.54 since Sep 2026')).toBeInTheDocument();
    const term = (name: string) => within(card).getByText(name, { selector: 'dt' });
    expect(term('What you have').nextElementSibling).toHaveTextContent('$6,077.54');
    expect(term('What you owe').nextElementSibling).toHaveTextContent('$600.00');
    // Net worth is explained where it first appears (issue 209).
    expect(
      within(card).getByText('What you have in your accounts minus what you owe.'),
    ).toBeInTheDocument();
    expect(asked).toEqual(['?months=12']);
  });

  it('lists each account with its role (or kind) and balance, a liability as owed', async () => {
    const { card } = await open();
    const accounts = within(card).getByRole('list', { name: 'Accounts' });
    const items = within(accounts).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'Acme 401(k)Retirement$217.10',
      'Chase Savings··7730Emergency fund$2,740.00',
      'Chase Total Checking··4821Spending$3,120.44',
      'Freedom Unlimited··1234Credit card · owed$600.00',
    ]);
  });

  it('calls a loan a loan, owed, not a credit card', async () => {
    const sample = checkinDb.netWorth;
    const card = sample.accounts.find((a) => a.kind === 'credit')!;
    checkinDb.netWorth = {
      ...sample,
      accounts: [
        ...sample.accounts,
        { ...card, account_id: 'loan-9003', name: 'Plaid Auto Loan', mask: '9003', kind: 'loan' },
      ],
    };
    const { card: region } = await open();
    const accounts = within(region).getByRole('list', { name: 'Accounts' });
    const items = within(accounts).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toContain(
      'Plaid Auto Loan··9003Loan · owed$600.00',
    );
  });

  it('draws the monthly series with a legend, and lists every month in a table', async () => {
    const { card, user } = await open();
    const chart = within(card).getByRole('figure', { name: 'Net worth by month' });
    const legend = within(chart).getByRole('list', { name: 'Legend' });
    expect(
      within(legend)
        .getAllByRole('listitem')
        .map((i) => i.textContent),
    ).toEqual(['Net worth', 'What you have', 'What you owe']);
    expect(chart.querySelectorAll('.recharts-line')).toHaveLength(3);

    await user.click(within(card).getByText('Monthly figures'));
    const table = within(card).getByRole('table', { name: 'Net worth by month' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.textContent)).toEqual([
      'Sep 2026$4,500.00$0.00$4,500.00',
      'Oct 2026$5,100.00$450.00$4,650.00',
      'Nov 2026$6,077.54$600.00$5,477.54',
    ]);
  });

  it('shows the investment holdings', async () => {
    const { card } = await open();
    expect(await within(card).findByRole('table', { name: 'Investments' })).toHaveTextContent(
      'Vanguard Target Retirement 2070 Fund',
    );
  });

  it('says there are no holdings when no investment account reports any', async () => {
    checkinDb.holdings = {
      ...sampleHoldings(),
      accounts: [],
      value_cents: 0,
      cost_basis_cents: 0,
      gain_cents: 0,
    };
    const { card } = await open();
    expect(await within(card).findByText(/No investments yet/)).toBeInTheDocument();
    expect(within(card).queryByRole('table', { name: 'Investments' })).toBeNull();
  });

  it('explains an empty net worth instead of drawing zeros', async () => {
    checkinDb.netWorth = emptyNetWorth();
    render(<NetWorthCard />);
    const card = screen.getByRole('region', { name: 'Net worth' });
    expect(await within(card).findByText(/No balances yet/)).toBeInTheDocument();
    expect(within(card).queryByRole('figure')).toBeNull();
    expect(within(card).getByRole('link', { name: 'Link an account' })).toHaveAttribute(
      'href',
      '/setup/link',
    );
  });

  it('leaves out the change when there is only one month', async () => {
    checkinDb.netWorth = { ...checkinDb.netWorth, change_cents: null };
    const { card } = await open();
    expect(within(card).queryByText(/ since /)).toBeNull();
  });

  it('keeps the figures when net worth cannot be read again, says so, and Try again reads it again (issue 325)', async () => {
    let refused = false;
    server.use(
      http.get(apiUrl('/net-worth'), () =>
        refused
          ? HttpResponse.json(
              { error: { code: 'internal_error', message: 'Something went wrong.' } },
              { status: 500 },
            )
          : undefined,
      ),
    );
    const { card, user, queryClient } = await open();

    // A sync or a time zone change reads net worth again while the card is on screen.
    refused = true;
    await act(() => queryClient.invalidateQueries({ queryKey: queryKeys.netWorth() }));
    const notice = await within(card).findByRole('status', { name: 'Could not refresh.' });
    expect(notice).toHaveTextContent(
      'Could not refresh. Showing what loaded before. Something went wrong.',
    );
    expect(within(card).queryByRole('alert')).toBeNull();
    expect(within(card).getByText('As of Nov 15, 2026')).toBeInTheDocument();
    expect(within(card).getByRole('list', { name: 'Accounts' })).toBeInTheDocument();

    refused = false;
    await user.click(within(notice).getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(within(card).queryByRole('status', { name: 'Could not refresh.' })).toBeNull(),
    );
    expect(within(card).getByText('As of Nov 15, 2026')).toBeInTheDocument();
  });

  it('keeps the holdings when they cannot be read again, and says so under Investments (issue 325)', async () => {
    let refused = false;
    server.use(
      http.get(apiUrl('/holdings'), () =>
        refused
          ? HttpResponse.json(
              { error: { code: 'internal_error', message: 'Something went wrong.' } },
              { status: 500 },
            )
          : undefined,
      ),
    );
    const { card, user, queryClient } = await open();
    await within(card).findByRole('table', { name: 'Investments' });
    const investments = within(card).getByRole('region', { name: 'Investments' });

    refused = true;
    await act(() => queryClient.invalidateQueries({ queryKey: queryKeys.holdings() }));
    const notice = await within(investments).findByRole('status', { name: 'Could not refresh.' });
    expect(notice).toHaveTextContent('Something went wrong.');
    expect(within(card).queryByRole('alert')).toBeNull();
    expect(within(investments).getByRole('table', { name: 'Investments' })).toHaveTextContent(
      'Vanguard Target Retirement 2070 Fund',
    );

    refused = false;
    await user.click(within(notice).getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(within(investments).queryByRole('status', { name: 'Could not refresh.' })).toBeNull(),
    );
    expect(within(investments).getByRole('table', { name: 'Investments' })).toBeInTheDocument();
  });

  it('says when net worth could not load, and Try again reads it again (issue 281)', async () => {
    let reads = 0;
    server.events.on('request:start', ({ request }) => {
      if (new URL(request.url).pathname === '/net-worth') reads += 1;
    });
    server.use(
      http.get(
        apiUrl('/net-worth'),
        () =>
          HttpResponse.json(
            { error: { code: 'internal_error', message: 'Something went wrong.' } },
            { status: 500 },
          ),
        { once: true },
      ),
    );
    const { user } = render(<NetWorthCard />);
    const card = screen.getByRole('region', { name: 'Net worth' });
    const alert = await within(card).findByRole('alert');
    expect(alert).toHaveTextContent('Something went wrong.');
    expect(alert).not.toHaveTextContent(/[Rr]eload/);
    expect(within(card).queryByText('As of Nov 15, 2026')).toBeNull();

    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await within(card).findByText('As of Nov 15, 2026')).toBeInTheDocument();
    expect(within(card).getByRole('list', { name: 'Accounts' })).toBeInTheDocument();
    expect(within(card).queryByRole('alert')).toBeNull();
    expect(reads).toBe(2);
  });

  it('says when the holdings could not load, and Try again reads them again (issue 281)', async () => {
    let reads = 0;
    server.events.on('request:start', ({ request }) => {
      if (new URL(request.url).pathname === '/holdings') reads += 1;
    });
    server.use(
      http.get(
        apiUrl('/holdings'),
        () =>
          HttpResponse.json(
            { error: { code: 'internal_error', message: 'Something went wrong.' } },
            { status: 500 },
          ),
        { once: true },
      ),
    );
    const { card, user } = await open();
    const investments = within(card).getByRole('region', { name: 'Investments' });
    const alert = await within(investments).findByRole('alert');
    expect(alert).toHaveTextContent('Something went wrong.');
    expect(alert).not.toHaveTextContent(/[Rr]eload/);
    // The rest of the card is unaffected.
    expect(within(card).getByRole('list', { name: 'Accounts' })).toBeInTheDocument();

    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(
      await within(investments).findByRole('table', { name: 'Investments' }),
    ).toHaveTextContent('Vanguard Target Retirement 2070 Fund');
    expect(within(card).queryByRole('alert')).toBeNull();
    expect(reads).toBe(2);
  });
});
