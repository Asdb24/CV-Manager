"""Staff account contracts of 0062 and 0064: display names, password reset/change, sessions."""

import io
import json
import logging
import re
import sys
import threading
import unicodedata
import warnings
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from cv_api import app as api_app
from cv_api.app import create_app
from cv_api.authentication import Authentication, AuthenticationError, staff_session_summary
from cv_foundation import safe_logging
from cv_foundation.auth_contracts import (
    LoginResult,
    StaffCreate,
    StaffIdentity,
    StaffListed,
    StaffPasswordChange,
    StaffPasswordReset,
    StaffRecord,
    StaffSessionList,
    StaffSessionRecord,
    StaffSessionsRevoked,
    StaffUpdate,
    valid_display_name,
)
from cv_foundation.database import PersistenceError
from cv_foundation.settings import Settings
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from pydantic import ValidationError

ROOT = Path(__file__).resolve().parents[2]
PASSWORD = "SYNTHETIC contract password value"  # noqa: S105
OTHER_PASSWORD = "SYNTHETIC next contract password value"  # noqa: S105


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
    assert (
        StaffSessionRecord.model_validate({**item, "end_reason": "password_change"}).end_reason
        == "password_change"
    )


def test_staff_session_summary_and_staff_listed_contract() -> None:
    user_id = uuid4()
    t1 = datetime(2026, 12, 20, 8, 0, tzinfo=UTC)
    t2 = datetime(2026, 12, 22, 10, 30, tzinfo=UTC)
    t3 = datetime(2026, 12, 24, 14, 15, tzinfo=UTC)

    def make_session(created_at: datetime, state: str) -> StaffSessionRecord:
        ended_at = None if state == "active" else created_at + timedelta(hours=1)
        end_reason = "logout" if state == "ended" else None
        return StaffSessionRecord.model_validate(
            {
                "session_id": uuid4(),
                "created_at": created_at,
                "expires_at": created_at + timedelta(hours=12),
                "state": state,
                "ended_at": ended_at,
                "end_reason": end_reason,
                "current": False,
            }
        )

    def make_list(*items: StaffSessionRecord) -> StaffSessionList:
        return StaffSessionList(user_id=user_id, sessions=list(items), as_of=t3)

    # No sessions in the 7-day window.
    assert staff_session_summary(make_list()) == (False, None)

    # Only ended/expired sessions: signed_in is False and last_sign_in_at is the max created_at.
    only_closed = make_list(
        make_session(t1, "ended"),
        make_session(t3, "expired"),
        make_session(t2, "ended"),
    )
    assert staff_session_summary(only_closed) == (False, t3)

    # Active session present: signed_in is True; last_sign_in_at is still the max created_at.
    assert staff_session_summary(make_list(make_session(t2, "active"))) == (True, t2)
    mixed_older_active = make_list(make_session(t1, "active"), make_session(t3, "ended"))
    assert staff_session_summary(mixed_older_active) == (True, t3)
    mixed_newer_active = make_list(make_session(t3, "active"), make_session(t1, "ended"))
    assert staff_session_summary(mixed_newer_active) == (True, t3)

    base = {
        "user_id": user_id,
        "login_name": "synthetic-user",
        "role": "recruiter",
        "active": True,
        "revision": 1,
    }
    listed = StaffListed.model_validate({**base, "signed_in": True, "last_sign_in_at": t3})
    assert listed.signed_in is True and listed.last_sign_in_at == t3
    never = StaffListed.model_validate({**base, "signed_in": False, "last_sign_in_at": None})
    assert never.signed_in is False and never.last_sign_in_at is None
    for bad in (
        base,
        {**base, "signed_in": False},
        {**base, "last_sign_in_at": None},
        {**base, "signed_in": True, "last_sign_in_at": t3, "ip": "127.0.0.1"},
    ):
        with pytest.raises(ValidationError):
            StaffListed.model_validate(bad)
    with pytest.raises(ValidationError):
        StaffRecord.model_validate({**base, "signed_in": False, "last_sign_in_at": None})


def test_the_password_change_body_hides_both_secrets_and_stays_closed() -> None:
    body = StaffPasswordChange.model_validate(
        {"current_password": PASSWORD, "new_password": OTHER_PASSWORD}
    )
    for secret in (PASSWORD, OTHER_PASSWORD):
        assert secret not in repr(body) and secret not in str(body)
    assert body.current_password.get_secret_value() == PASSWORD
    assert body.new_password.get_secret_value() == OTHER_PASSWORD

    for bad in (
        {"current_password": PASSWORD},
        {"new_password": OTHER_PASSWORD},
        {"current_password": "", "new_password": OTHER_PASSWORD},
        {"current_password": PASSWORD, "new_password": ""},
        {"current_password": "x" * 1025, "new_password": OTHER_PASSWORD},
        {"current_password": PASSWORD, "new_password": "x" * 1025},
        {"current_password": "bad" + chr(0xD800), "new_password": OTHER_PASSWORD},
        {"current_password": PASSWORD, "new_password": "bad" + chr(0xD800)},
        {
            "current_password": PASSWORD,
            "new_password": OTHER_PASSWORD,
            "user_id": str(uuid4()),
        },
    ):
        with pytest.raises(ValidationError):
            StaffPasswordChange.model_validate(bad)


def test_identities_and_login_results_made_before_0064_default_password_change_required() -> None:
    now = datetime.now(UTC)
    raw_identity = {
        "instance_id": uuid4(),
        "tenant_id": uuid4(),
        "user_id": uuid4(),
        "session_id": uuid4(),
        "login_name": "synthetic-user",
        "role": "admin",
        "expires_at": now,
    }
    parsed_identity = StaffIdentity.model_validate(raw_identity)
    assert parsed_identity.password_change_required is False
    assert (
        StaffIdentity.model_validate(
            {**raw_identity, "password_change_required": True}
        ).password_change_required
        is True
    )
    parsed_login = LoginResult.model_validate(
        {"token": "synthetic-token", "identity": raw_identity}
    )
    assert parsed_login.password_change_required is False
    assert parsed_login.identity.password_change_required is False
    flagged_login = LoginResult.model_validate(
        {
            "token": "synthetic-token",
            "identity": {**raw_identity, "password_change_required": True},
            "password_change_required": True,
        }
    )
    assert flagged_login.password_change_required is True
    assert flagged_login.identity.password_change_required is True


def test_password_change_openapi_route_is_staff_only_and_secrets_never_echo() -> None:
    settings = Settings.model_validate_json(
        (ROOT / "infra/config/test.json").read_text(encoding="utf-8")
    )
    app = create_app(settings)
    paths = app.openapi()["paths"]
    assert set(paths["/auth/v1/password"]) == {"post"}
    assert paths["/auth/v1/password"]["post"]["operationId"] == "changeOwnPassword"

    staff_schema = json.loads(
        (ROOT / "contracts/generated/staff.openapi.json").read_text(encoding="utf-8")
    )
    assert staff_schema["paths"]["/auth/v1/password"]["post"]["operationId"] == "changeOwnPassword"

    public_text = (ROOT / "contracts/generated/public.openapi.json").read_text(encoding="utf-8")
    for forbidden in (
        "/auth/v1/password",
        "changeOwnPassword",
        "StaffPasswordChange",
        "password_change_required",
    ):
        assert forbidden not in public_text

    # Validation errors and safe_logging never echo current or new password values.
    secret_current = "SYNTHETIC-CURRENT-SECRET-991"  # noqa: S105
    secret_new = "SYNTHETIC-NEW-SECRET-992"  # noqa: S105
    with TestClient(app) as client:
        response = client.post(
            "/auth/v1/password",
            headers={
                "Authorization": "Bearer synthetic-validation-token",
                "Idempotency-Key": str(uuid4()),
            },
            json={
                "current_password": secret_current,
                "new_password": secret_new,
                "user_id": str(uuid4()),
            },
        )
        assert response.status_code == 422
        assert secret_current not in response.text and secret_new not in response.text

    with pytest.raises(ValidationError) as raised:
        StaffPasswordChange.model_validate(
            {
                "current_password": secret_current,
                "new_password": secret_new,
                "user_id": str(uuid4()),
            }
        )
    record = logging.getLogger("cv.test").makeRecord(
        "cv.test",
        logging.ERROR,
        __file__,
        1,
        "validation failed",
        (),
        (type(raised.value), raised.value, raised.value.__traceback__),
    )
    formatted = safe_logging.SafeFormatter().format(record)
    assert secret_current not in formatted and secret_new not in formatted


def test_password_change_safe_logging_never_leaks_secrets_or_hashes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Build secret markers at runtime so no source line in a stack frame carries them.
    secret_current = "".join(["SYNTHETIC-LOG-CURR-", "MARKER-7741"])
    secret_new_short = "".join(["SHORT-", "7742"])
    secret_new_valid = "".join(["SYNTHETIC-LOG-NEXT-", "MARKER-7743"])
    secret_wrong_type = "".join(["SYNTHETIC-TYPE-", "MARKER-7744"])

    settings = Settings.model_validate_json(
        (ROOT / "infra/config/test.json").read_text(encoding="utf-8")
    )
    app = create_app(settings)

    # Stub Authentication.staff_restricted to return a synthetic transaction so real
    # Passwords.validate / Passwords.verify run without requiring a PostgreSQL cluster.
    real_hash = Authentication(None, settings).passwords.hash("".join(["REAL-STORED-", "PW-77490"]))

    class _FakeRow:
        def __init__(self, payload: Any) -> None:
            self._payload = payload

        def fetchone(self) -> tuple[Any]:
            return (self._payload,)

    class _FakeTx:
        def execute(self, sql: str, _params: Any = None) -> _FakeRow:
            if "auth_private_configuration" in sql:
                return _FakeRow(
                    {
                        "policy": Authentication(None, settings).policy.model_dump(mode="json"),
                        "command_secret": "s" * 64,
                    }
                )
            if "staff_password_change_begin_v1" in sql:
                return _FakeRow(
                    {
                        "replayed": False,
                        "admitted": True,
                        "credential": {"credential_hash": real_hash},
                    }
                )
            raise AssertionError(f"unexpected SQL in unit test: {sql}")

    @contextmanager
    def fake_staff_restricted(
        _self: Authentication, _proof: str, *, administration: bool = False
    ) -> Iterator[Any]:
        yield _FakeTx()

    monkeypatch.setattr(Authentication, "staff_restricted", fake_staff_restricted)

    root = logging.getLogger()
    saved = (
        list(root.handlers),
        root.level,
        logging.lastResort,
        threading.excepthook,
        sys.excepthook,
        sys.unraisablehook,
        warnings.showwarning,
    )
    buffer = io.StringIO()
    try:
        root.handlers.clear()
        handler = safe_logging.install(buffer)
        handler.setLevel(logging.DEBUG)
        root.setLevel(logging.DEBUG)

        headers = {
            "Authorization": "Bearer synthetic-safe-log-token",
            "Idempotency-Key": str(uuid4()),
        }
        responses: list[tuple[int, str, str]] = []
        with TestClient(app) as client:
            # 1) 403 CURRENT_PASSWORD_INVALID (real Argon2id verification failure)
            r_invalid_curr = client.post(
                "/auth/v1/password",
                headers=headers,
                json={"current_password": secret_current, "new_password": secret_new_valid},
            )
            assert r_invalid_curr.status_code == 403
            assert r_invalid_curr.json()["code"] == "CURRENT_PASSWORD_INVALID"
            responses.append(
                (r_invalid_curr.status_code, r_invalid_curr.json()["code"], r_invalid_curr.text)
            )

            # 2) 422 PASSWORD_POLICY (short new password)
            r_policy = client.post(
                "/auth/v1/password",
                headers=headers,
                json={"current_password": secret_current, "new_password": secret_new_short},
            )
            assert r_policy.status_code == 422
            assert r_policy.json()["code"] == "PASSWORD_POLICY"
            responses.append((r_policy.status_code, r_policy.json()["code"], r_policy.text))

            # 3) 422 INPUT_INVALID (extra user_id field)
            r_extra = client.post(
                "/auth/v1/password",
                headers=headers,
                json={
                    "current_password": secret_current,
                    "new_password": secret_new_valid,
                    "user_id": str(uuid4()),
                },
            )
            assert r_extra.status_code == 422
            assert r_extra.json()["code"] == "INPUT_INVALID"
            responses.append((r_extra.status_code, r_extra.json()["code"], r_extra.text))

            # 4) 422 INPUT_INVALID (wrong field type carrying secret marker)
            r_wrong_type = client.post(
                "/auth/v1/password",
                headers=headers,
                json={
                    "current_password": [secret_wrong_type],
                    "new_password": {"nested": secret_new_valid},
                },
            )
            assert r_wrong_type.status_code == 422
            assert r_wrong_type.json()["code"] == "INPUT_INVALID"
            responses.append(
                (r_wrong_type.status_code, r_wrong_type.json()["code"], r_wrong_type.text)
            )

        # Also route explicit exception logs through the installed SafeHandler for each error class.
        logger = logging.getLogger("cv_api.test_password_change")
        for payload in (
            {
                "current_password": secret_current,
                "new_password": secret_new_valid,
                "user_id": str(uuid4()),
            },
            {"current_password": [secret_wrong_type], "new_password": 12345},
        ):
            try:
                StaffPasswordChange.model_validate(payload)
            except ValidationError:
                logger.exception("PASSWORD_CHANGE_VALIDATION_FAILED")
        for code in ("CURRENT_PASSWORD_INVALID", "PASSWORD_POLICY"):
            try:
                raise AuthenticationError(code)
            except AuthenticationError:
                logger.exception("PASSWORD_CHANGE_REFUSED code=%s", code)

        log_output = buffer.getvalue()
        assert "PASSWORD_CHANGE_VALIDATION_FAILED" in log_output
        assert "CURRENT_PASSWORD_INVALID" in log_output
        assert "PASSWORD_POLICY" in log_output

        forbidden = (
            secret_current,
            secret_new_short,
            secret_new_valid,
            secret_wrong_type,
            "argon2",
        )
        for marker in forbidden:
            assert marker not in log_output, f"secret leaked into SafeHandler log: {marker}"
            for status, code, body in responses:
                assert marker not in body, f"secret leaked into {status}/{code} response: {marker}"
    finally:
        root.handlers[:] = saved[0]
        root.setLevel(saved[1])
        logging.lastResort = saved[2]
        threading.excepthook = saved[3]
        sys.excepthook = saved[4]
        sys.unraisablehook = saved[5]
        warnings.showwarning = saved[6]


def _walk_api_routes(routes: list[Any]) -> list[APIRoute]:
    found: list[APIRoute] = []
    for route in routes:
        if isinstance(route, APIRoute):
            found.append(route)
        elif hasattr(route, "original_router"):
            found.extend(_walk_api_routes(list(route.original_router.routes)))
    return found


def test_exhaustive_all_protected_routes_enforce_full_staff_auth(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Introspect every route on create_app (with document storage enabled) and verify every
    /staff/* route and every non-allowlisted /auth/* route rejects restricted sessions with
    403 PASSWORD_CHANGE_REQUIRED via Authentication.staff (never staff_restricted)."""
    raw = json.loads((ROOT / "infra/config/test.json").read_text(encoding="utf-8"))
    doc_root = tmp_path / "documents"
    doc_root.mkdir()
    release_file = tmp_path / "release.json"
    release_file.write_text(
        json.dumps(
            {
                "manifest_version": "synthetic-route-audit",
                "release_kind": "portable",
                "owner": "native-release",
            }
        ),
        encoding="utf-8",
    )
    raw["profile"] = "standalone"
    raw["release_manifest"] = str(release_file)
    raw["dependencies"]["database_secret_env"] = "CV_SYNTHETIC_ROUTE_AUDIT_DB"  # noqa: S105
    raw["dependencies"]["document_root"] = str(doc_root)
    raw["dependencies"]["document_storage"] = {
        "staging_capacity_bytes": raw["resources"]["max_pdf_bytes"],
        "free_reserve_bytes": 0,
        "intent_ttl_seconds": 60,
        "cleanup_batch_size": 5,
        "scanner_required": False,
    }
    settings = Settings.model_validate(raw)

    staff_calls = 0

    @contextmanager
    def restricted_fail_staff(
        _self: Authentication, _proof: str, *, administration: bool = False
    ) -> Iterator[Any]:
        nonlocal staff_calls
        staff_calls += 1
        raise AuthenticationError("PASSWORD_CHANGE_REQUIRED")
        yield  # pragma: no cover

    @contextmanager
    def forbid_restricted(
        _self: Authentication, _proof: str, *, administration: bool = False
    ) -> Iterator[Any]:
        raise AssertionError("PROTECTED_ROUTE_CALLED_STAFF_RESTRICTED")
        yield  # pragma: no cover

    class _DummyDb:
        def close(self) -> None:
            return None

    monkeypatch.setattr(Authentication, "staff", restricted_fail_staff)
    monkeypatch.setattr(Authentication, "staff_restricted", forbid_restricted)
    monkeypatch.setattr(api_app, "configured_database", lambda _settings: _DummyDb())

    app = create_app(settings)
    all_routes = _walk_api_routes(list(app.routes))
    allowlist = {
        "/live",
        "/ready",
        "/public/capabilities",
        "/public/jobs",
        "/public/applications",
        "/contracts/client-configuration",
        "/auth/v1/instance",
        "/auth/v1/bootstrap",
        "/auth/v1/login",
        "/auth/v1/session",
        "/auth/v1/logout",
        "/auth/v1/password",
    }
    protected = [route for route in all_routes if route.path not in allowlist]
    assert len(protected) >= 100

    uid = str(uuid4())
    future = (datetime.now(UTC) + timedelta(days=7)).isoformat()
    valid_bodies: dict[str, dict[str, Any]] = {
        "revokeSession": {"session_id": uid},
        "createStaff": {"login_name": "syn-user", "password": PASSWORD, "role": "recruiter"},
        "updateStaff": {"expected_revision": 1, "role": "recruiter", "active": True},
        "resetStaffPassword": {"expected_revision": 1, "password": PASSWORD},
        "activatePolicy": {
            "kind": "source",
            "version": "v1",
            "expires_at": future,
            "definition": {
                "synthetic_only": True,
                "production_approval": False,
                "clock": "database-utc",
                "description": "Synthetic policy",
                "candidate_policy_format": "candidate-role-v2",
                "candidate_source_kinds": ["staff_entry"],
            },
        },
        "revokePolicy": {"reason": "Synthetic revocation"},
        "reserveCandidatePdf": {
            "file_name": "cv.pdf",
            "byte_count": 10,
            "content_digest": "0" * 64,
        },
        "removeCandidatePdf": {"document_revision": 1},
        "restoreCandidatePdf": {"document_revision": 1},
        "reviewCandidatePdfFact": {"expected_revision": 0, "decision": "confirmed"},
        "readCandidateGithub": {"account": "synthetic"},
        "createCompany": {"name": "Synthetic Co"},
        "updateCompany": {"expected_revision": 1, "name": "Synthetic Co"},
        "archiveCompany": {"expected_revision": 1},
        "restoreCompany": {"expected_revision": 1},
        "previewCompanyDelete": {"company_ids": [uid]},
        "deleteCompany": {"expected_revision": 1, "positions": 0, "applications": 0},
        "createPosition": {"title": "Synthetic Role"},
        "editPosition": {"expected_revision": 1, "title": "Synthetic Role"},
        "archivePosition": {"expected_revision": 1},
        "restorePosition": {"expected_revision": 1},
        "createJDVersion": {
            "expected_revision": 1,
            "content": "Synthetic JD",
            "source": "Synthetic source",
            "status": "draft",
            "reference_date": "2026-01-01",
            "previous_jd_id": None,
        },
        "writeRubricDefinition": {
            "expected_revision": 1,
            "previous_id": None,
            "status": "draft",
            "reviewed_warnings": [],
            "definition": {
                "title": "Synthetic Rubric",
                "jd_id": uid,
                "calculation": "ordinal-1-5-unknown-v1",
                "unknown": "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
                "rounding": "half_up_once_two_decimal_places",
                "criteria": [
                    {
                        "key": "c1",
                        "title": "Criterion 1",
                        "description": "Desc",
                        "feature_kind": "job_requirement",
                        "weight": "100",
                        "evidence_requirement": "Req",
                        "source_ids": [],
                        "mandatory": None,
                        "levels": [
                            {"level": level, "description": f"Level {level}", "duration": None}
                            for level in range(1, 6)
                        ],
                    }
                ],
                "policy": None,
                "declared_engine": None,
            },
        },
        "writeJobSourceVersion": {
            "expected_revision": 1,
            "previous_id": None,
            "title": "Synthetic Source",
            "content": "Source text",
            "provenance": "Internal",
            "license": "MIT",
            "status": "draft",
        },
        "requestRubricDraft": {"jd_id": uid, "source_ids": [], "requirement": "Need rubric"},
        "createCandidate": {
            "display_name": "Synthetic Candidate",
            "email": "syn@example.invalid",
            "phone": None,
            "source_kind": "staff_entry",
            "source_description": "Synthetic",
            "source_policy_id": uid,
            "consent_policy_id": uid,
            "retention_policy_id": uid,
            "erasure_policy_id": uid,
            "resource_policy_id": uid,
            "consent_expires_at": future,
            "consent_confirmed": True,
            "synthetic": True,
        },
        "editCandidate": {
            "display_name": "Synthetic Candidate",
            "email": "syn@example.invalid",
            "phone": None,
            "source_kind": "staff_entry",
            "source_description": "Synthetic",
            "source_policy_id": uid,
            "consent_policy_id": uid,
            "retention_policy_id": uid,
            "erasure_policy_id": uid,
            "resource_policy_id": uid,
            "consent_expires_at": future,
            "consent_confirmed": True,
            "synthetic": True,
            "expected_revision": 1,
            "correction_reason": "Synthetic edit",
        },
        "archiveCandidate": {"expected_revision": 1, "reason": "Synthetic archive"},
        "restoreCandidate": {"expected_revision": 1, "reason": "Synthetic restore"},
        "withdrawCandidate": {"expected_revision": 1, "reason": "Synthetic withdraw"},
        "eraseCandidate": {"expected_revision": 1},
        "renewCandidateConsent": {
            "expected_revision": 1,
            "reason": "Synthetic renewal",
            "consent_expires_at": future,
            "consent_confirmed": True,
            "contact": None,
        },
        "sendSupportMessage": {"body": "Synthetic message"},
        "markSupportThreadRead": {"through_seq": 1},
        "createAnnouncement": {"title": "Synthetic notice", "body": "Synthetic body"},
        "createApplication": {"candidate_id": uid, "position_id": uid},
        "moveApplicationStage": {
            "expected_revision": 1,
            "target_stage": "evaluating",
            "reason": "Synthetic move",
        },
        "createScreeningRun": {"position_id": uid, "title": "Synthetic Run"},
        "addScreeningItem": {"application_id": uid},
        "rescoreScreeningRun": {"title": "Synthetic Rescore"},
        "writeAssessment": {
            "expected_revision": 0,
            "ratings": [{"criterion_key": "c1", "level": 1, "evidence": []}],
            "reason": None,
            "ai_proposal_id": None,
        },
        "createFairnessCheck": {"run_ai": False},
    }

    with TestClient(app) as client:
        for route in protected:
            assert route.path.startswith(("/staff/", "/auth/")), route.path
            dep_names = [dep.call.__qualname__ for dep in route.dependant.dependencies if dep.call]
            assert any("proof" in name or "staff_authority" in name for name in dep_names), (
                route.path,
                dep_names,
            )

            assert route.methods
            method = next(iter(route.methods))
            path = re.sub(r"\{item\}", "1", route.path)
            path = re.sub(r"\{[^}]+\}", uid, path)
            params: dict[str, str] = {}
            if "/pdfs" in route.path:
                params["revision"] = "1"
            if route.path == "/staff/v1/screening-runs" and method == "GET":
                params["position_id"] = uid
            if route.operation_id == "getRubricHealth":
                params["rubric_definition_id"] = uid
            headers = {
                "Authorization": "Bearer synthetic-restricted-token",
                "Idempotency-Key": str(uuid4()),
            }
            kwargs: dict[str, Any] = {"headers": headers, "params": params}
            if route.path.endswith("/bytes") or route.path == "/staff/v1/intake/preview":
                headers["Content-Type"] = "application/pdf"
                kwargs["content"] = b"%PDF-1.4\n"
            elif route.operation_id in valid_bodies:
                kwargs["json"] = valid_bodies[route.operation_id]

            before = staff_calls
            response = client.request(method, path, **kwargs)
            assert response.status_code == 403, (
                method,
                route.path,
                route.operation_id,
                response.status_code,
                response.text,
            )
            assert response.json()["code"] == "PASSWORD_CHANGE_REQUIRED", (
                route.path,
                response.json(),
            )
            assert "no-store" in response.headers.get("cache-control", "")
            assert staff_calls == before + 1, route.path

        # Missing Authorization fails at proof dependency (401) before 422 body validation.
        unauth = client.post("/staff/v1/users", json={"invalid": True})
        assert unauth.status_code == 401 and unauth.json()["code"] == "AUTH_DENIED"


def test_password_change_http_boundary_and_error_redaction(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """Verify HTTP transport boundaries and zero secret/hash/token leakage across every error
    status path (401, 403, 409, 413, 422, 503)."""
    settings = Settings.model_validate_json(
        (ROOT / "infra/config/test.json").read_text(encoding="utf-8")
    )
    app = create_app(settings)
    secret_curr = "".join(["BOUNDARY-CURR-", "SECRET-9901"])
    secret_next = "".join(["BOUNDARY-NEXT-", "SECRET-9902"])
    secret_token = "".join(["BOUNDARY-BEARER-", "TOKEN-9903"])
    real_hash = Authentication(None, settings).passwords.hash("".join(["BOUNDARY-HASH-", "9904"]))
    policy_json = Authentication(None, settings).policy.model_dump(mode="json")

    mode: dict[str, str] = {"value": "invalid_curr"}

    class _FakeRow:
        def __init__(self, payload: Any) -> None:
            self._payload = payload

        def fetchone(self) -> tuple[Any]:
            return (self._payload,)

    class _FakeTx:
        def execute(self, sql: str, _params: Any = None) -> _FakeRow:
            if "auth_private_configuration" in sql:
                return _FakeRow({"policy": policy_json, "command_secret": "k" * 64})
            if "staff_password_change_begin_v1" in sql:
                if mode["value"] == "conflict":
                    raise PersistenceError("CONSTRAINT_REJECTED", "IDEMPOTENCY_CONFLICT")
                if mode["value"] == "throttled":
                    return _FakeRow({"replayed": False, "admitted": False, "credential": None})
                if mode["value"] == "busy":
                    raise AuthenticationError("AUTH_BUSY")
                if mode["value"] == "missing_cred":
                    return _FakeRow({"replayed": False, "admitted": True, "credential": None})
                return _FakeRow(
                    {
                        "replayed": False,
                        "admitted": True,
                        "credential": {"credential_hash": real_hash},
                    }
                )
            raise AssertionError(f"unexpected SQL: {sql}")

    @contextmanager
    def fake_staff_restricted(
        _self: Authentication, _proof: str, *, administration: bool = False
    ) -> Iterator[Any]:
        if mode["value"] == "dead":
            raise AuthenticationError("AUTH_DENIED")
        yield _FakeTx()

    monkeypatch.setattr(Authentication, "staff_restricted", fake_staff_restricted)

    base_headers = {
        "Authorization": f"Bearer {secret_token}",
        "Idempotency-Key": str(uuid4()),
    }
    responses: list[tuple[int, str]] = []
    with caplog.at_level(logging.DEBUG), TestClient(app) as client:
        # Missing / invalid Idempotency-Key -> 422 INPUT_INVALID.
        for bad_headers in (
            {"Authorization": f"Bearer {secret_token}"},
            {"Authorization": f"Bearer {secret_token}", "Idempotency-Key": "not-a-uuid"},
        ):
            r = client.post(
                "/auth/v1/password",
                headers=bad_headers,
                json={"current_password": secret_curr, "new_password": secret_next},
            )
            assert r.status_code == 422 and r.json()["code"] == "INPUT_INVALID"
            assert "no-store" in r.headers.get("cache-control", "")
            assert r.headers.get("x-content-type-options") == "nosniff"
            responses.append((r.status_code, r.text))

        # Cookie header -> 403 COOKIE_AUTH_FORBIDDEN; bad Origin -> 403 ORIGIN_DENIED;
        # scope header -> 403 CLIENT_SCOPE_FORBIDDEN.
        for extra, expected_code in (
            ({"Cookie": f"session={secret_token}"}, "COOKIE_AUTH_FORBIDDEN"),
            ({"Origin": "https://evil.example"}, "ORIGIN_DENIED"),
            ({"X-Tenant-Id": str(uuid4())}, "CLIENT_SCOPE_FORBIDDEN"),
        ):
            r = client.post(
                "/auth/v1/password",
                headers={**base_headers, **extra},
                json={"current_password": secret_curr, "new_password": secret_next},
            )
            assert r.status_code == 403 and r.json()["code"] == expected_code
            assert "no-store" in r.headers.get("cache-control", "")
            responses.append((r.status_code, r.text))

        # Oversized body (> request_max_bytes) -> 413 REQUEST_LIMIT.
        oversized = '{"current_password":"' + secret_curr + '","new_password":"' + ("x" * 70000)
        r_big = client.post(
            "/auth/v1/password",
            headers={**base_headers, "Content-Type": "application/json"},
            content=(oversized + '"}').encode("utf-8"),
        )
        assert r_big.status_code == 413 and r_big.json()["code"] == "REQUEST_LIMIT"
        responses.append((r_big.status_code, r_big.text))

        # Lone surrogate JSON escape, empty string, whitespace-only short, NUL, control chars.
        r_surrogate = client.post(
            "/auth/v1/password",
            headers={**base_headers, "Content-Type": "application/json"},
            content=(
                '{"current_password":"' + secret_curr + '","new_password":"bad\\uD800secret12345"}'
            ).encode("utf-8"),
        )
        assert r_surrogate.status_code == 422 and r_surrogate.json()["code"] == "INPUT_INVALID"
        responses.append((r_surrogate.status_code, r_surrogate.text))

        for bad_payload, expected_code in (
            ({"current_password": "", "new_password": secret_next}, "INPUT_INVALID"),
            ({"current_password": secret_curr, "new_password": ""}, "INPUT_INVALID"),
            ({"current_password": secret_curr, "new_password": "   "}, "PASSWORD_POLICY"),
            (
                {"current_password": secret_curr, "new_password": secret_next + "\x00"},
                "PASSWORD_POLICY",
            ),
            (
                {"current_password": secret_curr, "new_password": secret_next + "\x07"},
                "PASSWORD_POLICY",
            ),
            ({"current_password": secret_curr, "new_password": secret_curr}, "PASSWORD_UNCHANGED"),
            (
                {
                    "current_password": secret_curr,
                    "new_password": secret_next,
                    "role": "admin",
                },
                "INPUT_INVALID",
            ),
        ):
            r = client.post("/auth/v1/password", headers=base_headers, json=bad_payload)
            assert r.status_code == 422 and r.json()["code"] == expected_code
            responses.append((r.status_code, r.text))

        # NUL and whitespace-only in current_password never crash Argon2 (403, not 500).
        for weird_curr in (secret_curr + "\x00", "   "):
            r = client.post(
                "/auth/v1/password",
                headers=base_headers,
                json={"current_password": weird_curr, "new_password": secret_next},
            )
            assert r.status_code == 403 and r.json()["code"] == "CURRENT_PASSWORD_INVALID"
            responses.append((r.status_code, r.text))

        # Service error paths: 401, 403 (throttled & missing_cred), 409, 503.
        for case, expected_status, expected_code in (
            ("dead", 401, "AUTH_DENIED"),
            ("invalid_curr", 403, "CURRENT_PASSWORD_INVALID"),
            ("missing_cred", 403, "CURRENT_PASSWORD_INVALID"),
            ("throttled", 403, "PASSWORD_CHANGE_THROTTLED"),
            ("conflict", 409, "IDEMPOTENCY_CONFLICT"),
            ("busy", 503, "AUTH_BUSY"),
        ):
            mode["value"] = case
            r = client.post(
                "/auth/v1/password",
                headers=base_headers,
                json={"current_password": secret_curr, "new_password": secret_next},
            )
            assert r.status_code == expected_status and r.json()["code"] == expected_code, (
                case,
                r.status_code,
                r.text,
            )
            assert "no-store" in r.headers.get("cache-control", "")
            responses.append((r.status_code, r.text))

    captured = caplog.text
    for marker in (secret_curr, secret_next, secret_token, real_hash, "$argon2id"):
        assert marker not in captured, f"leaked into caplog: {marker}"
        for status, text in responses:
            assert marker not in text, f"leaked into HTTP {status} body: {marker}"
