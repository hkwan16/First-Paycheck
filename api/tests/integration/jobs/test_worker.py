"""The worker loop: claim, run the handler as the job's user, record the outcome."""

from __future__ import annotations

import json
import logging
import os
import signal
import subprocess
import sys
import threading
import time
import uuid
from collections.abc import Callable, Mapping
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Connection, Engine, text

from app.config import REPO_ROOT
from app.db import user_session_for
from app.logs import JsonFormatter
from db.enums import JobKind
from jobs import queue
from jobs.context import JobContext, Services
from jobs.errors import RetryLater
from jobs.registry import Handler, default_handlers
from jobs.worker import Worker
from tests.conftest import USER_A, FixtureUser
from tests.support.database import upgrade


def enqueue(
    connection: Connection,
    user: FixtureUser,
    kind: JobKind,
    payload: Mapping[str, Any] | None = None,
) -> uuid.UUID:
    with user_session_for(user.id, bind=connection) as session:
        return queue.enqueue(
            session, user_id=user.id, kind=kind, payload=payload if payload else {"n": 1}
        )


def job(connection: Connection, job_id: uuid.UUID) -> dict[str, Any]:
    row = connection.execute(
        text("SELECT status, result, last_error, attempts FROM jobs WHERE id = :id"),
        {"id": job_id},
    ).one()
    return dict(row._mapping)


def worker_for(connection: Connection, handlers: Mapping[JobKind, Handler]) -> Worker:
    return Worker(
        handlers=handlers, services=Services(), queue_bind=connection, user_bind=connection
    )


@pytest.fixture
def empty_queue(db_connection: Connection) -> Connection:
    db_connection.execute(text("DELETE FROM jobs"))
    return db_connection


def test_handler_runs_as_the_jobs_user(empty_queue: Connection, user_a: FixtureUser) -> None:
    seen: dict[str, Any] = {}

    def handler(ctx: JobContext) -> dict[str, Any]:
        with ctx.user_session() as session:
            seen["uid"] = session.execute(text("SELECT public.current_user_id()")).scalar_one()
            seen["role"] = session.execute(text("SELECT current_user")).scalar_one()
        ctx.progress(50)
        return {"payload": ctx.job.payload}

    job_id = enqueue(empty_queue, user_a, JobKind.CATEGORIZE_RUN)
    assert worker_for(empty_queue, {JobKind.CATEGORIZE_RUN: handler}).run_once() is True
    assert seen == {"uid": user_a.id, "role": "authenticated"}
    assert job(empty_queue, job_id)["status"] == "succeeded"
    assert job(empty_queue, job_id)["result"] == {"payload": {"n": 1}}


def test_a_failing_handler_backs_off(empty_queue: Connection, user_a: FixtureUser) -> None:
    def handler(ctx: JobContext) -> dict[str, Any]:
        raise RuntimeError("plaid is down")

    job_id = enqueue(empty_queue, user_a, JobKind.CATEGORIZE_RUN)
    assert worker_for(empty_queue, {JobKind.CATEGORIZE_RUN: handler}).run_once() is True
    row = job(empty_queue, job_id)
    assert (row["status"], row["last_error"], row["attempts"]) == (
        "queued",
        "RuntimeError: plaid is down",
        1,
    )


def test_handler_writes_roll_back_when_it_fails(
    empty_queue: Connection, user_a: FixtureUser
) -> None:
    def handler(ctx: JobContext) -> dict[str, Any]:
        with ctx.user_session() as session:
            session.execute(
                text(
                    "INSERT INTO category_rules (user_id, merchant_norm, match, category, source)"
                    " VALUES (:u, 'half written', 'exact', 'other', 'user')"
                ),
                {"u": ctx.user_id},
            )
            raise RetryLater("not ready", after_seconds=120)

    enqueue(empty_queue, user_a, JobKind.CATEGORIZE_RUN)
    worker_for(empty_queue, {JobKind.CATEGORIZE_RUN: handler}).run_once()
    assert (
        empty_queue.execute(
            text("SELECT count(*) FROM category_rules WHERE merchant_norm = 'half written'")
        ).scalar_one()
        == 0
    )


def test_unknown_kind_kills_the_job_on_its_first_attempt(
    empty_queue: Connection, user_a: FixtureUser
) -> None:
    job_id = enqueue(empty_queue, user_a, JobKind.CHECKIN_MONTHLY)
    assert worker_for(empty_queue, {}).run_once() is True
    row = job(empty_queue, job_id)
    # No retry registers a handler (issue 331), so the job is dead, not backing off.
    assert (row["status"], row["attempts"]) == ("dead", 1)
    assert row["last_error"] == "UnknownJobKind: no handler for job kind checkin.monthly"


def job_lines(caplog: pytest.LogCaptureFixture) -> list[dict[str, Any]]:
    return [
        dict(vars(r)) for r in caplog.records if r.name == "jobs.worker" and "job_id" in vars(r)
    ]


def test_each_job_run_logs_its_id_kind_user_attempt_and_duration(
    empty_queue: Connection, user_a: FixtureUser, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO)

    def handler(ctx: JobContext) -> dict[str, Any]:
        logging.getLogger("jobs.handlers.test").info("handler says hi")
        return {}

    job_id = enqueue(empty_queue, user_a, JobKind.CATEGORIZE_RUN)
    worker_for(empty_queue, {JobKind.CATEGORIZE_RUN: handler}).run_once()
    [line] = job_lines(caplog)
    assert line["job_id"] == str(job_id)
    assert line["kind"] == "categorize.run"
    assert line["user_id"] == str(user_a.id)
    assert line["attempt"] == 1
    assert line["outcome"] == "succeeded"
    assert isinstance(line["duration_ms"], float)
    # The handler's own lines carry the job's context.
    [inner] = [r for r in caplog.records if r.name == "jobs.handlers.test"]
    assert str(job_id) in JsonFormatter().format(inner)


def test_a_failed_job_run_logs_the_outcome_and_error(
    empty_queue: Connection, user_a: FixtureUser, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO)

    def handler(ctx: JobContext) -> dict[str, Any]:
        raise RuntimeError("plaid is down")

    job_id = enqueue(empty_queue, user_a, JobKind.CATEGORIZE_RUN)
    worker_for(empty_queue, {JobKind.CATEGORIZE_RUN: handler}).run_once()
    [line] = job_lines(caplog)
    assert (line["job_id"], line["attempt"], line["outcome"]) == (str(job_id), 1, "queued")
    assert line["error"] == "RuntimeError: plaid is down"
    assert line["levelname"] == "WARNING"


def test_a_dead_job_logs_an_error_with_its_traceback(
    empty_queue: Connection, user_a: FixtureUser, caplog: pytest.LogCaptureFixture
) -> None:
    """ERROR, so Sentry's logging integration reports the job that gave up."""
    caplog.set_level(logging.INFO)

    def handler(ctx: JobContext) -> dict[str, Any]:
        raise RuntimeError("still down")

    job_id = enqueue(empty_queue, user_a, JobKind.CATEGORIZE_RUN)
    empty_queue.execute(
        text("UPDATE jobs SET attempts = :n WHERE id = :id"),
        {"n": queue.MAX_ATTEMPTS - 1, "id": job_id},
    )
    worker_for(empty_queue, {JobKind.CATEGORIZE_RUN: handler}).run_once()
    [record] = [r for r in caplog.records if r.name == "jobs.worker" and "job_id" in vars(r)]
    assert (vars(record)["outcome"], record.levelname) == ("dead", "ERROR")
    assert record.exc_info is not None
    assert record.exc_info[0] is RuntimeError


# A value the job's statement binds; it reaches the handler through the payload so
# no line of the traceback's source carries it. What a database error's text must
# never carry (spec 001 rule 28, issue 321): the statement, SQLAlchemy's statement
# and parameter brackets, Postgres's DETAIL line (the row's values) and the value.
MERCHANT = {"merchant": "SECRET-MERCHANT-42"}
LEAKS = ("INSERT", "[SQL", "[parameters", "DETAIL", MERCHANT["merchant"])

DUPLICATE_RULE = text(
    "INSERT INTO category_rules (user_id, merchant_norm, match, category, source)"
    " VALUES (:u, :merchant, 'exact', 'other', 'user')"
)


def duplicate_rule_handler(ctx: JobContext) -> dict[str, Any]:
    """Violates ``category_rules``' unique key with the payload's merchant."""
    with ctx.user_session() as session:
        for _ in range(2):
            session.execute(DUPLICATE_RULE, {"u": ctx.user_id, **ctx.job.payload})
    return {}


def test_a_database_errors_text_names_the_error_and_no_sql_or_values(
    empty_queue: Connection,
    user_a: FixtureUser,
    caplog: pytest.LogCaptureFixture,
    client_as: Callable[[FixtureUser], TestClient],
) -> None:
    """The row, the worker's log line and GET /jobs/{id} all carry the type and the
    driver's first line only."""
    caplog.set_level(logging.INFO)
    job_id = enqueue(empty_queue, user_a, JobKind.CATEGORIZE_RUN, MERCHANT)
    worker_for(empty_queue, {JobKind.CATEGORIZE_RUN: duplicate_rule_handler}).run_once()
    row = job(empty_queue, job_id)
    assert row["status"] == "queued"
    [record] = [r for r in caplog.records if r.name == "jobs.worker" and "job_id" in vars(r)]
    body = client_as(user_a).get(f"/jobs/{job_id}").json()
    for seen in (row["last_error"], vars(record)["error"], body["last_error"]):
        assert seen == (
            "IntegrityError: duplicate key value violates unique constraint"
            ' "uq_category_rules_user_id_merchant_norm_match"'
        )
    for leak in LEAKS:
        assert leak not in JsonFormatter().format(record)


def test_a_dead_jobs_traceback_carries_no_sql_or_values(
    empty_queue: Connection, user_a: FixtureUser, caplog: pytest.LogCaptureFixture
) -> None:
    """The ERROR line's traceback ends with the driver's first line, nothing after it."""
    caplog.set_level(logging.INFO)
    job_id = enqueue(empty_queue, user_a, JobKind.CATEGORIZE_RUN, MERCHANT)
    empty_queue.execute(
        text("UPDATE jobs SET attempts = :n WHERE id = :id"),
        {"n": queue.MAX_ATTEMPTS - 1, "id": job_id},
    )
    worker_for(empty_queue, {JobKind.CATEGORIZE_RUN: duplicate_rule_handler}).run_once()
    assert job(empty_queue, job_id)["status"] == "dead"
    [record] = [r for r in caplog.records if r.name == "jobs.worker" and "job_id" in vars(r)]
    assert record.exc_info is not None
    line = JsonFormatter().format(record)
    assert "duplicate key value violates unique constraint" in json.loads(line)["exc"]
    for leak in LEAKS:
        assert leak not in line


def test_idle_worker_reports_no_work(empty_queue: Connection) -> None:
    assert worker_for(empty_queue, {}).run_once() is False


def test_system_jobs_have_no_user_session(empty_queue: Connection) -> None:
    def handler(ctx: JobContext) -> dict[str, Any]:
        with pytest.raises(RuntimeError, match="system job"):
            ctx.user_session()
        return {"system": True}

    empty_queue.execute(text("INSERT INTO jobs (kind) VALUES ('schedule.tick')"))
    assert worker_for(empty_queue, {JobKind.SCHEDULE_TICK: handler}).run_once() is True
    assert empty_queue.execute(
        text("SELECT result FROM jobs WHERE kind = 'schedule.tick' AND status = 'succeeded'")
    ).scalar_one() == {"system": True}


def test_default_handlers_cover_the_m1_kinds() -> None:
    assert set(default_handlers()) >= {
        JobKind.SYNC_INITIAL,
        JobKind.SYNC_INCREMENTAL,
        JobKind.RECURRING_DETECT,
        JobKind.SCHEDULE_TICK,
    }


def test_recurring_detect_runs_for_a_user_with_no_charges(
    empty_queue: Connection, user_a: FixtureUser
) -> None:
    job_id = enqueue(empty_queue, user_a, JobKind.RECURRING_DETECT)
    worker_for(empty_queue, default_handlers()).run_once()
    assert job(empty_queue, job_id)["result"] == {
        "detected": 0,
        "new": 0,
        "changed": 0,
        "stopped": 0,
        "deleted": 0,
    }


# ---------------------------------------------------------------- real engine


@pytest.fixture
def scratch_engine(scratch_database: tuple[str, Engine]) -> Engine:
    url, engine = scratch_database
    upgrade(url, "head")
    with engine.begin() as connection:
        connection.execute(
            text("INSERT INTO auth.users (id, email) VALUES (:id, :email)"),
            {"id": USER_A.id, "email": USER_A.email},
        )
    return engine


def test_heartbeats_while_a_handler_runs(scratch_engine: Engine) -> None:
    with scratch_engine.begin() as connection:
        job_id = connection.execute(
            text("INSERT INTO jobs (user_id, kind) VALUES (:u, 'categorize.run') RETURNING id"),
            {"u": USER_A.id},
        ).scalar_one()

    def slow(ctx: JobContext) -> dict[str, Any]:
        time.sleep(0.4)
        return {}

    worker = Worker(
        handlers={JobKind.CATEGORIZE_RUN: slow},
        services=Services(),
        queue_bind=scratch_engine,
        user_bind=scratch_engine,
        heartbeat_seconds=0.05,
    )
    beats: list[int] = []
    original = queue.heartbeat

    def counting(job_id: uuid.UUID, *, bind: Engine | Connection | None = None) -> None:
        beats.append(1)
        original(job_id, bind=bind)

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(queue, "heartbeat", counting)
        assert worker.run_once()
    assert len(beats) >= 3
    with scratch_engine.connect() as connection:
        assert (
            connection.execute(
                text("SELECT status FROM jobs WHERE id = :id"), {"id": job_id}
            ).scalar_one()
            == "succeeded"
        )


def test_run_loop_stops_on_request(scratch_engine: Engine) -> None:
    stop = threading.Event()
    worker = Worker(
        handlers=default_handlers(),
        services=Services(),
        queue_bind=scratch_engine,
        user_bind=scratch_engine,
    )
    runner = threading.Thread(target=worker.run, args=(stop,), kwargs={"poll_seconds": 0.05})
    runner.start()
    time.sleep(0.3)
    stop.set()
    runner.join(timeout=5)
    assert not runner.is_alive()
    with scratch_engine.connect() as connection:
        # Startup queued the scheduler's tick chain.
        assert (
            connection.execute(
                text("SELECT count(*) FROM jobs WHERE kind = 'schedule.tick'")
            ).scalar_one()
            >= 1
        )


def test_worker_process_exits_cleanly_on_sigterm(scratch_database: tuple[str, Engine]) -> None:
    url, _ = scratch_database
    upgrade(url, "head")
    env = {**os.environ, "DATABASE_URL": url, "DATABASE_URL_PRIVILEGED": url}
    process = subprocess.Popen(
        [sys.executable, "-m", "jobs.worker"],
        cwd=REPO_ROOT / "api",
        env=env,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        assert process.stderr is not None
        deadline = time.monotonic() + 15
        line = ""
        while "worker started" not in line and time.monotonic() < deadline:
            line = process.stderr.readline()
        assert "worker started" in line
        # Not a development terminal: one JSON object per line.
        assert json.loads(line)["message"] == "worker started"
        process.send_signal(signal.SIGTERM)
        assert process.wait(timeout=15) == 0
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
        if process.stderr is not None:
            process.stderr.close()
