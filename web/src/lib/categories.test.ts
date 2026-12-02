import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATEGORY_BUCKETS } from '@/test/fixtures/cashflow';
import {
  BUCKET_LABELS,
  bucketOf,
  bucketSwatch,
  CATEGORY_LABELS,
  categoryGroups,
  categoryLabel,
} from './categories';

// The API's contract, as `make types` exported it: the one list of categories
// and the one list of buckets, so neither the labels here nor the MSW fixture's
// map can fall behind the enum without a test saying so.
const openapi = JSON.parse(readFileSync(resolve(process.cwd(), '../api/openapi.json'), 'utf8'));
const API_CATEGORIES: string[] = openapi.components.schemas.CategoryPatch.properties.category.enum;
const API_BUCKETS: string[] =
  openapi.components.schemas.SpendingSummary.properties.category_buckets.additionalProperties.enum;

describe('categories', () => {
  it('labels every category the API accepts, and nothing else', () => {
    expect(API_CATEGORIES.length).toBeGreaterThan(0);
    expect(Object.keys(CATEGORY_LABELS).sort()).toEqual([...API_CATEGORIES].sort());
    for (const id of API_CATEGORIES) expect(categoryLabel(id)).not.toBe('');
  });

  it("the MSW fixture's category_buckets names every category and only the API's buckets", () => {
    // `CATEGORY_BUCKETS` in api/sync/categories.py, as GET /spending/summary sends it: the
    // handlers answer with this map, so a category the enum gains fails here until it is added.
    expect(Object.keys(CATEGORY_BUCKETS).sort()).toEqual([...API_CATEGORIES].sort());
    for (const bucket of Object.values(CATEGORY_BUCKETS)) expect(API_BUCKETS).toContain(bucket);
    expect(Object.keys(BUCKET_LABELS).sort()).toEqual([...API_BUCKETS].sort());
  });

  it('reads a category’s bucket from the map it is given, not from a table of its own', () => {
    expect(bucketOf('dining', CATEGORY_BUCKETS)).toBe('flexible');
    expect(bucketOf('housing', CATEGORY_BUCKETS)).toBe('essentials');
    expect(bucketOf('transfer', CATEGORY_BUCKETS)).toBe('transfer');
    // The API decides: were dining filed under essentials, the client would follow.
    expect(bucketOf('dining', { ...CATEGORY_BUCKETS, dining: 'essentials' })).toBe('essentials');
    expect(bucketOf('cash', { cash: 'transfer' })).toBe('transfer');
  });

  it('files a category the map does not name under other', () => {
    expect(bucketOf('pet_care', CATEGORY_BUCKETS)).toBe('other');
    expect(bucketOf('dining', {})).toBe('other');
  });

  it('names the buckets as the diagram does, so only a transfer reads as not spending', () => {
    expect(BUCKET_LABELS).toEqual({
      income: 'Income',
      essentials: 'Essentials',
      flexible: 'Flexible',
      savings: 'Savings',
      other: 'Other spending',
      transfer: 'Not spending',
    });
  });

  it('gives each bucket a swatch color: plum income, blue essentials, coral flexible, teal savings', () => {
    expect(bucketSwatch('income')).toBe('plum');
    expect(bucketSwatch('essentials')).toBe('blue');
    expect(bucketSwatch('flexible')).toBe('coral');
    expect(bucketSwatch('savings')).toBe('teal');
    expect(bucketSwatch('other')).toBe('flow-tax');
    expect(bucketSwatch('transfer')).toBe('flow-tax');
    // No category yet: the grey the table draws dashed.
    expect(bucketSwatch(null)).toBe('flow-tax');
  });

  it('groups categories by the map’s buckets for the select, each category once', () => {
    const groups = categoryGroups(CATEGORY_BUCKETS);
    expect(groups.map((g) => [g.bucket, g.label])).toEqual([
      ['income', 'Income'],
      ['essentials', 'Essentials'],
      ['flexible', 'Flexible'],
      ['savings', 'Savings'],
      ['other', 'Other spending'],
      ['transfer', 'Not spending'],
    ]);
    const ids = groups.flatMap((g) => g.categories.map((c) => c.id));
    expect(ids.sort()).toEqual([...API_CATEGORIES].sort());
    expect(groups.find((g) => g.bucket === 'flexible')!.categories).toContainEqual({
      id: 'cash',
      label: 'Cash',
    });
    expect(groups.find((g) => g.bucket === 'transfer')!.categories.map((c) => c.id)).toEqual([
      'transfer',
    ]);
  });

  it('moves a category to another group when the map does, and offers no empty group', () => {
    const groups = categoryGroups({ ...CATEGORY_BUCKETS, dining: 'essentials' });
    const idsOf = (bucket: string) =>
      groups.find((g) => g.bucket === bucket)!.categories.map((c) => c.id);
    expect(idsOf('essentials')).toContain('dining');
    expect(idsOf('flexible')).not.toContain('dining');
    // A category the map does not name is offered under Other spending, as bucketOf files it.
    const withoutDining = Object.fromEntries(
      Object.entries(CATEGORY_BUCKETS).filter(([id]) => id !== 'dining'),
    );
    expect(
      categoryGroups(withoutDining)
        .find((g) => g.bucket === 'other')!
        .categories.map((c) => c.id),
    ).toContain('dining');
    // An empty map: one group, Other spending, with every category.
    expect(categoryGroups({}).map((g) => [g.bucket, g.categories.length])).toEqual([
      ['other', API_CATEGORIES.length],
    ]);
  });

  it('labels a category id the API sends as a plain string, readable even when unknown', () => {
    expect(categoryLabel('phone_internet')).toBe('Phone and internet');
    expect(categoryLabel('savings_investment')).toBe('Savings transfer');
    expect(categoryLabel('pet_care')).toBe('Pet care');
  });
});
