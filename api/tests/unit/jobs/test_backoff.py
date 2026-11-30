"""Retry schedule and error text for failed jobs (spec 002 rule 34)."""

from __future__ import annotations

import pytest
from sqlalchemy.exc import IntegrityError, StatementError

from jobs.errors import PermanentFailure, RetryLater, UnknownJobKind
from jobs.queue import MAX_ATTEMPTS, backoff_seconds, error_text, retry_delay


def test_backoff_schedule() -> None:
    assert [backoff_seconds(n) for n in range(1, MAX_ATTEMPTS)] == [60, 120, 240, 480]
    assert MAX_ATTEMPTS == 5


def test_backoff_is_capped_at_one_hour() -> None:
    assert backoff_seconds(7) == 3600
    assert backoff_seconds(40) == 3600


def test_retry_later_waits_at_least_its_own_delay() -> None:
    assert retry_delay(1, RetryLater("not ready", after_seconds=300)) == 300
    assert retry_delay(4, RetryLater("not ready", after_seconds=30)) == 480
    assert retry_delay(2, ValueError("boom")) == 120


def test_error_text_names_the_type_and_is_truncated() -> None:
    assert error_text(ValueError("bad input")) == "ValueError: bad input"
    long = error_text(RuntimeError("x" * 2000))
    assert len(long) == 500
    assert long.startswith("RuntimeError: xxx")


class FakeDriverError(Exception):
    """What psycopg raises: the message, then Postgres's DETAIL on its own line."""


def integrity_error() -> IntegrityError:
    return IntegrityError(
        "INSERT INTO category_rules (merchant_norm) VALUES (%(merchant)s)",
        {"merchant": "SECRET-MERCHANT-42"},
        FakeDriverError(
            'duplicate key value violates unique constraint "category_rules_key"\n'
            "DETAIL:  Key (merchant_norm)=(SECRET-MERCHANT-42) already exists."
        ),
    )


def test_a_database_errors_text_is_its_type_and_the_drivers_first_line() -> None:
    """Spec 001 rule 28: no statement, no parameters, no DETAIL (issue 321)."""
    assert error_text(integrity_error()) == (
        'IntegrityError: duplicate key value violates unique constraint "category_rules_key"'
    )


def test_a_statement_error_without_a_driver_error_keeps_its_own_message() -> None:
    error = StatementError("could not bind", "INSERT INTO t VALUES (%(v)s)", {"v": "SECRET"}, None)
    assert error_text(error) == "StatementError: could not bind"


def test_an_unknown_kind_is_a_permanent_failure() -> None:
    # The worker dies the job at once (spec 002 rule 34); the type still names the cause.
    assert issubclass(UnknownJobKind, PermanentFailure)
    assert error_text(UnknownJobKind("no handler for job kind x")) == (
        "UnknownJobKind: no handler for job kind x"
    )


@pytest.mark.parametrize("after", [-1, 86_401])
def test_retry_later_rejects_unreasonable_delays(after: int) -> None:
    with pytest.raises(ValueError, match="after_seconds"):
        RetryLater("x", after_seconds=after)
