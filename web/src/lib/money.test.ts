import { describe, expect, it } from 'vitest';
import {
  formatFundedShare,
  formatMoney,
  formatNetCost,
  formatNumber,
  formatRefund,
  netCost,
  formatPct,
  formatRate,
  formatTransactionAmount,
  parseMoney,
  transactionFlow,
} from './money';

describe('formatMoney', () => {
  it.each([
    [0, '$0.00'],
    [5, '$0.05'],
    [199604, '$1,996.04'],
    [270833, '$2,708.33'],
    [6500000, '$65,000.00'],
    [-1230, '-$12.30'],
    [123456789012, '$1,234,567,890.12'],
  ])('formats %i cents as %s', (cents, expected) => {
    expect(formatMoney(cents)).toBe(expected);
  });

  it.each([
    [6500000, '$65,000'],
    [182325, '$1,823'],
    [182350, '$1,824'],
    [182349, '$1,823'],
    [-150, '-$2'],
    [-149, '-$1'],
    [-49, '$0'],
    [49, '$0'],
    [50, '$1'],
  ])('with decimals 0, rounds %i cents half away from zero to %s', (cents, expected) => {
    expect(formatMoney(cents, { decimals: 0 })).toBe(expected);
  });

  it('signs gains and losses when asked, never zero', () => {
    expect(formatMoney(85754, { signed: true })).toBe('+$857.54');
    expect(formatMoney(-8215, { signed: true })).toBe('-$82.15');
    expect(formatMoney(0, { signed: true })).toBe('$0.00');
  });

  it.each([1.5, Number.NaN, Infinity, 2 ** 53])('rejects %s, which is not integer cents', (bad) => {
    expect(() => formatMoney(bad)).toThrow(RangeError);
  });

  it.each([
    [0, '$0'],
    [45_000, '$450'],
    [600_000, '$6K'],
    [150_000, '$1.5K'],
    [125_000_000, '$1.25M'],
    [-45_000, '-$450'],
  ])('compact, labels an axis tick of %i cents as %s', (cents, expected) => {
    expect(formatMoney(cents, { compact: true })).toBe(expected);
  });

  it('compact and signed, marks a gain and never zero', () => {
    expect(formatMoney(150_000, { compact: true, signed: true })).toBe('+$1.5K');
    expect(formatMoney(0, { compact: true, signed: true })).toBe('$0');
  });
});

describe('formatRefund', () => {
  // Spec 014 rule 21: a refund or an amount due in words, never a sign.
  it.each([
    [8, '$0.08 refund'],
    [-344_992, '$3,449.92 due'],
    [0, 'Nothing due, no refund'],
  ])('writes %i cents as %s', (cents, text) => {
    expect(formatRefund(cents)).toBe(text);
  });
});

describe('formatNetCost', () => {
  // Spec 012 rule 17's table: a negative net cost reads as coming out ahead.
  it.each([
    [202_500, '$2,025', '$2,025.00'],
    [0, '$0', '$0.00'],
    [-40, '$0', '$0.40 ahead'],
    [-40_300, '$403 ahead', '$403.00 ahead'],
    [-59_650, '$597 ahead', '$596.50 ahead'],
  ])('writes %i cents as %s, or %s with cents', (cents, whole, withCents) => {
    expect(formatNetCost(cents, { decimals: 0 })).toBe(whole);
    expect(formatNetCost(cents)).toBe(withCents);
  });

  it('never prints a minus sign', () => {
    for (const cents of [-1, -50, -40_300, -123_456_789]) {
      expect(formatNetCost(cents)).not.toContain('-');
      expect(formatNetCost(cents, { decimals: 0 })).not.toContain('-');
    }
  });

  it('splits the amount from whether it is ahead, for a sentence of its own', () => {
    expect(netCost(-40_300, { decimals: 0 })).toEqual({ amount: '$403', ahead: true });
    expect(netCost(202_500, { decimals: 0 })).toEqual({ amount: '$2,025', ahead: false });
    expect(netCost(-40, { decimals: 0 })).toEqual({ amount: '$0', ahead: false });
  });

  it('rejects what is not integer cents', () => {
    expect(() => formatNetCost(1.5)).toThrow(RangeError);
  });
});

describe('parseMoney', () => {
  it.each([
    ['1,234.56', 123456],
    ['$1,234.56', 123456],
    ['  $12 ', 1200],
    ['12.5', 1250],
    ['0.05', 5],
    ['.50', 50],
    ['-12.30', -1230],
    ['-$12.30', -1230],
    ['2708.33', 270833],
    ['0', 0],
  ])('parses %j as %i cents', (text, cents) => {
    expect(parseMoney(text)).toBe(cents);
  });

  it.each([
    '',
    ' ',
    'abc',
    '12.345',
    '1,23',
    '12,34.00',
    '$',
    '-',
    '1.2.3',
    '1e5',
    '99999999999999999',
  ])('rejects %j', (text) => {
    expect(parseMoney(text)).toBeNull();
  });

  it('round-trips with formatMoney', () => {
    for (const cents of [0, 1, 99, 100, 199604, -5000, 123456789]) {
      expect(parseMoney(formatMoney(cents))).toBe(cents);
    }
  });
});

describe('formatPct', () => {
  it.each([
    [4, 0, '4%'],
    ['4.00', 0, '4%'],
    [12.25, 1, '12.3%'],
    [0.5, 1, '0.5%'],
    [100, 0, '100%'],
    ['24.5', 2, '24.50%'],
  ] as const)('formats %j percentage points with %i decimals as %s', (points, decimals, out) => {
    expect(formatPct(points, { decimals })).toBe(out);
  });

  it('rejects text that is not a number', () => {
    expect(() => formatPct('four')).toThrow(RangeError);
  });
});

describe('formatFundedShare', () => {
  // Issue 285: a fund that is 99.6% there is not "100% of the target" while
  // something is still to save, so the share rounds down to a whole percent.
  it.each([
    ['39.12', '39%'],
    ['0.00', '0%'],
    ['0.56', '0%'],
    ['99.40', '99%'],
    ['99.60', '99%'],
    ['99.99', '99%'],
    ['100.00', '100%'],
    [100, '100%'],
  ] as const)('shows the API share %j as %s, rounding down', (points, out) => {
    expect(formatFundedShare(points)).toBe(out);
  });

  it('reads 100% only once the API says the target is reached, and never more', () => {
    // Spec 011 rule 3 caps funded_pct at 100; a share above it would still read 100%.
    expect(formatFundedShare('120.00')).toBe('100%');
    expect(formatFundedShare(99.999)).toBe('99%');
  });

  it('rejects text that is not a number', () => {
    expect(() => formatFundedShare('')).toThrow(RangeError);
    expect(() => formatFundedShare('most')).toThrow(RangeError);
  });
});

describe('formatRate', () => {
  it.each([
    ['4.00', '4%'],
    ['4.50', '4.5%'],
    ['12.25', '12.25%'],
    ['100.00', '100%'],
    ['0.00', '0%'],
    [6, '6%'],
  ] as const)('shows the API rate %j with the digits it carries: %s', (points, out) => {
    expect(formatRate(points)).toBe(out);
  });

  it('rejects text that is not a number', () => {
    expect(() => formatRate('')).toThrow(RangeError);
  });
});

describe('formatNumber', () => {
  it('groups thousands and fixes decimals', () => {
    expect(formatNumber(14.21, { decimals: 2 })).toBe('14.21');
    expect(formatNumber(1234)).toBe('1,234');
    expect(formatNumber(-3, { signed: true })).toBe('-3');
    expect(formatNumber(3, { signed: true })).toBe('+3');
  });
});

describe('transaction amounts (Plaid sign: positive is money out)', () => {
  it.each([
    [8_412, 'out', '-$84.12'],
    [-199_604, 'in', '+$1,996.04'],
    [0, 'none', '$0.00'],
  ] as const)('%i cents is %s and reads %s', (cents, flow, text) => {
    expect(transactionFlow(cents)).toBe(flow);
    expect(formatTransactionAmount(cents)).toBe(text);
  });

  it('rejects amounts that are not integer cents', () => {
    expect(() => formatTransactionAmount(1.5)).toThrow(RangeError);
  });
});
