"""The migration graph, read from the revision files alone (no database).

* **One head.** Two pull requests that each add a revision fork the graph, and
  ``alembic upgrade head`` then refuses to run. CI runs upgrade, downgrade and
  ``alembic check`` but never counted heads; this does.
* **Numbered after its parent.** Every revision's four-digit prefix is greater
  than its parent's, so the chain reads in file order, except the three
  inversions in ``ORDER_EXCEPTIONS``, which are history and stay as they are.
  A new revision takes the number after the head's and revises the head.
* **Named by its id.** A revision file is named by its ``revision`` string, as
  ``alembic.ini``'s ``file_template = %(rev)s`` intends.
"""

from __future__ import annotations

import re
from pathlib import Path

from alembic.script import Script, ScriptDirectory

from tests.support.database import alembic_config

REVISION_ID = re.compile(r"^(\d{4})_[a-z0-9_]+$")

# Revisions whose number is lower than their parent's: {revision: its parent}.
# All three come from October 21, 2026, when spec 001 had assigned 0003, 0004
# and 0005 to the M2, M3 and M8 tables before M1 was finished, and each later
# gap was filled by a fix on main while a milestone branch was still open:
# * 0003_documents revises 0006_webhook_fn: the M1 webhook function (0006,
#   12:05) landed before the M2 tables (0003, 12:51), so 0003 was written to
#   revise it.
# * 0004_decisions revises 0007_lock_alembic_version: the M3 branch wrote 0004
#   revising 0003 (14:04) while a grants fix on main took 0007 and revised
#   0003 too (14:35); the merge pointed 0004 at 0007.
# * 0009_w4_calendar_kind revises 0011_no_model_reason: a worker fix on main
#   took 0011 (16:36); the W-4 branch (M7) then wrote 0009 and the check-in
#   branch (M8) wrote 0012, each revising 0011; M7 merged first and the M8
#   merge pointed 0012 at 0009. There is no 0010.
# Renumbering any of them would change the ids stored in every deployed
# alembic_version, so they stay. Nothing new goes here: a revision written
# today is numbered after the head.
ORDER_EXCEPTIONS: dict[str, str] = {
    "0003_documents": "0006_webhook_fn",
    "0004_decisions": "0007_lock_alembic_version",
    "0009_w4_calendar_kind": "0011_no_model_reason",
}


def revisions() -> list[Script]:
    return list(ScriptDirectory.from_config(alembic_config()).walk_revisions())


def number(revision_id: str) -> int:
    match = REVISION_ID.match(revision_id)
    assert match, f"{revision_id!r} is not NNNN_slug"
    return int(match.group(1))


def test_exactly_one_head() -> None:
    heads = ScriptDirectory.from_config(alembic_config()).get_heads()
    assert len(heads) == 1, f"the migration graph has {len(heads)} heads: {sorted(heads)}"


def test_each_revision_is_numbered_after_its_parent() -> None:
    out_of_order: list[str] = []
    for script in revisions():
        parent = script.down_revision
        if parent is None:
            continue
        assert isinstance(parent, str), f"{script.revision} merges branches: {parent!r}"
        if ORDER_EXCEPTIONS.get(script.revision) == parent:
            continue
        if number(script.revision) <= number(parent):
            out_of_order.append(f"{script.revision} revises {parent}")
    assert out_of_order == [], "\n".join(out_of_order)


def test_order_exceptions_are_still_real() -> None:
    parents = {script.revision: script.down_revision for script in revisions()}
    for revision_id, parent in ORDER_EXCEPTIONS.items():
        assert parents.get(revision_id) == parent, f"{revision_id} no longer revises {parent}"
        assert number(revision_id) < number(parent)


def test_revision_ids_match_file_names() -> None:
    for script in revisions():
        assert Path(script.path).stem == script.revision, (
            f"{Path(script.path).name} declares revision {script.revision!r}"
        )
