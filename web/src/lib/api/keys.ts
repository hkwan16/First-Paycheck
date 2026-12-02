import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { operations } from './schema';
import type { JobKind } from './types';

/*
 * Query keys and invalidation. `$api.useQuery(method, path, init)` caches
 * under `[method, path, init?]`, so a two-element `[method, path]` key is a
 * prefix that matches every read of that route whatever its parameters.
 * Invalidate through these helpers rather than spelling keys at call sites.
 */

/** Filters for `GET /transactions`; the cursor is the page parameter, not a filter. */
export type TransactionFilters = Omit<
  NonNullable<operations['list_transactions']['parameters']['query']>,
  'cursor'
>;

export const queryKeys = {
  accounts: () => ['get', '/accounts'] as const,
  /** Prefix of every transactions read: pages, per-account counts. */
  transactions: () => ['get', '/transactions'] as const,
  /**
   * The paginated list. The trailing 'pages' keeps its InfiniteData apart
   * from a plain `$api.useQuery` read with the same filters. `null` filters
   * (not known yet) are a key no read fills.
   */
  transactionPages: (filters: TransactionFilters | null) =>
    ['get', '/transactions', filters && { params: { query: filters } }, 'pages'] as const,
  job: (jobId: string) =>
    ['get', '/jobs/{job_id}', { params: { path: { job_id: jobId } } }] as const,

  documents: () => ['get', '/docs'] as const,
  /** One document's detail; without an id, the prefix of every document read. */
  document: (documentId?: string) =>
    documentId === undefined
      ? (['get', '/docs/{document_id}'] as const)
      : ([
          'get',
          '/docs/{document_id}',
          { params: { path: { document_id: documentId } } },
        ] as const),
  payStubs: () => ['get', '/pay-stubs'] as const,
  profile: () => ['get', '/profile'] as const,

  /**
   * A calculator result: `POST /calc/*` read as a query, cached per input
   * body. Without a body, the prefix of every result of that calculator.
   */
  calc: (path: string, body?: unknown) =>
    body === undefined ? (['post', path] as const) : (['post', path, { body }] as const),
  decisions: () => ['get', '/decisions'] as const,
  /** One decision version; without an id, the prefix of every version read. */
  decision: (decisionId?: string) =>
    decisionId === undefined
      ? (['get', '/decisions/{decision_id}'] as const)
      : ([
          'get',
          '/decisions/{decision_id}',
          { params: { path: { decision_id: decisionId } } },
        ] as const),
  /** One decision's explanation; without an id, the prefix of every one read. */
  explanation: (decisionId?: string) =>
    decisionId === undefined
      ? (['get', '/decisions/{decision_id}/explanation'] as const)
      : ([
          'get',
          '/decisions/{decision_id}/explanation',
          { params: { path: { decision_id: decisionId } } },
        ] as const),
  calendar: () => ['get', '/calendar'] as const,

  /** Prefixes of every period's read (hooks/spending.ts). */
  spendingSummary: () => ['get', '/spending/summary'] as const,
  cashflow: () => ['get', '/cashflow'] as const,
  /** The months with something to show: the Spending period picker's choices. */
  spendingMonths: () => ['get', '/spending/months'] as const,
  recurring: () => ['get', '/recurring'] as const,

  /** Monthly check-ins (M8), newest first. */
  checkIns: () => ['get', '/check-ins'] as const,
  /** One check-in with its findings; without an id, the prefix of every check-in read. */
  checkIn: (checkInId?: string) =>
    checkInId === undefined
      ? (['get', '/check-ins/{check_in_id}'] as const)
      : ([
          'get',
          '/check-ins/{check_in_id}',
          { params: { path: { check_in_id: checkInId } } },
        ] as const),
  /** Prefix of every `GET /net-worth` read, whatever its `months`. */
  netWorth: () => ['get', '/net-worth'] as const,
  holdings: () => ['get', '/holdings'] as const,

  /**
   * `GET /plan` (spec 016): decisions, goals, the calendar and the newest pay
   * stub in one read, so whatever changes one of those changes it too.
   */
  plan: () => ['get', '/plan'] as const,

  /** Savings goals; a saved emergency fund decision creates or updates one. */
  goals: () => ['get', '/goals'] as const,
  /** Health plans from confirmed benefits summaries; a benefits confirm adds them. */
  benefitsPlans: () => ['get', '/benefits-plans'] as const,
};

/** The documents list and every document's detail (its own route, so not under the list's prefix). */
const documentReads = [queryKeys.documents(), queryKeys.document()];

const spendingReads = [
  queryKeys.transactions(),
  queryKeys.spendingSummary(),
  queryKeys.cashflow(),
  queryKeys.spendingMonths(),
];

/**
 * Balances and positions a sync writes (spec 015 rules 20 and 21), and the
 * goal progress read from them (on its own and in the plan).
 */
const balanceReads = [
  queryKeys.netWorth(),
  queryKeys.holdings(),
  queryKeys.goals(),
  queryKeys.plan(),
];

/** What each background job changes, so a finished job refreshes exactly those reads. */
export const JOB_INVALIDATES: Record<JobKind, readonly QueryKey[]> = {
  'sync.initial': [queryKeys.accounts(), ...spendingReads, ...balanceReads],
  'sync.incremental': [queryKeys.accounts(), ...spendingReads, ...balanceReads],
  'categorize.run': spendingReads,
  'ingest.extract': documentReads,
  // Detection writes the charges, then asks for a refresh of the month's open
  // check-in, whose findings name them (spec 015 rule 15, spec 017 rule 14).
  'recurring.detect': [queryKeys.recurring(), queryKeys.checkIns(), queryKeys.checkIn()],
  'checkin.monthly': [queryKeys.checkIns(), queryKeys.checkIn()],
  'schedule.tick': [],
  // The PDF is read by job id once the job succeeds; no cached read changes.
  'plan.export': [],
  // A written explanation: its read (a 404 until then) and the plan's status line.
  'explain.write': [queryKeys.explanation(), queryKeys.plan()],
};

const invalidateAll = (client: QueryClient, keys: readonly QueryKey[]) =>
  Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey })));

export const invalidateForJob = (client: QueryClient, kind: JobKind) =>
  invalidateAll(client, JOB_INVALIDATES[kind]);

export const invalidateAccounts = (client: QueryClient) =>
  invalidateAll(client, [queryKeys.accounts()]);

/** After a category fix: the list, per-account reads and every total built from them. */
export const invalidateSpending = (client: QueryClient) => invalidateAll(client, spendingReads);

/** After a recurring charge is marked or renamed. */
export const invalidateRecurring = (client: QueryClient) =>
  invalidateAll(client, [queryKeys.recurring()]);

/** After a CSV import: a new account and its transactions are there. */
export const invalidateLinkedData = (client: QueryClient) =>
  invalidateAll(client, [queryKeys.accounts(), ...spendingReads]);

/**
 * After unlinking an institution (spec 017 rules 12-14): its accounts,
 * transactions, balances and holdings are gone, so every total built from
 * them changes, including a check-in's cash flow, and goal progress loses its
 * account. Recurring charges change only when the `recurring.detect` job the
 * unlink queued has run; `useUnlinkItem` follows that job, and its
 * `JOB_INVALIDATES` row reads the charges and check-ins again when it ends.
 */
export const invalidateAfterUnlink = (client: QueryClient) =>
  invalidateAll(client, [
    queryKeys.accounts(),
    ...spendingReads,
    ...balanceReads,
    queryKeys.checkIns(),
    queryKeys.checkIn(),
  ]);

/** The list and every version read (`is_current` and `review` change when a version lands). */
const decisionReads = [queryKeys.decisions(), queryKeys.decision()];

/** After an upload or a queued extraction: statuses changed. */
export const invalidateDocuments = (client: QueryClient) => invalidateAll(client, documentReads);

/**
 * After a confirm: the document is confirmed, and a pay stub row exists or a
 * benefits summary's plans do (with its 401(k) match on the profile). The
 * plan shows the newest pay stub.
 */
export const invalidateAfterConfirm = (client: QueryClient) =>
  invalidateAll(client, [
    ...documentReads,
    queryKeys.payStubs(),
    queryKeys.benefitsPlans(),
    queryKeys.profile(),
    // A stub's month has something to show on Spending (spec 010 rule 5d).
    queryKeys.spendingMonths(),
    // The plan shows the newest confirmed pay stub.
    queryKeys.plan(),
    // A new stub or summary can leave an explanation out of date (spec 008 rule 19b).
    queryKeys.explanation(),
    // A new stub can leave a saved decision needing review (spec 007 rule 19b, issue 222).
    ...decisionReads,
  ]);

/**
 * After `PUT /profile`, whose answer the hook writes into the profile's cache:
 * a decision's `review` compares what it read with the profile (its salary,
 * filing status, match and birth year, and the salary question, spec 007
 * rules 19b and 19c), and the plan repeats it.
 */
export const invalidateAfterProfile = (client: QueryClient) =>
  invalidateAll(client, [...decisionReads, queryKeys.plan()]);

/**
 * After `PUT /profile/time-zone`, whose answer (with the person's new today)
 * the hook writes into the profile's cache: every other read, because the
 * API dates nearly everything by the person's day (spec 019 rule 5): the
 * plan's as-of date, the calendar's overdue marks, the Spending default, the
 * check-ins' current month.
 */
export const invalidateAfterTimeZone = (client: QueryClient) => {
  const [method, path] = queryKeys.profile();
  return client.invalidateQueries({
    predicate: ({ queryKey }) => !(queryKey[0] === method && queryKey[1] === path),
  });
};

/** A save lost a race (409): read the decisions again. */
export const invalidateDecisions = (client: QueryClient) => invalidateAll(client, decisionReads);

/**
 * After a saved decision: the decisions, and what a decision creates or
 * changes (spec 007 rule 14): calendar checks, the plan and goals.
 */
export const invalidateAfterDecision = (client: QueryClient) =>
  invalidateAll(client, [
    ...decisionReads,
    queryKeys.calendar(),
    queryKeys.plan(),
    queryKeys.goals(),
  ]);

/**
 * After a finding is marked done or dismissed, or undone: that check-in (its
 * counts and status change, spec 015 rule 13) and the list's counts.
 */
export const invalidateCheckIn = (client: QueryClient, checkInId: string) =>
  invalidateAll(client, [queryKeys.checkIn(checkInId), queryKeys.checkIns()]);
