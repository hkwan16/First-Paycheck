/*
 * A step link (`StepFooter`'s Back and next, the side nav's links to a
 * decision step) lands the next page at the top (issue 172) with focus on its
 * title (issue 329). Next's App Router scrolls only when the changed segment's
 * top edge is out of view. Following a link at the bottom of a long step, the
 * browser first clamps the scroll offset to the new page, which is still
 * short while its cards load; the new page's top edge is then in view, so
 * Next leaves it there, part way down with the page's top under the sticky
 * header. A step change is a new page, so it starts at the top.
 *
 * The pressed link leaves with the old page, so focus falls to <body>, and a
 * keyboard or screen reader user who pressed Enter on Next landed nowhere and
 * had to Tab from the top. The landing hands focus to the new page's h1 (or
 * <main> on a page with no title), the way a page opened fresh reads from its
 * title: `tabindex="-1"` so only a script can focus it, no scroll since the
 * landing has just scrolled, and no ring (globals.css), since a title is
 * nothing to operate.
 *
 * The link asks (`onNavigate`, with Next's own scroll off); the new page's
 * `HydrationMarker`, which every page renders as its last child, scrolls once
 * its content is in place. Back and forward, reloads and every other link
 * keep the browser's and Next's scrolling and focus.
 */

let requested = false;

/** A step link's `onNavigate`: the page it opens starts at the top. */
export function requestLandAtTop() {
  requested = true;
}

/** The props a step link gives Next's `Link`: its scroll off, the landing asked for. */
export const STEP_LINK = { scroll: false, onNavigate: requestLandAtTop } as const;

function isVisible(element: HTMLElement): boolean {
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (
      node.hidden ||
      node.inert ||
      node.getAttribute('aria-hidden') === 'true' ||
      window.getComputedStyle(node).display === 'none'
    ) {
      return false;
    }
  }
  return true;
}

/** Called as a new page's content commits: land at its top if a step link asked. */
export function landAtTopIfRequested() {
  if (!requested) return;
  requested = false;
  window.scrollTo(0, 0);
  // Next can keep the previous page mounted but hidden during a transition.
  const main = [...document.querySelectorAll<HTMLElement>('main')].find(isVisible);
  const title = main
    ? ([...main.querySelectorAll<HTMLElement>('h1')].find(isVisible) ?? main)
    : [...document.querySelectorAll<HTMLElement>('h1')].find(isVisible);
  if (!title) return;
  if (!title.hasAttribute('tabindex')) title.setAttribute('tabindex', '-1');
  title.focus({ preventScroll: true });
}
