"""``explain.write``: write a saved decision's explanation (spec 008 rule 20a).

``POST /decisions`` queues one per decision the route explains. The job runs
the flow ``POST /explain`` runs, through the same functions: the decision and
its context are read in one short user session, the drafts are made and
checked with no transaction open (rule 21), and every attempt is stored in a
second session with the digest of the context it was written from (rules 16
and 19a). It writes only when a run is due by rule 20: a decision whose
latest verified explanation is current, one a newer version has replaced, one
that is gone, or a calculator the route does not explain is left alone, so a
retry, a person who already clicked "Write the explanation" and two quick
saves never pay for a second run. A worker with no model writes nothing.
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import exists, select

from app.explanations import (
    current_setup,
    decision_citations,
    explanation_rows,
    is_explainable,
    is_stale,
    latest_explanation,
)
from db.models import Decision
from jobs.context import JobContext
from verify.flow import run_explain

NO_MODEL: dict[str, Any] = {"status": "no_model"}


def parse_payload(payload: dict[str, Any]) -> uuid.UUID:
    """``{"decision_id": "<uuid>"}``; anything else raises."""
    try:
        return uuid.UUID(str(payload["decision_id"]))
    except (KeyError, ValueError):
        raise ValueError("decision_id is missing or not a uuid") from None


def _skipped(reason: str) -> dict[str, Any]:
    return {"status": "skipped", "reason": reason}


def run(ctx: JobContext) -> dict[str, Any]:
    decision_id = parse_payload(ctx.job.payload)
    with ctx.user_session() as session:
        decision = session.get(Decision, decision_id)
        if decision is None:
            return _skipped("decision_missing")
        if not is_explainable(decision.calculator):
            return _skipped("not_explainable")
        # Rule 19c: a replaced version keeps what it had; it gets nothing new.
        replaced = session.scalar(select(exists().where(Decision.supersedes_id == decision.id)))
        if replaced:
            return _skipped("replaced")
        citations = decision_citations(session, decision)
        setup = current_setup(session, decision, citations)
        existing = latest_explanation(session, decision.id, verified=True)
        if existing is not None and not is_stale(existing, setup):
            return {"status": "current", "explanation_id": str(existing.id)}
    drafter = ctx.services.explainer
    if drafter is None:
        return NO_MODEL
    ctx.progress(10)
    # The model call runs with no session open (rule 21); a gateway error ends
    # in the fallback inside the flow, as on the route.
    attempts = run_explain(
        drafter,
        ctx.user_id,
        setup.context,
        setup.allowed_numbers,
        setup.citation_keys,
        setup.fallback,
    )
    ctx.progress(90)
    with ctx.user_session() as session:
        decision = session.get(Decision, decision_id)
        if decision is None:
            return _skipped("decision_missing")
        if session.scalar(select(exists().where(Decision.supersedes_id == decision.id))):
            return _skipped("replaced")
        existing = latest_explanation(session, decision.id, verified=True)
        if existing is not None and not is_stale(existing, setup):
            return {"status": "current", "explanation_id": str(existing.id)}
        rows = explanation_rows(ctx.user_id, decision_id, attempts, setup.digest)
        session.add_all(rows)
        session.flush()
        final = rows[-1]
        return {
            "status": "written",
            "explanation_id": str(final.id),
            "verified": final.verified,
            "fallback": final.fallback,
            "attempts": len(rows),
        }
