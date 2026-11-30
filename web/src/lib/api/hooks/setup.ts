import { useMemo } from 'react';
import { features } from '@/lib/features';
import { setupProgress, type SetupFacts, type SetupProgress } from '@/lib/setup-progress';
import { decisionProgress } from '@/lib/decisions';
import { useAccounts } from './accounts';
import { useDecisions } from './decisions';
import { useDocuments } from './documents';
import { usePlan } from './plan';
import { usePayStubs } from './profile';
import { useSpendingSummary } from './spending';
import { NEWEST_TRANSACTIONS, useTransactions } from './transactions';

/** Whether a set of reads is still loading, has one that failed, or has every answer. */
export type ReadStatus = 'pending' | 'error' | 'success';

function readStatus(reads: readonly { isPending: boolean; isError: boolean }[]): ReadStatus {
  if (reads.some((read) => read.isError)) return 'error';
  if (reads.some((read) => read.isPending)) return 'pending';
  return 'success';
}

export interface SetupReads {
  /** The counts and states `setupProgress` compares; a read not answered counts as nothing yet. */
  facts: SetupFacts;
  /** The reads together: the facts are whole only at `success`. */
  status: ReadStatus;
}

/**
 * The reads behind `setupProgress`, with how far they have got. The side nav
 * shows the facts as they arrive; the home screen (issue 261) waits for
 * `success` before it decides where a person goes, and treats `error` as no
 * basis for a decision.
 */
export function useSetupReads(): SetupReads {
  const accounts = useAccounts();
  // Whether any transaction has synced, whatever its date: no period.
  const transactionsRead = useTransactions(NEWEST_TRANSACTIONS);
  const documents = useDocuments();
  const payStubs = usePayStubs();
  // The default period, as the Spending screen opens on it.
  const summary = useSpendingSummary();
  const decisions = useDecisions();
  const plan = usePlan();

  const status = readStatus([
    accounts,
    transactionsRead,
    documents,
    payStubs,
    summary,
    decisions,
    plan,
  ]);
  const { transactions } = transactionsRead;
  const facts = useMemo(
    (): SetupFacts => ({
      accounts: accounts.data?.length ?? 0,
      transactions: transactions.length,
      documents: documents.data?.length ?? 0,
      confirmedPayStubs: payStubs.data?.length ?? 0,
      categorizationFinished: summary.data !== undefined && summary.data.uncategorized_count === 0,
      liveCalculators: features.calculators,
      settledDecisionCalculators: decisions.data ? decisionProgress(decisions.data).settled : [],
      planMissingCount: plan.data ? plan.data.completeness.missing.length : null,
      planNeedsReviewCount: plan.data ? plan.data.completeness.needs_review.length : null,
    }),
    [
      accounts.data,
      transactions,
      documents.data,
      payStubs.data,
      summary.data,
      decisions.data,
      plan.data,
    ],
  );
  return useMemo(() => ({ facts, status }), [facts, status]);
}

/** The counts and states `setupProgress` compares, from the API. */
export function useSetupFacts(): SetupFacts {
  return useSetupReads().facts;
}

/** Done marks for the side nav. */
export function useSetupProgress(): SetupProgress {
  const facts = useSetupFacts();
  return useMemo(() => setupProgress(facts), [facts]);
}
