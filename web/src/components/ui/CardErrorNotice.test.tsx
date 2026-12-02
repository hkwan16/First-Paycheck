import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api/errors';
import { CardErrorNotice } from './CardErrorNotice';

const refused = { error: { code: 'internal_error', message: 'Something went wrong.' } };

describe('CardErrorNotice (issue 281)', () => {
  it("is an alert with the API's sentence and Try again", () => {
    render(
      <CardErrorNotice error={refused} fallback="Could not load your dates." onRetry={() => {}} />,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/^Something went wrong\.\s*Try again$/);
    expect(alert).not.toHaveTextContent(/[Rr]eload/);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it("falls back to the card's own sentence when the API wrote none for people", () => {
    render(
      <CardErrorNotice
        error={{ error: { code: 'validation_error', message: 'query.months_back is invalid' } }}
        fallback="Could not load your net worth."
        onRetry={() => {}}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      /^Could not load your net worth\.\s*Try again$/,
    );
  });

  it("falls back to the card's own sentence when the API never answered", () => {
    render(
      <CardErrorNotice
        error={new ApiError(0, null)}
        fallback="Could not load your check-ins."
        onRetry={() => {}}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      /^Could not load your check-ins\.\s*Try again$/,
    );
  });

  it('reads again on Try again, which is busy while the read runs', async () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <CardErrorNotice error={refused} fallback="Could not load your dates." onRetry={onRetry} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(
      <CardErrorNotice
        error={refused}
        fallback="Could not load your dates."
        onRetry={onRetry}
        retrying
      />,
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveAttribute('aria-busy', 'true');
  });
});
