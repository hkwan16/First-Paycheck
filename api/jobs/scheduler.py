"""The ``schedule.tick`` system job (spec 002 rule 36).

Each tick runs under ``pg_try_advisory_xact_lock(42)``, so at most one
scheduler acts at a time even with several workers, and the lock goes away
with the transaction if the worker dies. A tick requeues running jobs whose
heartbeat is more than 10 minutes old (as a failed attempt, so the usual
backoff and the 5-attempt limit apply), prunes finished ticks older than an
hour, expires uploads left unconfirmed for 7 days and deletes day-old
rate-limit counters (spec 004 rule 21), prunes succeeded and dead jobs
finished more than 30 days ago (spec 001 rule 30), queues each person's month's
``checkin.monthly`` job for every user still without one (spec 015 rule 14,
spec 019 rule 13),
and queues the next tick 60 seconds out. ``worker_status`` tells
``GET /health`` whether the worker is alive from the same rows (spec 002
rule 38). This module may use the privileged
connection: it reads and changes rows across users.
"""

from __future__ import annotations

import datetime as dt
import json
import uuid
from collections import defaultdict
from typing import Any, Literal

from sqlalchemy import Connection, and_, delete, not_, text

from app.ratelimit import prune_counters
from checkin.engine import checkin_key, monthly_payload
from db.enums import JobKind, JobStatus
from db.models import Job
from db.person_day import person_day_at, zone_for
from export import store as export_store
from ingest import store
from jobs import queue
from jobs.context import JobContext
from jobs.queue import ClaimedJob, QueueBind, privileged_connection

TICK_LOCK = 42
TICK_INTERVAL_SECONDS = 60
STALE_AFTER_SECONDS = 600
PRUNE_TICKS_AFTER_SECONDS = 3600
PRUNE_FINISHED_JOBS_AFTER = dt.timedelta(days=30)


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

_QUEUE_CHECK_INS = text(
    """
    INSERT INTO jobs (user_id, kind, payload, idempotency_key)
    SELECT u.id, 'checkin.monthly', CAST(:payload AS jsonb), :key
    FROM auth.users AS u
    WHERE u.id = ANY(:user_ids) AND NOT EXISTS (
      SELECT 1 FROM jobs AS j WHERE j.user_id = u.id AND j.idempotency_key = :key)
    ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
    """
)


def _queue_check_ins(connection: Connection, now: dt.datetime) -> int:
    """Spec 015 rule 14: one ``checkin.monthly`` job per user and month, the month
    being the person's at ``now`` in their own zone (spec 019 rule 13).

    The first tick of a person's month reaches them; a later one only a user
    still without the month's job (the worker was down on the 1st, or the user
    signed up since). Users and their zones are read across accounts, so this
    runs here, on the privileged connection, with one insert per distinct month.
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
            {"payload": payload, "key": checkin_key(month), "user_ids": user_ids},
        ).rowcount
    return queued


# The world's zones run from UTC-12 to UTC+14, so the calendar month of an
# instant in some person's zone is its month at one of these two offsets.
_ZONE_EXTREMES = (dt.timedelta(hours=-12), dt.timedelta(hours=14))


def prune_finished_jobs(connection: Connection, now: dt.datetime) -> int:
    """Spec 001 rule 30: delete ``succeeded`` and ``dead`` jobs that finished more
    than 30 days before ``now``; returns how many went.

    Kept past that age: a ``checkin.monthly`` job keyed to a month that is still
    the current month in some zone (``_queue_check_ins`` dedupes on that key, so
    deleting it would queue the month's check-in again), and a job an export
    still points at (the export row cascades from its job; the job goes on
    the tick after ``export_store.expire_old`` takes the export). ``llm_calls``
    rows keep their counts with ``job_id`` set to null.
    """
    current_months = sorted({checkin_key((now + offset).date()) for offset in _ZONE_EXTREMES})
    current_check_in = and_(
        Job.kind == JobKind.CHECKIN_MONTHLY,
        Job.idempotency_key.is_not(None),
        Job.idempotency_key.in_(current_months),
    )
    pruned: int = connection.execute(
        delete(Job)
        .where(Job.status.in_((JobStatus.SUCCEEDED, JobStatus.DEAD)))
        .where(Job.finished_at < now - PRUNE_FINISHED_JOBS_AFTER)
        .where(not_(current_check_in))
        .where(not_(export_store.still_exported(Job.id)))
    ).rowcount
    return pruned


def tick(*, bind: QueueBind | None = None, now: dt.datetime | None = None) -> dict[str, Any]:
    now = now or dt.datetime.now(dt.UTC)
    with privileged_connection(bind) as connection:
        if not _locked(connection):
            return {
                "requeued": 0,
                "dead": 0,
                "pruned": 0,
                "pruned_jobs": 0,
                "expired": 0,
                "checkins_queued": 0,
                "skipped": True,
            }
        requeued, dead = _requeue_stale(connection)
        pruned = connection.execute(
            text(
                "DELETE FROM jobs WHERE kind = 'schedule.tick' AND status = 'succeeded'"
                " AND finished_at < now() - make_interval(secs => :age)"
            ),
            {"age": PRUNE_TICKS_AFTER_SECONDS},
        ).rowcount
        # Retention (spec 004 rule 21): unconfirmed uploads go after 7 days.
        expired = store.expire_unconfirmed(connection, now=now)
        # Retention (spec 016 rule 15): plan PDFs go after 7 days.
        export_store.expire_old(connection, now=now)
        # Retention (spec 001 rule 30): finished jobs go after 30 days, once the
        # exports that may still point at them have had their 7 days.
        pruned_jobs = prune_finished_jobs(connection, now)
        prune_counters(connection, now=now)
        checkins_queued = _queue_check_ins(connection, now)
        connection.execute(
            text(
                "INSERT INTO jobs (kind, run_after)"
                " SELECT 'schedule.tick', now() + make_interval(secs => :interval)"
                " WHERE NOT EXISTS ("
                "   SELECT 1 FROM jobs WHERE kind = 'schedule.tick' AND status = 'queued')"
            ),
            {"interval": TICK_INTERVAL_SECONDS},
        )
    return {
        "requeued": requeued,
        "dead": dead,
        "pruned": pruned,
        "pruned_jobs": pruned_jobs,
        "expired": expired,
        "checkins_queued": checkins_queued,
        "skipped": False,
    }


def ensure_tick(*, bind: QueueBind | None = None) -> bool:
    """Start the tick chain when no tick is queued or running. True when one was queued."""
    with privileged_connection(bind) as connection:
        connection.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": TICK_LOCK})
        inserted = connection.execute(
            text(
                "INSERT INTO jobs (kind) SELECT 'schedule.tick' WHERE NOT EXISTS ("
                "  SELECT 1 FROM jobs WHERE kind = 'schedule.tick'"
                "  AND status IN ('queued', 'running'))"
                " RETURNING id"
            )
        ).first()
    return inserted is not None


WorkerStatus = Literal["ok", "stale"]

# A live worker heartbeats every 30 s while a handler runs and ticks every 60 s
# when idle, so 5 quiet minutes means it is down (spec 002 rule 38).
WORKER_STALE_AFTER_SECONDS = 300

_LAST_SEEN = text(
    """
    SELECT greatest(
      (SELECT max(heartbeat_at) FROM jobs WHERE status = 'running'),
      (SELECT max(finished_at) FROM jobs
        WHERE kind = 'schedule.tick' AND status = 'succeeded')
    ) > now() - make_interval(secs => :stale)
    """
)


def worker_status(*, bind: QueueBind | None = None) -> WorkerStatus:
    """``ok`` when the worker heartbeated or finished a tick in the last 5 minutes.

    For ``GET /health``. Reads across users, so it lives here, on the
    privileged connection. ``greatest`` skips NULLs; no activity at all is
    NULL, which is ``stale``.
    """
    with privileged_connection(bind) as connection:
        recent = connection.execute(_LAST_SEEN, {"stale": WORKER_STALE_AFTER_SECONDS}).scalar()
    return "ok" if recent else "stale"


def run_tick(ctx: JobContext) -> dict[str, Any]:
    """The ``schedule.tick`` handler."""
    return tick(bind=ctx.queue_bind, now=ctx.services.clock())
