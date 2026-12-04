import { describe, expect, it } from 'vitest';
import { joinList } from './text';

describe('joinList', () => {
  it('reads one name as it is, and nothing as nothing', () => {
    expect(joinList(['Chase ··4821'])).toBe('Chase ··4821');
    expect(joinList([])).toBe('');
  });

  it('joins two names with "and"', () => {
    expect(joinList(['··4821', '··7730'])).toBe('··4821 and ··7730');
  });

  it('joins three or more with commas and a plain "and", no comma before it (spec 010 rule 5c)', () => {
    expect(joinList(['Taxes', 'other deductions', 'other spending'])).toBe(
      'Taxes, other deductions and other spending',
    );
    expect(joinList(['Oct 1', 'Oct 15', 'Oct 29', 'Nov 12'])).toBe(
      'Oct 1, Oct 15, Oct 29 and Nov 12',
    );
  });
});
