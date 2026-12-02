"""The newest confirmed benefits summary (spec 013 rule 14a, issue 311): the
summary whose plans the health plan step compares, and the document an older
summary is retired as replaced by when it is removed. Runs in the caller's user
session, under row-level security.
"""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from db.enums import DocumentStatus, DocumentType
from db.models import Document

__all__ = ["newest_confirmed_summary"]


def newest_confirmed_summary(session: Session) -> uuid.UUID | None:
    """The id of the user's confirmed ``benefits`` document with the greatest
    ``confirmed_at`` (ties to the smaller id, the order ``GET /benefits-plans``
    lists summaries in, rule 14), replaced by an upload or not; None when no
    summary is confirmed."""
    return session.scalars(
        select(Document.id)
        .where(
            Document.type == DocumentType.BENEFITS,
            Document.status == DocumentStatus.CONFIRMED,
        )
        .order_by(Document.confirmed_at.desc(), Document.id)
        .limit(1)
    ).first()
