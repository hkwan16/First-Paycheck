import { useMutation, useQueryClient } from '@tanstack/react-query';
import { $api, fetchClient } from '../client';
import { invalidateAfterProfile, invalidateAfterTimeZone, queryKeys } from '../keys';
import type { PayStub, ProfileIn } from '../types';
import { unwrap } from './request';

/** `GET /pay-stubs`: confirmed pay stubs, newest pay date first. */
export function usePayStubs() {
  return $api.useQuery('get', '/pay-stubs');
}

/**
 * The stub the plan is built on, from a `GET /pay-stubs` list: the confirmed
 * stub with the greatest pay date, ties to the newest confirm (spec 016 rule
 * 7), which is the order the list comes in (spec 005 rule 24), so it is the
 * first. Undefined before the list answers or without a confirmed stub. The
 * client never orders stubs itself.
 */
export const planPayStub = (stubs: readonly PayStub[] | undefined): PayStub | undefined =>
  stubs?.[0];

/** `GET /profile`: the saved profile, or the defaults when nothing is saved. */
export function useProfile() {
  return $api.useQuery('get', '/profile');
}

/**
 * `PUT /profile`: replaces the whole profile (a field left out resets to its
 * default), so send every field. The saved profile replaces the cached one,
 * and the decisions and the plan are read again: whether a saved decision
 * needs review depends on the profile (spec 007 rule 19b).
 */
export function useUpdateProfile(onSaved?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (profile: ProfileIn) => unwrap(fetchClient.PUT('/profile', { body: profile })),
    onSuccess: async (saved) => {
      // The profile update can unmount its editor. Notify it before replacing
      // the cached profile, while its focus handoff is still mounted.
      onSaved?.();
      queryClient.setQueryData(queryKeys.profile(), saved);
      await invalidateAfterProfile(queryClient);
    },
  });
}

/**
 * The person's today (`YYYY-MM-DD`) as `GET /profile` worked it out from
 * their saved time zone (spec 019 rule 6), or null until it answers. Never
 * the browser's clock: the API dates everything by this day.
 */
export function useToday(): string | null {
  return useProfile().data?.today ?? null;
}

/**
 * `PUT /profile/time-zone`: saves the browser's IANA zone (spec 019 rule 5).
 * The saved profile, with the new today, replaces the cached one, and every
 * other read is made again, since any date the API answered may have moved.
 */
export function useSaveTimeZone() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (timeZone: string) =>
      unwrap(fetchClient.PUT('/profile/time-zone', { body: { time_zone: timeZone } })),
    onSuccess: async (saved) => {
      queryClient.setQueryData(queryKeys.profile(), saved);
      await invalidateAfterTimeZone(queryClient);
    },
  });
}
