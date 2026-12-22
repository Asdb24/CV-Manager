"""The message box and the announcements without a database: the contracts' text rules, the
service's calls and refusals, the API surface, and that no text reaches a response or a log."""

from __future__ import annotations

import json
import logging
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast
from uuid import UUID, uuid4

import pytest
from cv_api.app import create_app
from cv_api.integrity import IntegrityError
from cv_api.support import ERRORS, Support
from cv_foundation.database import PersistenceError
from cv_foundation.settings import Component, Profile, load_settings
from cv_foundation.support_contracts import (
    AnnouncementCreate,
    AnnouncementCursor,
    AnnouncementList,
    SupportMessageCreate,
    SupportMessagePage,
    SupportReadMark,
)
from fastapi.testclient import TestClient
from pydantic import ValidationError

ROOT = Path(__file__).resolve().parents[2]
PRIVATE_TEXT = "Nội dung riêng tư SYNTHETIC-7f3a"
STAFF = uuid4()
APPLICATION = uuid4()


def message(seq: int, reference: dict[str, Any] | None = None) -> dict[str, Any]:
    return {
        "id": str(uuid4()),
        "seq": seq,
        "author_id": str(STAFF),
        "author_login_name": "synthetic-staff",
        "author_side": "staff",
        "body": PRIVATE_TEXT,
        "reference": reference,
        "created_at": "2026-12-15T09:00:00+07:00",
    }


class FakeTx:
    def __init__(self, value: Any) -> None:
        self.value = value
        self.calls: list[tuple[str, tuple[Any, ...]]] = []

    def execute(self, statement: str, parameters: tuple[Any, ...] = ()) -> Any:
        self.calls.append((statement, parameters))
        return SimpleNamespace(fetchone=lambda: (self.value,))


class Service(Support):
    def __init__(self, tx: FakeTx) -> None:
        super().__init__(cast(Any, None))
        self.tx = tx

    @contextmanager
    def transaction(self, proof: str, forbidden: str = "SUPPORT_ACCESS_DENIED") -> Iterator[Any]:
        assert proof == "proof"
        yield self.tx


class Refusing:
    def __init__(self, error: PersistenceError) -> None:
        self.error = error

    @contextmanager
    def staff(self, proof: str) -> Iterator[Any]:
        raise self.error
        yield


def refused(error: PersistenceError, forbidden: str = "SUPPORT_ACCESS_DENIED") -> tuple[int, str]:
    try:
        with Support(cast(Any, Refusing(error))).transaction("proof", forbidden):
            pass
    except IntegrityError as refusal:
        assert set(refusal.record) == {"code", "message"}
        return refusal.status, refusal.record["code"]
    raise AssertionError("not refused")


def test_a_message_is_trimmed_text_of_one_to_2000_characters() -> None:
    sent = SupportMessageCreate.model_validate({"body": "  Cần hỗ trợ\r\nhồ sơ này\t  "})
    assert sent.body == "Cần hỗ trợ\nhồ sơ này" and sent.application_id is None
    # Composed (NFC): a decomposed Vietnamese letter becomes one character.
    assert SupportMessageCreate.model_validate({"body": "Việt"}).body == "Việt"
    assert len(SupportMessageCreate.model_validate({"body": "a" * 2000}).body) == 2000
    linked = SupportMessageCreate.model_validate(
        {"body": "Xem", "application_id": str(APPLICATION)}
    )
    assert linked.application_id == APPLICATION
    for wrong in [
        {"body": ""},
        {"body": " \n\t "},
        {"body": "a" * 2001},
        {"body": "chuông\x07"},
        {"body": "ẩn​ký tự"},
        {"body": "dòng\rcũ"},
        {"body": 12},
        {"body": "Xem", "application_id": "not-a-uuid"},
        # Text only: no file, no other reference.
        {"body": "Xem", "attachment": "cv.pdf"},
        {"body": "Xem", "ref_kind": "screening_run"},
    ]:
        with pytest.raises(ValidationError):
            SupportMessageCreate.model_validate(wrong)


def test_a_refused_text_is_not_quoted_by_the_validation_error() -> None:
    with pytest.raises(ValidationError) as refused_text:
        SupportMessageCreate.model_validate({"body": PRIVATE_TEXT + "\x07"})
    assert PRIVATE_TEXT not in str(refused_text.value)
    assert PRIVATE_TEXT not in json.dumps(refused_text.value.errors(include_url=False), default=str)


def test_an_announcement_has_a_one_line_title_and_a_body() -> None:
    created = AnnouncementCreate.model_validate(
        {"title": "  Lịch họp sáng thứ Hai  ", "body": "Họp lúc 9h00.\n\nPhòng 2."}
    )
    assert (created.title, created.body) == ("Lịch họp sáng thứ Hai", "Họp lúc 9h00.\n\nPhòng 2.")
    for wrong in [
        {"title": "Hai\ndòng", "body": "Nội dung"},
        {"title": "a" * 161, "body": "Nội dung"},
        {"title": " ", "body": "Nội dung"},
        {"title": "Tiêu đề", "body": "a" * 4001},
        {"title": "Tiêu đề", "body": "\x1b[31m"},
        {"title": "Tiêu đề", "body": "Nội dung", "severity": "urgent"},
    ]:
        with pytest.raises(ValidationError):
            AnnouncementCreate.model_validate(wrong)
    with pytest.raises(ValidationError):
        SupportReadMark.model_validate({"through_seq": -1})


def test_the_service_calls_each_function_with_its_arguments() -> None:
    key = uuid4()
    page = {"staff_user_id": str(STAFF), "items": [message(1)], "has_more": False}
    tx = FakeTx({**page, "next_before": None})
    assert Service(tx).messages("proof", STAFF, None, 50).items[0].body == PRIVATE_TEXT
    tx = FakeTx({"message": message(2), "replayed": False})
    sent = SupportMessageCreate(body="Xem giúp", application_id=APPLICATION)
    assert Service(tx).send("proof", STAFF, key, sent).replayed is False
    assert tx.calls == [
        ("SELECT cv.support_message_send_v1(%s,%s,%s,%s)", (STAFF, "Xem giúp", APPLICATION, key))
    ]
    tx = FakeTx({"staff_user_id": str(STAFF), "read_seq": 2, "unread": 0})
    Service(tx).mark_read("proof", STAFF, SupportReadMark(through_seq=2))
    assert tx.calls == [("SELECT cv.support_thread_read_v1(%s,%s)", (STAFF, 2))]
    tx = FakeTx({"id": str(key), "replayed": True})
    Service(tx).delete_message("proof", key, key)
    assert tx.calls == [("SELECT cv.support_message_delete_v1(%s,%s)", (key, key))]
    tx = FakeTx({"items": [], "has_more": False, "next_before": None})
    Service(tx).announcements("proof", True, 20)
    assert tx.calls == [("SELECT cv.announcements_v1(%s,%s,%s,%s)", (True, 20, None, None))]
    at = datetime(2026, 12, 15, 9, 0, 0, 123456, tzinfo=UTC)
    tx = FakeTx(
        {
            "items": [],
            "has_more": True,
            "next_before": {"at": "2026-12-15T08:59:00.5+07:00", "id": str(key)},
        }
    )
    listed = Service(tx).announcements("proof", False, 2, (at, key))
    assert tx.calls == [("SELECT cv.announcements_v1(%s,%s,%s,%s)", (False, 2, at, key))]
    assert listed.next_before is not None and listed.next_before.id == key
    # `next_before` is always there, set exactly when there is more, with an instant that
    # names its offset and the id.
    cursor = {"at": at.isoformat(), "id": str(key)}
    with pytest.raises(ValidationError):
        AnnouncementList.model_validate({"items": [], "has_more": False})
    for wrong in (
        {"has_more": True, "next_before": None},
        {"has_more": False, "next_before": cursor},
        {"has_more": True, "next_before": {"at": at.isoformat()}},
        {"has_more": True, "next_before": {**cursor, "at": "2026-12-15T09:00:00"}},
    ):
        with pytest.raises(ValidationError):
            AnnouncementList.model_validate({"items": [], **wrong})
    assert AnnouncementList.model_validate(
        {"items": [], "has_more": True, "next_before": cursor}
    ).next_before == AnnouncementCursor(at=at, id=key)


def test_a_reference_is_either_visible_or_unavailable_without_an_id() -> None:
    visible = {
        "state": "visible",
        "application_id": str(APPLICATION),
        "candidate_id": str(uuid4()),
        "candidate_name": "Nguyễn Văn An (hư cấu)",
        "position_title": "Kế toán",
    }
    page = SupportMessagePage.model_validate(
        {
            "staff_user_id": str(STAFF),
            "items": [message(1, visible), message(2, {"state": "unavailable"}), message(3)],
            "has_more": True,
            "next_before": 1,
        }
    )
    assert [m.reference.state if m.reference else None for m in page.items] == [
        "visible",
        "unavailable",
        None,
    ]
    # An unavailable reference carries nothing that says which application it was.
    with pytest.raises(ValidationError):
        SupportMessagePage.model_validate(
            {
                "staff_user_id": str(STAFF),
                "items": [message(1, {"state": "unavailable", "application_id": str(APPLICATION)})],
                "has_more": False,
                "next_before": None,
            }
        )


@pytest.mark.parametrize(
    ("error", "forbidden", "expected"),
    [
        (PersistenceError("SUPPORT_THREAD_NOT_FOUND"), None, (404, "SUPPORT_THREAD_NOT_FOUND")),
        (
            PersistenceError("SUPPORT_REFERENCE_NOT_FOUND"),
            None,
            (404, "SUPPORT_REFERENCE_NOT_FOUND"),
        ),
        (PersistenceError("IDEMPOTENCY_CONFLICT"), None, (409, "IDEMPOTENCY_CONFLICT")),
        (PersistenceError("ANNOUNCEMENT_INPUT_INVALID"), None, (422, "ANNOUNCEMENT_INPUT_INVALID")),
        (PersistenceError("ACCESS_DENIED", "SCOPE_DENIED"), None, (409, "SCOPE_DENIED")),
        # The attached record's consent ended before commit: retry, not "no right to the box".
        (PersistenceError("CANDIDATE_ACCESS_DENIED"), None, (409, "SCOPE_DENIED")),
        # A permission the role lacks: forbidden, still signed in.
        (PersistenceError("ACCESS_DENIED", "ACCESS_DENIED"), None, (403, "SUPPORT_ACCESS_DENIED")),
        (
            PersistenceError("ACCESS_DENIED", "ACCESS_DENIED"),
            "ANNOUNCEMENT_ACCESS_DENIED",
            (403, "ANNOUNCEMENT_ACCESS_DENIED"),
        ),
        # A dead session signs out.
        (PersistenceError("ACCESS_DENIED", "AUTH_REVOKED"), None, (401, "AUTH_DENIED")),
        (PersistenceError("DATABASE_BUSY"), None, (503, "DATABASE_BUSY")),
    ],
)
def test_refusals_are_mapped_to_codes_and_vietnamese_messages(
    error: PersistenceError, forbidden: str | None, expected: tuple[int, str]
) -> None:
    assert refused(error, forbidden or "SUPPORT_ACCESS_DENIED") == expected
    if expected[1] in ERRORS:
        assert ERRORS[expected[1]][0] == expected[0]


def test_the_api_serves_the_message_box_and_the_announcements() -> None:
    settings = load_settings(ROOT / "infra/config/test.json", Profile.TEST, Component.API)
    paths = create_app(settings).openapi()["paths"]
    expected = {
        ("/staff/v1/support/threads", "get"): "listSupportThreads",
        ("/staff/v1/support/threads/{staff_user_id}/messages", "get"): "listSupportMessages",
        ("/staff/v1/support/threads/{staff_user_id}/messages", "post"): "sendSupportMessage",
        ("/staff/v1/support/threads/{staff_user_id}/read", "post"): "markSupportThreadRead",
        ("/staff/v1/support/unread", "get"): "getSupportUnread",
        ("/staff/v1/support/messages/{message_id}/delete", "post"): "deleteSupportMessage",
        ("/staff/v1/announcements", "get"): "listAnnouncements",
        ("/staff/v1/announcements", "post"): "createAnnouncement",
        ("/staff/v1/announcements/{announcement_id}/archive", "post"): "archiveAnnouncement",
        ("/staff/v1/announcements/{announcement_id}/delete", "post"): "deleteAnnouncement",
        ("/staff/v1/announcements/{announcement_id}/read", "post"): "markAnnouncementRead",
        ("/staff/v1/announcements/{announcement_id}/receipts", "get"): "listAnnouncementReceipts",
    }
    found = {
        (path, method): operation["operationId"]
        for path, item in paths.items()
        if path.startswith(("/staff/v1/support", "/staff/v1/announcements"))
        for method, operation in item.items()
    }
    assert found == expected
    # Changes need an idempotency key, except read marks; no text travels in a URL.
    for (path, method), operation in expected.items():
        names = {
            (p["in"], p["name"])
            for p in paths[path][method].get("parameters", [])
            if p["in"] != "path"
        }
        keyed = method == "post" and not path.endswith("/read")
        assert (("header", "Idempotency-Key") in names) is keyed, operation
        assert {name for where, name in names if where == "query"} <= {
            "limit",
            "before",
            "before_at",
            "before_id",
            "include_archived",
        }, operation
    schema = json.loads((ROOT / "contracts/generated/staff.openapi.json").read_bytes())
    schemas = schema["components"]["schemas"]
    assert {"SupportMessageCreate", "SupportMessagePage", "AnnouncementRecord"} <= set(schemas)
    assert schemas["SupportMessageCreate"]["properties"]["body"]["maxLength"] == 2000
    assert "support.manage" in json.dumps(schemas["StaffAccess"])


@pytest.fixture
def client() -> TestClient:
    settings = load_settings(ROOT / "infra/config/test.json", Profile.TEST, Component.API)
    return TestClient(create_app(settings))


def test_a_refused_request_does_not_echo_its_text(client: TestClient) -> None:
    headers = {
        "Authorization": "Bearer synthetic-validation-only-not-authenticated",
        "Idempotency-Key": str(uuid4()),
    }
    for path, body, code in [
        (f"/staff/v1/support/threads/{STAFF}/messages", {"body": PRIVATE_TEXT * 200}, "SUPPORT"),
        (f"/staff/v1/support/threads/{STAFF}/messages", {"body": PRIVATE_TEXT + "\x00"}, "SUPPORT"),
        (
            "/staff/v1/announcements",
            {"title": PRIVATE_TEXT + "\nx", "body": PRIVATE_TEXT},
            "ANNOUNCEMENT",
        ),
    ]:
        response = client.post(path, headers=headers, json=body)
        assert response.status_code == 422
        assert response.json()["code"] == code + "_INPUT_INVALID"
        assert response.headers["cache-control"] == "no-store"
        assert PRIVATE_TEXT not in response.text and "SYNTHETIC-7f3a" not in response.text


def test_only_a_refused_text_is_told_the_text_rules(client: TestClient) -> None:
    """A bad key, path id, query or read mark gets main's plain message, not the text rules."""
    keyed = {
        "Authorization": "Bearer synthetic-validation-only-not-authenticated",
        "Idempotency-Key": str(uuid4()),
    }
    unkeyed = {"Authorization": keyed["Authorization"]}
    thread = f"/staff/v1/support/threads/{STAFF}"
    announcements = "/staff/v1/announcements"
    support, announcement = "SUPPORT_INPUT_INVALID", "ANNOUNCEMENT_INPUT_INVALID"
    cases: list[tuple[str, str, dict[str, str], Any, str, bool]] = [
        ("post", thread + "/messages", keyed, {"body": "a" * 2001}, support, True),
        ("post", thread + "/messages", keyed, None, support, True),
        ("post", announcements, keyed, {"title": "x\ny", "body": "z"}, announcement, True),
        ("post", thread + "/messages", unkeyed, {"body": "Xem"}, support, False),
        ("post", "/staff/v1/support/threads/x/messages", keyed, {"body": "Xem"}, support, False),
        ("get", thread + "/messages?limit=500", keyed, None, support, False),
        ("get", thread + "/messages?before=0", keyed, None, support, False),
        ("post", thread + "/read", keyed, None, support, False),
        ("post", thread + "/read", keyed, {"through_seq": -1}, support, False),
        ("get", announcements + "?limit=500", keyed, None, announcement, False),
        ("get", announcements + "?include_archived=maybe", keyed, None, announcement, False),
        # A page after another needs both parts of the cursor, the time with its offset.
        (
            "get",
            announcements + "?before_at=2026-12-15T09:00:00Z",
            keyed,
            None,
            announcement,
            False,
        ),
        ("get", f"{announcements}?before_id={uuid4()}", keyed, None, announcement, False),
        (
            "get",
            f"{announcements}?before_at=2026-12-15T09:00:00&before_id={uuid4()}",
            keyed,
            None,
            announcement,
            False,
        ),
        (
            "get",
            announcements + "?before_at=2026-12-15T09:00:00Z&before_id=x",
            keyed,
            None,
            announcement,
            False,
        ),
        ("post", f"{announcements}/{uuid4()}/archive", unkeyed, None, announcement, False),
        ("post", announcements, unkeyed, {"title": "x", "body": "y"}, announcement, False),
    ]
    for method, path, headers, body, code, text in cases:
        response = client.request(method, path, headers=headers, json=body)
        assert response.status_code == 422, (method, path)
        message = ERRORS[code][1] if text else "Kiểm tra các trường bắt buộc và định dạng dữ liệu."
        assert response.json() == {"code": code, "message": message}, (method, path)


def test_a_message_that_fails_after_validation_leaves_no_text_in_the_log(
    client: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    response = client.post(
        f"/staff/v1/support/threads/{STAFF}/messages",
        headers={
            "Authorization": "Bearer synthetic-validation-only-not-authenticated",
            "Idempotency-Key": str(uuid4()),
        },
        json={"body": PRIVATE_TEXT, "application_id": str(APPLICATION)},
    )
    # No database here: refused by the session check, never processed.
    assert response.status_code in {401, 503}
    assert "SYNTHETIC-7f3a" not in response.text
    for record in caplog.records:
        assert "SYNTHETIC-7f3a" not in record.getMessage()
        assert "SYNTHETIC-7f3a" not in repr(record.args)


def test_no_part_of_the_ai_reads_the_message_box() -> None:
    sources = [
        *sorted((ROOT / "apps/worker/src").rglob("*.py")),
        *sorted((ROOT / "apps/api/src/cv_api").glob("ai_*.py")),
        *sorted((ROOT / "apps/api/src/cv_api").glob("rubric_assist*.py")),
        ROOT / "apps/api/src/cv_api/fairness.py",
    ]
    assert len(sources) > 3
    for source in sources:
        text = source.read_text(encoding="utf-8")
        for name in ("cv_api.support", "support_contracts", "support_message", "announcement"):
            assert name not in text, (source.name, name)


def test_seq_bounds_match_the_message_number() -> None:
    assert UUID(str(STAFF)) == STAFF
    with pytest.raises(ValidationError):
        SupportReadMark.model_validate({"through_seq": 2**53})
    with pytest.raises(ValidationError):
        SupportReadMark.model_validate({"through_seq": "3"})
