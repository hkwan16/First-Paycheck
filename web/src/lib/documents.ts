import type {
  DocumentStatus,
  DocumentStatusReason,
  DocumentSummary,
  DocumentType,
  PayStub,
} from '@/lib/api/types';
import { formatDate } from '@/lib/dates';
import type { Tone } from '@/lib/design/tone';
import { formatNumber } from '@/lib/money';

/*
 * Words and tones for documents, shared by the Link and Confirm screens and
 * kept pure so the tones can be tested without naming a status color in a
 * screen test.
 */

const TYPE_LABEL: Record<DocumentType, string> = {
  pay_stub: 'Pay stub',
  offer_letter: 'Offer letter',
  benefits: 'Benefits summary',
};

export const documentTypeLabel = (type: DocumentType) => TYPE_LABEL[type];

const STATUS_BADGE: Record<DocumentStatus, { label: string; tone: Tone }> = {
  uploaded: { label: 'Uploaded', tone: 'neutral' },
  extracting: { label: 'Reading', tone: 'blue' },
  proposed: { label: 'Review needed', tone: 'warning' },
  manual_entry_required: { label: 'Manual entry needed', tone: 'warning' },
  // Green means confirmed, so only a confirmed document is green.
  confirmed: { label: 'Confirmed', tone: 'confirmed' },
  failed: { label: 'Failed', tone: 'off' },
};

export const documentStatusBadge = (status: DocumentStatus) => STATUS_BADGE[status];

/** A confirmed copy a newer confirm of the same paycheck took the place of (spec 005 rule 22f). */
const SUPERSEDED_BADGE = { label: 'Replaced by a newer copy', tone: 'neutral' } as const;

/** What a document's row says it is: its status, unless a newer copy counts instead. */
export const documentBadge = (document: Pick<DocumentSummary, 'status' | 'superseded'>) =>
  document.superseded ? SUPERSEDED_BADGE : STATUS_BADGE[document.status];

/** The sentence under a superseded copy's row and on its Confirm page. */
/** "A", "A and B", "A, B and C". */
function andList(words: readonly string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/**
 * A confirmed pay stub's name wherever one is pointed at: "Acme Corp, paid
 * Oct 15, 2026", or "paid Oct 15, 2026" for one confirmed without an employer.
 */
export function payStubSubject(stub: Pick<PayStub, 'employer_name' | 'pay_date'>): string {
  const paid = `paid ${formatDate(stub.pay_date)}`;
  return stub.employer_name ? `${stub.employer_name}, ${paid}` : paid;
}

/**
 * What was confirmed from a document, so a list of them tells them apart (spec
 * 005 rule 22g, issue 243): "Acme Corp, paid Oct 15, 2026" for a pay stub,
 * "Gold PPO and Silver HMO" for a benefits summary; null before a confirm.
 */
export function documentSubject(
  document: Pick<DocumentSummary, 'employer_name' | 'pay_date' | 'plan_names'>,
): string | null {
  if (document.pay_date !== null) {
    return payStubSubject({ employer_name: document.employer_name, pay_date: document.pay_date });
  }
  return document.plan_names.length > 0 ? andList(document.plan_names) : null;
}

export const SUPERSEDED_TEXT = 'You confirmed this paycheck again, so the newer copy counts.';

/** The superseded copies folded under one control on Link (spec 005 rule 22k): "2 earlier copies". */
export function earlierCopiesText(count: number): string {
  return `${formatNumber(count)} earlier ${count === 1 ? 'copy' : 'copies'}`;
}

type Removable = Pick<
  DocumentSummary,
  'type' | 'status' | 'superseded' | 'employer_name' | 'pay_date' | 'plan_names'
>;

/**
 * A confirmed row the API lets the person remove and that is not a superseded
 * stub copy: a benefits summary a newer confirmed summary superseded (spec 013
 * rule 14a). The API offers Remove on no other confirmed row.
 */
const isEarlierSummary = (document: Removable) =>
  document.status === 'confirmed' && !document.superseded;

/**
 * The Remove control's name, its own for each row (spec 005 rule 22j, spec 013
 * rule 14b): "Remove failed pay stub", "Remove earlier copy of pay stub: Acme
 * Corp, paid Oct 15, 2026", "Remove earlier benefits summary: Bronze HSA and
 * Gold PPO" (no plans named for a summary confirmed for its match alone).
 */
export function removeLabel(document: Removable): string {
  const type = documentTypeLabel(document.type).toLowerCase();
  if (document.superseded) return `Remove earlier copy of ${type}: ${documentSubject(document)}`;
  if (isEarlierSummary(document)) {
    const subject = documentSubject(document);
    return subject ? `Remove earlier ${type}: ${subject}` : `Remove earlier ${type}`;
  }
  return `Remove failed ${type}`;
}

/** The notice where a removed row was: what left, and that the newer one still counts. */
export function removedText(document: Removable): string {
  const type = documentTypeLabel(document.type).toLowerCase();
  if (document.superseded) {
    return `Removed an earlier copy of your ${type} (${documentSubject(document)}). The newer copy still counts.`;
  }
  if (isEarlierSummary(document)) {
    const subject = documentSubject(document);
    const named = subject ? ` (${subject})` : '';
    return `Removed an earlier ${type}${named}. The newest summary still counts.`;
  }
  return `Removed the failed ${type}.`;
}

/** "2 numbers hidden": what redaction blacked out before the document was read. */
export function hiddenText(count: number): string {
  if (count === 0) return 'No numbers hidden';
  return `${formatNumber(count)} ${count === 1 ? 'number' : 'numbers'} hidden`;
}

/*
 * Each reason is something that happened when the document was read (spec 004
 * rule 37), so it is said in the past: "was not available then", never "is
 * off right now", which stops being true once reading is back. The reasons
 * that were about the reading, not the document, offer Read again; the API
 * says when it applies (`can_read_again`).
 */
const REASON: Record<DocumentStatusReason, string> = {
  refused: 'We could not read this document automatically. Type the amounts yourself.',
  no_readable_page:
    'We could not hide the private numbers on any page, so we did not read it. Type the amounts yourself.',
  budget:
    'We had reached the daily reading limit, so nothing was filled in. Read it again tomorrow, or type the amounts yourself.',
  extraction_failed:
    'Reading did not finish, so nothing was filled in. Read it again, or type the amounts yourself.',
  no_model:
    'Automatic reading was not available then, so nothing was filled in. Read it again, or type the amounts yourself.',
  unreadable_file: 'This file could not be opened. Upload it again as a PDF, PNG or JPEG.',
  expired: 'We deleted the file because it was not confirmed within a week. Upload it again.',
};

/** Why a document needs manual entry or failed, as a sentence; null without a reason. */
export const statusReasonText = (reason: DocumentStatusReason | null) =>
  reason === null ? null : REASON[reason];
