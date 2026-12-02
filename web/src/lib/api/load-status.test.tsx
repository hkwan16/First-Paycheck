import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { delay, http, HttpResponse } from 'msw';
import { renderHookWithClient, waitFor } from '@/test/render';
import { apiUrl } from '@/test/msw/handlers';
import { server } from '@/test/msw/server';
import { useProfile } from './hooks';
import { SLOW_LOAD_MS, retryUnansweredLoads, useLoadStatus, useSlowLoad } from './load-status';

const notFound = { error: { code: 'not_found', message: 'Not found' } };

/** A screen's first read beside the chrome's view of it. */
function useScreen() {
  const profile = useProfile();
  return { profile, status: useLoadStatus(), slow: useSlowLoad() };
}

describe('load status (issue 258)', () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  it('counts a first load while it waits, and nothing once it has answered', async () => {
    server.use(
      http.get(apiUrl('/profile'), async () => {
        await delay(SLOW_LOAD_MS * 3);
        return HttpResponse.json({ today: '2026-10-17' });
      }),
    );
    const { result } = renderHookWithClient(useScreen);
    await waitFor(() => expect(result.current.status.pending).toBe(true));
    expect(result.current.status.failed).toBe(false);
    expect(result.current.slow).toBe(false);

    await act(() => vi.advanceTimersByTimeAsync(SLOW_LOAD_MS));
    expect(result.current.slow).toBe(true);

    await act(() => vi.advanceTimersByTimeAsync(SLOW_LOAD_MS * 2));
    await waitFor(() => expect(result.current.profile.isSuccess).toBe(true));
    expect(result.current.status).toEqual({ pending: false, failed: false });
    expect(result.current.slow).toBe(false);
  });

  it('is not slow for a load that answers within the threshold', async () => {
    const { result } = renderHookWithClient(useScreen);
    await waitFor(() => expect(result.current.profile.isSuccess).toBe(true));
    await act(() => vi.advanceTimersByTimeAsync(SLOW_LOAD_MS * 2));
    expect(result.current.slow).toBe(false);
    expect(result.current.status).toEqual({ pending: false, failed: false });
  });

  it('reports a first load the API never answered, and retries exactly those', async () => {
    let answers = 0;
    server.use(
      http.get(apiUrl('/profile'), () => {
        answers += 1;
        return answers === 1 ? HttpResponse.error() : HttpResponse.json({ today: '2026-10-17' });
      }),
    );
    const { result, queryClient } = renderHookWithClient(useScreen);
    await waitFor(() => expect(result.current.profile.isError).toBe(true));
    expect(result.current.status).toEqual({ pending: false, failed: true });

    await act(() => retryUnansweredLoads(queryClient));
    await waitFor(() => expect(result.current.profile.isSuccess).toBe(true));
    expect(answers).toBe(2);
    expect(result.current.status).toEqual({ pending: false, failed: false });
  });

  it('leaves a refusal the API answered to the screen that asked', async () => {
    server.use(http.get(apiUrl('/profile'), () => HttpResponse.json(notFound, { status: 404 })));
    const { result, queryClient } = renderHookWithClient(useScreen);
    await waitFor(() => expect(result.current.profile.isError).toBe(true));
    expect(result.current.status).toEqual({ pending: false, failed: false });

    // Nothing to retry: the 404 stands.
    const refetch = vi.spyOn(queryClient, 'refetchQueries');
    await act(() => retryUnansweredLoads(queryClient));
    expect(refetch).toHaveBeenCalledOnce();
    expect(result.current.profile.isError).toBe(true);
  });
});
