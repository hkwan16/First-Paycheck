import type {
  Account,
  CalendarEvent,
  Decision,
  DocumentSummary,
  Explanation,
  Job,
  PayStub,
  Profile,
  Proposal,
  ReviewDraft,
  Transaction,
} from '@/lib/api/types';
import {
  DECISION_V1_ID,
  DECISION_V2_ID,
  REPLACED_AT,
  sampleCalendarEvent,
  sampleDecision,
  sampleExplanation,
  sampleK401,
  sampleProfile,
  raisedPayStub,
  sampleSalaryReview,
  stub01Profile,
} from '../fixtures/decisions';
import {
  emptyProfile,
  sampleDocument,
  samplePayStub,
  sampleProposal,
  stub01PayStub,
} from '../fixtures/documents';
import { sampleAccounts, sampleTransactions } from '../fixtures/sample';

/**
 * The in-memory API state behind the default MSW handlers. Mutations change it
 * the way the real API would, so a refetch after a PATCH reads the new value.
 * `resetDb()` runs after every test (src/test/setup.ts).
 */
export interface TestDb {
  accounts: Account[];
  transactions: Transaction[];
  jobs: Map<string, Job>;
  /** `recurring.detect` jobs `DELETE /sync/items/{id}` handed out, oldest first. */
  recurringJobs: string[];
  /** Accounts a linked item's initial sync will add when its job succeeds. */
  pendingAccounts: Map<string, Account[]>;
  /** Newest first, as `GET /docs` lists them. */
  documents: DocumentSummary[];
  /** Each document's proposal, by id; `GET /docs/{id}` shows it while reviewable. */
  proposals: Map<string, Proposal>;
  /** Each document's review draft, by id (`PUT /docs/{id}/review`); cleared as the API clears it. */
  reviews: Map<string, ReviewDraft>;
  /** The proposal an extraction job writes when it succeeds. */
  nextProposal: Proposal;
  payStubs: PayStub[];
  profile: Profile;
  /** Every saved version, oldest first; `is_current` is worked out when read. */
  decisions: Decision[];
  /** Each decision's explanation rows, oldest first. */
  explanations: Map<string, Explanation[]>;
  calendar: CalendarEvent[];
  /** False: `POST /explain` answers 503 `llm_unavailable` when it needs the model. */
  llmConfigured: boolean;
  /** How the next explain runs end, one per run; a run with none left verifies. */
  explainOutcomes: ('verified' | 'fallback')[];
}

export const db: TestDb = {
  accounts: [],
  transactions: [],
  jobs: new Map(),
  recurringJobs: [],
  pendingAccounts: new Map(),
  documents: [],
  proposals: new Map(),
  reviews: new Map(),
  nextProposal: sampleProposal,
  payStubs: [],
  profile: emptyProfile,
  decisions: [],
  explanations: new Map(),
  calendar: [],
  llmConfigured: true,
  explainOutcomes: [],
};

const clone = <T>(value: T): T => structuredClone(value);

/**
 * The sample dataset: two Chase accounts, sixteen October transactions, and
 * the Acme pay stub read and waiting for review.
 */
export function resetDb() {
  db.accounts = clone([...sampleAccounts]);
  db.transactions = clone([...sampleTransactions]);
  db.jobs = new Map();
  db.recurringJobs = [];
  db.pendingAccounts = new Map();
  const stub = sampleDocument();
  db.documents = [stub];
  db.proposals = new Map([[stub.id, clone(sampleProposal)]]);
  db.reviews = new Map();
  db.nextProposal = clone(sampleProposal);
  db.payStubs = [];
  db.profile = clone(emptyProfile);
  db.decisions = [];
  db.explanations = new Map();
  db.calendar = [];
  db.llmConfigured = true;
  db.explainOutcomes = [];
}

/**
 * Ready for decisions: the sample stub confirmed and the profile holding the
 * salary, pay schedule, filing status and match formula the 401(k) card reads.
 */
export function decisionsReady() {
  db.payStubs = [samplePayStub()];
  db.profile = clone(sampleProfile);
}

/**
 * Ready for decisions as issue 132's user: stub-01 confirmed (3% going to the
 * 401(k)) and the plan details it and the benefits summary give. Nothing saved.
 */
export function stub01Ready() {
  db.payStubs = [stub01PayStub()];
  db.profile = clone(stub01Profile);
}

/** `decisionsReady`, plus the 401(k) decision v1 at 4%, its explanation and its check. */
export function savedDecision() {
  decisionsReady();
  const decision = sampleDecision();
  db.decisions = [decision];
  db.explanations = new Map([[decision.id, [sampleExplanation()]]]);
  db.calendar = [sampleCalendarEvent()];
}

/**
 * `savedDecision`, then version 2 at 5% saved over it a day later, with no
 * explanation (issue 227): v1 is replaced, its explanation and check kept.
 */
export function replacedDecision() {
  savedDecision();
  const { inputs, result } = sampleK401(5);
  db.decisions.push(
    sampleDecision({
      id: DECISION_V2_ID,
      version: 2,
      supersedes_id: DECISION_V1_ID,
      inputs: { ...inputs },
      result: { ...result },
      created_at: REPLACED_AT,
    }),
  );
}

/**
 * Ready for decisions with the salary question open (spec 005 rule 24c): the
 * profile's $65,000.00 against the newest stub paid at a raise, $70,000 a
 * year to the dollar (`raisedPayStub`).
 */
export function salaryQuestionOpen() {
  decisionsReady();
  db.payStubs = [raisedPayStub()];
  db.profile.salary_review = sampleSalaryReview();
}

/** A user who has linked and uploaded nothing yet. */
export function emptyDb() {
  db.accounts = [];
  db.transactions = [];
  emptyDocuments();
}

/** No documents and no confirmed pay stubs. */
export function emptyDocuments() {
  db.documents = [];
  db.proposals = new Map();
  db.reviews = new Map();
  db.payStubs = [];
}

resetDb();
