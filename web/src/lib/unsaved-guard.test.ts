import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  discardAndLeave,
  guardLeaving,
  resetUnsavedGuard,
  saveAndLeave,
  stayEditing,
  useUnsavedGuard,
  useUnsavedGuardState,
  type LinkClick,
} from './unsaved-guard';

afterEach(() => {
  resetUnsavedGuard();
  document.body.innerHTML = '';
});

/**
 * A link on the page. Each real click on it reports whether the guard, run as
 * the link's React handler would run it, stopped the browser following it.
 */
function link() {
  const anchor = document.createElement('a');
  anchor.href = '/setup/decisions/401k';
  document.body.append(anchor);
  const clicks: boolean[] = [];
  anchor.addEventListener('click', (event) => {
    clicks.push(press(anchor));
    // jsdom cannot navigate the document.
    event.preventDefault();
  });
  return { anchor, clicks };
}

/** The guard on a click of `anchor`: whether it stopped the link. */
function press(anchor: HTMLAnchorElement, init: Partial<LinkClick> = {}) {
  const event: LinkClick = {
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
    ...init,
  };
  guardLeaving(event);
  return event.defaultPrevented;
}

/** Whether leaving the page would be stopped for a warning. */
const unloadWarned = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

function renderGuard(dirty: boolean, save: (() => Promise<unknown>) | null = null) {
  return renderHook(
    (props: { dirty: boolean; save: (() => Promise<unknown>) | null }) => {
      useUnsavedGuard(props);
      return useUnsavedGuardState();
    },
    { initialProps: { dirty, save } },
  );
}

describe('useUnsavedGuard (issue 259)', () => {
  it('leaves a clean step alone: links work and the page unloads quietly', () => {
    const { anchor } = link();
    const { result } = renderGuard(false);
    expect(result.current).toEqual({ edits: null, leaving: null });
    expect(press(anchor)).toBe(false);
    expect(result.current.leaving).toBeNull();
    expect(unloadWarned()).toBe(false);
  });

  it('holds a link while the step has unsaved edits, and warns before the page unloads', () => {
    const { anchor } = link();
    const save = vi.fn(() => Promise.resolve());
    const { result } = renderGuard(true, save);
    expect(result.current.edits).toEqual({ save: expect.any(Function) });
    expect(unloadWarned()).toBe(true);

    act(() => {
      expect(press(anchor)).toBe(true);
    });
    expect(result.current.leaving).toBe(anchor);
  });

  it('lets a modified click through: a new tab or window loses nothing', () => {
    const { anchor } = link();
    const { result } = renderGuard(true);
    for (const init of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }]) {
      expect(press(anchor, init)).toBe(false);
    }
    expect(result.current.leaving).toBeNull();
  });

  it('Keep editing lets go of the link and keeps the edits', () => {
    const { anchor, clicks } = link();
    const { result } = renderGuard(true);
    act(() => {
      press(anchor);
    });
    act(() => stayEditing());
    expect(result.current.leaving).toBeNull();
    expect(result.current.edits).not.toBeNull();
    expect(clicks).toEqual([]);
    expect(unloadWarned()).toBe(true);
  });

  it('Discard follows the held link once, past the guard', () => {
    const { anchor, clicks } = link();
    const { result } = renderGuard(true);
    act(() => {
      press(anchor);
    });
    act(() => discardAndLeave());
    expect(clicks).toEqual([false]);
    expect(result.current.leaving).toBeNull();
  });

  it("Save runs the step's save, then follows the link", async () => {
    const { anchor, clicks } = link();
    const save = vi.fn(() => Promise.resolve({ id: 'decision_9001' }));
    const { result } = renderGuard(true, save);
    act(() => {
      press(anchor);
    });
    await act(() => saveAndLeave());
    expect(save).toHaveBeenCalledTimes(1);
    expect(clicks).toEqual([false]);
    expect(result.current.leaving).toBeNull();
  });

  it('a save that fails keeps the person on the step, with its edits', async () => {
    const { anchor, clicks } = link();
    const save = vi.fn(() => Promise.reject(new Error('decision_conflict')));
    const { result } = renderGuard(true, save);
    act(() => {
      press(anchor);
    });
    await act(() => saveAndLeave());
    expect(clicks).toEqual([]);
    expect(result.current.leaving).toBeNull();
    expect(result.current.edits).not.toBeNull();
  });

  it('has no save while the result is not current, and Save then does nothing', async () => {
    const { anchor, clicks } = link();
    const { result } = renderGuard(true, null);
    expect(result.current.edits).toEqual({ save: null });
    act(() => {
      press(anchor);
    });
    await act(() => saveAndLeave());
    expect(clicks).toEqual([]);
    expect(result.current.leaving).toBe(anchor);
  });

  it('follows the save the step has now, not the one it had when the edit began', async () => {
    const { anchor, clicks } = link();
    const first = vi.fn(() => Promise.resolve());
    const second = vi.fn(() => Promise.resolve());
    const { rerender } = renderGuard(true, first);
    rerender({ dirty: true, save: second });
    act(() => {
      press(anchor);
    });
    await act(() => saveAndLeave());
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(clicks).toEqual([false]);
  });

  it('releases the edits once they are saved or the step unmounts', () => {
    const { anchor } = link();
    const { result, rerender, unmount } = renderGuard(true);
    rerender({ dirty: false, save: null });
    expect(result.current.edits).toBeNull();
    expect(unloadWarned()).toBe(false);

    rerender({ dirty: true, save: null });
    act(() => {
      press(anchor);
    });
    unmount();
    expect(press(anchor)).toBe(false);
    expect(unloadWarned()).toBe(false);
  });
});
