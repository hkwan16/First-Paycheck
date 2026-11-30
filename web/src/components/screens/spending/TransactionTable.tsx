'use client';

import { useMemo } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Select } from '@/components/ui/Select';
import { Swatch } from '@/components/ui/Swatch';
import { maskLabel } from '@/lib/accounts';
import type { Category, Transaction } from '@/lib/api/types';
import {
  bucketOf,
  bucketSwatch,
  CATEGORY_LABELS,
  type CategoryBuckets,
  type CategoryGroup,
  categoryGroups,
} from '@/lib/categories';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/dates';
import { toneText } from '@/lib/design/tone';
import { formatTransactionAmount, transactionFlow } from '@/lib/money';
import { sourceBadge } from './spending-format';

/*
 * From the mockup's `.trow`: date, merchant and account, where its category came from, the
 * category select with its bucket swatch, and the signed amount. A grid of
 * ARIA table rows, so the five columns can stack into three lines when the
 * card is narrow (a container query, since the card's width, not the
 * viewport's, decides whether five columns fit). Which bucket a category is
 * in, for the swatch and the select's groups, is the summary's
 * `category_buckets` (spec 007 rule 20, issue 305); with no summary to read
 * (the totals failed) the select lists every category ungrouped and the
 * swatch is dashed, since no bucket is known.
 */
const ROW = cn(
  'grid items-center gap-x-3 gap-y-1.5 border-t border-line py-2.5',
  'grid-cols-[minmax(0,1fr)_auto] [grid-template-areas:"merchant_amount"_"date_source"_"category_category"]',
  // The category column fits the longest name, "Transfer between accounts", whole (issue 201).
  '@min-[48rem]:grid-cols-[64px_minmax(180px,1fr)_128px_248px_96px] @min-[48rem]:[grid-template-areas:"date_merchant_source_category_amount"]',
);

export function SourceBadge({ transaction }: { transaction: Transaction }) {
  const { tone, text } = sourceBadge(transaction);
  return <Badge tone={tone}>{text}</Badge>;
}

export interface TransactionTableProps {
  /** For the card's "Show all transactions" toggle (`aria-controls`). */
  id?: string;
  transactions: readonly Transaction[];
  /** account_id to mask, for the "··4821" under each merchant. */
  masks: ReadonlyMap<string, string | null>;
  /** The summary's category-to-bucket map (`GET /cashflow`'s `spending`); undefined until it is read. */
  categoryBuckets: CategoryBuckets | undefined;
  onCategoryChange: (transaction: Transaction, category: Category) => void;
}

export function TransactionTable({
  id,
  transactions,
  masks,
  categoryBuckets,
  onCategoryChange,
}: TransactionTableProps) {
  const groups = useMemo(
    () => (categoryBuckets ? categoryGroups(categoryBuckets) : null),
    [categoryBuckets],
  );
  return (
    <div id={id} role="table" aria-label="Transactions" className="@container">
      <div role="rowgroup">
        <div
          role="row"
          className={cn(
            ROW,
            'border-t-0 pt-0 pb-1.5 text-tiny font-semibold tracking-[0.03em] text-ink-3 uppercase',
            // Narrow cards stack each row, so the header row is for screen readers only.
            '@max-[48rem]:sr-only',
          )}
        >
          <span role="columnheader" className="[grid-area:date]">
            Date
          </span>
          <span role="columnheader" className="[grid-area:merchant]">
            Merchant
          </span>
          <span role="columnheader" className="[grid-area:source]">
            Category from
          </span>
          <span role="columnheader" className="[grid-area:category]">
            Category
          </span>
          <span role="columnheader" className="text-right [grid-area:amount]">
            Amount
          </span>
        </div>
      </div>
      <div role="rowgroup">
        {transactions.map((txn) => (
          <TransactionRow
            key={txn.id}
            transaction={txn}
            mask={maskLabel(masks.get(txn.account_id) ?? null)}
            categoryBuckets={categoryBuckets}
            groups={groups}
            onCategoryChange={onCategoryChange}
          />
        ))}
      </div>
    </div>
  );
}

function TransactionRow({
  transaction: txn,
  mask,
  categoryBuckets,
  groups,
  onCategoryChange,
}: {
  transaction: Transaction;
  mask: string | null;
  categoryBuckets: CategoryBuckets | undefined;
  /** The select's optgroups; null while no summary says where each category goes. */
  groups: readonly CategoryGroup[] | null;
  onCategoryChange: TransactionTableProps['onCategoryChange'];
}) {
  const merchant = txn.merchant_clean ?? txn.merchant_raw;
  const bucket = txn.category && categoryBuckets ? bucketOf(txn.category, categoryBuckets) : null;
  const flow = transactionFlow(txn.amount_cents);

  return (
    <div role="row" className={ROW}>
      <span role="cell" className="text-small text-ink-3 tabular-nums [grid-area:date]">
        {formatDate(txn.posted_at, 'short')}
        {txn.pending && <span className="block text-tiny">Pending</span>}
      </span>
      <span role="cell" className="min-w-0 [grid-area:merchant]">
        <span className="block truncate font-semibold">{merchant}</span>
        {mask && <span className="text-tiny text-ink-3 tabular-nums">{mask}</span>}
      </span>
      <span
        role="cell"
        className="justify-self-end [grid-area:source] @min-[48rem]:justify-self-start"
      >
        <SourceBadge transaction={txn} />
      </span>
      <span role="cell" className="[grid-area:category]">
        <label className="flex items-center gap-2">
          <Swatch color={bucketSwatch(bucket)} dashed={bucket === null} />
          <Select
            size="sm"
            aria-label={`Category for ${merchant}`}
            value={txn.category ?? ''}
            onChange={(event) => onCategoryChange(txn, event.currentTarget.value as Category)}
          >
            {txn.category === null && (
              <option value="" disabled>
                Choose a category
              </option>
            )}
            {groups
              ? groups.map((group) => (
                  <optgroup key={group.bucket} label={group.label}>
                    {group.categories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.label}
                      </option>
                    ))}
                  </optgroup>
                ))
              : (Object.keys(CATEGORY_LABELS) as Category[]).map((id) => (
                  <option key={id} value={id}>
                    {CATEGORY_LABELS[id]}
                  </option>
                ))}
          </Select>
        </label>
      </span>
      <span
        role="cell"
        className={cn(
          'text-right font-semibold tabular-nums [grid-area:amount]',
          flow === 'in' && toneText.plum,
        )}
      >
        {formatTransactionAmount(txn.amount_cents)}
      </span>
    </div>
  );
}
