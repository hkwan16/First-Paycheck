import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CALC_DEBOUNCE_MS } from '@/lib/api/hooks';
import { act, render, screen } from '@/test/render';
import { ResultStatus } from './ResultStatus';

const beat = () => act(() => vi.advanceTimersByTimeAsync(CALC_DEBOUNCE_MS));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('ResultStatus (issue 398)', () => {
  it('is an empty polite region until a current result has stood for a beat', async () => {
    const { rerender } = render(<ResultStatus text={null} current={false} />);
    const status = screen.getByRole('status');
    expect(status).toBeEmptyDOMElement();

    rerender(<ResultStatus text="At 4% you capture the full match" current={false} />);
    await beat();
    expect(status).toBeEmptyDOMElement();

    rerender(<ResultStatus text="At 4% you capture the full match" current />);
    expect(status).toBeEmptyDOMElement();
    await beat();
    expect(status).toHaveTextContent('At 4% you capture the full match');
  });

  it('keeps the last announcement while the next result loads, and skips one that did not settle', async () => {
    const { rerender } = render(<ResultStatus text="At 4%" current />);
    await beat();
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('At 4%');

    // A new result lands, but the inputs move again before a beat has passed.
    rerender(<ResultStatus text="At 4%" current={false} />);
    rerender(<ResultStatus text="At 2%" current />);
    await act(() => vi.advanceTimersByTimeAsync(CALC_DEBOUNCE_MS / 2));
    rerender(<ResultStatus text="At 2%" current={false} />);
    await beat();
    expect(status).toHaveTextContent('At 4%');

    rerender(<ResultStatus text="At 3%" current />);
    await beat();
    expect(status).toHaveTextContent('At 3%');
  });
});
