"""The scheduler tick deletes unconfirmed uploads after 7 days, with the
proposal read from them, and old rate-limit counters (spec 004 rule 21), and
plan PDFs after 7 days (spec 016 rule 15), and finished jobs after 30 days
(spec 001 rule 30), at a frozen time."""

from __future__ import annotations

import datetime as dt
import uuid
from typing import Any

from sqlalchemy import Connection, text

from app.db import user_session_for
from checkin.engine import checkin_key
from db.enums import JobKind, JobStatus
from export import store as export_store
from jobs import scheduler
from tests.conftest import FixtureUser
from tests.support.factories import make_document, make_job

NOW = dt.datetime(2026, 11, 20, 12, 0, tzinfo=dt.UTC)
DAY = dt.timedelta(days=1)


def document(
    connection: Connection, user: FixtureUser, age: dt.timedelta, **fields: Any
) -> uuid.UUID:
    return make_document(connection, user.id, created_at=NOW - age, **fields)


def state(connection: Connection, document_id: uuid.UUID) -> tuple[str, str | None, bool, bool]:
    row = connection.execute(
        text(
            "SELECT status::text, status_reason::text, deleted_at = :now AS deleted_now,"
            " EXISTS (SELECT 1 FROM document_blobs b WHERE b.document_id = d.id) AS has_blob"
            " FROM documents d WHERE id = :id"
        ),
        {"id": document_id, "now": NOW},
    ).one()
    return (row.status, row.status_reason, bool(row.deleted_now), row.has_blob)


def test_tick_expires_week_old_unconfirmed_uploads(
    db_connection: Connection, user_a: FixtureUser, user_b: FixtureUser
) -> None:
    stale_upload = document(db_connection, user_a, 8 * DAY)
    stale_proposal = document(
        db_connection, user_b, 8 * DAY, status="proposed", proposal={"fields": []}
    )
    stale_manual = document(
        db_connection,
        user_a,
        7 * DAY + dt.timedelta(seconds=1),
        status="manual_entry_required",
        status_reason="refused",
    )
    recent = document(db_connection, user_a, 6 * DAY)

    result = scheduler.tick(bind=db_connection, now=NOW)

    assert result["expired"] == 3
    for expired in (stale_upload, stale_proposal, stale_manual):
        assert state(db_connection, expired) == ("failed", "expired", True, False)
    assert state(db_connection, recent) == ("uploaded", None, False, True)
    # Nothing is left to expire on the next tick.
    assert scheduler.tick(bind=db_connection, now=NOW)["expired"] == 0


# What the model read from an unconfirmed pay stub: a figure and the redacted
# line it came from. The person never confirmed it, so it goes with the file.
PROPOSAL = {
    "kind": "pay_stub",
    "fields": [{"key": "gross_cents", "value": 270_833, "source": "Gross pay 2,708.33"}],
}
REVIEW_DRAFT = {"fields": [{"key": "gross_cents", "value": 270_833, "confirmed": True}]}


def extracted(connection: Connection, document_id: uuid.UUID) -> tuple[Any, Any]:
    row = connection.execute(
        text("SELECT proposal, review_draft FROM documents WHERE id = :id"), {"id": document_id}
    ).one()
    return (row.proposal, row.review_draft)


def test_tick_expiry_clears_the_proposal_with_the_file(
    db_connection: Connection, user_a: FixtureUser, user_b: FixtureUser
) -> None:
    """Spec 004 rule 21 (issue 322): an expired document keeps neither the file
    nor what the model read from it; one inside the window keeps both."""
    stale = document(
        db_connection,
        user_a,
        8 * DAY,
        status="proposed",
        proposal=PROPOSAL,
        review_draft=REVIEW_DRAFT,
    )
    recent = document(
        db_connection,
        user_b,
        6 * DAY,
        status="proposed",
        proposal=PROPOSAL,
        review_draft=REVIEW_DRAFT,
    )

    scheduler.tick(bind=db_connection, now=NOW)

    assert state(db_connection, stale) == ("failed", "expired", True, False)
    assert extracted(db_connection, stale) == (None, None)
    assert extracted(db_connection, recent) == (PROPOSAL, REVIEW_DRAFT)


def test_tick_prunes_day_old_rate_limit_counters(
    db_connection: Connection, user_a: FixtureUser
) -> None:
    for started in (
        NOW - 2 * DAY,
        NOW - DAY - dt.timedelta(minutes=1),
        NOW - DAY + dt.timedelta(minutes=1),
        NOW,
    ):
        db_connection.execute(
            text(
                "INSERT INTO rate_limit_counters (user_id, bucket, window_start, count)"
                " VALUES (:u, 'docs.upload', :w, 1)"
            ),
            {"u": user_a.id, "w": started},
        )
    scheduler.tick(bind=db_connection, now=NOW)
    kept = (
        db_connection.execute(
            text("SELECT window_start FROM rate_limit_counters ORDER BY window_start")
        )
        .scalars()
        .all()
    )
    assert kept == [NOW - DAY + dt.timedelta(minutes=1), NOW]


def test_tick_deletes_week_old_exports(
    db_connection: Connection, user_a: FixtureUser, user_b: FixtureUser
) -> None:
    """Spec 016 rule 15, example 22: plan PDFs are kept for 7 days."""
    ages = {
        "eight_days": (user_a, 8 * DAY),
        "just_over_a_week": (user_b, 7 * DAY + dt.timedelta(seconds=1)),
        "six_days": (user_a, 6 * DAY),
    }
    jobs: dict[str, uuid.UUID] = {}
    for name, (user, age) in ages.items():
        job = make_job(db_connection, user.id, kind=JobKind.PLAN_EXPORT)
        with user_session_for(user.id, bind=db_connection) as session:
            export_store.put(
                session, job_id=job, user_id=user.id, data=b"%PDF-1.7", created_at=NOW - age
            )
        jobs[name] = job

    scheduler.tick(bind=db_connection, now=NOW)

    kept = db_connection.execute(text("SELECT job_id FROM plan_exports")).scalars().all()
    assert kept == [jobs["six_days"]]


def finished_job(
    connection: Connection,
    user: FixtureUser,
    age: dt.timedelta,
    *,
    kind: JobKind = JobKind.SYNC_INCREMENTAL,
    status: JobStatus = JobStatus.SUCCEEDED,
    key: str | None = None,
    now: dt.datetime = NOW,
) -> uuid.UUID:
    """A job of the user that finished ``age`` before ``now`` (the clock the tick runs at)."""
    job = make_job(connection, user.id, kind=kind)
    connection.execute(
        text(
            "UPDATE jobs SET status = :status, finished_at = :finished_at, idempotency_key = :key"
            " WHERE id = :id"
        ),
        {"id": job, "status": status.value, "finished_at": now - age, "key": key},
    )
    return job


def job_exists(connection: Connection, job_id: uuid.UUID) -> bool:
    return bool(
        connection.execute(
            text("SELECT EXISTS (SELECT 1 FROM jobs WHERE id = :id)"), {"id": job_id}
        ).scalar_one()
    )


def test_tick_prunes_month_old_finished_jobs(
    db_connection: Connection, user_a: FixtureUser, user_b: FixtureUser
) -> None:
    """Spec 001 rule 30, example 13: succeeded and dead jobs go 30 days after they finish."""
    old_sync = finished_job(db_connection, user_a, 31 * DAY)
    old_dead = finished_job(
        db_connection, user_b, 31 * DAY, kind=JobKind.CATEGORIZE_RUN, status=JobStatus.DEAD
    )
    recent = finished_job(db_connection, user_a, 29 * DAY)

    result = scheduler.tick(bind=db_connection, now=NOW)

    assert result["pruned_jobs"] == 2
    assert not job_exists(db_connection, old_sync)
    assert not job_exists(db_connection, old_dead)
    assert job_exists(db_connection, recent)
    assert scheduler.tick(bind=db_connection, now=NOW)["pruned_jobs"] == 0


def test_tick_keeps_the_current_months_check_in_job(
    db_connection: Connection, user_a: FixtureUser, user_b: FixtureUser
) -> None:
    """Spec 001 rule 30, example 14: the month's keyed check-in job dedupes the
    monthly enqueue (spec 015 rule 14), so it outlives the 30 days."""
    this_month = finished_job(
        db_connection,
        user_a,
        31 * DAY,
        kind=JobKind.CHECKIN_MONTHLY,
        key=checkin_key(dt.date(2026, 11, 1)),
    )
    last_month = finished_job(
        db_connection,
        user_a,
        31 * DAY,
        kind=JobKind.CHECKIN_MONTHLY,
        key=checkin_key(dt.date(2026, 10, 1)),
    )
    unkeyed = finished_job(db_connection, user_b, 31 * DAY, kind=JobKind.CHECKIN_MONTHLY)

    assert scheduler.tick(bind=db_connection, now=NOW)["pruned_jobs"] == 2

    assert job_exists(db_connection, this_month)
    assert not job_exists(db_connection, last_month)
    assert not job_exists(db_connection, unkeyed)


def test_tick_keeps_a_check_in_job_whose_month_is_still_current_somewhere(
    db_connection: Connection, user_a: FixtureUser
) -> None:
    """Spec 001 rule 30, example 15: at 06:00 UTC on November 1 a person at
    UTC-12 is still in October, and October's job is 31 hours past 30 days."""
    first_of_november = dt.datetime(2026, 11, 1, 6, 0, tzinfo=dt.UTC)
    october = finished_job(
        db_connection,
        user_a,
        31 * DAY + dt.timedelta(hours=1),
        kind=JobKind.CHECKIN_MONTHLY,
        key=checkin_key(dt.date(2026, 10, 1)),
        now=first_of_november,
    )

    assert scheduler.tick(bind=db_connection, now=first_of_november)["pruned_jobs"] == 0
    assert job_exists(db_connection, october)


def test_tick_keeps_the_current_months_later_attempts(
    db_connection: Connection, user_a: FixtureUser
) -> None:
    """Spec 001 rule 30, example 15a: a month's later attempts (spec 015 rule 14,
    issue 399) are counted by the monthly enqueue, so they outlive the 30 days too."""
    this_month = finished_job(
        db_connection,
        user_a,
        31 * DAY,
        kind=JobKind.CHECKIN_MONTHLY,
        status=JobStatus.DEAD,
        key=checkin_key(dt.date(2026, 11, 1), 2),
    )
    last_month = finished_job(
        db_connection,
        user_a,
        31 * DAY,
        kind=JobKind.CHECKIN_MONTHLY,
        status=JobStatus.DEAD,
        key=checkin_key(dt.date(2026, 10, 1), 2),
    )

    assert scheduler.tick(bind=db_connection, now=NOW)["pruned_jobs"] == 1

    assert job_exists(db_connection, this_month)
    assert not job_exists(db_connection, last_month)


def test_tick_keeps_jobs_an_export_still_points_at(
    db_connection: Connection, user_a: FixtureUser, user_b: FixtureUser
) -> None:
    """Spec 001 rule 30 and spec 016 rule 15, example 16: an export within its 7
    days keeps its job (the row cascades with it); an expired export goes with
    its job in the same tick."""
    kept = finished_job(db_connection, user_a, 31 * DAY, kind=JobKind.PLAN_EXPORT)
    expired = finished_job(db_connection, user_b, 31 * DAY, kind=JobKind.PLAN_EXPORT)
    for user, job, age in ((user_a, kept, 6 * DAY), (user_b, expired, 8 * DAY)):
        with user_session_for(user.id, bind=db_connection) as session:
            export_store.put(
                session, job_id=job, user_id=user.id, data=b"%PDF-1.7", created_at=NOW - age
            )

    assert scheduler.tick(bind=db_connection, now=NOW)["pruned_jobs"] == 1

    assert job_exists(db_connection, kept)
    assert not job_exists(db_connection, expired)
    exports = db_connection.execute(text("SELECT job_id FROM plan_exports")).scalars().all()
    assert exports == [kept]


def test_pruning_a_job_keeps_its_llm_calls(db_connection: Connection, user_a: FixtureUser) -> None:
    """Spec 001 rules 27 and 30, example 17: the cost ledger outlives the job."""
    job = finished_job(db_connection, user_a, 31 * DAY, kind=JobKind.CATEGORIZE_RUN)
    db_connection.execute(
        text(
            "INSERT INTO llm_calls (user_id, purpose, model, prompt_version, cost_microcents,"
            " latency_ms, status, job_id)"
            " VALUES (:user, 'categorize', 'claude-haiku-5-5', 'categorize/v4', 100, 1, 'ok', :job)"
        ),
        {"user": user_a.id, "job": job},
    )

    assert scheduler.tick(bind=db_connection, now=NOW)["pruned_jobs"] == 1

    assert not job_exists(db_connection, job)
    calls = db_connection.execute(
        text("SELECT job_id FROM llm_calls WHERE user_id = :user"), {"user": user_a.id}
    ).all()
    assert calls == [(None,)]
