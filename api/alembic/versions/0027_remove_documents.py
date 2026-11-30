"""documents: the owner may delete a row (spec 005 rule 22j, issue 264).

``DELETE /docs/{id}`` deletes a ``failed`` document's row (with its blob, which
``ingest/store.py`` deletes first) under the owner policy. ``0003_documents``
granted ``authenticated`` SELECT, INSERT and UPDATE on ``documents`` and nothing
more, so the route needs this one grant; the policy from ``enable_rls`` is
``FOR ALL`` and already holds a delete to the owner's rows. A superseded copy's
document is retired as replaced (an UPDATE), not deleted, and ``pay_stubs``
stays append-only: no grant changes there. No new column, table or function.
The downgrade revokes the grant.

Revision ID: 0027_remove_documents
Revises: 0026_the_persons_day
Create Date: 2026-11-26
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0027_remove_documents"
down_revision: str | None = "0026_the_persons_day"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("GRANT DELETE ON public.documents TO authenticated")


def downgrade() -> None:
    op.execute("REVOKE DELETE ON public.documents FROM authenticated")
