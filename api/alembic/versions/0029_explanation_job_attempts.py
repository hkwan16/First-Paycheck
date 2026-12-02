"""Remember explanation enqueues after terminal job retention (spec 008 rule 20a).

Revision ID: 0029_explanation_job_attempts
Revises: 0028_explain_write_job
Create Date: 2026-12-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from db.rls import enable_rls

revision: str = "0029_explanation_job_attempts"
down_revision: str | None = "0028_explain_write_job"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "explanation_job_attempts",
        sa.Column("decision_id", sa.Uuid(), primary_key=True),
        sa.Column(
            "user_id", sa.Uuid(), sa.ForeignKey("auth.users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["decision_id", "user_id"],
            ["decisions.id", "decisions.user_id"],
            ondelete="CASCADE",
        ),
    )
    enable_rls("explanation_job_attempts", privileges=("SELECT", "INSERT"))
    # Jobs queued before this migration must keep their attempt after retention.
    # Join by the same key the save and backfill use, not an untrusted payload.
    op.execute(
        """
        INSERT INTO explanation_job_attempts (decision_id, user_id)
        SELECT d.id, d.user_id
        FROM decisions AS d
        JOIN jobs AS j ON j.user_id = d.user_id
          AND j.kind::text = 'explain.write'
          AND j.idempotency_key = 'explain.write:' || d.id::text
        """
    )


def downgrade() -> None:
    op.drop_table("explanation_job_attempts")
