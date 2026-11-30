"""Removing a document's row: a failed upload goes with its blob, a superseded
copy is retired as replaced and its stub stays (spec 005 rule 22j, hand-worked
examples "Removing a row", issue 264). The cross-user case is in
``tests/rls/test_cross_user.py``.
"""

from __future__ import annotations

import datetime as dt
import uuid
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from httpx2 import Response
from sqlalchemy import Connection, text

from db.enums import DocumentStatus, DocumentStatusReason
from tests.conftest import FixtureUser
from tests.integration.test_docs_replace import uploaded
from tests.integration.test_pay_stub_supersede import ONE_ACME, listed, october
from tests.support.factories import make_document
from tests.support.pay_stub_copies import (
    LATE_OCTOBER,
    confirm,
    confirm_stub,
    document_of,
    proposed_document,
    replace,
)

Client = Callable[[FixtureUser], TestClient]


def rows(connection: Connection, document_id: uuid.UUID) -> tuple[int, int]:
    """How many ``documents`` and ``document_blobs`` rows name the document."""
    documents = connection.execute(
        text("SELECT count(*) FROM documents WHERE id = :id"), {"id": document_id}
    ).scalar_one()
    blobs = connection.execute(
        text("SELECT count(*) FROM document_blobs WHERE document_id = :id"), {"id": document_id}
    ).scalar_one()
    return int(documents), int(blobs)


def listed_documents(client: TestClient) -> list[uuid.UUID]:
    response = client.get("/docs")
    assert response.status_code == 200, response.text
    return [uuid.UUID(document["id"]) for document in response.json()]


def refused(response: Response, code: str) -> None:
    assert response.status_code == 409, response.text
    assert response.json()["error"]["code"] == code


# When the Acme stub's documents were confirmed or expired, for the rows made directly.
WHEN = dt.datetime(2026, 10, 17, 16, tzinfo=dt.UTC)


def test_a_failed_upload_is_removed_with_its_blob(
    db_connection: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    client = client_as(user_a)
    document = make_document(
        db_connection,
        user_a.id,
        status=DocumentStatus.FAILED,
        status_reason=DocumentStatusReason.UNREADABLE_FILE,
    )
    assert rows(db_connection, document) == (1, 1)

    response = client.delete(f"/docs/{document}")

    assert response.status_code == 204, response.text
    assert response.content == b""
    assert rows(db_connection, document) == (0, 0)
    assert listed_documents(client) == []
    assert client.get(f"/docs/{document}").status_code == 404


def test_an_expired_upload_is_removed(
    db_connection: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    client = client_as(user_a)
    document = make_document(
        db_connection,
        user_a.id,
        with_blob=False,
        status=DocumentStatus.FAILED,
        status_reason=DocumentStatusReason.EXPIRED,
        deleted_at=WHEN,
    )

    assert client.delete(f"/docs/{document}").status_code == 204
    assert rows(db_connection, document) == (0, 0)


def test_a_failed_replacement_with_an_older_row_is_in_use(
    db_connection: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    client = client_as(user_a)
    older = make_document(
        db_connection,
        user_a.id,
        status=DocumentStatus.FAILED,
        status_reason=DocumentStatusReason.UNREADABLE_FILE,
    )
    failed = uuid.UUID(uploaded(client, replaces=older))
    db_connection.execute(
        text(
            "UPDATE documents SET status = 'failed', status_reason = 'unreadable_file'"
            " WHERE id = :id"
        ),
        {"id": failed},
    )
    assert client.get(f"/docs/{failed}").json()["can_remove"] is False

    refused(client.delete(f"/docs/{failed}"), "document_in_use")
    assert rows(db_connection, failed) == (1, 1)
    assert client.get(f"/docs/{older}").json()["replaced_by_id"] == str(failed)


def two_copies(
    client: TestClient, connection: Connection, user: FixtureUser
) -> tuple[uuid.UUID, uuid.UUID, uuid.UUID, uuid.UUID]:
    """The Acme stub confirmed twice: ``(S1, D1, S2, D2)``; S2 superseded S1."""
    first = confirm_stub(client, connection, user)
    second = confirm_stub(client, connection, user)
    return first, document_of(connection, first), second, document_of(connection, second)


def test_a_superseded_copy_is_retired_and_its_stub_stays(
    db_connection: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    client = client_as(user_a)
    first, older, second, newer = two_copies(client, db_connection, user_a)

    response = client.delete(f"/docs/{older}")

    assert response.status_code == 204, response.text
    assert listed_documents(client) == [newer]
    detail = client.get(f"/docs/{older}")
    assert detail.status_code == 200, detail.text
    body = detail.json()
    assert body["replaced_by_id"] == str(newer)
    assert body["superseded"] is True
    assert body["can_remove"] is False
    assert body["pay_stub"]["id"] == str(first)
    stubs = db_connection.execute(text("SELECT count(*) FROM pay_stubs")).scalar_one()
    assert stubs == 2
    assert listed(client) == [second]
    assert october(client) == ONE_ACME


def test_a_superseded_copy_is_removable_even_when_an_older_upload_points_to_it(
    db_connection: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    client = client_as(user_a)
    failed = make_document(
        db_connection,
        user_a.id,
        status=DocumentStatus.FAILED,
        status_reason=DocumentStatusReason.UNREADABLE_FILE,
    )
    first, older, _, newer = two_copies(client, db_connection, user_a)
    replace(db_connection, user_a, failed, older)
    assert client.get(f"/docs/{older}").json()["can_remove"] is True

    response = client.delete(f"/docs/{older}")

    assert response.status_code == 204, response.text
    assert listed_documents(client) == [newer]
    assert client.get(f"/docs/{failed}").json()["replaced_by_id"] == str(older)
    assert client.get(f"/docs/{older}").json()["replaced_by_id"] == str(newer)
    assert client.get(f"/docs/{older}").json()["pay_stub"]["id"] == str(first)


def test_a_removed_copy_is_already_replaced(
    db_connection: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    client = client_as(user_a)
    _, older, _, newer = two_copies(client, db_connection, user_a)
    assert client.delete(f"/docs/{older}").status_code == 204

    refused(client.delete(f"/docs/{older}"), "document_replaced")
    assert listed_documents(client) == [newer]


def test_a_superseded_copy_cannot_claim_another_replacements_successor(
    db_connection: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    client = client_as(user_a)
    first = confirm_stub(client, db_connection, user_a)
    older = document_of(db_connection, first)
    other = confirm_stub(client, db_connection, user_a, **LATE_OCTOBER)
    replaced = document_of(db_connection, other)
    newer = proposed_document(db_connection, user_a)
    replace(db_connection, user_a, replaced, newer)
    confirm(client, newer)
    assert client.get(f"/docs/{older}").json()["can_remove"] is False

    refused(client.delete(f"/docs/{older}"), "document_in_use")
    assert set(listed_documents(client)) == {older, newer}
    assert client.get(f"/docs/{replaced}").json()["replaced_by_id"] == str(newer)


def test_the_current_copy_is_in_use(
    db_connection: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    client = client_as(user_a)
    _, older, second, newer = two_copies(client, db_connection, user_a)

    refused(client.delete(f"/docs/{newer}"), "document_in_use")
    # Both rows stay (made in one transaction, so their order is not fixed).
    assert set(listed_documents(client)) == {newer, older}
    assert listed(client) == [second]


def test_a_confirmed_benefits_summary_is_in_use(
    db_connection: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    client = client_as(user_a)
    document = make_document(
        db_connection,
        user_a.id,
        type="benefits",
        with_blob=False,
        status=DocumentStatus.CONFIRMED,
        confirmed_at=WHEN,
        deleted_at=WHEN,
    )

    refused(client.delete(f"/docs/{document}"), "document_in_use")
    assert listed_documents(client) == [document]


@pytest.mark.parametrize(
    "status",
    [
        DocumentStatus.UPLOADED,
        DocumentStatus.EXTRACTING,
        DocumentStatus.PROPOSED,
        DocumentStatus.MANUAL_ENTRY_REQUIRED,
    ],
)
def test_a_document_being_read_or_reviewed_is_refused(
    db_connection: Connection, client_as: Client, user_a: FixtureUser, status: DocumentStatus
) -> None:
    client = client_as(user_a)
    fields: dict[str, Any] = {}
    if status is DocumentStatus.PROPOSED:
        fields = {"proposal": {"fields": []}}
    elif status is DocumentStatus.MANUAL_ENTRY_REQUIRED:
        fields = {"proposal": {"fields": []}, "status_reason": DocumentStatusReason.REFUSED}
    document = make_document(db_connection, user_a.id, status=status, **fields)

    refused(client.delete(f"/docs/{document}"), "document_in_progress")
    assert listed_documents(client) == [document]
    assert rows(db_connection, document) == (1, 1)


def test_can_remove_names_the_removable_rows(
    db_connection: Connection, client_as: Client, user_a: FixtureUser
) -> None:
    client = client_as(user_a)
    _, older, _, newer = two_copies(client, db_connection, user_a)
    failed = make_document(
        db_connection,
        user_a.id,
        status=DocumentStatus.FAILED,
        status_reason=DocumentStatusReason.UNREADABLE_FILE,
    )
    proposed = make_document(
        db_connection, user_a.id, status=DocumentStatus.PROPOSED, proposal={"fields": []}
    )

    response = client.get("/docs")
    assert response.status_code == 200, response.text
    can_remove = {uuid.UUID(d["id"]): d["can_remove"] for d in response.json()}
    assert can_remove == {failed: True, older: True, newer: False, proposed: False}


def test_an_unknown_document_is_404(client_as: Client, user_a: FixtureUser) -> None:
    response = client_as(user_a).delete(f"/docs/{uuid.uuid4()}")
    assert response.status_code == 404, response.text
    assert response.json()["error"]["code"] == "not_found"
