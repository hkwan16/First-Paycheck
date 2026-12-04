"""The checkin.monthly job, its monthly enqueue and the sync-triggered refresh
(spec 015 rules 8-16, job examples)."""

from __future__ import annotations

import datetime as dt
import uuid
from collections.abc import Callable
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import Connection, text

from app.db import user_session_for
from app.deps import get_now
from db.enums import CheckinStatus, FindingAction, JobKind
from jobs import queue, scheduler
from jobs.context import JobContext, Services
from jobs.registry import default_handlers
from jobs.worker import Worker
from tests.conftest import FixtureUser
from tests.support.checkin_jobs import check_ins, checkin_jobs, findings, job_row, run_all
from tests.support.factories import make_check_in, make_finding, make_snapshot, make_time_zone
from tests.support.november import NOW, PERIOD, S1, S2, november
from tests.support.pay_stub_copies import (
    confirm,
    confirm_stub,
    document_of,
    proposed_document,
    replace,
)

Client = Callable[[FixtureUser], TestClient]


@pytest.fixture
def empty_queue(db_connection: Connection) -> Connection:
    db_connection.execute(text("DELETE FROM jobs"))
    return db_connection


def as_sent(stub: dict[str, Any]) -> dict[str, Any]:
    """A November stub as the Confirm screen sends it."""
    return {
        name: value.isoformat() if isinstance(value, dt.date) else value
        for name, value in stub.items()
    }


def mark_done(connection: Connection, finding_id: uuid.UUID) -> None:
    connection.execute(
        text(
            "UPDATE check_in_findings SET user_action = 'done', user_action_at = now()"
            " WHERE id = :id"
        ),
        {"id": finding_id},
    )


def queue_check_in(
    connection: Connection, user: FixtureUser, trigger: str = "schedule", period: str = "2026-11-01"
) -> uuid.UUID:
    with user_session_for(user.id, bind=connection) as session:
        return queue.enqueue(
            session,
            user_id=user.id,
            kind=JobKind.CHECKIN_MONTHLY,
            payload={"period": period, "trigger": trigger},
        )


# ---------------------------------------------------------------- the monthly enqueue


def test_tick_queues_one_check_in_per_user_per_month(
    empty_queue: Connection, user_a: FixtureUser, user_b: FixtureUser
) -> None:
    first = dt.datetime(2026, 11, 1, 8, 0, tzinfo=dt.UTC)

    assert scheduler.tick(bind=empty_queue, now=first)["checkins_queued"] == 2
    assert scheduler.tick(bind=empty_queue, now=first)["checkins_queued"] == 0

    queued = checkin_jobs(empty_queue)
    assert [(j["user_id"], j["idempotency_key"]) for j in queued] == [
        (user_a.id, "checkin.monthly:2026-11"),
        (user_b.id, "checkin.monthly:2026-11"),
    ]
    assert queued[0]["payload"] == {"period": "2026-11-01", "trigger": "schedule"}

    # 00:01 EST on December 1: a user with no zone reads as New York (spec 019 rule 1).
    december = dt.datetime(2026, 12, 1, 5, 1, tzinfo=dt.UTC)
    assert scheduler.tick(bind=empty_queue, now=december)["checkins_queued"] == 2
    keys = sorted(j["idempotency_key"] for j in checkin_jobs(empty_queue))
    assert keys.count("checkin.monthly:2026-12") == 2


def test_tick_queues_each_persons_month(
    empty_queue: Connection, user_a: FixtureUser, user_b: FixtureUser
) -> None:
    """Spec 019 rule 13, example 18: November begins at each person's midnight."""
    user_c = FixtureUser(uuid.UUID("00000000-0000-4000-8000-0000000000c9"), "c@example.com")
    empty_queue.execute(
        text("INSERT INTO auth.users (id, email) VALUES (:id, :email)"),
        {"id": user_c.id, "email": user_c.email},
    )
    make_time_zone(empty_queue, user_a.id, "America/Los_Angeles")
    make_time_zone(empty_queue, user_b.id, "America/New_York")
    for user in (user_a, user_b, user_c):
        queue_check_in(empty_queue, user, period="2026-10-01")
        empty_queue.execute(
            text("UPDATE jobs SET idempotency_key = 'checkin.monthly:2026-10' WHERE user_id = :u"),
            {"u": user.id},
        )

    def november() -> set[uuid.UUID]:
        return {
            job["user_id"]
            for job in checkin_jobs(empty_queue)
            if job["idempotency_key"] == "checkin.monthly:2026-11"
        }

    # 00:30 EDT on November 1; 21:30 PDT on October 31.
    first = dt.datetime(2026, 11, 1, 4, 30, tzinfo=dt.UTC)
    assert scheduler.tick(bind=empty_queue, now=first)["checkins_queued"] == 2
    assert november() == {user_b.id, user_c.id}
    # 00:30 PDT on November 1.
    second = dt.datetime(2026, 11, 1, 7, 30, tzinfo=dt.UTC)
    assert scheduler.tick(bind=empty_queue, now=second)["checkins_queued"] == 1
    assert november() == {user_a.id, user_b.id, user_c.id}
    payloads = {job["user_id"]: job["payload"] for job in checkin_jobs(empty_queue)}
    assert payloads[user_a.id] == {"period": "2026-11-01", "trigger": "schedule"}


def test_tick_catches_up_later_in_the_month(empty_queue: Connection, user_a: FixtureUser) -> None:
    # The worker was down on the 1st: the first tick that month still queues it.
    assert scheduler.tick(bind=empty_queue, now=NOW)["checkins_queued"] == 1
    assert checkin_jobs(empty_queue)[0]["payload"]["period"] == "2026-11-01"


def test_the_tick_handler_uses_the_job_clock(empty_queue: Connection, user_a: FixtureUser) -> None:
    empty_queue.execute(text("INSERT INTO jobs (kind) VALUES ('schedule.tick')"))
    Worker(
        handlers={JobKind.SCHEDULE_TICK: default_handlers()[JobKind.SCHEDULE_TICK]},
        # 00:00 EST on January 1 (spec 019 rule 1: no zone reads as New York).
        services=Services(clock=lambda: dt.datetime(2027, 1, 1, 5, tzinfo=dt.UTC)),
        queue_bind=empty_queue,
        user_bind=empty_queue,
    ).run_once()
    assert checkin_jobs(empty_queue)[0]["idempotency_key"] == "checkin.monthly:2027-01"


def kill(connection: Connection, job_id: uuid.UUID) -> None:
    """Run ``job_id`` through a worker whose handler fails until the queue gives up
    (spec 002 rule 34: dead after five attempts)."""

    def broken(ctx: JobContext) -> dict[str, Any]:
        raise RuntimeError("the findings could not be written")

    worker = Worker(
        handlers={JobKind.CHECKIN_MONTHLY: broken},
        services=Services(clock=lambda: NOW),
        queue_bind=connection,
        user_bind=connection,
    )
    for _ in range(queue.MAX_ATTEMPTS):
        # The backoff is on the database clock; the test does not wait it out.
        connection.execute(text("UPDATE jobs SET run_after = now() WHERE id = :id"), {"id": job_id})
        assert worker.run_once()
    row = job_row(connection, job_id)
    assert (row["status"], row["attempts"]) == ("dead", queue.MAX_ATTEMPTS), row["last_error"]


def keyed_job(connection: Connection, key: str) -> uuid.UUID:
    return next(j["id"] for j in checkin_jobs(connection) if j["idempotency_key"] == key)


KEY = "checkin.monthly:2026-11"


def test_tick_queues_the_month_again_after_its_job_died(
    empty_queue: Connection, user_a: FixtureUser
) -> None:
    """Spec 015 rule 14, issue 399: one bad run does not cost the person the month."""
    assert scheduler.tick(bind=empty_queue, now=NOW)["checkins_queued"] == 1
    kill(empty_queue, keyed_job(empty_queue, KEY))

    assert scheduler.tick(bind=empty_queue, now=NOW)["checkins_queued"] == 1

    jobs = checkin_jobs(empty_queue)
    assert [(j["idempotency_key"], j["status"]) for j in jobs] == [
        (KEY, "dead"),
        (f"{KEY}:2", "queued"),
    ]
    assert jobs[1]["payload"] == {"period": "2026-11-01", "trigger": "schedule"}
    assert scheduler.tick(bind=empty_queue, now=NOW)["checkins_queued"] == 0

    run_all(empty_queue)
    assert job_row(empty_queue, jobs[1]["id"])["status"] == "succeeded"
    assert [c["period"] for c in check_ins(empty_queue, user_a)] == [PERIOD]
    assert scheduler.tick(bind=empty_queue, now=NOW)["checkins_queued"] == 0


@pytest.mark.parametrize("status", ["queued", "running", "succeeded"])
def test_a_months_job_that_is_not_dead_is_not_queued_again(
    empty_queue: Connection, user_a: FixtureUser, status: str
) -> None:
    assert scheduler.tick(bind=empty_queue, now=NOW)["checkins_queued"] == 1
    empty_queue.execute(
        text(
            "UPDATE jobs SET status = CAST(:status AS job_status),"
            " finished_at = CASE WHEN :status = 'succeeded' THEN now() END"
            " WHERE id = :id"
        ),
        {"status": status, "id": keyed_job(empty_queue, KEY)},
    )

    assert scheduler.tick(bind=empty_queue, now=NOW)["checkins_queued"] == 0
    assert [j["idempotency_key"] for j in checkin_jobs(empty_queue)] == [KEY]


def test_the_tick_stops_after_three_dead_attempts(
    empty_queue: Connection, user_a: FixtureUser
) -> None:
    for key in (KEY, f"{KEY}:2", f"{KEY}:3"):
        assert scheduler.tick(bind=empty_queue, now=NOW)["checkins_queued"] == 1
        kill(empty_queue, keyed_job(empty_queue, key))

    assert scheduler.tick(bind=empty_queue, now=NOW)["checkins_queued"] == 0
    assert [(j["idempotency_key"], j["status"]) for j in checkin_jobs(empty_queue)] == [
        (KEY, "dead"),
        (f"{KEY}:2", "dead"),
        (f"{KEY}:3", "dead"),
    ]
    # The next month starts afresh (00:01 EST on December 1).
    december = dt.datetime(2026, 12, 1, 5, 1, tzinfo=dt.UTC)
    assert scheduler.tick(bind=empty_queue, now=december)["checkins_queued"] == 1
    assert checkin_jobs(empty_queue)[-1]["idempotency_key"] == "checkin.monthly:2026-12"


def test_a_check_in_the_person_made_stops_the_requeue(
    empty_queue: Connection, app: FastAPI, client_as: Client, user_a: FixtureUser
) -> None:
    """Rules 14 and 23: Check in now after the keyed job died builds the month's
    check-in, and the tick then leaves the month alone."""
    app.dependency_overrides[get_now] = lambda: NOW
    assert scheduler.tick(bind=empty_queue, now=NOW)["checkins_queued"] == 1
    kill(empty_queue, keyed_job(empty_queue, KEY))

    response = client_as(user_a).post("/check-ins")
    assert response.status_code == 202, response.text
    run_all(empty_queue)

    assert job_row(empty_queue, uuid.UUID(response.json()["job_id"]))["status"] == "succeeded"
    assert [c["period"] for c in check_ins(empty_queue, user_a)] == [PERIOD]
    assert scheduler.tick(bind=empty_queue, now=NOW)["checkins_queued"] == 0
    assert [j["idempotency_key"] for j in checkin_jobs(empty_queue)] == [KEY, None]


# ---------------------------------------------------------------- the job


def test_monthly_job_builds_the_check_in(empty_queue: Connection, user_a: FixtureUser) -> None:
    seeded = november(empty_queue, user_a)
    job_id = queue_check_in(empty_queue, user_a)

    run_all(empty_queue)

    result = job_row(empty_queue, job_id)
    assert result["status"] == "succeeded", result["last_error"]
    made = check_ins(empty_queue, user_a)
    assert [(c["period"], c["triggered_by"], c["status"]) for c in made] == [
        (PERIOD, "schedule", "open")
    ]
    assert result["result"] == {
        "outcome": "created",
        "check_in_id": str(made[0]["id"]),
        "inserted": 4,
        "updated": 0,
        "retracted": 0,
        "dropped": 0,
        "marked_active": 1,
    }
    found = findings(empty_queue, user_a)
    assert sorted((f["kind"], f["severity"]) for f in found) == [
        ("election_mismatch", "alert"),
        ("goal_off_pace", "warning"),
        ("pay_change", "info"),
        ("recurring_new", "warning"),
    ]
    # Issue 202: S2's three changed lines are one finding.
    paycheck = next(f for f in found if f["kind"] == "pay_change")
    assert paycheck["key"] == f"pay_change:{seeded.stubs[1]}"
    assert [line["line"] for line in paycheck["payload"]["deductions"]] == [
        "federal_withholding",
        "retirement_contribution",
        "medical_premium",
    ]
    election = next(f for f in found if f["kind"] == "election_mismatch")
    assert election["payload"]["expected_cents"] == 10_833
    assert election["payload"]["actual_pct"] == "2.00"
    pace = next(f for f in found if f["kind"] == "goal_off_pace")
    assert pace["payload"]["shortfall_cents"] == 16_000
    status = empty_queue.execute(
        text("SELECT status::text FROM recurring_charges WHERE id = :id"), {"id": seeded.equinox}
    ).scalar_one()
    assert status == "active"


def test_rerunning_changes_nothing(empty_queue: Connection, user_a: FixtureUser) -> None:
    november(empty_queue, user_a)
    queue_check_in(empty_queue, user_a)
    run_all(empty_queue)
    before = {f["id"] for f in findings(empty_queue, user_a)}

    again = queue_check_in(empty_queue, user_a, trigger="sync")
    run_all(empty_queue)

    assert {f["id"] for f in findings(empty_queue, user_a)} == before
    result = job_row(empty_queue, again)["result"]
    assert (result["outcome"], result["inserted"], result["updated"]) == ("refreshed", 0, 3)
    assert len(check_ins(empty_queue, user_a)) == 1


def test_sync_refresh_never_creates_a_check_in(
    empty_queue: Connection, user_a: FixtureUser
) -> None:
    november(empty_queue, user_a)
    job_id = queue_check_in(empty_queue, user_a, trigger="sync")
    run_all(empty_queue)
    assert job_row(empty_queue, job_id)["result"]["outcome"] == "skipped"
    assert check_ins(empty_queue, user_a) == []


def test_refresh_keeps_actions_and_retracts_cleared_conditions(
    empty_queue: Connection, user_a: FixtureUser
) -> None:
    seeded = november(empty_queue, user_a)
    queue_check_in(empty_queue, user_a)
    run_all(empty_queue)
    election = next(f for f in findings(empty_queue, user_a) if f["kind"] == "election_mismatch")
    mark_done(empty_queue, election["id"])
    # The goal catches up: 290,000 on 2026-11-16 is on pace.
    make_snapshot(
        empty_queue,
        user_a.id,
        seeded.savings,
        balance_cents=290_000,
        as_of=dt.datetime(2026, 11, 16, 6, tzinfo=dt.UTC),
    )

    queue_check_in(empty_queue, user_a, trigger="sync")
    run_all(empty_queue)

    after = {f["kind"]: f for f in findings(empty_queue, user_a)}
    assert "goal_off_pace" not in after
    assert after["election_mismatch"]["id"] == election["id"]
    assert after["election_mismatch"]["user_action"] == FindingAction.DONE.value
    assert "recurring_new" in after


def test_a_newer_copy_is_the_same_paycheck(
    empty_queue: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    """Spec 015 rule 12, issue 194: confirming S2 again updates its findings in place."""
    seeded = november(empty_queue, user_a)
    queue_check_in(empty_queue, user_a)
    run_all(empty_queue)
    before = findings(empty_queue, user_a)
    paycheck = next(f for f in before if f["kind"] == "pay_change")
    mark_done(empty_queue, paycheck["id"])

    copy = confirm_stub(client_as(user_a), empty_queue, user_a, **as_sent(S2))
    again = queue_check_in(empty_queue, user_a, trigger="sync")
    run_all(empty_queue)

    result = job_row(empty_queue, again)["result"]
    assert (result["inserted"], result["retracted"]) == (0, 0)
    after = {f["kind"]: f for f in findings(empty_queue, user_a)}
    assert {f["id"] for f in after.values()} == {f["id"] for f in before}
    assert after["pay_change"]["key"] == f"pay_change:{seeded.stubs[1]}"
    assert after["pay_change"]["payload"]["pay_stub_id"] == str(copy)
    assert after["pay_change"]["user_action"] == FindingAction.DONE.value
    assert after["election_mismatch"]["key"].endswith(f":{seeded.stubs[1]}")
    assert after["election_mismatch"]["payload"]["pay_stub_id"] == str(copy)


def test_a_corrected_stub_retracts_the_change_it_made(
    empty_queue: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    """Spec 015 rule 10.4: S2 was read wrong; its correction matches S1 line for line."""
    seeded = november(empty_queue, user_a)
    queue_check_in(empty_queue, user_a)
    run_all(empty_queue)
    assert any(f["kind"] == "pay_change" for f in findings(empty_queue, user_a))

    correction = proposed_document(empty_queue, user_a)
    replace(empty_queue, user_a, document_of(empty_queue, seeded.stubs[1]), correction)
    lines = {name: value for name, value in S1.items() if name.endswith("_cents")}
    confirm(client_as(user_a), correction, **as_sent({**S2, **lines}))
    again = queue_check_in(empty_queue, user_a, trigger="sync")
    run_all(empty_queue)

    assert job_row(empty_queue, again)["result"]["retracted"] == 1
    assert "pay_change" not in {f["kind"] for f in findings(empty_queue, user_a)}


def test_a_finding_reported_last_month_is_not_repeated(
    empty_queue: Connection, user_a: FixtureUser
) -> None:
    november(empty_queue, user_a)
    queue_check_in(empty_queue, user_a)
    run_all(empty_queue)

    queue_check_in(empty_queue, user_a, period="2026-12-01")
    run_all(empty_queue, now=dt.datetime(2026, 12, 1, 8, tzinfo=dt.UTC))

    december = check_ins(empty_queue, user_a)[1]
    kinds = empty_queue.execute(
        text("SELECT kind::text FROM check_in_findings WHERE check_in_id = :c ORDER BY 1"),
        {"c": december["id"]},
    ).scalars()
    # The stubs and the 401(k) stub are the same; only the goal is judged again.
    assert list(kinds) == ["goal_off_pace"]


def test_a_completed_check_in_is_not_refreshed(
    empty_queue: Connection, user_a: FixtureUser
) -> None:
    november(empty_queue, user_a)
    make_check_in(empty_queue, user_a.id, status=CheckinStatus.COMPLETED, completed_at=NOW)
    job_id = queue_check_in(empty_queue, user_a)
    run_all(empty_queue)
    assert job_row(empty_queue, job_id)["result"]["outcome"] == "skipped"
    assert findings(empty_queue, user_a) == []


@pytest.mark.parametrize(
    ("period", "cause"), [("2026-11-02", "first day"), ("nope", "not an ISO date")]
)
def test_a_bad_payload_kills_the_job_on_its_first_attempt(
    empty_queue: Connection, user_a: FixtureUser, period: str, cause: str
) -> None:
    job_id = queue_check_in(empty_queue, user_a, period=period)
    run_all(empty_queue)
    row = job_row(empty_queue, job_id)
    # A payload no retry can fix does not back off five times (issue 331).
    assert (row["status"], row["attempts"]) == ("dead", 1)
    assert row["last_error"].startswith("PermanentFailure: ")
    assert cause in row["last_error"]


def test_a_job_after_its_month_judges_the_months_last_day(
    empty_queue: Connection, user_a: FixtureUser
) -> None:
    november(empty_queue, user_a)
    queue_check_in(empty_queue, user_a)
    run_all(empty_queue, now=dt.datetime(2027, 1, 5, tzinfo=dt.UTC))
    assert [c["period"] for c in check_ins(empty_queue, user_a)] == [PERIOD]


# ---------------------------------------------------------------- the sync-triggered refresh


def detect(connection: Connection, user: FixtureUser) -> None:
    with user_session_for(user.id, bind=connection) as session:
        job_id = queue.enqueue(session, user_id=user.id, kind=JobKind.RECURRING_DETECT)
    # Every row of a test's transaction shares run_after and created_at, so make
    # this job the oldest due one: the worker would otherwise claim the check-in
    # refresh an earlier detect queued, which this worker has no handler for.
    connection.execute(
        text("UPDATE jobs SET run_after = now() - interval '1 minute' WHERE id = :id"),
        {"id": job_id},
    )
    Worker(
        handlers={JobKind.RECURRING_DETECT: default_handlers()[JobKind.RECURRING_DETECT]},
        services=Services(clock=lambda: NOW),
        queue_bind=connection,
        user_bind=connection,
    ).run_once()
    assert job_row(connection, job_id)["status"] == "succeeded"


def test_detect_queues_a_refresh_for_an_open_check_in(
    empty_queue: Connection, user_a: FixtureUser
) -> None:
    make_check_in(empty_queue, user_a.id)

    detect(empty_queue, user_a)
    detect(empty_queue, user_a)

    queued = checkin_jobs(empty_queue)
    assert [(j["payload"], j["status"]) for j in queued] == [
        ({"period": "2026-11-01", "trigger": "sync"}, "queued")
    ]


def test_no_refresh_without_an_open_check_in(
    empty_queue: Connection, user_a: FixtureUser, user_b: FixtureUser
) -> None:
    detect(empty_queue, user_a)
    assert checkin_jobs(empty_queue) == []

    make_check_in(empty_queue, user_a.id, status=CheckinStatus.COMPLETED, completed_at=NOW)
    make_check_in(empty_queue, user_b.id)
    detect(empty_queue, user_a)
    assert checkin_jobs(empty_queue) == []


def test_a_finding_of_another_check_in_does_not_count_as_this_ones(
    empty_queue: Connection, user_a: FixtureUser
) -> None:
    """A key on last month's check-in is reported elsewhere; on this one it is updated."""
    seeded = november(empty_queue, user_a)
    current = make_check_in(empty_queue, user_a.id)
    stale = make_finding(
        empty_queue,
        user_a.id,
        current,
        key="pay_change:stale",
        payload={
            "pay_stub_id": str(seeded.stubs[1]),
            "previous_pay_stub_id": str(seeded.stubs[0]),
        },
    )
    queue_check_in(empty_queue, user_a, trigger="sync")
    run_all(empty_queue)
    keys = {f["key"] for f in findings(empty_queue, user_a)}
    # An event finding nothing produces any more stays.
    assert "pay_change:stale" in keys
    assert stale in {f["id"] for f in findings(empty_queue, user_a)}
