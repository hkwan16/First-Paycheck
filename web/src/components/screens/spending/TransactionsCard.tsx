'use client';

import Link from 'next/link';
import { useId, useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Notice } from '@/components/ui/Notice';
import { Skeleton } from '@/components/ui/Skeleton';
import { apiErrorMessage } from '@/lib/api/errors';
import { useAccounts, useFixCategory, useTransactions } from '@/lib/api/hooks';
import type { TransactionFilters } from '@/lib/api/keys';
import type { Category, Transaction } from '@/lib/api/types';
import { cn } from '@/lib/cn';
import { CATEGORY_LABELS, type CategoryBuckets } from '@/lib/categories';
import { formatNumber } from '@/lib/money';
import { periodText } from './spending-format';
import { TransactionTable } from './TransactionTable';

type FixResult =
  | { kind: 'saved'; merchant: string; category: string; relabeled: number }
  | { kind: 'failed'; merchant: string; previous: string; message: string };

function FixFailed({ result }: { result: Extract<FixResult, { kind: 'failed' }> }) {
  return (
    <Notice tone="warning" compact role="alert">
      Could not save the category for {result.merchant}. It is back to {result.previous}.{' '}
      {result.message}
    </Notice>
  );
}

/**
 * The polite region for a saved fix: always rendered, so it exists before the
 * notice arrives and the notice is announced (issue 398); out of the layout
 * while empty.
 */
function FixSaved({ result }: { result: FixResult | null }) {
  const saved = result?.kind === 'saved' ? result : null;
  const earlier =
    !saved || saved.relabeled === 0
      ? ''
      : `, and ${formatNumber(saved.relabeled)} earlier ${
          saved.relabeled === 1 ? 'transaction' : 'transactions'
        } changed too`;
  return (
    <div role="status" className={cn(!saved && 'sr-only')}>
      {saved && (
        <Notice tone="confirmed" compact>
          Saved. {saved.merchant} will be {saved.category} from now on{earlier}.
        </Notice>
      )}
    </div>
  );
}

/** How many rows the card shows before "Show all transactions" (issue 201). */
export const PREVIEW_ROWS = 10;

function LoadingRows() {
  return (
    <div aria-busy="true" className="flex flex-col gap-4 py-2">
      <span className="sr-only">Loading your transactions</span>
      {[0, 1, 2, 3].map((row) => (
        <Skeleton key={row} block className="h-6 w-full" />
      ))}
    </div>
  );
}

export interface TransactionsCardProps {
  /**
   * The list to read (spec 003 rule 17a): the summary's period
   * (`periodFilters`), or the newest rows when the period cannot be known;
   * null while it is not known yet.
   */
  filters: TransactionFilters | null;
  /**
   * The summary's category-to-bucket map (spec 007 rule 20), from the cash
   * flow the screen reads; undefined until it answers or when it cannot.
   */
  categoryBuckets: CategoryBuckets | undefined;
}

/**
 * The mockup's transactions card: the period's table, where each category
 * came from, and the category fix. A fix shows at once (useFixCategory is
 * optimistic); the notice says it was saved for the merchant from now on, or
 * that it went back, until the list changes under it (another period, Show
 * all, Load more: issue 240). While another period loads, the last rows stay
 * on screen and the card is busy. A Load more that fails keeps the rows and
 * says so under them, with its own Try again for that page (issue 326).
 */
export function TransactionsCard({ filters, categoryBuckets }: TransactionsCardProps) {
  const list = useTransactions(filters);
  const accounts = useAccounts().data;
  const fix = useFixCategory();
  const [result, setResult] = useState<FixResult | null>(null);
  const [expanded, setExpanded] = useState(false);
  const tableId = useId();

  // A notice is about the list it was given on: another period's list drops it
  // (React's "adjusting state when a prop changes", without an effect).
  const listKey = JSON.stringify(filters);
  const [noticeFor, setNoticeFor] = useState(listKey);
  if (listKey !== noticeFor) {
    setNoticeFor(listKey);
    setResult(null);
  }

  const masks = useMemo(
    () => new Map((accounts ?? []).map((a) => [a.id, a.mask] as const)),
    [accounts],
  );

  const onCategoryChange = (txn: Transaction, category: Category) => {
    const merchant = txn.merchant_clean ?? txn.merchant_raw;
    const previous = txn.category ? CATEGORY_LABELS[txn.category] : 'no category';
    setResult(null);
    fix.mutate(
      { transactionId: txn.id, category },
      {
        onSuccess: (saved) =>
          setResult(
            saved.rule
              ? {
                  kind: 'saved',
                  merchant,
                  category: CATEGORY_LABELS[category],
                  relabeled: saved.relabeled,
                }
              : null,
          ),
        onError: (error) =>
          setResult({
            kind: 'failed',
            merchant,
            previous,
            message: apiErrorMessage(error, 'Check your connection and try again.'),
          }),
      },
    );
  };

  let body;
  if (list.isPending) {
    body = <LoadingRows />;
  } else if (list.isError) {
    body = (
      <Notice tone="warning" compact role="alert" className="items-center">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>
            Could not load your transactions.{' '}
            {apiErrorMessage(list.error, 'Check your connection.')}
          </span>
          <Button size="sm" onClick={() => void list.refetch()}>
            Try again
          </Button>
        </div>
      </Notice>
    );
  } else if (list.transactions.length === 0) {
    body =
      filters?.start && filters.end && accounts?.length !== 0 ? (
        <p className="m-0 text-small text-ink-3">
          No transactions from {periodText(filters.start, filters.end)}. Pick another period above.
        </p>
      ) : (
        <p className="m-0 text-small text-ink-3">
          No transactions yet. <Link href="/setup/link">Link a bank</Link> and they show up here
          once it syncs.
        </p>
      );
  } else {
    const more = list.transactions.length > PREVIEW_ROWS || list.hasNextPage;
    body = (
      <>
        <TransactionTable
          id={tableId}
          transactions={expanded ? list.transactions : list.transactions.slice(0, PREVIEW_ROWS)}
          masks={masks}
          categoryBuckets={categoryBuckets}
          onCategoryChange={onCategoryChange}
        />
        {more && (
          <div>
            <Button
              aria-expanded={expanded}
              aria-controls={tableId}
              onClick={() => {
                setResult(null);
                setExpanded(!expanded);
              }}
            >
              {expanded ? 'Show fewer' : 'Show all transactions'}
            </Button>
          </div>
        )}
        {expanded && list.hasNextPage && (
          <div>
            <Button
              onClick={() => {
                setResult(null);
                void list.fetchNextPage();
              }}
              loading={list.isFetchingNextPage}
            >
              Load more transactions
            </Button>
          </div>
        )}
        {list.isFetchNextPageError && (
          <Notice tone="warning" compact role="alert" className="items-center">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>
                Could not load more transactions.{' '}
                {apiErrorMessage(list.error, 'Check your connection.')}
              </span>
              <Button size="sm" onClick={() => void list.fetchNextPage()}>
                Try again
              </Button>
            </div>
          </Notice>
        )}
      </>
    );
  }

  return (
    <Card aria-labelledby="txn-title" gap={12} aria-busy={list.isPlaceholderData || undefined}>
      <h2 id="txn-title" className="m-0">
        Transactions
      </h2>
      <FixSaved result={result} />
      {result?.kind === 'failed' && <FixFailed result={result} />}
      {body}
    </Card>
  );
}
