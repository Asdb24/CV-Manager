"""Staff account contracts of 0062: display names, the password reset body, the session list."""

import unicodedata
from datetime import UTC, datetime
from uuid import uuid4

import pytest
from cv_foundation.auth_contracts import (
    StaffCreate,
    StaffIdentity,
    StaffPasswordReset,
    StaffRecord,
    StaffSessionList,
    StaffSessionRecord,
    StaffSessionsRevoked,
    StaffUpdate,
    valid_display_name,
)
from pydantic import ValidationError

PASSWORD = "SYNTHETIC contract password value"  # noqa: S105


def test_a_display_name_is_nfc_trimmed_and_one_line() -> None:
    name = "Trần Thị Bé"
    assert valid_display_name("  " + unicodedata.normalize("NFD", name) + "\t ") == name
    assert valid_display_name("a" * 80) == "a" * 80
    for bad in ("", "   ", "a" * 81, "Hai\ndòng", "Tên" + chr(0x202E), "Tên" + chr(0x200B) + "x"):
        with pytest.raises(ValueError, match="DISPLAY_NAME_INVALID"):
            valid_display_name(bad)
    # Line and paragraph separators, controls, format characters (also those outside the
    # General Punctuation block), lone surrogates, private-use and unassigned characters.
    for code in (
        0x2028,
        0x2029,
        0x0007,
        0x00AD,
        0xFEFF,
        0xD800,
        0x0600,
        0x06DD,
        0x070F,
        0x08E2,
        0x110BD,
        0x1D173,
        0xE000,
        0xF0000,
        0x2065,
        0x0378,
    ):
        with pytest.raises(ValueError, match="DISPLAY_NAME_INVALID"):
            valid_display_name("Tên" + chr(code) + "x")
    # White space of any kind is trimmed, not only the ASCII space.
    assert valid_display_name(chr(0xA0) + chr(0x3000) + "Lan" + chr(0x2003)) == "Lan"
    # Up to four combining marks in a row, not five.
    assert valid_display_name("x" + chr(0x301) * 4) == "x" + chr(0x301) * 4
    with pytest.raises(ValueError, match="DISPLAY_NAME_INVALID"):
        valid_display_name("x" + chr(0x301) * 5)


def test_a_blank_display_name_means_none_and_only_text_is_accepted() -> None:
    body = {"login_name": "synthetic-user", "password": PASSWORD, "role": "recruiter"}
    assert StaffCreate.model_validate(body).display_name is None
    assert StaffCreate.model_validate({**body, "display_name": "   "}).display_name is None
    assert StaffCreate.model_validate({**body, "display_name": " Lan "}).display_name == "Lan"
    for bad in (5, ["Lan"], "a" * 81, "La\r\nn"):
        with pytest.raises(ValidationError):
            StaffCreate.model_validate({**body, "display_name": bad})


def test_an_update_tells_an_absent_name_from_a_cleared_one() -> None:
    base = {"expected_revision": 3, "role": "recruiter", "active": True}
    absent = StaffUpdate.model_validate(base)
    cleared = StaffUpdate.model_validate({**base, "display_name": None})
    blank = StaffUpdate.model_validate({**base, "display_name": "  "})
    named = StaffUpdate.model_validate({**base, "display_name": "Lan"})
    assert "display_name" not in absent.model_fields_set
    assert "display_name" in cleared.model_fields_set and cleared.display_name is None
    assert "display_name" in blank.model_fields_set and blank.display_name is None
    assert named.display_name == "Lan"


def test_the_reset_body_never_shows_its_password() -> None:
    body = StaffPasswordReset.model_validate({"password": PASSWORD, "expected_revision": 2})
    assert PASSWORD not in repr(body) and PASSWORD not in str(body)
    assert body.password.get_secret_value() == PASSWORD
    for bad in (
        {"password": PASSWORD},
        {"password": "", "expected_revision": 1},
        {"password": PASSWORD, "expected_revision": 0},
        {"password": PASSWORD, "expected_revision": "1"},
        {"password": PASSWORD, "expected_revision": 1, "user_id": str(uuid4())},
    ):
        with pytest.raises(ValidationError):
            StaffPasswordReset.model_validate(bad)


def test_identities_and_records_made_before_0062_still_read() -> None:
    now = datetime.now(UTC)
    identity = {
        "instance_id": uuid4(),
        "tenant_id": uuid4(),
        "user_id": uuid4(),
        "session_id": uuid4(),
        "login_name": "synthetic-user",
        "role": "admin",
        "expires_at": now,
    }
    assert StaffIdentity.model_validate(identity).display_name is None
    record = {"user_id": uuid4(), "login_name": "x", "role": "admin", "active": True, "revision": 1}
    assert StaffRecord.model_validate(record).display_name is None
    assert StaffRecord.model_validate({**record, "display_name": "Lan"}).display_name == "Lan"


def test_the_session_list_is_closed() -> None:
    now = datetime.now(UTC)
    item = {
        "session_id": uuid4(),
        "created_at": now,
        "expires_at": now,
        "state": "ended",
        "ended_at": now,
        "end_reason": "password_reset",
        "current": False,
    }
    assert StaffSessionRecord.model_validate(item).end_reason == "password_reset"
    for bad in (
        {"ip": "127.0.0.1"},
        {"machine": "x"},
        {"device_id": "x"},
        {"last_seen_at": now},
        {"state": "online"},
        {"end_reason": "timeout"},
    ):
        with pytest.raises(ValidationError):
            StaffSessionRecord.model_validate({**item, **bad})
    listed = StaffSessionList.model_validate({"user_id": uuid4(), "sessions": [item], "as_of": now})
    assert len(listed.sessions) == 1
    with pytest.raises(ValidationError):
        StaffSessionList.model_validate(
            {"user_id": uuid4(), "sessions": [item] * 101, "as_of": now}
        )
    assert StaffSessionsRevoked.model_validate({"user_id": uuid4(), "revoked": 0}).revoked == 0
    with pytest.raises(ValidationError):
        StaffSessionsRevoked.model_validate({"user_id": uuid4(), "revoked": -1})
