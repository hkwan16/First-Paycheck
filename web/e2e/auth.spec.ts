import { expect, test } from '@playwright/test';
import {
  e2eUser,
  NO_E2E_USER,
  NO_SUPABASE,
  SIGNED_OUT,
  SIGNED_IN_SCREEN,
  signIn,
  submitSignIn,
  supabaseConfigured,
  waitForHydration,
} from './support/auth';

/*
 * Auth against the Supabase project in NEXT_PUBLIC_SUPABASE_URL. The signed-out
 * tests need only that project; the rest need the e2e user. Tests that sign out
 * sign in through the form first, so they end their own session and never the
 * one auth.setup.ts saved for the other tests.
 */

test.describe('signed out', () => {
  test.use({ storageState: SIGNED_OUT });
  test.skip(!supabaseConfigured(), NO_SUPABASE);

  test('a visit to a setup screen goes to sign in and remembers the path', async ({ page }) => {
    await page.goto('/setup/link');
    await expect(page).toHaveURL('/sign-in?next=/setup/link');
    await expect(page.getByRole('form', { name: 'Sign in' })).toBeVisible();
  });

  test('a wrong password shows the warning notice and stays on sign in', async ({ page }) => {
    await page.goto('/sign-in');
    // No email is sent for a password attempt, so a synthetic address is safe here.
    await submitSignIn(page, e2eUser()?.email ?? 'nobody@example.com', 'not the right password');
    // Scoped to the form: Next's route announcer is also role="alert".
    const form = page.getByRole('form', { name: 'Sign in' });
    await expect(form.getByRole('alert')).toHaveText(
      'That email and password do not match. Check them and try again, or email yourself a sign-in link.',
    );
    await expect(page).toHaveURL('/sign-in');
  });

  test('asking for a link instead drops the password message (issue 240)', async ({ page }) => {
    await page.goto('/sign-in');
    await waitForHydration(page);
    const form = page.getByRole('form', { name: 'Sign in' });
    await form.getByRole('button', { name: 'Sign in' }).click();
    await expect(form.getByText('Enter your password.')).toBeVisible();

    await form.getByLabel('Email').fill('not-an-email');
    await form.getByRole('button', { name: 'Email me a sign-in link' }).click();
    await expect(form.getByText('Enter an email address like you@example.com.')).toBeVisible();
    await expect(form.getByText('Enter your password.')).toHaveCount(0);
  });
});

test.describe('signing in and out', () => {
  test.use({ storageState: SIGNED_OUT });
  test.skip(!e2eUser(), NO_E2E_USER);

  test('signing in lands on the person’s screen with the user chip', async ({ page }) => {
    const user = e2eUser()!;
    await signIn(page, user);
    await expect(page.getByRole('button', { name: user.email })).toBeVisible();
    // The chip of the visible header only: once `/` renders a page of its own,
    // Next keeps the route it is leaving in the DOM for a moment, hidden, and
    // a text locator would resolve both headers' chips (issue 261).
    await expect(page.getByRole('banner').getByText('Sample data')).toBeVisible();
  });

  test('signing in returns to the page that asked for it', async ({ page }) => {
    const user = e2eUser()!;
    await page.goto('/plan');
    await expect(page).toHaveURL('/sign-in?next=/plan');
    await submitSignIn(page, user.email, user.password);
    // The `next` redirect comes from the server after it verifies the session;
    // the same wait as `signIn` (issue 380).
    await expect(page).toHaveURL('/plan', { timeout: 30_000 });
  });

  test('signing out returns to sign in and ends the session', async ({ page }) => {
    const user = e2eUser()!;
    await signIn(page, user);
    await waitForHydration(page);
    await page.getByRole('button', { name: user.email }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL('/sign-in');

    await page.goto('/setup/link');
    await expect(page).toHaveURL('/sign-in?next=/setup/link');
  });
});

test.describe('with the saved session', () => {
  test.skip(!e2eUser(), NO_E2E_USER);

  test('the root goes to where the person is: a setup step, the plan or a check-in (issue 261)', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page).toHaveURL(SIGNED_IN_SCREEN);
    await expect(page.getByRole('button', { name: e2eUser()!.email })).toBeVisible();
  });
});
