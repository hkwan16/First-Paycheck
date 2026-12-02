"""Exceptions a job handler raises to steer the queue (spec 002 rule 34).

``RetryLater`` asks for a later attempt; ``PermanentFailure`` says no attempt
can succeed. Anything else is an ordinary failure, which backs off.
"""

from __future__ import annotations

MAX_RETRY_AFTER_SECONDS = 86_400


class RetryLater(Exception):
    """The work cannot be done yet (for example Plaid's PRODUCT_NOT_READY).

    The queue treats it as a failed attempt, waiting at least
    ``after_seconds`` before the next one (spec 002 rule 34).
    """

    def __init__(self, message: str, *, after_seconds: int = 0) -> None:
        if not 0 <= after_seconds <= MAX_RETRY_AFTER_SECONDS:
            raise ValueError(f"after_seconds must be 0-{MAX_RETRY_AFTER_SECONDS}")
        super().__init__(message)
        self.after_seconds = after_seconds


class PermanentFailure(Exception):
    """An error no retry can fix: a malformed payload, a kind with no handler,
    a worker with no provider for the job.

    The queue marks the job ``dead`` after the attempt that raised it, with
    the error recorded, instead of backing off five times (issue 331).
    """


class UnknownJobKind(PermanentFailure, LookupError):
    """No handler is registered for a job's kind."""
