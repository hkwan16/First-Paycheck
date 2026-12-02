"""Uploading documents, extracting them and confirming what was read (specs 004, 005).

Nothing here parses, OCRs or sends a document anywhere: the API stores the
bytes and queues ``ingest.extract``; the worker does the reading. What the user
confirms is validated here and is the only thing stored.
"""

from __future__ import annotations

import datetime as dt
import uuid
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Annotated, Self

from fastapi import APIRouter, File, Form, Response, UploadFile, status
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    StringConstraints,
    model_validator,
)
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app import ratelimit
from app.auth import CurrentUser
from app.deps import Now, UserSession
from app.errors import AppError, NotFound, error_responses
from app.routers.benefits import BenefitsPlanOut
from app.routers.pay_stubs import PayStubOut
from app.types import UtcDateTime
from calc.pay_stub import balance
from db import benefits, pay_stubs
from db.enums import (
    DocumentStatus,
    DocumentStatusReason,
    DocumentType,
    JobKind,
    JobStatus,
    PayFrequency,
    PlanKind,
)
from db.models import BenefitsChunk, BenefitsPlan, Document, Job, PayStub, Profile
from ingest import store
from ingest.chunk import chunk_words
from ingest.proposal import (
    BenefitsValues,
    PayStubValues,
    Proposal,
    RetirementValues,
    benefits_text,
)
from jobs import queue
from verify.format import dollars

router = APIRouter(prefix="/docs", tags=["docs"])

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
# Room for the multipart boundaries and the type field around the file.
MULTIPART_OVERHEAD_BYTES = 64 * 1024
# Leading bytes decide the type, never the client's Content-Type (spec 004 rule 1).
SIGNATURES: tuple[tuple[bytes, str], ...] = (
    (b"%PDF-", "application/pdf"),
    (b"\x89PNG\r\n\x1a\n", "image/png"),
    (b"\xff\xd8\xff", "image/jpeg"),
)
EXTRACTABLE = frozenset({DocumentType.PAY_STUB, DocumentType.BENEFITS})
CONFIRMABLE = frozenset({DocumentStatus.PROPOSED, DocumentStatus.MANUAL_ENTRY_REQUIRED})
REVIEWABLE = CONFIRMABLE
ACTIVE_JOB = frozenset({JobStatus.QUEUED, JobStatus.RUNNING})
# Spec 004 rule 32: manual entry because the reading was unavailable, not
# because of the document, so a later reading can succeed. Refused and
# no_readable_page are what reading the document gave (rule 35).
READ_AGAIN_REASONS = frozenset(
    {
        DocumentStatusReason.NO_MODEL,
        DocumentStatusReason.BUDGET,
        DocumentStatusReason.EXTRACTION_FAILED,
    }
)
LIST_LIMIT = 100


class DocumentCreated(BaseModel):
    document_id: uuid.UUID


class DocumentOut(BaseModel):
    id: uuid.UUID
    type: DocumentType
    status: DocumentStatus
    # Why the document is manual_entry_required or failed.
    status_reason: DocumentStatusReason | None
    redaction_count: int
    # Known once the document has been read.
    page_count: int | None
    uploaded_at: UtcDateTime
    confirmed_at: UtcDateTime | None
    # When the stored file was deleted (on confirm, on replace, or after 7 days unconfirmed).
    deleted_at: UtcDateTime | None
    # The upload that replaced this document (spec 004 rule 24). GET /docs lists
    # only documents without one, so it is set only on GET /docs/{id}.
    replaced_by_id: uuid.UUID | None
    # POST /docs/{id}/extract would read it again: manual entry because the
    # model was unavailable (no model, a spent budget, failed attempts), not
    # because of the document, or a reading whose job died (spec 004 rule 33).
    can_read_again: bool
    # A newer confirm of the same paycheck superseded the stub confirmed from this
    # document (spec 005 rule 22f), so that copy no longer counts.
    superseded: bool
    # DELETE /docs/{id} would remove it (spec 005 rule 22j): a failed upload, or a
    # superseded copy, that nothing has replaced.
    can_remove: bool
    # What was confirmed from it, so a list of documents tells them apart (spec 005
    # rule 22g): the stub's employer and pay date, a summary's plan names in order.
    employer_name: str | None
    pay_date: dt.date | None
    plan_names: list[str]


# A review field's key: the proposal's (``gross_cents``) or the benefits review's
# (``plans.1.deductible_cents``, spec 005 rule 23c).
DraftKey = Annotated[str, StringConstraints(min_length=1, max_length=100, pattern=r"^[a-z0-9_.]+$")]
DraftText = Annotated[str, StringConstraints(max_length=200)]
MAX_DRAFT_FIELDS = 200


class DraftField(BaseModel):
    """One field as the review holds it: the value on screen and whether the
    person confirmed it. Integer cents, an ISO date, text or a percentage string,
    or null; never validated as a confirmed value (that is confirm's job)."""

    model_config = ConfigDict(extra="forbid")

    key: DraftKey
    value: StrictInt | DraftText | None
    confirmed: StrictBool


class ReviewDraft(BaseModel):
    """Progress through a Confirm review (spec 005 rules 23c-23e). Not confirmed
    data: nothing but the Confirm screen reads it."""

    model_config = ConfigDict(extra="forbid")

    fields: Annotated[list[DraftField], Field(max_length=MAX_DRAFT_FIELDS)]

    @model_validator(mode="after")
    def _distinct_keys(self) -> Self:
        if len({field.key for field in self.fields}) != len(self.fields):
            raise ValueError("each field key appears once")
        return self


class DocumentDetail(DocumentOut):
    # What was read, for review: set while proposed or manual_entry_required.
    proposal: Proposal | None
    # What the person has entered and confirmed so far, while reviewable; null
    # before anything was saved (spec 005 rule 23c).
    review: ReviewDraft | None
    # What was confirmed from it, to view read-only (spec 005 rule 22h): the stub,
    # superseded or not, or the summary's plans in order.
    pay_stub: PayStubOut | None
    plans: list[BenefitsPlanOut]


class ExtractionQueued(BaseModel):
    job_id: uuid.UUID


class ConfirmIn(BaseModel):
    """Exactly one of ``pay_stub`` or ``benefits``, matching the document's type."""

    model_config = ConfigDict(extra="forbid")

    pay_stub: PayStubValues | None = None
    benefits: BenefitsValues | None = None

    @model_validator(mode="after")
    def _exactly_one(self) -> Self:
        if (self.pay_stub is None) == (self.benefits is None):
            raise ValueError("give exactly one of pay_stub or benefits")
        return self


class Confirmed(BaseModel):
    document: DocumentOut
    pay_stub: PayStubOut | None
    plans: list[BenefitsPlanOut]
    # True when a benefits confirm wrote the 401(k) match and vesting to the profile.
    profile_updated: bool


@dataclass(frozen=True)
class _Confirmations:
    """What was confirmed from a list of documents, read in one query per table."""

    stubs: dict[uuid.UUID, PayStub]
    plans: dict[uuid.UUID, list[BenefitsPlan]]
    # The status of each document's extract job, for can_read_again on one
    # still extracting (spec 004 rule 33).
    jobs: dict[uuid.UUID, JobStatus]
    # For each document a newer confirm superseded (a stub's copy, spec 005 rule
    # 22b, or a benefits summary, spec 013 rule 14a), the document that took its
    # place: what a removal retires it as replaced by.
    successors: dict[uuid.UUID, uuid.UUID]
    claimed_targets: set[uuid.UUID]

    @classmethod
    def of(cls, session: UserSession, documents: Sequence[Document]) -> _Confirmations:
        ids = [document.id for document in documents]
        plans: dict[uuid.UUID, list[BenefitsPlan]] = defaultdict(list)
        jobs: dict[uuid.UUID, JobStatus] = {}
        job_ids = [
            document.extract_job_id
            for document in documents
            if document.status is DocumentStatus.EXTRACTING and document.extract_job_id is not None
        ]
        if job_ids:
            jobs = dict(
                session.execute(select(Job.id, Job.status).where(Job.id.in_(job_ids))).all()
            )
        if ids:
            for plan in session.scalars(
                select(BenefitsPlan)
                .where(BenefitsPlan.document_id.in_(ids))
                .order_by(BenefitsPlan.document_id, BenefitsPlan.position)
            ):
                if plan.document_id is not None:
                    plans[plan.document_id].append(plan)
        stubs = pay_stubs.confirmed_from(session, ids)
        successors = pay_stubs.superseding_documents(session, stubs.values())
        summaries = [
            document.id
            for document in documents
            if document.type is DocumentType.BENEFITS
            and document.status is DocumentStatus.CONFIRMED
        ]
        if summaries:
            newest = benefits.newest_confirmed_summary(session)
            for summary in summaries:
                if newest is not None and summary != newest:
                    successors[summary] = newest
        targets = set(ids) | set(successors.values())
        claimed_targets = (
            {
                target
                for target in session.scalars(
                    select(Document.replaced_by_id).where(Document.replaced_by_id.in_(targets))
                )
                if target is not None
            }
            if targets
            else set()
        )
        return cls(
            stubs=stubs,
            plans=dict(plans),
            jobs=jobs,
            successors=successors,
            claimed_targets=claimed_targets,
        )

    def removable(self, document: Document) -> bool:
        successor = self.successors.get(document.id)
        return can_remove(
            document,
            superseded=successor is not None,
            referenced=document.id in self.claimed_targets,
            successor_claimed=successor in self.claimed_targets,
        )

    def out(self, document: Document) -> DocumentOut:
        stub = self.stubs.get(document.id)
        superseded = stub is not None and stub.superseded_by_id is not None
        job_id = document.extract_job_id
        job_status = self.jobs.get(job_id) if job_id is not None else None
        return DocumentOut(
            id=document.id,
            type=document.type,
            status=document.status,
            status_reason=document.status_reason,
            redaction_count=document.redaction_count,
            page_count=document.page_count,
            uploaded_at=document.created_at,
            confirmed_at=document.confirmed_at,
            deleted_at=document.deleted_at,
            replaced_by_id=document.replaced_by_id,
            can_read_again=can_read_again(document, job_status=job_status),
            superseded=superseded,
            can_remove=self.removable(document),
            employer_name=stub.employer_name if stub is not None else None,
            pay_date=stub.pay_date if stub is not None else None,
            plan_names=[plan.name for plan in self.plans.get(document.id, [])],
        )


def _out_one(session: UserSession, document: Document) -> DocumentOut:
    return _Confirmations.of(session, [document]).out(document)


def can_read_again(document: Document, *, job_status: JobStatus | None = None) -> bool:
    """Spec 004 rule 33: manual entry the model's absence caused, or a reading
    whose job is no longer queued or running, on a current document.

    ``job_status`` is the status of the document's extract job; None means it
    has none (no row, or a job this caller did not look up because the document
    is not extracting).
    """
    if (
        document.type not in EXTRACTABLE
        or document.replaced_by_id is not None
        or document.deleted_at is not None
    ):
        return False
    if document.status is DocumentStatus.MANUAL_ENTRY_REQUIRED:
        return document.status_reason in READ_AGAIN_REASONS
    if document.status is DocumentStatus.EXTRACTING:
        # The job died (issue 330) or its row is gone: nothing will write an
        # outcome, so a new reading is the way forward (spec 005 rule 9 queues it).
        return job_status not in ACTIVE_JOB
    return False


def can_remove(
    document: Document, *, superseded: bool, referenced: bool, successor_claimed: bool
) -> bool:
    """Spec 005 rule 22j and spec 013 rule 14b: a failed upload, or a confirmed
    document a newer confirm superseded (a pay stub copy, or a benefits summary
    that is no longer the newest), when no replacement link would be broken or
    duplicated."""
    if document.replaced_by_id is not None:
        return False
    if document.status is DocumentStatus.FAILED:
        # This path deletes the row, so incoming replacement links must stay.
        return not referenced
    # A confirmed copy is only retired. Incoming links still point to its row.
    return superseded and not successor_claimed


def _sniff(data: bytes) -> str:
    for signature, content_type in SIGNATURES:
        if data.startswith(signature):
            return content_type
    raise AppError("Upload a PDF, PNG or JPEG", code="unsupported_media_type", status_code=415)


def _for_update(session: UserSession, document_id: uuid.UUID) -> Document:
    """The user's document, locked; 404 when RLS hides it or it does not exist."""
    document = session.scalars(
        select(Document).where(Document.id == document_id).with_for_update()
    ).one_or_none()
    if document is None:
        raise NotFound("Document not found")
    if document.replaced_by_id is not None:
        raise AppError(
            "This document was replaced by a newer upload",
            code="document_replaced",
            status_code=409,
        )
    return document


def _locked(session: UserSession, document_id: uuid.UUID) -> Document:
    document = _for_update(session, document_id)
    if document.status is DocumentStatus.CONFIRMED:
        raise AppError(
            "This document is already confirmed", code="document_confirmed", status_code=409
        )
    if document.deleted_at is not None:
        raise AppError(
            "This document's file was deleted; upload it again",
            code="document_deleted",
            status_code=409,
        )
    return document


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    responses=error_responses(401, 404, 409, 413, 415, 422, 429),
)
def upload_document(
    file: Annotated[UploadFile, File(description="A PDF, PNG or JPEG of at most 10 MB")],
    document_type: Annotated[DocumentType, Form(alias="type")],
    session: UserSession,
    user: CurrentUser,
    now: Now,
    replaces: Annotated[
        uuid.UUID | None,
        Form(description="A document of the same type that this upload replaces"),
    ] = None,
) -> DocumentCreated:
    """Store an uploaded document for extraction, retiring the one it replaces."""
    if document_type not in EXTRACTABLE:
        # Spec 004 rule 2a (issue 310): the type stays in the enum for stored rows,
        # but a new file of it would go nowhere, so it is refused before it counts.
        raise AppError(
            "Offer letters cannot be read yet. Upload a pay stub or a benefits summary.",
            code="unsupported_document_type",
            status_code=422,
        )
    ratelimit.consume(session, user.id, ratelimit.UPLOADS, now=now)
    replaced = _replaceable(session, replaces, document_type) if replaces is not None else None
    data = file.file.read(MAX_UPLOAD_BYTES + 1)
    if not data:
        raise AppError("The file is empty", code="empty_file", status_code=422)
    if len(data) > MAX_UPLOAD_BYTES:
        raise AppError("The file is larger than 10 MB", code="file_too_large", status_code=413)
    content_type = _sniff(data)
    document = Document(
        user_id=user.id, type=document_type, content_type=content_type, size_bytes=len(data)
    )
    session.add(document)
    session.flush()
    store.put(
        session, document_id=document.id, user_id=user.id, data=data, content_type=content_type
    )
    if replaced is not None:
        _retire(session, replaced, replaced_by_id=document.id, now=now)
    return DocumentCreated(document_id=document.id)


# A document's type in words, for messages (spec 008 rule 22a).
_DOCUMENT_NAMES: dict[DocumentType, str] = {
    DocumentType.PAY_STUB: "a pay stub",
    DocumentType.OFFER_LETTER: "an offer letter",
    DocumentType.BENEFITS: "a benefits summary",
}


def _replaceable(
    session: UserSession, document_id: uuid.UUID, document_type: DocumentType
) -> Document:
    """The document an upload names in ``replaces``, locked so a concurrent
    replacement waits and then sees it replaced (spec 004 rules 24 and 29)."""
    document = _for_update(session, document_id)
    if document.type is not document_type:
        raise AppError(
            f"This upload is {_DOCUMENT_NAMES[document_type]} and cannot replace"
            f" {_DOCUMENT_NAMES[document.type]}",
            code="replace_type_mismatch",
            status_code=422,
        )
    return document


def _retire(
    session: UserSession, document: Document, *, replaced_by_id: uuid.UUID, now: dt.datetime
) -> None:
    """Spec 004 rules 25-26: the file and the proposal go, the row and whatever
    was confirmed from it stay. Also how a removed superseded copy leaves the
    list (spec 005 rule 22j)."""
    store.delete(session, document.id)
    if document.deleted_at is None:
        document.deleted_at = now
    document.proposal = None
    document.review_draft = None
    document.replaced_by_id = replaced_by_id


@router.get("", responses=error_responses(401))
def list_documents(session: UserSession) -> list[DocumentOut]:
    """The user's documents that have not been replaced, newest first."""
    documents = session.scalars(
        select(Document)
        .where(Document.replaced_by_id.is_(None))
        .order_by(Document.created_at.desc(), Document.id.desc())
        .limit(LIST_LIMIT)
    ).all()
    confirmations = _Confirmations.of(session, documents)
    return [confirmations.out(document) for document in documents]


@router.get("/{document_id}", responses=error_responses(401, 404))
def get_document(document_id: uuid.UUID, session: UserSession) -> DocumentDetail:
    """One document, with its proposal while it is being reviewed."""
    document = session.get(Document, document_id)
    if document is None:
        raise NotFound("Document not found")
    reviewable = document.status in REVIEWABLE
    proposal = (
        Proposal.stored(document.proposal, document.type.value)
        if reviewable and document.proposal is not None
        else None
    )
    review = (
        ReviewDraft.model_validate(document.review_draft)
        if reviewable and document.review_draft is not None
        else None
    )
    confirmations = _Confirmations.of(session, [document])
    stub = confirmations.stubs.get(document.id)
    return DocumentDetail(
        **confirmations.out(document).model_dump(),
        proposal=proposal,
        review=review,
        pay_stub=PayStubOut.of(stub) if stub is not None else None,
        plans=[BenefitsPlanOut.of(plan) for plan in confirmations.plans.get(document.id, [])],
    )


@router.delete(
    "/{document_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    responses=error_responses(401, 404, 409),
)
def remove_document(document_id: uuid.UUID, session: UserSession, now: Now) -> None:
    """Remove a failed upload's row and file, or retire a confirmed document a
    newer confirm superseded, which keeps its stub (spec 005 rule 22j) or its
    plans (spec 013 rule 14a)."""
    document = _for_update(session, document_id)
    confirmations = _Confirmations.of(session, [document])
    if document.status is DocumentStatus.FAILED:
        if not confirmations.removable(document):
            raise AppError(
                "An earlier upload still points to this document, so it stays.",
                code="document_in_use",
                status_code=409,
            )
        store.delete(session, document.id)
        session.delete(document)
        session.flush()
        return
    if document.status is not DocumentStatus.CONFIRMED:
        raise AppError(
            "This document is still being read or reviewed. To take it back, replace it"
            " with a new upload.",
            code="document_in_progress",
            status_code=409,
        )
    successor = confirmations.successors.get(document.id)
    if successor is None:
        raise AppError(
            "Your plan uses what you confirmed from this document, so it stays."
            " To correct it, replace it with a new upload.",
            code="document_in_use",
            status_code=409,
        )
    if not confirmations.removable(document):
        raise AppError(
            "Another copy already points to the newer document, so this one stays.",
            code="document_in_use",
            status_code=409,
        )
    # Rule 22j (2) and spec 013 rule 14a: the newer document takes its place, as a
    # Replace would; the stub or the plans stay.
    _retire(session, document, replaced_by_id=successor, now=now)


@router.post(
    "/{document_id}/extract",
    status_code=status.HTTP_202_ACCEPTED,
    responses=error_responses(401, 404, 409, 422, 429),
)
def extract_document(
    document_id: uuid.UUID, session: UserSession, user: CurrentUser, now: Now
) -> ExtractionQueued:
    """Queue reading the document; returns the running job while one is in flight."""
    ratelimit.consume(session, user.id, ratelimit.EXTRACTIONS, now=now)
    document = _locked(session, document_id)
    if document.type not in EXTRACTABLE:
        raise AppError(
            f"This is {_DOCUMENT_NAMES[document.type]}, which cannot be read yet",
            code="extraction_unsupported",
            status_code=422,
        )
    if document.status is DocumentStatus.EXTRACTING and document.extract_job_id is not None:
        job = session.get(Job, document.extract_job_id)
        if job is not None and job.status in ACTIVE_JOB:
            return ExtractionQueued(job_id=job.id)
    if document.status is DocumentStatus.MANUAL_ENTRY_REQUIRED and not can_read_again(document):
        # Spec 004 rule 35: the model declined, or no page could be redacted;
        # reading the same bytes again would end the same way.
        raise AppError(
            "This document was already read; type its fields from the redacted lines",
            code="document_already_read",
            status_code=409,
        )
    job_id = queue.enqueue(
        session,
        user_id=user.id,
        kind=JobKind.INGEST_EXTRACT,
        payload={"document_id": str(document.id)},
    )
    document.status = DocumentStatus.EXTRACTING
    document.status_reason = None
    document.extract_job_id = job_id
    # A new reading writes a new proposal; progress on the old one does not carry over.
    document.review_draft = None
    return ExtractionQueued(job_id=job_id)


@router.put(
    "/{document_id}/review",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    responses=error_responses(401, 404, 409, 422),
)
def save_review(document_id: uuid.UUID, body: ReviewDraft, session: UserSession) -> None:
    """Keep the person's progress through the review with the document, so a
    reload loses nothing (spec 005 rule 23c). Not confirmed data."""
    document = _locked(session, document_id)
    if document.type not in EXTRACTABLE:
        raise AppError(
            f"This is {_DOCUMENT_NAMES[document.type]}, which has nothing to review",
            code="wrong_document_type",
            status_code=422,
        )
    if document.status not in REVIEWABLE:
        raise AppError(
            "This document has not been read yet", code="document_not_ready", status_code=409
        )
    document.review_draft = body.model_dump(mode="json")


@router.post("/{document_id}/confirm", responses=error_responses(401, 404, 409, 422))
def confirm_document(
    document_id: uuid.UUID, body: ConfirmIn, session: UserSession, user: CurrentUser, now: Now
) -> Confirmed:
    """Store the values the user checked, then delete the uploaded file."""
    document = _locked(session, document_id)
    if document.status not in CONFIRMABLE:
        raise AppError(
            "This document has not been read yet", code="document_not_ready", status_code=409
        )
    stub: PayStub | None = None
    plans: list[BenefitsPlan] = []
    profile_updated = False
    if document.type is DocumentType.PAY_STUB and body.pay_stub is not None:
        stub = _pay_stub(document, body.pay_stub)
        # Supersedes a copy of the same paycheck and what this upload replaced
        # (spec 005 rules 22a-22c, issue 190), so a stub confirmed twice counts once.
        pay_stubs.add_confirmed(session, stub)
    elif document.type is DocumentType.BENEFITS and body.benefits is not None:
        plans = _plans(document, body.benefits)
        session.add_all(plans)
        session.add_all(_chunks(document))
        if body.benefits.retirement is not None:
            _save_retirement(session, document.user_id, body.benefits.retirement)
            profile_updated = True
    else:
        raise AppError(
            f"This is {_DOCUMENT_NAMES[document.type]}; send the values that kind of document has",
            code="wrong_document_type",
            status_code=422,
        )
    store.delete(session, document.id)
    document.status = DocumentStatus.CONFIRMED
    document.review_draft = None
    document.status_reason = None
    document.confirmed_at = now
    document.deleted_at = now
    session.flush()
    if stub is not None:
        session.refresh(stub)  # tax_year is generated by the database
    return Confirmed(
        document=_out_one(session, document),
        pay_stub=PayStubOut.of(stub) if stub is not None else None,
        plans=[BenefitsPlanOut.of(plan) for plan in plans],
        profile_updated=profile_updated,
    )


def _pay_stub(document: Document, values: PayStubValues) -> PayStub:
    result = balance(values.amounts())
    if not result.balances:
        raise AppError(
            f"Gross minus deductions is {dollars(result.expected_net_cents)}, but net is"
            f" {dollars(result.net_cents)}",
            code="pay_stub_unbalanced",
            status_code=422,
            details=result.model_dump(),
        )
    fields = values.model_dump()
    frequency = fields.pop("pay_frequency")
    return PayStub(
        user_id=document.user_id,
        document_id=document.id,
        pay_frequency=PayFrequency(frequency) if frequency is not None else None,
        **fields,
    )


def _plans(document: Document, values: BenefitsValues) -> list[BenefitsPlan]:
    plans = []
    for position, plan in enumerate(values.plans):
        fields = plan.model_dump()
        kind = PlanKind(fields.pop("kind"))
        plans.append(
            BenefitsPlan(
                user_id=document.user_id,
                document_id=document.id,
                position=position,
                kind=kind,
                **fields,
            )
        )
    return plans


def _save_retirement(session: UserSession, user_id: uuid.UUID, values: RetirementValues) -> None:
    """Write the confirmed match and vesting; every other profile field is kept
    (spec 013 rule 13)."""
    columns = {
        # jsonb holds JSON: percentages as two-place strings, as PUT /profile writes them.
        "match_tiers": [tier.model_dump(mode="json") for tier in values.match_tiers],
        "vesting_years": values.vesting_years,
    }
    session.execute(
        insert(Profile)
        .values(user_id=user_id, **columns)
        .on_conflict_do_update(index_elements=[Profile.user_id], set_=columns)
    )


def _chunks(document: Document) -> list[BenefitsChunk]:
    """Retrieval chunks of the redacted text the user reviewed (spec 005 rule 22)."""
    if document.proposal is None:
        return []
    text = benefits_text(Proposal.stored(document.proposal, document.type.value))
    return [
        BenefitsChunk(
            user_id=document.user_id, document_id=document.id, chunk_index=index, text=chunk
        )
        for index, chunk in enumerate(chunk_words(text))
    ]
