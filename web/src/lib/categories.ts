import type { SwatchColor } from '@/components/ui/Swatch';
import type { Category, SpendingBucket, SpendingSummary } from '@/lib/api/types';

/*
 * Category and bucket labels. Which bucket a category is in is the API's call
 * (spec 007 rule 20): `GET /spending/summary` sends the whole map as
 * `category_buckets`, and every screen reads a bucket from that map with
 * `bucketOf`. Only the words live here. The ids are the API's `Category`
 * enum; categories.test.ts fails when the schema gains one this file does
 * not know (issue 305).
 */

/** A spending bucket, as the summary names them. */
export type Bucket = SpendingBucket;

/** The summary's map of every category to its bucket. */
export type CategoryBuckets = SpendingSummary['category_buckets'];

export const BUCKET_LABELS: Record<Bucket, string> = {
  income: 'Income',
  essentials: 'Essentials',
  flexible: 'Flexible',
  savings: 'Savings',
  /** Fees, taxes, debt payments and other: spending the left over counts (spec 007 rule 24). */
  other: 'Other spending',
  /** Money moved between the person's own accounts: in no total (spec 007 rule 23). */
  transfer: 'Not spending',
};

/** The bucket's hue: plum income, blue essentials, coral flexible, teal savings, gray the rest. */
const BUCKET_SWATCHES: Record<Bucket, SwatchColor> = {
  income: 'plum',
  essentials: 'blue',
  flexible: 'coral',
  savings: 'teal',
  other: 'flow-tax',
  transfer: 'flow-tax',
};

const BUCKET_ORDER: readonly Bucket[] = [
  'income',
  'essentials',
  'flexible',
  'savings',
  'other',
  'transfer',
];

/** The swatch for a bucket; the grey of Other when the row has no category yet. */
export function bucketSwatch(bucket: Bucket | null): SwatchColor {
  return bucket ? BUCKET_SWATCHES[bucket] : 'flow-tax';
}

/** In the API's category order. */
export const CATEGORY_LABELS: Record<Category, string> = {
  income: 'Income',
  transfer: 'Transfer between accounts',
  housing: 'Housing',
  utilities: 'Utilities',
  phone_internet: 'Phone and internet',
  groceries: 'Groceries',
  dining: 'Dining',
  transport: 'Transport',
  subscriptions: 'Subscriptions',
  insurance: 'Insurance',
  healthcare: 'Healthcare',
  shopping: 'Shopping',
  entertainment: 'Entertainment',
  travel: 'Travel',
  personal_care: 'Personal care',
  education: 'Education',
  gifts_donations: 'Gifts and donations',
  cash: 'Cash',
  fees: 'Fees',
  taxes: 'Taxes',
  debt_payment: 'Debt payment',
  savings_investment: 'Savings transfer',
  other: 'Other',
};

const isCategory = (id: string): id is Category => Object.hasOwn(CATEGORY_LABELS, id);

/**
 * The bucket the summary files a category under. A category the map does not
 * name (an id newer than the summary on screen) counts as `other`, the bucket
 * whose left over the API counts everything unnamed in.
 */
export function bucketOf(category: string, categoryBuckets: CategoryBuckets): Bucket {
  const bucket = Object.hasOwn(categoryBuckets, category) ? categoryBuckets[category] : undefined;
  return bucket ?? 'other';
}

/**
 * The label for a category id read as a plain string (the summary's
 * `CategoryTotal.category`); an id this file does not know yet reads as words.
 */
export function categoryLabel(id: string): string {
  if (isCategory(id)) return CATEGORY_LABELS[id];
  const words = id.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export interface CategoryGroup {
  bucket: Bucket;
  label: string;
  categories: { id: Category; label: string }[];
}

/**
 * Categories grouped by the bucket the summary gives each, in bucket order,
 * for the category select's optgroups; a bucket with no category is left out.
 */
export function categoryGroups(categoryBuckets: CategoryBuckets): CategoryGroup[] {
  const ids = Object.keys(CATEGORY_LABELS) as Category[];
  return BUCKET_ORDER.map((bucket) => ({
    bucket,
    label: BUCKET_LABELS[bucket],
    categories: ids
      .filter((id) => bucketOf(id, categoryBuckets) === bucket)
      .map((id) => ({ id, label: CATEGORY_LABELS[id] })),
  })).filter((group) => group.categories.length > 0);
}
