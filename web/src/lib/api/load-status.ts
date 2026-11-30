import {
  useIsFetching,
  useQueryClient,
  type Query,
  type QueryClient,
  type QueryFilters,
} from '@tanstack/react-query';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { isUnanswered } from './errors';

/*
 * What the screen's first loads are doing, for the chrome (issue 258). The
 * API sleeps when idle and its first answer can take up to a minute; until
 * then every screen shows skeletons and a disabled Continue, which reads as
 * a hang. `LoadStatusNotice` reads these to say the app is waking up once a
 * load has waited `SLOW_LOAD_MS`, and to offer Try again when one failed
 * because the API never answered.
 */

/** How long a first load may wait before the chrome says the app is waking up. */
export const SLOW_LOAD_MS = 4_000;

/**
 * A read on screen that has nothing to show yet: it is still waiting for its
 * first answer (a refetch of a read with data is a background refresh, and a
 * retry of a failed first load is pending again).
 */
const firstLoad = (query: Query) => query.state.status === 'pending';

/** A read on screen whose first load failed because the API never answered. */
const unansweredFirstLoad = (query: Query) =>
  query.state.status === 'error' &&
  query.state.data === undefined &&
  isUnanswered(query.state.error);

const PENDING: QueryFilters = { type: 'active', predicate: firstLoad };
const UNANSWERED: QueryFilters = { type: 'active', predicate: unansweredFirstLoad };

export interface LoadStatus {
  /** A read on screen is still waiting for its first answer. */
  pending: boolean;
  /** A read on screen failed without the API's answer, so Try again is worth offering. */
  failed: boolean;
}

/** The screen's first loads: whether any is still waiting, and whether any went unanswered. */
export function useLoadStatus(): LoadStatus {
  const queryClient = useQueryClient();
  const queryCache = queryClient.getQueryCache();
  const subscribe = useCallback(
    (onChange: () => void) => queryCache.subscribe(onChange),
    [queryCache],
  );
  const pending = useIsFetching(PENDING) > 0;
  const failed = useSyncExternalStore(
    subscribe,
    () => queryCache.findAll(UNANSWERED).length > 0,
    () => false,
  );
  return { pending, failed };
}

/**
 * True once a first load has been waiting `SLOW_LOAD_MS` without a break,
 * and false again as soon as nothing waits. Measured on the clock from the
 * moment a load starts waiting, so a quick load never trips it.
 */
export function useSlowLoad(): boolean {
  const { pending } = useLoadStatus();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setSlow(true), SLOW_LOAD_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [pending]);
  return pending && slow;
}

/** Read again every first load on screen that the API never answered. */
export function retryUnansweredLoads(queryClient: QueryClient): Promise<void> {
  return queryClient.refetchQueries(UNANSWERED);
}
