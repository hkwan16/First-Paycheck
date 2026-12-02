import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { useUnsavedGuardState, guardLeaving, resetUnsavedGuard } from '@/lib/unsaved-guard';
import { SAMPLE_NOW } from '@/test/fixtures/sample';
import { savedDecision } from '@/test/msw/db';
import { act, fireEvent, renderWithProviders, screen, waitFor, within } from '@/test/render';
import { CALC_DEBOUNCE_MS } from '@/lib/api/hooks';
import { Match401kCard } from './Match401kCard';

// A profile save can close the form before its last dirty notification is
// delivered. A no-longer-visible form must not guard the saved calculator.
vi.mock('./PlanDetailsForm', () => ({
  PlanDetailsForm: ({
    onSaved,
    onDirtyChange,
  }: {
    onSaved: () => void;
    onDirtyChange: (dirty: boolean) => void;
  }) => (
    <form aria-label="Your plan details">
      <button
        type="button"
        onClick={() => {
          onSaved();
          onDirtyChange(true);
        }}
      >
        Save plan details
      </button>
      <button type="button" onClick={() => onDirtyChange(true)}>
        Edit plan details
      </button>
    </form>
  ),
}));

function GuardStatus() {
  const { edits, leaving } = useUnsavedGuardState();
  return (
    <output data-testid="guard-status">
      {edits ? 'dirty' : 'clean'}:{leaving ? 'leaving' : 'idle'}
    </output>
  );
}

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(SAMPLE_NOW) }));
afterEach(() => {
  resetUnsavedGuard();
  vi.useRealTimers();
});

it('does not hold Why after a saved decision when a closed plan form reports dirty', async () => {
  savedDecision();
  const { user } = renderWithProviders(
    <>
      <Match401kCard />
      <GuardStatus />
    </>,
    { advanceTimers: vi.advanceTimersByTime },
  );
  const card = await screen.findByRole('region', { name: '401(k) match' });
  await within(card).findByRole('slider');
  await user.click(within(card).getByRole('button', { name: 'Change plan details' }));
  await user.click(within(card).getByRole('button', { name: 'Save plan details' }));
  await within(card).findByRole('slider');
  expect(within(card).getByRole('button', { name: 'Saved' })).toBeInTheDocument();
  await waitFor(() => expect(screen.getByTestId('guard-status')).toHaveTextContent('clean:idle'));
  const why = within(card).getByRole('link', { name: 'Why this decision' });
  const event = {
    currentTarget: why as HTMLAnchorElement,
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
  };
  guardLeaving(event);
  expect(event.defaultPrevented).toBe(false);

  fireEvent.change(within(card).getByRole('slider'), { target: { value: '6' } });
  await act(() => vi.advanceTimersByTimeAsync(CALC_DEBOUNCE_MS));
  await waitFor(() => expect(screen.getByTestId('guard-status')).toHaveTextContent('dirty:idle'));
  guardLeaving(event);
  expect(event.defaultPrevented).toBe(true);
});

it('still guards navigation while edited plan details are open', async () => {
  savedDecision();
  const { user } = renderWithProviders(
    <>
      <Match401kCard />
      <GuardStatus />
    </>,
    { advanceTimers: vi.advanceTimersByTime },
  );
  const card = await screen.findByRole('region', { name: '401(k) match' });
  await within(card).findByRole('slider');
  await user.click(within(card).getByRole('button', { name: 'Change plan details' }));
  await user.click(within(card).getByRole('button', { name: 'Edit plan details' }));
  await waitFor(() => expect(screen.getByTestId('guard-status')).toHaveTextContent('dirty:idle'));
  const anchor = document.createElement('a');
  anchor.href = '/why';
  document.body.append(anchor);
  const event = {
    currentTarget: anchor,
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
  };
  guardLeaving(event);
  expect(event.defaultPrevented).toBe(true);
});
