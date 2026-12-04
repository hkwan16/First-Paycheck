import type { Locator } from '@playwright/test';

/**
 * Wait for an element's CSS animations and transitions (a popover's entrance,
 * a field row's change of state) to finish. Mid-fade text is translucent, so
 * axe would measure that contrast and a screenshot would catch the frame.
 */
export async function settled(locator: Locator) {
  await locator.evaluate((element) =>
    Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
  );
}
