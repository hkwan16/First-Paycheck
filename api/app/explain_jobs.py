"""The ``explain.write`` job's identity (spec 008 rule 20a): one job per decision,
under the idempotency key ``explain.write:<decision id>``.

Shared by the save (``app/decision_effects.py:queue_explanation``), the decision
reads that name the job (``routers/decisions.py``) and the scheduler's backfill
(``jobs/scheduler.py:queue_explanation_backfill``, issue 283). The scheduler
cannot import the save's module (``app.deps`` imports the scheduler, and the
save's module reaches ``app.deps`` through the routers), so the key lives here,
with nothing heavier than the enum behind it.
"""

from __future__ import annotations

import uuid

from db.enums import JobKind

__all__ = ["EXPLAIN_KEY_PREFIX", "explain_idempotency_key"]

EXPLAIN_KEY_PREFIX = f"{JobKind.EXPLAIN_WRITE.value}:"


def explain_idempotency_key(decision_id: uuid.UUID) -> str:
    return f"{EXPLAIN_KEY_PREFIX}{decision_id}"
