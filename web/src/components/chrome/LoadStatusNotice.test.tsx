import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { delay, http, HttpResponse } from 'msw';
import { useProfile } from '@/lib/api/hooks';
import { SLOW_LOAD_MS } from '@/lib/api/load-status';
import { apiUrl } from '@/test/msw/handlers';
import { server } from '@/test/msw/server';
import { renderWithProviders, screen, waitFor, within } from '@/test/render';
import { LoadStatusNotice } from './LoadStatusNotice';

const TODAY = '2026-10-17';
const WAKING = 'The app is waking up.';
const FAILED = 'Something on this page did not load.';

/** A screen that reads one thing from the API and shows a skeleton until it comes. */
function Screen() {
  const profile = useProfile();
  if (profile.isPending) return <p aria-busy="true">Loading</p>;
  if (profile.isError) return <p>Could not load the profile.</p>;
  return <p>Today is {profile.data.today}</p>;
}

function renderScreen() {
  return renderWithProviders(
    <>
      <LoadStatusNotice />
      <Screen />
    </>,
    { advanceTimers: vi.advanceTimersByTime },
  );
}

const notice = (name: string) => screen.queryByRole('status', { name });

describe('LoadStatusNotice (issue 258)', () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  it('says the app is waking up once a load has waited the threshold, until it answers', async () => {
    server.use(
      http.get(apiUrl('/profile'), async () => {
        await delay(SLOW_LOAD_MS * 3);
        return HttpResponse.json({ today: TODAY });
      }),
    );
    renderScreen();
    expect(screen.getByText('Loading')).toBeInTheDocument();
    expect(notice(WAKING)).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(SLOW_LOAD_MS));
    const waking = notice(WAKING);
    expect(waking).toHaveTextContent('The app is waking up. This can take up to a minute.');
    expect(waking).not.toHaveAttribute('aria-live', 'assertive');
    expect(within(waking!).queryByRole('button')).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(SLOW_LOAD_MS * 2));
    expect(await screen.findByText(`Today is ${TODAY}`)).toBeInTheDocument();
    await waitFor(() => expect(notice(WAKING)).toBeNull());
  });

  it('shows nothing for a load that answers quickly', async () => {
    renderScreen();
    expect(await screen.findByText(`Today is ${TODAY}`)).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(SLOW_LOAD_MS * 2));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('offers Try again when the API never answered, and the retry reads again', async () => {
    let answers = 0;
    server.use(
      http.get(apiUrl('/profile'), () => {
        answers += 1;
        return answers === 1 ? HttpResponse.error() : HttpResponse.json({ today: TODAY });
      }),
    );
    const { user } = renderScreen();
    expect(await screen.findByText('Could not load the profile.')).toBeInTheDocument();
    const failed = await waitFor(() => {
      const found = notice(FAILED);
      expect(found).not.toBeNull();
      return found!;
    });
    expect(failed).toHaveTextContent('The app did not answer. It may still be waking up.');

    await user.click(within(failed).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(`Today is ${TODAY}`)).toBeInTheDocument();
    expect(answers).toBe(2);
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });

  it("says nothing about a refusal the API answered: that is the screen's to show", async () => {
    server.use(
      http.get(apiUrl('/profile'), () =>
        HttpResponse.json({ error: { code: 'not_found', message: 'Not found' } }, { status: 404 }),
      ),
    );
    renderScreen();
    expect(await screen.findByText('Could not load the profile.')).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(SLOW_LOAD_MS * 2));
    expect(screen.queryByRole('status')).toBeNull();
  });
});
