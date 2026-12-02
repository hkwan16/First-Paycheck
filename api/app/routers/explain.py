"""Explanations of saved decisions (spec 008 rules 15-23).

``POST /explain`` reads the decision and its context in one short user
session, runs the draft-verify-retry flow with no transaction open, then
writes every attempt in a second session. Nothing is shown unverified: the
final row is either a verified draft or the code-written fallback. The
``explain.write`` job (``jobs/handlers/explain_write.py``) runs the same flow
when a decision is saved (rule 20a); what the two share is ``app/explanations.py``.

Every row stores the digest of the context it was written from; a read
rebuilds the context the decision would be explained from now and reports the
row ``stale`` when the two differ (rule 19a, issue 161).
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app import ratelimit
from app.auth import CurrentUser
from app.deps import LlmGateway, Now, UserSession, UserSessions
from app.errors import NotFound, error_responses
from app.explanations import (
    benefits_query,
    current_setup,
    decision_citations,
    explanation_rows,
    is_stale,
    latest_explanation,
)
from app.types import UtcDateTime
from db.models import Decision, Explanation
from llm.schemas import NumberClaim
from retrieval.citations import Citation, by_key
from verify.flow import run_explain

__all__ = ["CitationOut", "ExplanationOut", "router"]

router = APIRouter(tags=["explain"])


class ExplainIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision_id: uuid.UUID
    # Draft a new explanation even when a verified one exists.
    force: bool = False


class CitationOut(BaseModel):
    key: str
    title: str
    url: str
    passage: str
    source: str


class VerificationOut(BaseModel):
    numbers_checked: int
    numbers_unmatched: list[str]
    citations_checked: int
    citations_unknown: list[str]
    has_citation: bool
    # Sentences that said a cost is zero where none may be (rule 14a); rows
    # written before it have none.
    zero_cost_claims: list[str] = Field(default_factory=list)


class ExplanationOut(BaseModel):
    id: uuid.UUID
    decision_id: uuid.UUID
    concept: str
    text: str
    numbers: list[NumberClaim]
    what_ifs: list[str]
    citations: list[CitationOut]
    verified: bool
    fallback: bool
    attempt: int
    retries: int
    prompt_version: str
    verification: VerificationOut
    # Written from facts that have changed since (rule 19a): shown as it was
    # written, and offered to be written again.
    stale: bool
    created_at: UtcDateTime


def _decision(session: Session, decision_id: uuid.UUID) -> Decision:
    decision = session.get(Decision, decision_id)
    if decision is None:
        raise NotFound("Decision not found")
    return decision


def _out(
    row: Explanation, decision_id: uuid.UUID, citations: list[Citation], *, stale: bool
) -> ExplanationOut:
    return ExplanationOut(
        id=row.id,
        decision_id=decision_id,
        concept=row.concept,
        text=row.text,
        numbers=[NumberClaim.model_validate(claim) for claim in row.numbers],
        what_ifs=list(row.what_ifs),
        citations=[
            CitationOut(
                key=citation.key,
                title=citation.title,
                url=citation.url,
                passage=citation.passage,
                source=citation.source,
            )
            for citation in by_key(citations, row.citations)
        ],
        verified=row.verified,
        fallback=row.fallback,
        attempt=row.attempt,
        retries=row.retries,
        prompt_version=row.prompt_version,
        verification=VerificationOut.model_validate(row.verification),
        stale=stale,
        created_at=row.created_at,
    )


@router.post("/explain", responses=error_responses(401, 404, 422, 429, 503))
def explain(
    body: ExplainIn, user: CurrentUser, sessions: UserSessions, gateway: LlmGateway, now: Now
) -> ExplanationOut:
    """Explain a decision; returns the stored verified explanation while it is
    current, unless ``force`` (rule 20)."""
    with sessions() as session:
        decision = _decision(session, body.decision_id)
        # An emergency fund is 422 before its missing tax year is read (spec 011 rule 18).
        benefits_query(decision)
        citations = decision_citations(session, decision)
        setup = current_setup(session, decision, citations)
        if not body.force:
            existing = latest_explanation(session, decision.id, verified=True)
            if existing is not None and not is_stale(existing, setup):
                return _out(existing, decision.id, citations, stale=False)
        # A run is about to start: a missing model is 503 before it counts, and
        # a refused run rolls its increment back with this session (rule 22).
        model = gateway()
        ratelimit.consume(session, user.id, ratelimit.EXPLAIN_RUNS, now=now)
    # The model call runs with no session open (rule 21).
    attempts = run_explain(
        model,
        user.id,
        setup.context,
        setup.allowed_numbers,
        setup.citation_keys,
        setup.fallback,
    )
    with sessions() as session:
        rows = explanation_rows(user.id, decision.id, attempts, setup.digest)
        session.add_all(rows)
        session.flush()
        return _out(rows[-1], decision.id, citations, stale=False)


@router.get("/decisions/{decision_id}/explanation", responses=error_responses(401, 404))
def get_explanation(decision_id: uuid.UUID, session: UserSession) -> ExplanationOut:
    """The decision's latest explanation, ``stale`` when written from other facts
    than it would be now (rule 19a); 404 when it has none."""
    decision = _decision(session, decision_id)
    row = latest_explanation(session, decision.id, verified=False)
    if row is None:
        raise NotFound("This decision has no explanation yet.")
    citations = decision_citations(session, decision)
    setup = current_setup(session, decision, citations)
    return _out(row, decision.id, citations, stale=is_stale(row, setup))
