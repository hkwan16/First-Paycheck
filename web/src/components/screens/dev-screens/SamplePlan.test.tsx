import { act, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SLOW_LOAD_MS } from '@/lib/api/load-status';
import { SAMPLE_NOW } from '@/test/fixtures/sample';
import { server } from '@/test/msw/server';
import { SampleScreen } from './SampleScreen';

/* The plan sample screens (/dev/screens/plan and its states). */

function countRequests() {
  const seen: string[] = [];
  server.events.on('request:start', ({ request }) => {
    seen.push(`${request.method} ${new URL(request.url).pathname}`);
  });
  return seen;
}

afterEach(() => server.events.removeAllListeners());

describe('SampleScreen plan screens', () => {
  it('renders the whole sample plan, with no requests', () => {
    const requests = countRequests();
    render(<SampleScreen screen="plan" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Your plan, on one page' })).toBeVisible();
    expect(screen.getByText('4 of 4 decisions saved')).toBeInTheDocument();
    const decisions = screen.getByRole('list', { name: 'Saved decisions' });
    expect(within(decisions).getAllByRole('heading', { level: 2 })).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'Plan and calendar' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(requests).toEqual([]);
  });

  it('renders the plan of someone who has saved nothing, with no requests', () => {
    const requests = countRequests();
    render(<SampleScreen screen="plan-empty" />);
    expect(screen.getByText('No decisions saved yet.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to decisions' })).toBeInTheDocument();
    expect(requests).toEqual([]);
  });

  it('renders the plan with what loaded before under a refresh-failed notice (issue 325), with no requests', () => {
    const requests = countRequests();
    render(<SampleScreen screen="plan-refresh-failed" />);
    expect(screen.getByText('4 of 4 decisions saved')).toBeInTheDocument();
    const notice = screen.getByRole('status', { name: 'Could not refresh.' });
    expect(notice).toHaveTextContent(
      'Showing what loaded before. Something went wrong on our side. Try again in a moment.',
    );
    expect(within(notice).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(requests).toEqual([]);
  });
});

describe('SampleScreen plan screens during a cold start (issue 312)', () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(SAMPLE_NOW) }));
  afterEach(() => vi.useRealTimers());

  it('says the app is waking up once the first read has waited SLOW_LOAD_MS, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="plan-waking" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Your plan, on one page' })).toBeVisible();
    expect(screen.getByRole('region', { name: 'Loading your plan' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(screen.queryByRole('status')).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(SLOW_LOAD_MS));
    const notice = screen.getByRole('status', { name: 'The app is waking up.' });
    expect(notice).toHaveTextContent('This can take up to a minute.');
    expect(screen.getByRole('region', { name: 'Loading your plan' })).toBeInTheDocument();
    expect(requests).toEqual([]);
  });

  it('offers Try again for a first read the API never answered, with no requests', async () => {
    const requests = countRequests();
    render(<SampleScreen screen="plan-unanswered" />);
    const notice = screen.getByRole('status', { name: 'Something on this page did not load.' });
    expect(notice).toHaveTextContent('The app did not answer. It may still be waking up.');
    expect(within(notice).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'We could not load your plan. Reload the page to try again.',
    );
    await act(() => vi.advanceTimersByTimeAsync(SLOW_LOAD_MS));
    expect(screen.queryByRole('status', { name: 'The app is waking up.' })).toBeNull();
    expect(requests).toEqual([]);
  });
});
