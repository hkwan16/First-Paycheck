import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api/errors';
import { RefreshFailedNotice } from './RefreshFailedNotice';

const refused = { error: { code: 'internal_error', message: 'Something went wrong.' } };

describe('RefreshFailedNotice (issue 325)', () => {
  it('is a polite status: what is on screen loaded before, then the API’s sentence', () => {
    render(<RefreshFailedNotice error={refused} onRetry={() => {}} />);
    const notice = screen.getByRole('status', { name: 'Could not refresh.' });
    expect(notice).toHaveTextContent(
      'Could not refresh. Showing what loaded before. Something went wrong.',
    );
    expect(notice).not.toHaveAttribute('aria-live', 'assertive');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says the app did not answer when the failure carries no answer from it', () => {
    render(<RefreshFailedNotice error={new ApiError(0, null)} onRetry={() => {}} />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Could not refresh. Showing what loaded before. The app did not answer. It may still be waking up.',
    );
  });

  it('adds nothing for a refusal whose message is not written for people', () => {
    render(
      <RefreshFailedNotice
        error={{ error: { code: 'validation_error', message: 'query.months_back is invalid' } }}
        onRetry={() => {}}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      /^Could not refresh\. Showing what loaded before\.\s*Try again$/,
    );
  });

  it('reads again on Try again, which is busy while the read runs', async () => {
    const onRetry = vi.fn();
    const { rerender } = render(<RefreshFailedNotice error={refused} onRetry={onRetry} />);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(<RefreshFailedNotice error={refused} onRetry={onRetry} retrying />);
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveAttribute('aria-busy', 'true');
  });
});
