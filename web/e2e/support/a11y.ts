import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

/**
 * Axe violations on the page as it is now, at every impact. The plan's gate
 * is serious and critical; the M10 audit left none of any impact, so minor
 * and moderate ones fail too and stay fixed. The smoke spec runs it on every
 * sample screen and alpha.spec.ts on every screen the real API reaches.
 */
export async function blockingViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  return violations.map(
    (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
}
