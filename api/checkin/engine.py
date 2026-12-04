"""The check-in engine (spec 015 rules 8-15, 23 and 25).

``reconcile`` is pure: given what a check-in holds, what the finders found and
which keys other check-ins already reported, it says what to insert, update,
retract and drop. ``run_check_in`` is the thin writer the ``checkin.monthly``
job calls in one user session, under RLS. ``refresh_dates`` is the smaller
writer ``POST /decisions`` calls in its own transaction: rule 7's finders only,
over the open check-in's date findings. ``queue_refresh`` is how a finished
recurring detection asks for a refresh, and ``queue_check_in_now`` how the
user does (``POST /check-ins``). ``settle_status`` keeps a check-in's
status in step with its findings, for the engine and ``PATCH``.
"""

from __future__ import annotations

import calendar
import datetime as dt
import uuid
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal

from sqlalchemy import delete, func, select, text, update
from sqlalchemy.orm import Session

from checkin.facts import load_events, load_facts
from checkin.findings import Facts, Finding, all_findings, overdue_deadline, upcoming_deadline
from db.calendar import DATE_FINDINGS
from db.enums import (
    CheckinStatus,
    CheckinTrigger,
    FindingKind,
    JobKind,
    RecurringStatus,
    RecurringUserStatus,
)
from db.models import CheckIn, CheckInFinding, Job, RecurringCharge
from db.pay_stubs import paycheck_ids
from db.person_day import person_day
from jobs import queue

__all__ = [
    "CHECKIN_ATTEMPTS_PER_MONTH",
    "CONDITIONS",
    "Changes",
    "CheckInRun",
    "DateRefresh",
    "Existing",
    "Subjects",
    "Trigger",
    "charge_gone",
    "checkin_key",
    "month_end",
    "month_keys",
    "monthly_payload",
    "queue_check_in_now",
    "queue_refresh",
    "reconcile",
    "refresh_dates",
    "run_check_in",
    "run_date",
    "settle_status",
    "subject_gone",
]

Trigger = Literal["schedule", "sync"]

# Rule 10.4: kinds that stop being true when their facts change, so an
# unhandled one that no finder produces any more is retracted.
CONDITIONS = frozenset(
    {
        FindingKind.ELECTION_MISMATCH,
        FindingKind.GOAL_OFF_PACE,
        FindingKind.UPCOMING_DEADLINE,
        FindingKind.OVERDUE_DEADLINE,
    }
)
# Events about a recurring charge: their subject is the charge's row.
RECURRING_EVENTS = frozenset(
    {FindingKind.RECURRING_NEW, FindingKind.RECURRING_CHANGED, FindingKind.RECURRING_STOPPED}
)
# A paycheck change's subject is the two stubs it compared.
_COMPARED_STUBS = ("pay_stub_id", "previous_pay_stub_id")


@dataclass(frozen=True)
class Existing:
    """A finding already on the check-in being refreshed."""

    id: uuid.UUID
    key: str
    kind: FindingKind
    # True when the user marked it done or dismissed.
    handled: bool
    # True when what it reports on no longer exists (``subject_gone``).
    subject_gone: bool = False


@dataclass(frozen=True)
class Subjects:
    """What the user still has for an event finding to report on (rule 10.4)."""

    charge_ids: Collection[uuid.UUID]
    # Stubs no newer confirm superseded (spec 005 rule 22c).
    current_stub_ids: Collection[uuid.UUID]


def _all_present(
    payload: dict[str, Any], fields: Sequence[str], ids: Collection[uuid.UUID]
) -> bool:
    try:
        return all(uuid.UUID(str(payload.get(name))) in ids for name in fields)
    except ValueError:
        return False


def charge_gone(
    kind: FindingKind, payload: dict[str, Any], charge_ids: Collection[uuid.UUID]
) -> bool:
    """A recurring finding whose charge is not one of the user's any more: an unlink
    removed it (spec 017 rule 14), or the detector stopped counting it (issue 200)."""
    return kind in RECURRING_EVENTS and not _all_present(
        payload, ("recurring_charge_id",), charge_ids
    )


def subject_gone(kind: FindingKind, payload: dict[str, Any], subjects: Subjects) -> bool:
    """Rule 10.4: an event finding whose subject the user no longer has.

    A recurring finding's charge goes when it was detected only from an
    unlinked institution (spec 017 rule 14). A paycheck change's stubs go when
    a newer confirm supersedes one and no candidate took the finding's key
    (a Replace that corrected the stub, spec 005 rule 22b). Conditions are
    retracted once no finder produces them, whatever they report on.
    """
    if kind in RECURRING_EVENTS:
        return charge_gone(kind, payload, subjects.charge_ids)
    if kind is FindingKind.PAY_CHANGE:
        return not _all_present(payload, _COMPARED_STUBS, subjects.current_stub_ids)
    return False


@dataclass(frozen=True)
class Changes:
    insert: list[Finding] = field(default_factory=list)
    update: list[tuple[uuid.UUID, Finding]] = field(default_factory=list)
    retract: list[uuid.UUID] = field(default_factory=list)
    dropped: list[Finding] = field(default_factory=list)


def reconcile(
    existing: Sequence[Existing],
    candidates: Sequence[Finding],
    reported_elsewhere: Collection[str],
) -> Changes:
    """Rule 10: what a refresh does to a check-in's findings."""
    changes = Changes()
    by_key = {row.key: row for row in existing}
    produced: set[str] = set()
    for finding in candidates:
        if finding.key in reported_elsewhere:
            changes.dropped.append(finding)
            continue
        produced.add(finding.key)
        row = by_key.get(finding.key)
        if row is None:
            changes.insert.append(finding)
        else:
            changes.update.append((row.id, finding))
    for row in existing:
        if row.key in produced or row.handled:
            continue
        if row.kind in CONDITIONS or row.subject_gone:
            changes.retract.append(row.id)
    return changes


@dataclass(frozen=True)
class CheckInRun:
    outcome: Literal["created", "refreshed", "skipped"]
    check_in_id: uuid.UUID | None = None
    inserted: int = 0
    updated: int = 0
    retracted: int = 0
    dropped: int = 0
    marked_active: int = 0

    def as_job_result(self) -> dict[str, Any]:
        return {
            "outcome": self.outcome,
            "check_in_id": str(self.check_in_id) if self.check_in_id else None,
            "inserted": self.inserted,
            "updated": self.updated,
            "retracted": self.retracted,
            "dropped": self.dropped,
            "marked_active": self.marked_active,
        }


# Rule 14: how many times a month the tick queues a user's check-in before a
# job that keeps dying is left alone (Check in now still works).
CHECKIN_ATTEMPTS_PER_MONTH = 3


def checkin_key(period: dt.date, attempt: int = 1) -> str:
    """The idempotency key of a user's scheduled check-in job for ``period``'s month
    (rule 14): the bare key for the first attempt, ``:{attempt}`` after a death."""
    key = f"checkin.monthly:{period:%Y-%m}"
    return key if attempt == 1 else f"{key}:{attempt}"


def month_keys(period: dt.date) -> list[str]:
    """Every key the month's job can carry, first attempt first (rule 14)."""
    return [checkin_key(period, attempt) for attempt in range(1, CHECKIN_ATTEMPTS_PER_MONTH + 1)]


def monthly_payload(period: dt.date, trigger: Trigger) -> dict[str, str]:
    """The ``checkin.monthly`` payload (rule 16)."""
    return {"period": period.isoformat(), "trigger": trigger}


def month_end(period: dt.date) -> dt.date:
    """The last day of ``period``'s month."""
    return period.replace(day=calendar.monthrange(period.year, period.month)[1])


def run_date(period: dt.date, today: dt.date) -> dt.date:
    """Rule 16 and spec 019 rule 11: the date a run judges ``period`` as of, the
    person's ``today`` kept within the month: its last day once the month is over,
    its first day when the run comes before the month began for the person."""
    return max(period, min(today, month_end(period)))


def _lock(session: Session, key: str) -> None:
    session.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"), {"key": key})


def _scheduled(session: Session, period: dt.date) -> CheckIn | None:
    return session.scalars(
        select(CheckIn)
        .where(CheckIn.period == period, CheckIn.triggered_by == CheckinTrigger.SCHEDULE)
        .with_for_update()
    ).one_or_none()


def _row(user_id: uuid.UUID, check_in_id: uuid.UUID, finding: Finding) -> CheckInFinding:
    return CheckInFinding(
        user_id=user_id,
        check_in_id=check_in_id,
        kind=finding.kind,
        severity=finding.severity,
        key=finding.key,
        decision_id=finding.decision_id,
        payload=finding.payload.model_dump(mode="json"),
    )


def _reported_elsewhere(
    session: Session, check_in_id: uuid.UUID, candidates: Sequence[Finding]
) -> set[str]:
    """Rule 10.1: the candidates' keys another of the user's check-ins already holds."""
    return set(
        session.scalars(
            select(CheckInFinding.key).where(
                CheckInFinding.check_in_id != check_in_id,
                CheckInFinding.key.in_([finding.key for finding in candidates]),
            )
        )
    )


def _write(
    session: Session,
    user_id: uuid.UUID,
    check_in_id: uuid.UUID,
    rows: Mapping[uuid.UUID, CheckInFinding],
    changes: Changes,
) -> None:
    """Rules 10.2-10.4 on the rows: insert, update in place (the action stays), delete."""
    for finding in changes.insert:
        session.add(_row(user_id, check_in_id, finding))
    for row_id, finding in changes.update:
        row = rows[row_id]
        row.severity = finding.severity
        row.decision_id = finding.decision_id
        row.payload = finding.payload.model_dump(mode="json")
    if changes.retract:
        session.execute(delete(CheckInFinding).where(CheckInFinding.id.in_(changes.retract)))


def settle_status(session: Session, check_in: CheckIn, now: dt.datetime) -> None:
    """Rule 13: completed when every finding (at least one) has a user action."""
    total, handled = session.execute(
        select(func.count(), func.count(CheckInFinding.user_action)).where(
            CheckInFinding.check_in_id == check_in.id
        )
    ).one()
    status = CheckinStatus.COMPLETED if total and total == handled else CheckinStatus.OPEN
    if status is check_in.status:
        return
    check_in.status = status
    check_in.completed_at = now if status is CheckinStatus.COMPLETED else None
    session.flush()


def run_check_in(
    session: Session,
    user_id: uuid.UUID,
    period: dt.date,
    *,
    now: dt.datetime,
    trigger: Trigger,
) -> CheckInRun:
    """Rules 8-11, 9a, 13 and 16: get or create the month's check-in and refresh it,
    judged as of the person's today at ``now`` kept within the month (spec 019 rule 11)."""
    day = person_day(session, user_id, now)
    today = run_date(period, day.today)
    # Two refreshes for one user never interleave, nor does a refresh with a
    # detection run that could flag a charge this run is about to consume.
    _lock(session, f"checkin:{user_id}")
    _lock(session, f"recurring.detect:{user_id}")
    check_in = _scheduled(session, period)
    outcome: Literal["created", "refreshed"] = "refreshed"
    if check_in is None:
        if trigger != "schedule":
            return CheckInRun(outcome="skipped")
        check_in = CheckIn(
            user_id=user_id, period=period, triggered_by=CheckinTrigger.SCHEDULE, as_of=today
        )
        session.add(check_in)
        session.flush()
        outcome = "created"
    elif check_in.status is not CheckinStatus.OPEN:
        return CheckInRun(outcome="skipped", check_in_id=check_in.id)
    # Rule 9a: the run is recorded even when reconcile changes nothing, with the
    # date it judged (spec 019 rule 12: stored, so a record keeps its date).
    check_in.last_run_at = now
    check_in.as_of = today

    paychecks = paycheck_ids(session)
    facts = load_facts(session, period, today, paychecks, zone=day.zone)
    candidates = all_findings(facts)
    rows = {
        row.id: row
        for row in session.scalars(
            select(CheckInFinding).where(CheckInFinding.check_in_id == check_in.id)
        )
    }
    elsewhere = _reported_elsewhere(session, check_in.id, candidates)
    subjects = Subjects(
        charge_ids=set(session.scalars(select(RecurringCharge.id))),
        current_stub_ids=paychecks.keys(),
    )
    changes = reconcile(
        [
            Existing(
                id=row.id,
                key=row.key,
                kind=row.kind,
                handled=row.user_action is not None,
                subject_gone=subject_gone(row.kind, row.payload, subjects),
            )
            for row in rows.values()
        ],
        candidates,
        elsewhere,
    )
    _write(session, user_id, check_in.id, rows, changes)

    # Rule 11: surfacing consumes the new and changed flags.
    surfaced = [
        charge.id
        for charge in facts.recurring
        if charge.status in (RecurringStatus.NEW, RecurringStatus.CHANGED)
        and charge.user_status is not RecurringUserStatus.IGNORED
    ]
    marked = 0
    if surfaced:
        marked = len(
            session.scalars(
                update(RecurringCharge)
                .where(
                    RecurringCharge.id.in_(surfaced),
                    RecurringCharge.status.in_((RecurringStatus.NEW, RecurringStatus.CHANGED)),
                )
                .values(status=RecurringStatus.ACTIVE)
                .returning(RecurringCharge.id)
            ).all()
        )
    session.flush()
    settle_status(session, check_in, now)
    return CheckInRun(
        outcome=outcome,
        check_in_id=check_in.id,
        inserted=len(changes.insert),
        updated=len(changes.update),
        retracted=len(changes.retract),
        dropped=len(changes.dropped),
        marked_active=marked,
    )


@dataclass(frozen=True)
class DateRefresh:
    """What a saved decision's date refresh did to the open check-in (rule 25)."""

    check_in_id: uuid.UUID
    inserted: int = 0
    updated: int = 0
    retracted: int = 0


def refresh_dates(session: Session, user_id: uuid.UUID, *, now: dt.datetime) -> DateRefresh | None:
    """Rule 25: a saved decision moved or dismissed dates, so the open check-in of
    the person's month judges its dates again, as of their today.

    Only rule 7's finders run, over the open events as they stand after the
    save, and only the check-in's date findings are reconciled (rule 10): the
    new version's date is inserted, or updates the same day's finding in place;
    the old version's date, whose event the save dismissed, is a cleared
    condition and goes unless handled. ``as_of`` moves to the day the dates
    were judged; ``last_run_at`` stays, because no pay stubs or spending were
    compared (rule 9a). None when the month has no open check-in (rule 8).
    """
    day = person_day(session, user_id, now)
    period = day.month
    _lock(session, f"checkin:{user_id}")
    check_in = _scheduled(session, period)
    if check_in is None or check_in.status is not CheckinStatus.OPEN:
        return None
    today = run_date(period, day.today)
    facts = Facts(period=period, today=today, events=load_events(session, today))
    candidates = [*upcoming_deadline(facts), *overdue_deadline(facts)]
    rows = {
        row.id: row
        for row in session.scalars(
            select(CheckInFinding).where(
                CheckInFinding.check_in_id == check_in.id,
                CheckInFinding.kind.in_(DATE_FINDINGS),
            )
        )
    }
    changes = reconcile(
        [
            Existing(id=row.id, key=row.key, kind=row.kind, handled=row.user_action is not None)
            for row in rows.values()
        ],
        candidates,
        _reported_elsewhere(session, check_in.id, candidates),
    )
    _write(session, user_id, check_in.id, rows, changes)
    check_in.as_of = today
    session.flush()
    settle_status(session, check_in, now)
    return DateRefresh(
        check_in_id=check_in.id,
        inserted=len(changes.insert),
        updated=len(changes.update),
        retracted=len(changes.retract),
    )


def queue_refresh(session: Session, user_id: uuid.UUID, period: dt.date) -> uuid.UUID | None:
    """Rule 15: queue a ``sync`` refresh when ``period``'s check-in (the person's month,
    spec 019) is open."""
    open_now = session.scalar(
        select(CheckIn.id).where(
            CheckIn.period == period,
            CheckIn.triggered_by == CheckinTrigger.SCHEDULE,
            CheckIn.status == CheckinStatus.OPEN,
        )
    )
    if open_now is None:
        return None
    return queue.enqueue_unless_queued(
        session,
        user_id=user_id,
        kind=JobKind.CHECKIN_MONTHLY,
        payload=monthly_payload(period, "sync"),
    )


def queue_check_in_now(session: Session, user_id: uuid.UUID, period: dt.date) -> uuid.UUID:
    """Rule 23: the month's scheduled job, queued early, or a refresh after it.

    The first request of the month queues the keyed job the tick would have
    queued (and two concurrent ones still make one). After that, the user's
    waiting job with the same payload answers (the keyed one until it starts),
    else a new unkeyed job refreshes the check-in the keyed one built.
    """
    payload = monthly_payload(period, "schedule")
    key = checkin_key(period)
    keyed = session.scalar(select(Job.id).where(Job.user_id == user_id, Job.idempotency_key == key))
    if keyed is None:
        return queue.enqueue(
            session,
            user_id=user_id,
            kind=JobKind.CHECKIN_MONTHLY,
            payload=payload,
            idempotency_key=key,
        )
    return queue.enqueue_unless_queued(
        session, user_id=user_id, kind=JobKind.CHECKIN_MONTHLY, payload=payload
    )
