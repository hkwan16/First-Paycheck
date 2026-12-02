import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT ${path}`);
  }),
}));
vi.mock('@/lib/supabase/server', () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('@/components/chrome/HeaderAccount', () => ({
  HeaderAccount: () => <button type="button">alex@example.com</button>,
}));
vi.mock('@/components/screens/home/HomeScreen', () => ({
  HomeScreen: () => <main>finding your place</main>,
}));
vi.mock('./hydration-marker', () => ({ HydrationMarker: () => <span data-testid="marker" /> }));

import Home from './page';

describe('the root page', () => {
  beforeEach(() => {
    mocks.getCurrentUser.mockReset();
  });

  it('shows a signed-in person the home screen, which takes them to their place (issue 261)', async () => {
    mocks.getCurrentUser.mockResolvedValueOnce({ id: 'u1' });
    render(await Home());
    expect(mocks.redirect).not.toHaveBeenCalled();
    const header = screen.getByRole('banner');
    expect(within(header).getByRole('link', { name: 'First Paycheck home' })).toHaveAttribute(
      'href',
      '/',
    );
    expect(within(header).getByRole('button', { name: 'alex@example.com' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveTextContent('finding your place');
    expect(screen.getByTestId('marker')).toBeInTheDocument();
  });

  it('sends everyone else to sign in', async () => {
    mocks.getCurrentUser.mockResolvedValueOnce(null);
    await expect(Home()).rejects.toThrow('NEXT_REDIRECT /sign-in');
  });
});
