"""What an explanation is written from and how its rows are stored (spec 008
rules 7, 15-16, 19-20), shared by ``POST /explain`` and the ``explain.write``
job (rule 20a).

Everything here reads or builds rows inside the caller's user session, under
RLS; the model call itself is ``verify/flow.py:run_explain``, which the
callers run with no session open (rule 21).
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import AppError
from app.routers.pay_stubs import pay_stub_rate, pay_stub_withholding
from db.enums import CalculatorKind
from db.models import Decision, Explanation
from db.pay_stubs import newest_pay_stub
from llm.gateway import EXPLAIN_PROMPT
from llm.prompts import load_prompt
from retrieval import benefits_search
from retrieval.citations import Citation, for_calculator
from retrieval.context import BENEFITS_PASSAGES, BENEFITS_QUERIES, ExplainSetup, explain_setup
from verify.fallback import FALLBACK_VERSION
from verify.flow import Attempt

__all__ = [
    "UNAVAILABLE_MESSAGE",
    "benefits_query",
    "current_setup",
    "decision_citations",
    "explanation_rows",
    "is_explainable",
    "is_stale",
    "latest_explanation",
    "tax_year",
]

# Rule 22a: a sentence for people. Only the emergency fund has no query (spec 011 rule 18).
UNAVAILABLE_MESSAGE = (
    "An emergency fund decision has no written explanation: no tax rule applies, so the"
    " calculator's result is the whole answer."
)


def is_explainable(calculator: str) -> bool:
    """A calculator with a benefits query is one ``POST /explain`` explains."""
    return CalculatorKind(calculator) in BENEFITS_QUERIES


def benefits_query(decision: Decision) -> str:
    """The calculator's benefits query; a calculator without one has no explanation."""
    query = BENEFITS_QUERIES.get(CalculatorKind(decision.calculator))
    if query is None:
        raise AppError(UNAVAILABLE_MESSAGE, code="explanation_unavailable", status_code=422)
    return query


def tax_year(decision: Decision) -> int:
    return int(decision.inputs["tax_year"])


def decision_citations(session: Session, decision: Decision) -> list[Citation]:
    """The seed IRS passages for the decision's calculator and tax year (rule 5)."""
    return for_calculator(session, decision.calculator, tax_year(decision))


def current_setup(session: Session, decision: Decision, citations: list[Citation]) -> ExplainSetup:
    """What a run would be given now, from reads only (rules 7, 7a, 7b and 19a):
    the benefits passages, what the newest stub shows and the decision's
    ``citations``. A calculator that is not explained is 422
    ``explanation_unavailable``."""
    query = benefits_query(decision)
    passages = benefits_search.search(session, decision.user_id, query, BENEFITS_PASSAGES)
    inputs: dict[str, Any] = decision.inputs
    result: dict[str, Any] = decision.result
    # What payroll does now, beside what the decision chose: the 401(k) rate going
    # in (rule 7a) and the federal income tax withheld (rule 7b), from one read.
    stub = newest_pay_stub(session)
    return explain_setup(
        decision.calculator,
        inputs,
        result,
        citations,
        passages,
        pay_stub_pct=pay_stub_rate(stub),
        pay_stub_withholding_cents=pay_stub_withholding(stub, int(inputs["pay_periods_per_year"])),
    )


def _version(*, fallback: bool) -> str:
    """The ``prompt_version`` a run writes now on a draft or on its fallback (rule 16)."""
    return FALLBACK_VERSION if fallback else load_prompt(*EXPLAIN_PROMPT).version


def is_stale(row: Explanation, setup: ExplainSetup) -> bool:
    """Rule 19a: written from another context (or an unknown one, before 0019) or
    by another prompt or fallback version than a run would use now."""
    return row.context_digest != setup.digest or row.prompt_version != _version(
        fallback=row.fallback
    )


def latest_explanation(
    session: Session, decision_id: uuid.UUID, *, verified: bool
) -> Explanation | None:
    """Rule 19: the row with the greatest (created_at, attempt); with ``verified``,
    among the verified rows only."""
    statement = select(Explanation).where(Explanation.decision_id == decision_id)
    if verified:
        statement = statement.where(Explanation.verified)
    return session.scalars(
        statement.order_by(Explanation.created_at.desc(), Explanation.attempt.desc()).limit(1)
    ).first()


def _row(user_id: uuid.UUID, decision_id: uuid.UUID, attempt: Attempt, digest: str) -> Explanation:
    draft = attempt.draft
    return Explanation(
        user_id=user_id,
        decision_id=decision_id,
        attempt=attempt.attempt,
        retries=attempt.retries,
        concept=draft.concept,
        text=draft.text,
        numbers=[claim.model_dump(mode="json") for claim in draft.numbers],
        what_ifs=list(draft.what_ifs),
        citations=list(draft.citation_keys),
        prompt_version=_version(fallback=attempt.fallback),
        verified=attempt.verified,
        fallback=attempt.fallback,
        verification=attempt.verification.as_json(),
        context_digest=digest,
    )


def explanation_rows(
    user_id: uuid.UUID, decision_id: uuid.UUID, attempts: Sequence[Attempt], digest: str
) -> list[Explanation]:
    """One row per attempt of a run (rule 16), each with the digest of the context
    the run was given (rule 19a); the last is the run's final row."""
    return [_row(user_id, decision_id, attempt, digest) for attempt in attempts]
