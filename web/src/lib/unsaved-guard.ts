import { useEffect, useRef, useSyncExternalStore } from 'react';
import { hardNavigate } from './navigation';

/*
 * Leaving a decision step with an edit that is not saved asks first (issue
 * 259). Before it, changing the emergency fund's monthly transfer and clicking
 * "Next: 401(k) match" dropped the edit without a word.
 *
 * The step's card says whether it has unsaved edits (`useUnsavedGuard`: its
 * inputs differ from the saved decision, and the person changed one), and how
 * to save them. While it does, every guarded link (the step footer's Back and
 * next, the side nav's items: `guardLeaving` as their `onClick`) is held
 * instead of followed, and the step's `UnsavedEditsDialog` asks: Save, Discard
 * or Keep editing. Save runs the card's save, then follows the link; Discard
 * follows it at once; Keep editing lets go of it. The browser's own ways out
 * (closing the tab, reloading, typing an address) get the browser's
 * `beforeunload` warning, the only one a page can give them.
 *
 * Following a held link clicks it again, past the guard, so the navigation is
 * the link's own: Next's client-side transition, `scroll` and `onNavigate`
 * (the footer's landing at the top, lib/land-at-top.ts) as the link has them.
 * A modified click (a new tab or window) loses nothing and is never held.
 *
 * One module-level store, like lib/page-hydration.ts: the side nav lives in
 * the layout and the card in the page, so no React context reaches both.
 */

export interface UnsavedEdits {
  /**
   * Save what is on screen, resolving once saved (`useSaveDecision().mutateAsync`);
   * null while the card cannot save yet (its result is not current, spec 018 rule 5a).
   */
  save: (() => Promise<unknown>) | null;
}

export interface UnsavedGuardState {
  /** The step's unsaved edits, while it has them. */
  edits: UnsavedEdits | null;
  /** A link the person followed while there were edits, held until they save, discard or keep editing. */
  leaving: HTMLAnchorElement | null;
}

const INITIAL: UnsavedGuardState = { edits: null, leaving: null };
let state = INITIAL;
const listeners = new Set<() => void>();
/** A held link is being followed on purpose: the guard lets this click through. */
let following = false;

function set(next: Partial<UnsavedGuardState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The guard's state, for the dialog; the server never has edits. */
export function useUnsavedGuardState(): UnsavedGuardState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => INITIAL,
  );
}

/** The browser's leave-page warning: its own words, shown only while edits are unsaved. */
function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  // Older Chrome and Edge read this instead of the cancelation.
  event.returnValue = true;
}

export interface UnsavedGuardOptions {
  /** The person changed an input, and what is on screen is not the saved decision. */
  dirty: boolean;
  /** Save what is on screen; null while the card cannot save yet. */
  save: (() => Promise<unknown>) | null;
}

/**
 * A card's registration: while `dirty`, guarded links are held and the browser
 * warns before unloading the page. The save the dialog runs is the card's
 * latest, whichever render registered the edits.
 */
export function useUnsavedGuard({ dirty, save }: UnsavedGuardOptions) {
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  const canSave = save !== null;

  useEffect(() => {
    if (!dirty) {
      set({ edits: null, leaving: null });
      return;
    }
    const saveNow = () => {
      const current = saveRef.current;
      return current ? current() : Promise.reject(new Error('Nothing to save yet'));
    };
    set({ edits: { save: canSave ? saveNow : null } });
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [dirty, canSave]);

  // The step unmounts (its link was followed, or the person left another way).
  useEffect(() => () => set({ edits: null, leaving: null }), []);
}

/** What the guard reads from a link's click: React's `MouseEvent<HTMLAnchorElement>` is one. */
export interface LinkClick {
  currentTarget: HTMLAnchorElement;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  preventDefault(): void;
}

const isModified = (event: LinkClick) =>
  event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

/**
 * A guarded link's `onClick`: with unsaved edits, a plain click is held for
 * the dialog instead of followed. Without them it does nothing.
 */
export function guardLeaving(event: LinkClick) {
  if (following || state.edits === null || event.defaultPrevented || isModified(event)) return;
  event.preventDefault();
  set({ leaving: event.currentTarget });
}

/** Keep editing: let go of the held link; the edits stay. */
export function stayEditing() {
  set({ leaving: null });
}

/** Follow the held link, past the guard; one no longer on the page is followed as an address. */
function follow(link: HTMLAnchorElement) {
  set({ leaving: null });
  if (!link.isConnected) {
    hardNavigate(link.href);
    return;
  }
  following = true;
  try {
    link.click();
  } finally {
    following = false;
  }
}

/** Discard: on to where the link goes, the edits left behind. */
export function discardAndLeave() {
  const { leaving } = state;
  if (leaving) follow(leaving);
}

/**
 * Save: run the card's save, then follow the link. A save that fails lets go
 * of the link and stays, so the card's own notice says why; the edits stay too.
 */
export async function saveAndLeave(): Promise<void> {
  const { edits, leaving } = state;
  if (!edits?.save || !leaving) return;
  try {
    await edits.save();
  } catch {
    set({ leaving: null });
    return;
  }
  // The step may have unmounted or let go while the save ran.
  if (state.leaving === leaving) follow(leaving);
}

/** Tests only: back to a page with no edits and no held link. */
export function resetUnsavedGuard() {
  state = INITIAL;
  following = false;
  for (const listener of listeners) listener();
  window.removeEventListener('beforeunload', warnBeforeUnload);
}
