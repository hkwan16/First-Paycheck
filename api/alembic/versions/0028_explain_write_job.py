"""The ``explain.write`` job kind (spec 008 rule 20a, issue 266).

``job_kind`` gains ``explain.write``: ``POST /decisions`` queues one per saved
decision the route explains, and the worker writes the explanation. Nothing
else changes: the job queue is generic, and the explanation rows are the
ones ``POST /explain`` writes.

Postgres adds an enum value in place but cannot drop one, so the downgrade
deletes ``explain.write`` jobs and rebuilds ``job_kind`` with its earlier
labels, as 0013_plan_export_job does.

Revision ID: 0028_explain_write_job
Revises: 0027_remove_documents
Create Date: 2026-11-26
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0028_explain_write_job"
down_revision: str | None = "0027_remove_documents"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

NEW_JOB_KIND = "explain.write"
# job_kind as 0013_plan_export_job left it.
OLD_JOB_KINDS = (
    "sync.initial",
    "sync.incremental",
    "categorize.run",
    "ingest.extract",
    "recurring.detect",
    "checkin.monthly",
    "schedule.tick",
    "plan.export",
)


def upgrade() -> None:
    op.execute(f"ALTER TYPE public.job_kind ADD VALUE IF NOT EXISTS '{NEW_JOB_KIND}'")


def downgrade() -> None:
    op.execute("DELETE FROM public.jobs WHERE kind::text = 'explain.write'")
    op.execute("ALTER TYPE public.job_kind RENAME TO job_kind_0028")
    postgresql.ENUM(*OLD_JOB_KINDS, name="job_kind").create(op.get_bind())
    # The CHECK compares kind with a job_kind literal; it cannot be carried
    # across the type change, so it is dropped and created again as 0002 wrote it.
    op.drop_constraint(op.f("ck_jobs_system_jobs_have_no_owner"), "jobs", type_="check")
    op.execute(
        "ALTER TABLE public.jobs ALTER COLUMN kind TYPE public.job_kind"
        " USING kind::text::public.job_kind"
    )
    op.create_check_constraint(
        op.f("ck_jobs_system_jobs_have_no_owner"),
        "jobs",
        "(kind = 'schedule.tick') = (user_id IS NULL)",
    )
    op.execute("DROP TYPE public.job_kind_0028")
