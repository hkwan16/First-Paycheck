import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { $api, fetchClient } from '../client';
import { ApiError, apiErrorCode, isApiErrorBody, type ApiErrorBody } from '../errors';
import { invalidateAfterConfirm, invalidateDocuments, queryKeys } from '../keys';
import type {
  BenefitsValues,
  Confirmed,
  DocumentDetail,
  DocumentStatus,
  DocumentSummary,
  DocumentType,
  PayStubValues,
  ReviewDraft,
} from '../types';
import { uploadDocument } from '../upload';
import { JOB_POLL_MS } from './jobs';
import { apiErrorFrom, unwrap } from './request';

/** Statuses a person can review on the Confirm screen (`api/app/routers/docs.py` REVIEWABLE). */
const REVIEW_STATUSES: ReadonlySet<DocumentStatus> = new Set(['proposed', 'manual_entry_required']);

/**
 * A document waiting on the Confirm screen: a pay stub read and proposed or
 * needing every field typed, or a benefits summary read and proposed. A
 * benefits summary nothing could be read from is not typed in here: its plans
 * go in on the health plan card and its match in the 401(k) plan details.
 */
export const isReviewable = (document: Pick<DocumentSummary, 'type' | 'status'>) =>
  (document.type === 'pay_stub' && REVIEW_STATUSES.has(document.status)) ||
  (document.type === 'benefits' && document.status === 'proposed');

/**
 * The document Confirm opens from a `GET /docs` list (which is newest first):
 * the newest reviewable pay stub, since every calculator reads it, else the
 * newest reviewable benefits summary.
 */
export const newestReviewable = (documents: readonly DocumentSummary[] | undefined) =>
  documents?.find((d) => d.type === 'pay_stub' && isReviewable(d)) ?? documents?.find(isReviewable);

export interface UseDocumentsOptions {
  /**
   * Re-read every 1.5 s while a document is `extracting`, for documents
   * whose job this page did not start (after a reload, say). A function
   * picks which extracting documents count, so a screen already following a
   * document's job does not poll the list for it too.
   */
  pollWhileExtracting?: boolean | ((document: DocumentSummary) => boolean);
}

/** `GET /docs`: the person's documents, newest first. */
export function useDocuments({ pollWhileExtracting = false }: UseDocumentsOptions = {}) {
  const counts =
    typeof pollWhileExtracting === 'function' ? pollWhileExtracting : () => pollWhileExtracting;
  return $api.useQuery('get', '/docs', undefined, {
    refetchInterval: (query) =>
      query.state.data?.some((d) => d.status === 'extracting' && counts(d)) ? JOB_POLL_MS : false,
  });
}

/** `GET /docs/{id}`: one document and, while it is reviewable, its proposal. */
export function useDocument(documentId: string) {
  return $api.useQuery(
    'get',
    '/docs/{document_id}',
    { params: { path: { document_id: documentId } } },
    {
      // A 404 is an answer, not a blip.
      retry: false,
      refetchInterval: (query) => (query.state.data?.status === 'extracting' ? JOB_POLL_MS : false),
    },
  );
}

export interface UploadDocumentVariables {
  file: File;
  type: DocumentType;
  /** The document this upload replaces (the Link row's Replace), which leaves the list. */
  replaces?: string;
  /** Whole percent sent, for a progress bar. */
  onProgress?: (percent: number) => void;
}

/**
 * `POST /docs` over XHR (upload.ts) so the bar moves while bytes leave. The
 * error is an `UploadError` with the status, code and Retry-After.
 */
export function useUploadDocument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (variables: UploadDocumentVariables) => uploadDocument(variables),
    onSuccess: () => invalidateDocuments(queryClient),
  });
}

/**
 * `POST /docs/{id}/extract`: queue reading a document. Returns the job; pass
 * its id to `useJob`, whose `ingest.extract` kind refreshes the documents
 * when it finishes.
 */
export function useExtractDocument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (documentId: string) =>
      unwrap(
        fetchClient.POST('/docs/{document_id}/extract', {
          params: { path: { document_id: documentId } },
        }),
      ),
    onSettled: () => invalidateDocuments(queryClient),
  });
}

/**
 * `DELETE /docs/{id}`: remove a failed upload's row and file, or retire a
 * confirmed copy a newer confirm superseded, whose stub stays (spec 005 rule
 * 22j). Not optimistic, like every destructive write: the row leaves when
 * the server says it is gone, then the documents are read again.
 */
export function useRemoveDocument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (documentId: string) =>
      unwrap(
        fetchClient.DELETE('/docs/{document_id}', {
          params: { path: { document_id: documentId } },
        }),
      ),
    onSettled: () => invalidateDocuments(queryClient),
  });
}

/**
 * Where the review's progress stands: `unchanged` (nothing changed since the
 * page opened), `saving` (the draft on screen is not stored yet), `saved`, or
 * `failed` (the last save of this draft failed; a reload would lose it).
 */
export type ReviewSaveState = 'unchanged' | 'saving' | 'saved' | 'failed';

/**
 * `PUT /docs/{id}/review`: keeps progress through a Confirm review with the
 * document, so a reload loses nothing (spec 005 rules 23c-23e, issue 229).
 * `draft` is the review as it is on screen, `start` the one it opened with
 * (restored from the document, or the proposal itself), which is never sent.
 * Saves go one at a time, each the whole draft, and only the newest waiting
 * draft is sent next, so the last one sent is what is stored. The state is
 * worked out while rendering, so the render that shows a change already says
 * `saving`. A failed save is tried again with the next change. Each saved
 * draft is written into the cached document, so coming back to the page
 * without a reload restores it too.
 */
export function useSaveReview(
  documentId: string,
  draft: ReviewDraft,
  start: ReviewDraft,
): ReviewSaveState {
  const queryClient = useQueryClient();
  const key = JSON.stringify(draft);
  const [startKey] = useState(() => JSON.stringify(start));
  const [storedKey, setStoredKey] = useState(startKey);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const stored = useRef(startKey);
  const waiting = useRef<{ draft: ReviewDraft; key: string } | null>(null);
  const sending = useRef(false);
  const latest = useRef(draft);

  const send = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      for (let next = waiting.current; next; next = waiting.current) {
        waiting.current = null;
        if (next.key === stored.current) continue;
        try {
          await unwrap(
            fetchClient.PUT('/docs/{document_id}/review', {
              params: { path: { document_id: documentId } },
              body: next.draft,
            }),
          );
          stored.current = next.key;
          setStoredKey(next.key);
          const saved = next.draft;
          queryClient.setQueryData<DocumentDetail>(queryKeys.document(documentId), (current) =>
            current ? { ...current, review: saved } : current,
          );
        } catch {
          setFailedKey(next.key);
        }
      }
    } finally {
      sending.current = false;
    }
  }, [documentId, queryClient]);

  // Keyed by the draft's text, so a keystroke in an open editor sends nothing.
  useEffect(() => {
    latest.current = draft;
  });
  useEffect(() => {
    waiting.current = { draft: latest.current, key };
    void send();
  }, [key, send]);

  if (key === storedKey) return storedKey === startKey ? 'unchanged' : 'saved';
  return key === failedKey ? 'failed' : 'saving';
}

/** `details` of a 422 `pay_stub_unbalanced` (`api/calc/pay_stub.py` Balance). */
export interface PayStubBalance {
  gross_cents: number;
  deductions_cents: number;
  net_cents: number;
  /** Gross minus deductions. */
  expected_net_cents: number;
  /** Gross minus deductions minus net; zero when it balances. */
  difference_cents: number;
}

const BALANCE_KEYS = [
  'gross_cents',
  'deductions_cents',
  'net_cents',
  'expected_net_cents',
  'difference_cents',
] as const satisfies readonly (keyof PayStubBalance)[];

function readBalance(details: unknown): PayStubBalance | null {
  if (typeof details !== 'object' || details === null) return null;
  const record = details as Record<string, unknown>;
  if (!BALANCE_KEYS.every((key) => Number.isSafeInteger(record[key]))) return null;
  return Object.fromEntries(BALANCE_KEYS.map((key) => [key, record[key]])) as never;
}

/**
 * The server's arithmetic gate refused the values (a 422): gross minus
 * deductions is not net. `balance` is the server's own diff, shown as it is;
 * as an `ApiError` it reads through `apiErrorMessage` like any other error.
 */
export class PayStubUnbalanced extends ApiError {
  readonly balance: PayStubBalance;

  constructor(body: ApiErrorBody, balance: PayStubBalance) {
    super(422, body);
    this.name = 'PayStubUnbalanced';
    this.balance = balance;
  }
}

/** Codes that mean the document changed state under the screen: re-read it. */
const STATE_CONFLICTS = new Set([
  'document_confirmed',
  'document_deleted',
  'document_not_ready',
  'document_replaced',
]);

/** A pay stub's values, or a benefits summary's plans and match: the document's own type. */
export type ConfirmDocumentVariables =
  { documentId: string; values: PayStubValues } | { documentId: string; benefits: BenefitsValues };

export interface ConfirmDocumentOptions {
  /**
   * Called once the API has stored the values, before the reads refresh. It
   * belongs to the mutation, not to one `mutate` call: the refreshed document
   * can replace the reviewing component before the refresh finishes, and
   * TanStack drops a `mutate` call's callbacks once its component unmounts.
   */
  onConfirmed?: (confirmed: Confirmed) => void;
}

/**
 * `POST /docs/{id}/confirm` with the values the person checked. A 422
 * `pay_stub_unbalanced` is thrown as `PayStubUnbalanced`; anything else as
 * the API body. Success calls `onConfirmed`, then refreshes documents, pay
 * stubs, benefits plans and the profile (a benefits summary's match and
 * vesting are written to it).
 */
export function useConfirmDocument({ onConfirmed }: ConfirmDocumentOptions = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (variables: ConfirmDocumentVariables): Promise<Confirmed> => {
      const { data, error, response } = await fetchClient.POST('/docs/{document_id}/confirm', {
        params: { path: { document_id: variables.documentId } },
        body:
          'benefits' in variables
            ? { benefits: variables.benefits }
            : { pay_stub: variables.values },
      });
      if (error !== undefined) {
        if (isApiErrorBody(error) && error.error.code === 'pay_stub_unbalanced') {
          const balance = readBalance(error.error.details);
          if (balance) throw new PayStubUnbalanced(error, balance);
        }
        throw apiErrorFrom(response, error);
      }
      return data;
    },
    onSuccess: (confirmed) => {
      onConfirmed?.(confirmed);
      return invalidateAfterConfirm(queryClient);
    },
    onError: (error) => {
      const code = apiErrorCode(error);
      if (code && STATE_CONFLICTS.has(code)) void invalidateDocuments(queryClient);
    },
  });
}
