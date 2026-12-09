/**
 * Words around the API's values. A list of names reads the same on every
 * screen: "Chase ··4821 and ··7730", "Taxes, other deductions and other
 * spending", with commas and a plain "and", no comma before it, as the
 * mockup's own sentences read (spec 010 rule 5c, issue 397).
 */
export function joinList(items: readonly string[]): string {
  if (items.length < 3) return items.join(' and ');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}
