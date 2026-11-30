'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { useCheckIns, useSetupReads } from '@/lib/api/hooks';
import { homeRoute, type HomeState } from '@/lib/home';
import { setupProgress } from '@/lib/setup-progress';

/**
 * `/` for a signed-in person (issue 261): a neutral loading state while the
 * side nav's reads and the check-ins load, then `router.replace` to where
 * they are: the plan or an open check-in once every decision is saved, else
 * their next unfinished setup step (`lib/home.ts`). A failed read goes to the
 * first setup step, as home always did, and that screen says what failed.
 */
export function HomeScreen() {
  const router = useRouter();
  const setup = useSetupReads();
  const checkIns = useCheckIns();

  let state: HomeState;
  if (setup.status === 'error' || checkIns.isError) {
    state = { status: 'error' };
  } else if (setup.status === 'pending' || checkIns.data === undefined) {
    state = { status: 'pending' };
  } else {
    state = {
      status: 'ready',
      progress: setupProgress(setup.facts),
      liveCalculators: setup.facts.liveCalculators,
      checkIns: checkIns.data,
    };
  }
  const route = homeRoute(state);

  useEffect(() => {
    if (route) router.replace(route);
  }, [route, router]);

  return (
    <main className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 p-6">
      <Card aria-label="Opening First Paycheck" aria-busy="true">
        <Skeleton className="w-1/2" />
        <Skeleton className="w-2/3" />
      </Card>
    </main>
  );
}
