import { afterEach, describe, expect, it, vi } from 'vitest';
import { landAtTopIfRequested, requestLandAtTop } from './land-at-top';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('landing at the top after a step link (issue 172)', () => {
  it('scrolls to the top of the page once, after a step link asked for it', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    requestLandAtTop();
    landAtTopIfRequested();
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
    landAtTopIfRequested();
    expect(scrollTo).toHaveBeenCalledOnce();
  });

  it('leaves the page where it is when nothing asked', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    document.body.innerHTML = '<main><h1>How much to put in your 401(k)</h1></main>';
    landAtTopIfRequested();
    expect(scrollTo).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('focus after a step link (issue 329)', () => {
  it("moves focus to the new page's title, which takes focus by script only", () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    document.body.innerHTML = '<main><h1>How much to put in your 401(k)</h1></main>';
    const title = document.querySelector('h1');
    requestLandAtTop();
    landAtTopIfRequested();
    expect(document.activeElement).toBe(title);
    expect(title).toHaveAttribute('tabindex', '-1');
  });

  it('ignores a prior page that Next has kept hidden during navigation', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    document.body.innerHTML =
      '<div style="display: none"><main><h1>Previous step</h1></main></div>' +
      '<main><h1>How much to put in your 401(k)</h1></main>';
    const currentTitle = document.querySelectorAll('h1')[1];
    requestLandAtTop();

    landAtTopIfRequested();

    expect(document.activeElement).toBe(currentTitle);
  });

  it('does not scroll again to focus the title: the landing has just scrolled', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    document.body.innerHTML = '<main><h1>Where your emergency fund stands</h1></main>';
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    requestLandAtTop();
    landAtTopIfRequested();
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
  });

  it('focuses main on a page with no title', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    document.body.innerHTML = '<main><p>Loading</p></main>';
    const main = document.querySelector('main');
    requestLandAtTop();
    landAtTopIfRequested();
    expect(document.activeElement).toBe(main);
    expect(main).toHaveAttribute('tabindex', '-1');
  });
});
