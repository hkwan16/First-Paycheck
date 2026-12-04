"""``POST /decisions`` queues ``explain.write``, and the job writes the
explanation the way ``POST /explain`` does (spec 008 rule 20a, issue 266)."""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Connection, text

from app.config import Settings
from app.db import user_session_for
from app.decision_effects import queue_explanation
from db.enums import JobKind
from db.models import Decision
from jobs import queue
from jobs.context import Services
from jobs.handlers import explain_write
from jobs.worker import Worker
from llm.gateway import REFUSAL_REPLY, ScriptedGateway, ScriptStep
from retrieval.context import STUB_DIFFERS_NOTE
from tests.conftest import FixtureUser
from tests.integration.test_explain import EXAMPLE_1, ISSUE_132, confirm_stub
from tests.rls.test_cross_user import EMERGENCY_FUND_INPUTS
from verify.flow import Attempt

Client = Callable[[FixtureUser], TestClient]

# None: the fake's own draft, which states the facts and verifies.
GOOD = None


@pytest.fixture
def empty_queue(db_connection: Connection, seeded_citations: Connection) -> Connection:
    db_connection.execute(text("DELETE FROM jobs"))
    return db_connection


def save(
    client: TestClient,
    inputs: dict[str, Any],
    *,
    calculator: str = "k401_match",
    route: str = "/calc/401k-match",
    supersedes_id: str | None = None,
) -> dict[str, Any]:
    result = client.post(route, json=inputs)
    assert result.status_code == 200, result.text
    saved = client.post(
        "/decisions",
        json={
            "calculator": calculator,
            "inputs": inputs,
            "result": result.json(),
            "supersedes_id": supersedes_id,
        },
    )
    assert saved.status_code == 201, saved.text
    body: dict[str, Any] = saved.json()
    return body


def job(connection: Connection, job_id: str) -> dict[str, Any]:
    row = connection.execute(
        text(
            "SELECT kind::text, status::text, payload, result, user_id, idempotency_key"
            " FROM jobs WHERE id = :id"
        ),
        {"id": job_id},
    ).one()
    return dict(row._mapping)


def worker_with(connection: Connection, *script: ScriptStep) -> tuple[Worker, ScriptedGateway]:
    gateway = ScriptedGateway(
        Settings(_env_file=None, llm_fake=True), script=script, bind=connection
    )
    worker = Worker(
        services=Services(explainer=gateway), queue_bind=connection, user_bind=connection
    )
    return worker, gateway


def explanation_rows(connection: Connection, decision_id: str) -> list[tuple[bool, bool]]:
    return [
        (row.verified, row.fallback)
        for row in connection.execute(
            text(
                "SELECT verified, fallback FROM explanations WHERE decision_id = :d"
                " ORDER BY created_at, attempt"
            ),
            {"d": decision_id},
        )
    ]


def test_saving_a_decision_queues_its_explanation(
    empty_queue: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    saved = save(client_as(user_a), EXAMPLE_1)
    assert saved["explain_job_id"] is not None
    assert job(empty_queue, saved["explain_job_id"]) == {
        "kind": "explain.write",
        "status": "queued",
        "payload": {"decision_id": saved["decision_id"]},
        "result": None,
        "user_id": user_a.id,
        "idempotency_key": f"explain.write:{saved['decision_id']}",
    }
    # The job is the user's own: the route that follows it answers.
    polled = client_as(user_a).get(f"/jobs/{saved['explain_job_id']}")
    assert polled.status_code == 200
    assert (polled.json()["kind"], polled.json()["status"]) == ("explain.write", "queued")
    # The decision names its job on every read, so a reloaded page can follow it.
    one = client_as(user_a).get(f"/decisions/{saved['decision_id']}").json()
    assert one["explain_job_id"] == saved["explain_job_id"]
    [item] = client_as(user_a).get("/decisions").json()["items"]
    assert item["current"]["explain_job_id"] == saved["explain_job_id"]


def test_the_job_writes_a_verified_explanation(
    empty_queue: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    confirm_stub(empty_queue, user_a)
    client = client_as(user_a)
    saved = save(client, ISSUE_132)
    assert client.get(f"/decisions/{saved['decision_id']}/explanation").status_code == 404

    worker, gateway = worker_with(empty_queue, GOOD)
    assert worker.run_once() is True
    finished = job(empty_queue, saved["explain_job_id"])
    assert finished["status"] == "succeeded"
    assert finished["result"] == {
        "status": "written",
        "explanation_id": finished["result"]["explanation_id"],
        "verified": True,
        "fallback": False,
        "attempts": 1,
    }
    out = client.get(f"/decisions/{saved['decision_id']}/explanation")
    assert out.status_code == 200, out.text
    body = out.json()
    assert (body["id"], body["verified"], body["fallback"], body["stale"]) == (
        finished["result"]["explanation_id"],
        True,
        False,
        False,
    )
    assert body["prompt_version"] == "explain/v6"
    assert body["citations"]
    # Written from what the newest stub shows (rule 7a), as the route's run is.
    [content] = gateway.contents
    context = json.loads(str(content))["context"]
    assert context["facts"][:2] == [
        {"label": "Contribution rate you chose", "value": "5%"},
        {"label": "401(k) contribution rate your latest pay stub shows", "value": "3%"},
    ]
    assert STUB_DIFFERS_NOTE in context["notes"]


def test_a_decision_explained_by_hand_is_not_written_again(
    empty_queue: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    client = client_as(user_a)
    saved = save(client, EXAMPLE_1)
    # The person opened the Why page and asked before the worker got there.
    worker, _ = worker_with(empty_queue, GOOD)
    written = client.post("/explain", json={"decision_id": saved["decision_id"]})
    assert written.status_code == 200, written.text

    assert worker.run_once() is True
    finished = job(empty_queue, saved["explain_job_id"])
    assert finished["status"] == "succeeded"
    assert finished["result"] == {"status": "current", "explanation_id": written.json()["id"]}
    assert explanation_rows(empty_queue, saved["decision_id"]) == [(True, False)]


def test_saving_twice_quickly_writes_one_explanation(
    empty_queue: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    client = client_as(user_a)
    first = save(client, EXAMPLE_1)
    second = save(
        client, {**EXAMPLE_1, "contribution_pct": "5"}, supersedes_id=first["decision_id"]
    )
    assert first["explain_job_id"] != second["explain_job_id"]

    # One good draft is all the script holds: a second model call would fail the job.
    worker, gateway = worker_with(empty_queue, GOOD)
    assert worker.run_once() is True
    assert worker.run_once() is True
    assert worker.run_once() is False
    assert job(empty_queue, first["explain_job_id"])["result"] == {
        "status": "skipped",
        "reason": "replaced",
    }
    assert job(empty_queue, second["explain_job_id"])["result"]["status"] == "written"
    assert len(gateway.contents) == 1
    assert explanation_rows(empty_queue, first["decision_id"]) == []
    assert explanation_rows(empty_queue, second["decision_id"]) == [(True, False)]
    # The replaced version's page says none was written before it was replaced.
    assert client.get(f"/decisions/{first['decision_id']}/explanation").status_code == 404


def test_a_save_during_the_model_call_does_not_explain_the_replaced_decision(
    empty_queue: Connection,
    client_as: Client,
    user_a: FixtureUser,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client = client_as(user_a)
    first = save(client, EXAMPLE_1)
    worker, _ = worker_with(empty_queue, GOOD)
    draft = explain_write.run_explain

    def save_while_drafting(*args: Any, **kwargs: Any) -> list[Attempt]:
        save(client, {**EXAMPLE_1, "contribution_pct": "5"}, supersedes_id=first["decision_id"])
        return draft(*args, **kwargs)

    monkeypatch.setattr(explain_write, "run_explain", save_while_drafting)
    assert worker.run_once() is True
    assert job(empty_queue, first["explain_job_id"])["result"] == {
        "status": "skipped",
        "reason": "replaced",
    }
    assert explanation_rows(empty_queue, first["decision_id"]) == []


def test_a_manual_explanation_during_the_model_call_is_not_stored_twice(
    empty_queue: Connection,
    client_as: Client,
    user_a: FixtureUser,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client = client_as(user_a)
    saved = save(client, EXAMPLE_1)
    worker, _ = worker_with(empty_queue, GOOD)
    draft = explain_write.run_explain
    manually_written: list[str] = []

    def explain_while_drafting(*args: Any, **kwargs: Any) -> list[Attempt]:
        response = client.post("/explain", json={"decision_id": saved["decision_id"]})
        assert response.status_code == 200, response.text
        manually_written.append(response.json()["id"])
        return draft(*args, **kwargs)

    monkeypatch.setattr(explain_write, "run_explain", explain_while_drafting)
    assert worker.run_once() is True
    assert job(empty_queue, saved["explain_job_id"])["result"] == {
        "status": "current",
        "explanation_id": manually_written[0],
    }
    assert explanation_rows(empty_queue, saved["decision_id"]) == [(True, False)]


def test_a_refusal_ends_in_the_fallback(
    empty_queue: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    client = client_as(user_a)
    saved = save(client, EXAMPLE_1)
    worker, _ = worker_with(empty_queue, REFUSAL_REPLY)
    assert worker.run_once() is True
    finished = job(empty_queue, saved["explain_job_id"])
    assert finished["status"] == "succeeded"
    assert (finished["result"]["status"], finished["result"]["fallback"]) == ("written", True)
    assert explanation_rows(empty_queue, saved["decision_id"]) == [(False, True)]
    body = client.get(f"/decisions/{saved['decision_id']}/explanation").json()
    assert (body["fallback"], body["prompt_version"]) == (True, "fallback/v6")
    # The refusal is in the ledger, as on the route.
    statuses = empty_queue.execute(
        text("SELECT status::text FROM llm_calls WHERE user_id = :u AND purpose = 'explain'"),
        {"u": user_a.id},
    ).scalars()
    assert list(statuses) == ["refusal"]


def test_without_a_model_nothing_is_written(
    empty_queue: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    client = client_as(user_a)
    saved = save(client, EXAMPLE_1)
    worker = Worker(services=Services(), queue_bind=empty_queue, user_bind=empty_queue)
    assert worker.run_once() is True
    finished = job(empty_queue, saved["explain_job_id"])
    assert (finished["status"], finished["result"]) == ("succeeded", {"status": "no_model"})
    assert explanation_rows(empty_queue, saved["decision_id"]) == []
    assert client.get(f"/decisions/{saved['decision_id']}/explanation").status_code == 404


def test_an_emergency_fund_queues_nothing(
    empty_queue: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    saved = save(
        client_as(user_a),
        EMERGENCY_FUND_INPUTS,
        calculator="emergency_fund",
        route="/calc/emergency-fund",
    )
    assert saved["explain_job_id"] is None
    count = empty_queue.execute(text("SELECT count(*) FROM jobs")).scalar_one()
    assert count == 0
    one = client_as(user_a).get(f"/decisions/{saved['decision_id']}").json()
    assert one["explain_job_id"] is None


def test_a_repeated_save_queues_one_job(
    empty_queue: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    saved = save(client_as(user_a), EXAMPLE_1)
    with user_session_for(user_a.id, bind=empty_queue) as session:
        decision = session.get(Decision, uuid.UUID(saved["decision_id"]))
        assert decision is not None
        again = queue_explanation(session, decision)
    assert str(again) == saved["explain_job_id"]
    count = empty_queue.execute(
        text("SELECT count(*) FROM jobs WHERE kind = :kind"), {"kind": JobKind.EXPLAIN_WRITE.value}
    ).scalar_one()
    assert count == 1


def test_a_job_for_a_decision_that_is_gone_is_skipped(
    empty_queue: Connection, user_a: FixtureUser
) -> None:
    with user_session_for(user_a.id, bind=empty_queue) as session:
        job_id = queue.enqueue(
            session,
            user_id=user_a.id,
            kind=JobKind.EXPLAIN_WRITE,
            payload={"decision_id": str(uuid.uuid4())},
        )
    worker, gateway = worker_with(empty_queue, GOOD)
    assert worker.run_once() is True
    assert job(empty_queue, str(job_id))["result"] == {
        "status": "skipped",
        "reason": "decision_missing",
    }
    assert gateway.contents == []
