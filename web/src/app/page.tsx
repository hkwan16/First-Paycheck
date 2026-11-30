import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { Header } from '@/components/chrome/Header';
import { HeaderAccount } from '@/components/chrome/HeaderAccount';
import { HomeScreen } from '@/components/screens/home/HomeScreen';
import { getCurrentUser } from '@/lib/supabase/server';
import { HydrationMarker } from './hydration-marker';

// The root reads the session at the top level, so a signed-out visitor gets a
// real 307 to sign in: opting out of Cache Components' instant validation
// allows that, since there is no instant shell worth prerendering here.
export const instant = false;

/**
 * The root sends everyone signed out to sign in. A signed-in person gets the
 * home screen, which reads where they are and takes them there (issue 261):
 * the plan or an open check-in once every decision is saved, else their next
 * unfinished setup step. The header keeps their account menu meanwhile.
 */
export default async function Home() {
  const user = await getCurrentUser();
  if (!user) redirect('/sign-in');
  return (
    <div className="flex min-h-screen flex-col">
      <Header
        account={
          <Suspense fallback={null}>
            <HeaderAccount />
          </Suspense>
        }
      />
      <HomeScreen />
      <HydrationMarker />
    </div>
  );
}
