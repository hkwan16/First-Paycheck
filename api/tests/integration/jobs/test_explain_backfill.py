"""The tick queues ``explain.write`` for every current decision that never got an
explanation (spec 008 rule 20a, issue 283): decisions saved before the job
existed, once each, a bounded number per tick."""

from __future__ import annotations

import datetime as dt
import uuid
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Connection, text

from app.db import user_session_for
from app.explain_jobs import explain_idempotency_key
from db.enums import CalculatorKind
from db.models import Explanation
from jobs import scheduler
from jobs.context import Services
from jobs.worker import Worker
from tests.conftest import FixtureUser
from tests.integration.jobs.test_explain_write import GOOD, save, worker_with
from tests.integration.test_explain import EXAMPLE_1
from tests.rls.test_cross_user import EMERGENCY_FUND_INPUTS
from tests.support.factories import make_decision

Client = Callable[[FixtureUser], TestClient]

NOW = dt.datetime(2026, 11, 30, 12, 0, tzinfo=dt.UTC)
# Saved before issue 266 shipped: no job was queued for these.
DAY_1 = dt.datetime(2026, 11, 1, 9, 0, tzinfo=dt.UTC)
DAY_2 = DAY_1 + dt.timedelta(days=1)
DAY_3 = DAY_1 + dt.timedelta(days=2)


@pytest.fixture
def empty_queue(db_connection: Connection, seeded_citations: Connection) -> Connection:
    db_connection.execute(text("DELETE FROM jobs"))
    return db_connection


def old_decision(
    connection: Connection,
    user: FixtureUser,
    *,
    created_at: dt.datetime,
    calculator: CalculatorKind = CalculatorKind.K401_MATCH,
    inputs: dict[str, Any] | None = None,
    result: dict[str, Any] | None = None,
    version: int = 1,
    supersedes_id: uuid.UUID | None = None,
) -> uuid.UUID:
    """A decision written straight to the table, as every decision was before
    ``POST /decisions`` queued the job: no ``explain.write`` row names it."""
    return make_decision(
        connection,
        user.id,
        calculator,
        inputs if inputs is not None else dict(EXAMPLE_1),
        result=result,
        created_at=created_at,
        version=version,
        supersedes_id=supersedes_id,
    )


def explained(
    connection: Connection, user: FixtureUser, decision_id: uuid.UUID, *, verified: bool
) -> None:
    """One explanation row, written by hand: what the backfill looks for is any row."""
    with user_session_for(user.id, bind=connection) as session:
        session.add(
            Explanation(
                user_id=user.id,
                decision_id=decision_id,
                attempt=1,
                retries=0,
                concept="The match",
                text="Your employer matches part of what you put in.",
                numbers=[],
                what_ifs=[],
                citations=[],
                prompt_version="explain/v5" if verified else "fallback/v5",
                verified=verified,
                fallback=not verified,
                verification={},
                context_digest="0" * 64,
            )
        )
        session.flush()


def explain_jobs(connection: Connection) -> list[dict[str, Any]]:
    """Every ``explain.write`` job, by user then key: a test is one transaction, so
    every row shares a ``created_at`` and that order would say nothing."""
    rows = connection.execute(
        text(
            "SELECT user_id, idempotency_key, payload, status::text FROM jobs"
            " WHERE kind = 'explain.write' ORDER BY user_id, idempotency_key"
        )
    )
    return [dict(row._mapping) for row in rows]


def keys(connection: Connection) -> set[str]:
    return {job["idempotency_key"] for job in explain_jobs(connection)}


def test_the_tick_queues_one_job_per_unexplained_current_decision(
    empty_queue: Connection, user_a: FixtureUser, user_b: FixtureUser
) -> None:
    a = old_decision(empty_queue, user_a, created_at=DAY_1)
    b = old_decision(empty_queue, user_b, created_at=DAY_2)

    first = scheduler.tick(bind=empty_queue, now=NOW)
    assert first["explanations_queued"] == 2
    assert first["errors"] == {}
    assert explain_jobs(empty_queue) == [
        {
            "user_id": user_a.id,
            "idempotency_key": explain_idempotency_key(a),
            "payload": {"decision_id": str(a)},
            "status": "queued",
        },
        {
            "user_id": user_b.id,
            "idempotency_key": explain_idempotency_key(b),
            "payload": {"decision_id": str(b)},
            "status": "queued",
        },
    ]

    # The key is the save's own, so a second tick finds every job already there.
    assert scheduler.tick(bind=empty_queue, now=NOW)["explanations_queued"] == 0
    assert len(explain_jobs(empty_queue)) == 2


def test_the_backfill_skips_explained_replaced_queued_and_unexplained_decisions(
    empty_queue: Connection, client_as: Client, user_a: FixtureUser, user_b: FixtureUser
) -> None:
    # A's 401(k): v1 was replaced by v2, and neither has an explanation.
    v1 = old_decision(empty_queue, user_a, created_at=DAY_1)
    v2 = old_decision(
        empty_queue,
        user_a,
        created_at=DAY_2,
        inputs={**EXAMPLE_1, "contribution_pct": "5"},
        version=2,
        supersedes_id=v1,
    )
    # A's W-4 has a fallback explanation; the person can ask again (rule 20).
    w4 = old_decision(empty_queue, user_a, created_at=DAY_2, calculator=CalculatorKind.W4)
    explained(empty_queue, user_a, w4, verified=False)
    # B's 401(k) was saved through the API, so its job is already queued.
    saved = save(client_as(user_b), EXAMPLE_1)
    # B's health plan has a verified explanation; B's emergency fund is never explained.
    health = old_decision(
        empty_queue, user_b, created_at=DAY_3, calculator=CalculatorKind.HEALTH_PLANS
    )
    explained(empty_queue, user_b, health, verified=True)
    old_decision(
        empty_queue,
        user_b,
        created_at=DAY_3,
        calculator=CalculatorKind.EMERGENCY_FUND,
        inputs=dict(EMERGENCY_FUND_INPUTS),
    )

    assert scheduler.tick(bind=empty_queue, now=NOW)["explanations_queued"] == 1
    assert [(j["user_id"], j["idempotency_key"]) for j in explain_jobs(empty_queue)] == [
        (user_a.id, explain_idempotency_key(v2)),
        (user_b.id, f"explain.write:{saved['decision_id']}"),
    ]

    # B's job ends without a model, writing nothing: a finished job with the
    # key still counts, so the tick does not queue it again.
    Worker(services=Services(), queue_bind=empty_queue, user_bind=empty_queue).run_once()
    statuses = {j["idempotency_key"]: j["status"] for j in explain_jobs(empty_queue)}
    assert statuses[f"explain.write:{saved['decision_id']}"] == "succeeded"
    assert scheduler.tick(bind=empty_queue, now=NOW)["explanations_queued"] == 0
    assert len(explain_jobs(empty_queue)) == 2


def test_the_backfill_is_bounded_per_tick_oldest_first(
    empty_queue: Connection, user_a: FixtureUser, user_b: FixtureUser
) -> None:
    assert scheduler.EXPLAIN_BACKFILL_PER_TICK == 20
    oldest = old_decision(empty_queue, user_a, created_at=DAY_1)
    middle = old_decision(empty_queue, user_b, created_at=DAY_2)
    newest = old_decision(empty_queue, user_a, created_at=DAY_3, calculator=CalculatorKind.W4)

    assert scheduler.queue_explanation_backfill(empty_queue, limit=2) == 2
    first_two = {explain_idempotency_key(oldest), explain_idempotency_key(middle)}
    assert keys(empty_queue) == first_two
    assert scheduler.queue_explanation_backfill(empty_queue, limit=2) == 1
    assert keys(empty_queue) == first_two | {explain_idempotency_key(newest)}
    assert scheduler.queue_explanation_backfill(empty_queue, limit=2) == 0


def test_a_backfilled_job_writes_the_explanation(
    empty_queue: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    client = client_as(user_a)
    result = client.post("/calc/401k-match", json=EXAMPLE_1)
    assert result.status_code == 200, result.text
    decision_id = old_decision(empty_queue, user_a, created_at=DAY_1, result=result.json())
    assert client.get(f"/decisions/{decision_id}/explanation").status_code == 404
    # The index can follow the job only once the decision names it.
    [item] = client.get("/decisions").json()["items"]
    assert item["current"]["explain_job_id"] is None

    assert scheduler.queue_explanation_backfill(empty_queue, limit=20) == 1
    [queued] = explain_jobs(empty_queue)
    [item] = client.get("/decisions").json()["items"]
    job_id = item["current"]["explain_job_id"]
    assert job_id is not None
    assert client.get(f"/jobs/{job_id}").json()["status"] == "queued"
    assert queued["payload"] == {"decision_id": str(decision_id)}

    worker, gateway = worker_with(empty_queue, GOOD)
    assert worker.run_once() is True
    finished = client.get(f"/jobs/{job_id}").json()
    assert (finished["status"], finished["result"]["status"]) == ("succeeded", "written")
    assert len(gateway.contents) == 1
    body = client.get(f"/decisions/{decision_id}/explanation").json()
    assert (body["verified"], body["fallback"], body["stale"]) == (True, False, False)


@pytest.mark.parametrize(("source", "status"), [("save", "dead"), ("backfill", "succeeded")])
def test_pruning_an_attempt_does_not_backfill_it_again(
    empty_queue: Connection,
    client_as: Client,
    user_a: FixtureUser,
    source: str,
    status: str,
) -> None:
    """A job without explanation still counts after 30-day retention."""
    if source == "save":
        decision_id = uuid.UUID(save(client_as(user_a), EXAMPLE_1)["decision_id"])
    else:
        decision_id = old_decision(empty_queue, user_a, created_at=DAY_1)
        assert scheduler.queue_explanation_backfill(empty_queue, limit=20) == 1
    [job] = explain_jobs(empty_queue)
    assert job["idempotency_key"] == explain_idempotency_key(decision_id)
    empty_queue.execute(
        text(
            "UPDATE jobs SET status = CAST(:status AS job_status), finished_at = :finished"
            " WHERE idempotency_key = :key"
        ),
        {
            "status": status,
            "finished": NOW - dt.timedelta(days=31),
            "key": job["idempotency_key"],
        },
    )
    tick = scheduler.tick(bind=empty_queue, now=NOW)
    assert tick["errors"] == {}
    assert tick["pruned_jobs"] == 1
    assert tick["explanations_queued"] == 0
    assert explain_jobs(empty_queue) == []
    assert scheduler.tick(bind=empty_queue, now=NOW)["explanations_queued"] == 0


def test_attempt_marker_is_owned_by_the_decision_user(
    empty_queue: Connection, client_as: Client, user_a: FixtureUser, user_b: FixtureUser
) -> None:
    decision_id = uuid.UUID(save(client_as(user_a), EXAMPLE_1)["decision_id"])
    with user_session_for(user_a.id, bind=empty_queue) as session:
        assert session.execute(
            text("SELECT decision_id FROM explanation_job_attempts")
        ).scalars().all() == [decision_id]
    with user_session_for(user_b.id, bind=empty_queue) as session:
        assert (
            session.execute(text("SELECT decision_id FROM explanation_job_attempts"))
            .scalars()
            .all()
            == []
        )
