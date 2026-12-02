import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { NOVEMBER_ID } from '@/test/fixtures/checkins';
import { server } from '@/test/msw/server';
import { SampleScreen } from './SampleScreen';

/*
 * The check-in sample screens (/dev/screens/check-in*), in their own file so
 * the M8 cases stay apart from the setup screens' in SampleScreen.test.tsx.
 */

function countRequests() {
  const seen: string[] = [];
  server.events.on('request:start', ({ request }) => {
    seen.push(`${request.method} ${new URL(request.url).pathname}`);
  });
  return seen;
}

afterEach(() => server.events.removeAllListeners());

describe('SampleScreen check-in screens', () => {
  it('renders the open November check-in from the sample data, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="check-in" />);
    expect(screen.getByRole('heading', { level: 1, name: 'November check-in' })).toBeVisible();
    const findings = screen.getByRole('region', { name: 'What changed' });
    expect(within(findings).getAllByRole('button', { name: 'Mark as done' })).toHaveLength(7);
    expect(within(findings).getByText('0 of 7 handled')).toBeInTheDocument();
    const nav = screen.getByRole('link', { name: 'Monthly check-in' });
    expect(nav).toHaveAttribute('aria-current', 'page');
    expect(nav).toHaveAttribute('href', `/check-in/${NOVEMBER_ID}`);
    const netWorth = screen.getByRole('region', { name: 'Net worth' });
    expect(within(netWorth).getByText('As of Nov 15, 2026')).toBeInTheDocument();
    expect(within(netWorth).getByRole('table', { name: 'Investments' })).toBeInTheDocument();
    const coming = screen.getByRole('region', { name: 'Coming up' });
    expect(within(coming).getAllByRole('listitem')).toHaveLength(3);
    expect(requests).toEqual([]);
  });

  it('renders the check-in with an overdue date apart from the ones coming up, and a handled date finding (issues 260, 315)', () => {
    const requests = countRequests();
    render(<SampleScreen screen="check-in-overdue" />);
    const overdue = screen.getByRole('region', { name: 'Overdue' });
    const late = within(overdue).getAllByRole('listitem');
    expect(late).toHaveLength(1);
    expect(late[0]).toHaveTextContent(
      'Check that your next pay stub shows your new 401(k) contribution',
    );
    expect(late[0]).toHaveTextContent('Was due Nov 15, 2026');
    const coming = screen.getByRole('region', { name: 'Coming up' });
    expect(within(coming).getAllByRole('listitem')).toHaveLength(2);
    expect(coming).not.toHaveTextContent(/Was due|401\(k\) contribution|Form W-4/);
    const findings = screen.getByRole('region', { name: 'What changed' });
    expect(within(findings).getByText('1 of 9 handled')).toBeInTheDocument();
    expect(findings).toHaveTextContent('It was due Nov 6, 2026. You marked it done.');
    expect(findings).toHaveTextContent(
      'It was due Nov 15, 2026, and is not marked done. Mark it done once you have done it.',
    );
    expect(requests).toEqual([]);
  });

  it('renders the completed November check-in, with no requests', () => {
    const requests = countRequests();
    render(<SampleScreen screen="check-in-complete" />);
    const findings = screen.getByRole('region', { name: 'What changed' });
    expect(within(findings).getByText('7 of 7 handled')).toBeInTheDocument();
    expect(within(findings).getAllByRole('button', { name: 'Undo' })).toHaveLength(7);
    expect(requests).toEqual([]);
  });

  it('renders the list of check-ins, with no requests', () => {
    const requests = countRequests();
    render(<SampleScreen screen="check-in-index" />);
    const list = screen.getByRole('list', { name: 'Check-ins' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Monthly check-in' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(requests).toEqual([]);
  });
});
