"""The ``schedule.tick`` system job (spec 002 rule 36).

Each tick runs under ``pg_try_advisory_xact_lock(42)``, so at most one
scheduler acts at a time even with several workers, and the lock goes away
with the transaction if the worker dies. A tick requeues running jobs whose
heartbeat is more than 10 minutes old (as a failed attempt, so the usual
backoff and the 5-attempt limit apply), prunes finished ticks older than an
hour, expires uploads left unconfirmed for 7 days and deletes day-old
rate-limit counters (spec 004 rule 21), prunes succeeded and dead jobs
finished more than 30 days ago (spec 001 rule 30), queues each person's month's
``checkin.monthly`` job for every user still without the month's check-in, again
after the job died, up to three attempts a month (spec 015 rule 14, spec 019
rule 13), queues ``explain.write`` for up to 20 current decisions that
have no explanation and no job yet (spec 008 rule 20a, issue 283),
and queues the next tick 60 seconds out. Each step runs in its own savepoint
and a step that raises is recorded in the result's ``errors`` while the rest
of the tick goes on (issue 323). The worker calls ``ensure_tick`` on startup
and on every idle poll, so a tick that went dead restarts within one poll.
``worker_health`` tells ``GET /health`` whether the worker is alive, and when
it last ticked, from the same rows (spec 002 rule 38). This module may use
the privileged connection: it reads and changes rows across users.
"""

from __future__ import annotations

import datetime as dt
import json
import logging
import uuid
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal

from sqlalchemy import Connection, and_, delete, not_, text

from app.explain_jobs import EXPLAIN_KEY_PREFIX
from app.ratelimit import prune_counters
from checkin.engine import CHECKIN_ATTEMPTS_PER_MONTH, month_keys, monthly_payload
from db.enums import JobKind, JobStatus
from db.models import Job
from db.person_day import person_day_at, zone_for
from export import store as export_store
from ingest import store
from jobs import queue
from jobs.context import JobContext
from jobs.queue import ClaimedJob, QueueBind, privileged_connection
from retrieval.context import BENEFITS_QUERIES

logger = logging.getLogger("jobs.scheduler")

TICK_LOCK = 42
TICK_INTERVAL_SECONDS = 60
STALE_AFTER_SECONDS = 600
PRUNE_TICKS_AFTER_SECONDS = 3600
PRUNE_FINISHED_JOBS_AFTER = dt.timedelta(days=30)
# Spec 008 rule 20a: how many missing explanations one tick queues, so a backlog
# drains over a few ticks instead of landing on the worker at once.
EXPLAIN_BACKFILL_PER_TICK = 20


class StaleJob(Exception):
    """A running job stopped sending heartbeats; its worker is presumed dead."""


def _locked(connection: Connection) -> bool:
    return bool(
        connection.execute(
            text("SELECT pg_try_advisory_xact_lock(:k)"), {"k": TICK_LOCK}
        ).scalar_one()
    )


def _requeue_stale(connection: Connection) -> tuple[int, int]:
    rows = connection.execute(
        text(
            "SELECT id, kind, user_id, payload, attempts FROM jobs"
            " WHERE status = 'running'"
            " AND heartbeat_at < now() - make_interval(secs => :stale)"
            " FOR UPDATE SKIP LOCKED"
        ),
        {"stale": STALE_AFTER_SECONDS},
    ).all()
    requeued = dead = 0
    for row in rows:
        job = ClaimedJob(
            id=row.id,
            kind=JobKind(row.kind),
            user_id=row.user_id,
            payload=dict(row.payload),
            attempts=row.attempts,
        )
        status = queue.fail(
            job, StaleJob(f"no heartbeat for {STALE_AFTER_SECONDS // 60} minutes"), bind=connection
        )
        if status is JobStatus.DEAD:
            dead += 1
        elif status is not None:
            requeued += 1
    return requeued, dead


_USER_ZONES = text(
    "SELECT u.id, p.time_zone FROM auth.users AS u"
    " LEFT JOIN public.profiles AS p ON p.user_id = u.id"
)

# ``:keys`` are the month's attempt keys in order (``checkin.engine.month_keys``);
# the job queued takes the one after the dead attempts, so a user with no job yet
# gets the bare key and a user whose job died gets ``:2``, then ``:3``.
_QUEUE_CHECK_INS = text(
    """
    INSERT INTO jobs (user_id, kind, payload, idempotency_key)
    SELECT u.id, 'checkin.monthly', CAST(:payload AS jsonb),
      (CAST(:keys AS text[]))[count(j.id) + 1]
    FROM auth.users AS u
    LEFT JOIN jobs AS j ON j.user_id = u.id AND j.idempotency_key = ANY(:keys)
    WHERE u.id = ANY(:user_ids)
      AND NOT EXISTS (
        SELECT 1 FROM check_ins AS c WHERE c.user_id = u.id AND c.period = :period)
    GROUP BY u.id
    HAVING count(j.id) FILTER (WHERE j.status <> 'dead') = 0
      AND count(j.id) < :attempts
    ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
    """
)


def _queue_check_ins(connection: Connection, now: dt.datetime) -> int:
    """Spec 015 rule 14: the month's ``checkin.monthly`` job for every user who
    still needs the month's check-in, the month being the person's at ``now`` in
    their own zone (spec 019 rule 13).

    A user needs it while they have no check-in for the month, none of the
    month's keyed jobs is queued, running or succeeded, and fewer than
    ``CHECKIN_ATTEMPTS_PER_MONTH`` of them are dead. So the first tick of a
    person's month reaches them; a later one a user still without the month's
    job (the worker was down on the 1st, or the user signed up since) and a user
    whose job died (issue 399), under the next attempt's key, until three have
    died. A check-in the person built with Check in now (rule 23) ends the
    re-queue. Users, their zones, jobs and check-ins are read across accounts,
    so this runs here, on the privileged connection, with one insert per
    distinct month.
    """
    by_month: dict[dt.date, list[uuid.UUID]] = defaultdict(list)
    for user_id, time_zone in connection.execute(_USER_ZONES):
        month = person_day_at(now, zone_for(time_zone, user_id=user_id)).month
        by_month[month].append(user_id)
    queued = 0
    for month, user_ids in sorted(by_month.items()):
        payload = json.dumps(monthly_payload(month, "schedule"), sort_keys=True)
        queued += connection.execute(
            _QUEUE_CHECK_INS,
            {
                "payload": payload,
                "keys": month_keys(month),
                "period": month,
                "attempts": CHECKIN_ATTEMPTS_PER_MONTH,
                "user_ids": user_ids,
            },
        ).rowcount
    return queued


_QUEUE_EXPLANATIONS = text(
    """
    WITH candidates AS (
      SELECT d.id, d.user_id
      FROM current_decisions AS d
      WHERE d.calculator::text = ANY(:calculators)
        AND NOT EXISTS (SELECT 1 FROM explanations AS e WHERE e.decision_id = d.id)
        AND NOT EXISTS (
          SELECT 1 FROM explanation_job_attempts AS a WHERE a.decision_id = d.id)
        AND NOT EXISTS (
          SELECT 1 FROM jobs AS j
          WHERE j.user_id = d.user_id AND j.idempotency_key = :prefix || d.id::text)
      ORDER BY d.created_at, d.id
      LIMIT :limit
    ), reserved AS (
      INSERT INTO explanation_job_attempts (decision_id, user_id)
      SELECT id, user_id FROM candidates
      WHERE true
      ON CONFLICT (decision_id) DO NOTHING
      RETURNING decision_id, user_id
    )
    INSERT INTO jobs (user_id, kind, payload, idempotency_key)
    SELECT r.user_id, 'explain.write',
      jsonb_build_object('decision_id', r.decision_id::text), :prefix || r.decision_id::text
    FROM reserved AS r
    WHERE true
    ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
    """
)


def queue_explanation_backfill(connection: Connection, *, limit: int) -> int:
    """Spec 008 rule 20a (issue 283): queue ``explain.write`` for current decisions
    that never got an explanation; returns how many this call queued.

    Decisions saved before the save queued the job have no explanation and no
    job. Each current version of a calculator the route explains, with no
    ``explanations`` row and no job under the save's own idempotency key
    (``app/explain_jobs.py``, any status), gets the job the save would have
    queued, oldest first and at most ``limit`` per call.
    The handler then applies rule 20 as the person, under their own budget. A
    decision with a fallback or stale row already has one and is left to the
    person's click. Decisions are read across users, so this runs here, on the
    privileged connection. The jobs are due at once, on the queue's clock, as a
    save's are.
    """
    return connection.execute(
        _QUEUE_EXPLANATIONS,
        {
            "prefix": EXPLAIN_KEY_PREFIX,
            "calculators": [kind.value for kind in BENEFITS_QUERIES],
            "limit": limit,
        },
    ).rowcount


# The world's zones run from UTC-12 to UTC+14, so the calendar month of an
# instant in some person's zone is its month at one of these two offsets.
_ZONE_EXTREMES = (dt.timedelta(hours=-12), dt.timedelta(hours=14))


def prune_finished_jobs(connection: Connection, now: dt.datetime) -> int:
    """Spec 001 rule 30: delete ``succeeded`` and ``dead`` jobs that finished more
    than 30 days before ``now``; returns how many went.

    Kept past that age: a ``checkin.monthly`` job keyed to a month that is still
    the current month in some zone, under any of the month's attempt keys
    (``_queue_check_ins`` dedupes on those keys and counts the dead ones, so
    deleting one would queue the month's check-in again), and a job an export
    still points at (the export row cascades from its job; the job goes on
    the tick after ``export_store.expire_old`` takes the export). ``llm_calls``
    rows keep their counts with ``job_id`` set to null.
    """
    current_keys = sorted(
        {key for offset in _ZONE_EXTREMES for key in month_keys((now + offset).date())}
    )
    current_check_in = and_(
        Job.kind == JobKind.CHECKIN_MONTHLY,
        Job.idempotency_key.is_not(None),
        Job.idempotency_key.in_(current_keys),
    )
    pruned: int = connection.execute(
        delete(Job)
        .where(Job.status.in_((JobStatus.SUCCEEDED, JobStatus.DEAD)))
        .where(Job.finished_at < now - PRUNE_FINISHED_JOBS_AFTER)
        .where(not_(current_check_in))
        .where(not_(export_store.still_exported(Job.id)))
    ).rowcount
    return pruned


def _prune_ticks(connection: Connection) -> int:
    return connection.execute(
        text(
            "DELETE FROM jobs WHERE kind = 'schedule.tick' AND status = 'succeeded'"
            " AND finished_at < now() - make_interval(secs => :age)"
        ),
        {"age": PRUNE_TICKS_AFTER_SECONDS},
    ).rowcount


def _queue_next_tick(connection: Connection) -> None:
    connection.execute(
        text(
            "INSERT INTO jobs (kind, run_after)"
            " SELECT 'schedule.tick', now() + make_interval(secs => :interval)"
            " WHERE NOT EXISTS ("
            "   SELECT 1 FROM jobs WHERE kind = 'schedule.tick' AND status = 'queued')"
        ),
        {"interval": TICK_INTERVAL_SECONDS},
    )


def _step[T](
    connection: Connection,
    errors: dict[str, str],
    name: str,
    run: Callable[[], T],
    fallback: T,
) -> T:
    """Run one step of the tick in its own savepoint.

    A step that raises is rolled back alone and recorded under ``name`` in
    ``errors`` (and logged with its traceback); the tick goes on with
    ``fallback`` as the step's count, so one broken step never stops the
    scheduler (issue 323).
    """
    try:
        with connection.begin_nested():
            return run()
    except Exception as exc:
        errors[name] = queue.error_text(exc)
        logger.exception("tick step failed", extra={"step": name, "error": errors[name]})
        return fallback


def tick(*, bind: QueueBind | None = None, now: dt.datetime | None = None) -> dict[str, Any]:
    now = now or dt.datetime.now(dt.UTC)
    errors: dict[str, str] = {}
    with privileged_connection(bind) as connection:
        if not _locked(connection):
            return {
                "requeued": 0,
                "dead": 0,
                "pruned": 0,
                "pruned_jobs": 0,
                "expired": 0,
                "checkins_queued": 0,
                "explanations_queued": 0,
                "skipped": True,
                "errors": errors,
            }
        requeued, dead = _step(
            connection, errors, "requeue_stale", lambda: _requeue_stale(connection), (0, 0)
        )
        pruned = _step(connection, errors, "prune_ticks", lambda: _prune_ticks(connection), 0)
        # Retention (spec 004 rule 21): unconfirmed uploads go after 7 days.
        expired = _step(
            connection,
            errors,
            "expire_uploads",
            lambda: store.expire_unconfirmed(connection, now=now),
            0,
        )
        # Retention (spec 016 rule 15): plan PDFs go after 7 days.
        _step(
            connection,
            errors,
            "expire_exports",
            lambda: export_store.expire_old(connection, now=now),
            None,
        )
        # Expire exports first: a retained PDF must not cascade with its job.
        pruned_jobs = _step(
            connection,
            errors,
            "prune_finished_jobs",
            lambda: prune_finished_jobs(connection, now),
            0,
        )
        _step(
            connection, errors, "prune_counters", lambda: prune_counters(connection, now=now), None
        )
        checkins_queued = _step(
            connection, errors, "queue_check_ins", lambda: _queue_check_ins(connection, now), 0
        )
        # Spec 008 rule 20a: decisions saved before the save queued their explanation.
        explanations_queued = _step(
            connection,
            errors,
            "queue_explanation_backfill",
            lambda: queue_explanation_backfill(connection, limit=EXPLAIN_BACKFILL_PER_TICK),
            0,
        )
        # Not a step: a tick that cannot queue its successor has failed, and the
        # worker's idle poll re-arms the chain.
        _queue_next_tick(connection)
    return {
        "requeued": requeued,
        "dead": dead,
        "pruned": pruned,
        "pruned_jobs": pruned_jobs,
        "expired": expired,
        "checkins_queued": checkins_queued,
        "explanations_queued": explanations_queued,
        "skipped": False,
        "errors": errors,
    }


_TICK_PENDING = text(
    "SELECT EXISTS (SELECT 1 FROM jobs WHERE kind = 'schedule.tick'"
    " AND status IN ('queued', 'running'))"
)


def ensure_tick(*, bind: QueueBind | None = None, delay_seconds: int = 0) -> bool:
    """Start the tick chain when no tick is queued or running. True when one was queued.

    The worker calls this on startup and after every poll (issue 323), so
    the common case, a tick already pending, is the one read above; only then
    does it take the tick lock and insert.
    """
    with privileged_connection(bind) as connection:
        if connection.execute(_TICK_PENDING).scalar_one():
            return False
        connection.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": TICK_LOCK})
        inserted = connection.execute(
            text(
                "INSERT INTO jobs (kind, run_after)"
                " SELECT 'schedule.tick', now() + make_interval(secs => :delay)"
                " WHERE NOT EXISTS ("
                "  SELECT 1 FROM jobs WHERE kind = 'schedule.tick'"
                "  AND status IN ('queued', 'running'))"
                " RETURNING id"
            ),
            {"delay": delay_seconds},
        ).first()
    return inserted is not None


WorkerStatus = Literal["ok", "stale"]

# A live worker heartbeats every 30 s while a handler runs and ticks every 60 s
# when idle, so three quiet tick intervals mean it is down (spec 002 rule 38).
WORKER_STALE_AFTER_SECONDS = 3 * TICK_INTERVAL_SECONDS


@dataclass(frozen=True)
class WorkerHealth:
    status: WorkerStatus
    # When the last tick finished; None before any (or when the read failed).
    last_tick_at: dt.datetime | None


_LAST_SEEN = text(
    """
    WITH ticked AS (
      SELECT max(finished_at) AS at FROM jobs
      WHERE kind = 'schedule.tick' AND status = 'succeeded'),
    beat AS (SELECT max(heartbeat_at) AS at FROM jobs WHERE status = 'running')
    SELECT ticked.at AS last_tick_at,
      greatest(beat.at, ticked.at) > now() - make_interval(secs => :stale) AS recent
    FROM ticked, beat
    """
)


def worker_health(*, bind: QueueBind | None = None) -> WorkerHealth:
    """``ok`` when the worker heartbeated or finished a tick in the last three
    tick intervals, with the last tick's finish time.

    For ``GET /health``. Reads across users, so it lives here, on the
    privileged connection. ``greatest`` skips NULLs; no activity at all is
    NULL, which is ``stale``.
    """
    with privileged_connection(bind) as connection:
        row = connection.execute(_LAST_SEEN, {"stale": WORKER_STALE_AFTER_SECONDS}).one()
    return WorkerHealth("ok" if row.recent else "stale", row.last_tick_at)


def worker_status(*, bind: QueueBind | None = None) -> WorkerStatus:
    return worker_health(bind=bind).status


def run_tick(ctx: JobContext) -> dict[str, Any]:
    """The ``schedule.tick`` handler."""
    return tick(bind=ctx.queue_bind, now=ctx.services.clock())
