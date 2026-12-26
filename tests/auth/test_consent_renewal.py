"""Candidate consent renewal (0067) on real PostgreSQL and loopback HTTP."""

from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path
from threading import Barrier
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from cv_api import pdf_extraction
from cv_api.errors import UNKNOWN_OUTCOME_MESSAGE
from cv_foundation.candidate_contracts import candidate_constraints
from cv_worker.pdf_extract import definition_digest, parser_definition, run_pdf_extraction
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb
from role_business_fixture import create_candidate, headers, policy_body
from role_business_matrix_fixture import bind, revoke_policy
from test_ai_proposal_sql import assess, completed_proposal, document_of, runtime, store_upload
from test_applications import APPLICATIONS, Recruitment, approved_position, checked, refusal
from test_candidate_erasure import (
    answer_after_commit,
    candidate_of,
    due,
    erase,
    footprint,
    rows_left,
    scopes_of,
    withdraw,
)
from test_companies import RoleAuthority
from test_integrity_signals import recruitment
from test_pdf_upload import base, body_url, client, pdf, reserve
from test_privacy_fence import (
    GONE,
    Fence,
    correct,
    dump_of,
    fence,
    replay,
    restored,
    withdraw_from,
)
from test_screening import app_id, apply
from test_storage_integration import Scenario, scenario

__all__ = ["client", "recruitment", "scenario"]

CANDIDATES = "/staff/v1/candidates"
RENEW_END_MESSAGE = "Chọn thời điểm muộn hơn hạn hiện tại và trong thời hạn tối đa của chính sách."
RENEW_CONTACT_MESSAGE = (
    "Email hoặc số điện thoại không khớp với hồ sơ này. Kiểm tra lại đúng ứng viên đã đồng ý."
)
RENEW_WITHDRAWN_MESSAGE = "Ứng viên đã rút lại đồng ý nên không gia hạn được."


def in_minutes(r: Recruitment, minutes: int) -> datetime:
    with r.workspace.connect() as db:
        row = db.execute(
            "SELECT clock_timestamp() + make_interval(mins => %s)", (minutes,)
        ).fetchone()
    assert row is not None and isinstance(row[0], datetime)
    return row[0]


def expire(r: Recruitment, candidate: str) -> None:
    with r.workspace.connect() as db:
        db.execute("SET session_replication_role=replica")
        db.execute(
            "UPDATE cv.privacy_scope SET consent_at=clock_timestamp()-interval '2 days',"
            "consent_expires_at=clock_timestamp()-interval '1 day' WHERE candidate_id=%s",
            (candidate,),
        )


def renew(
    r: Recruitment,
    candidate: str,
    revision: int,
    end: datetime | str,
    contact: str | None = None,
    who: RoleAuthority | None = None,
    key: str | None = None,
    *,
    reason: str = "Ứng viên xác nhận gia hạn đồng ý (hư cấu)",
    confirmed: Any = True,
) -> Any:
    return r.workspace.client.post(
        f"{CANDIDATES}/{candidate}/consent-renewal",
        headers=(who or r.recruiter).headers(key),
        json={
            "expected_revision": revision,
            "reason": reason,
            "consent_expires_at": end.isoformat() if isinstance(end, datetime) else end,
            "consent_confirmed": confirmed,
            "contact": contact,
        },
    )


def renewal_count(r: Recruitment) -> int:
    with r.workspace.connect() as db:
        row = db.execute("SELECT count(*) FROM cv.consent_renewal").fetchone()
    assert row is not None
    return int(row[0])


def change_count(r: Recruitment) -> int:
    with r.workspace.connect() as db:
        row = db.execute("SELECT count(*) FROM cv.candidate_change_v2").fetchone()
    assert row is not None
    return int(row[0])


def test_renewal_keeps_everything_on_the_same_scope(recruitment: Recruitment) -> None:
    r = recruitment
    application = apply(r, "Nguyễn Văn Gia Hạn (hư cấu)")
    candidate = candidate_of(application)
    before = checked(
        r.workspace.client.get(f"{CANDIDATES}/{candidate}", headers=r.recruiter.headers())
    )
    assert before["eligibility"]["can_renew"] is True
    assert before["consent_max_seconds"] == 1800

    intent = store_upload(r, application)
    doc_id = document_of(r, intent)
    ai = completed_proposal(r, application, level=3)
    saved = checked(assess(r, application, 3, expected=0, proposal_id=ai["id"]), 201)["assessment"]

    end = in_minutes(r, 20)
    result = checked(renew(r, candidate, before["revision"], end))
    assert result["replayed"] is False
    after = result["candidate"]
    assert after["revision"] == before["revision"] + 1
    assert after["scope_id"] == before["scope_id"]
    assert after["privacy_epoch"] == before["privacy_epoch"]
    assert after["policy_pins"] == before["policy_pins"]
    assert datetime.fromisoformat(after["consent_expires_at"]) == end
    assert after["eligibility"]["can_renew"] is True
    assert after["consent_max_seconds"] == 1800

    app_after = checked(
        r.workspace.client.get(
            f"{APPLICATIONS}/{app_id(application)}", headers=r.recruiter.headers()
        )
    )
    assert app_after["id"] == app_id(application)
    context = checked(
        r.workspace.client.get(
            f"{APPLICATIONS}/{app_id(application)}/assessments", headers=r.recruiter.headers()
        )
    )
    assert context["current_revision"] == 1
    assert context["history"][0]["id"] == saved["id"]
    latest = checked(
        r.workspace.client.get(
            f"{APPLICATIONS}/{app_id(application)}/ai-assessments/latest",
            headers=r.recruiter.headers(),
        )
    )
    assert latest["proposal"]["id"] == ai["id"]
    assert latest["proposal"]["source"] == {
        "document_id": doc_id,
        "version_number": 1,
        "state": "current",
    }
    assert len(scopes_of(r, candidate)) == 1


def test_expired_consent_is_renewed_with_the_persons_contact(recruitment: Recruitment) -> None:
    r = recruitment
    email = f"het-han-{uuid4().hex[:8]}@example.invalid"
    person = create_candidate(
        r.workspace,
        r.business,
        display_name="Trần Thị Hết Hạn (hư cấu)",
        email=email,
        phone=None,
    )
    application = checked(
        r.workspace.client.post(
            APPLICATIONS,
            headers=r.recruiter.headers(),
            json={"candidate_id": person["id"], "position_id": r.position["position_id"]},
        ),
        201,
    )
    candidate = str(person["id"])
    expire(r, candidate)

    shell = checked(
        r.workspace.client.get(f"{CANDIDATES}/{candidate}", headers=r.recruiter.headers())
    )
    assert shell["consent_status"] == "expired"
    assert shell["email"] is None and shell["display_name"] is None
    assert shell["eligibility"]["can_renew"] is True
    refusal(
        r.workspace.client.get(
            f"{APPLICATIONS}/{app_id(application)}", headers=r.recruiter.headers()
        ),
        404,
        "APPLICATION_NOT_FOUND",
    )
    assert candidate in {item["candidate_id"] for item in due(r)["items"]}

    end = in_minutes(r, 20)
    missing = renew(r, candidate, 1, end, contact=None)
    refusal(missing, 422, "CANDIDATE_RENEWAL_CONTACT_MISMATCH", "contact")
    assert missing.json()["message"] == RENEW_CONTACT_MESSAGE
    assert missing.json()["errors"][0]["field"] == "contact"

    wrong = renew(r, candidate, 1, end, contact="sai-email@example.invalid")
    refusal(wrong, 422, "CANDIDATE_RENEWAL_CONTACT_MISMATCH", "contact")
    assert email.lower() not in wrong.text.lower()

    renewed = checked(renew(r, candidate, 1, end, contact=email.upper()))
    assert renewed["replayed"] is False
    record = renewed["candidate"]
    assert record["consent_status"] == "active"
    assert record["display_name"] == "Trần Thị Hết Hạn (hư cấu)"
    assert record["email"] == email
    checked(
        r.workspace.client.get(
            f"{APPLICATIONS}/{app_id(application)}", headers=r.recruiter.headers()
        )
    )
    assert candidate not in {item["candidate_id"] for item in due(r)["items"]}

    second = create_candidate(
        r.workspace,
        r.business,
        display_name="Lê Văn Điện Thoại (hư cấu)",
        email=None,
        phone="0912-345-678",
    )
    second_id = str(second["id"])
    expire(r, second_id)
    renewed_phone = checked(renew(r, second_id, 1, in_minutes(r, 20), contact="0912 345.678"))[
        "candidate"
    ]
    assert renewed_phone["consent_status"] == "active"
    assert renewed_phone["phone"] == "0912-345-678"
    assert renewed_phone["display_name"] == "Lê Văn Điện Thoại (hư cấu)"


def test_contact_is_refused_while_consent_is_live(recruitment: Recruitment) -> None:
    r = recruitment
    candidate = str(r.candidate["id"])
    before = checked(
        r.workspace.client.get(f"{CANDIDATES}/{candidate}", headers=r.recruiter.headers())
    )
    refusal(
        renew(r, candidate, 1, in_minutes(r, 20), contact=r.business.body["email"]),
        422,
        "CANDIDATE_INPUT_INVALID",
    )
    after = checked(
        r.workspace.client.get(f"{CANDIDATES}/{candidate}", headers=r.recruiter.headers())
    )
    assert after == before
    assert renewal_count(r) == 0


def test_withdrawn_consent_never_comes_back(recruitment: Recruitment) -> None:
    r = recruitment
    application = apply(r, "Phạm Thị Rút Đồng Ý (hư cấu)")
    candidate = candidate_of(application)
    withdraw(r, application)
    shell = checked(
        r.workspace.client.get(f"{CANDIDATES}/{candidate}", headers=r.recruiter.headers())
    )
    assert shell["consent_status"] == "withdrawn"
    assert shell["eligibility"]["can_renew"] is False
    with r.workspace.connect() as db:
        revoked_before = db.execute(
            "SELECT revoked_at FROM cv.privacy_scope WHERE candidate_id=%s", (candidate,)
        ).fetchone()
    assert revoked_before is not None and revoked_before[0] is not None

    response = renew(r, candidate, 2, in_minutes(r, 20))
    refusal(response, 409, "CANDIDATE_CONSENT_WITHDRAWN")
    assert response.json()["message"] == RENEW_WITHDRAWN_MESSAGE
    with r.workspace.connect() as db:
        revoked_after = db.execute(
            "SELECT revoked_at FROM cv.privacy_scope WHERE candidate_id=%s", (candidate,)
        ).fetchone()
    assert revoked_after == revoked_before
    assert renewal_count(r) == 0


def test_erased_candidate_stays_erased(recruitment: Recruitment) -> None:
    r = recruitment
    application = apply(r, "Võ Văn Xóa Sau Gia Hạn (hư cấu)")
    candidate = candidate_of(application)
    checked(renew(r, candidate, 1, in_minutes(r, 20)))
    scopes = scopes_of(r, candidate)
    assert scopes and renewal_count(r) == 1

    checked(erase(r, candidate, 2))
    assert rows_left(r, scopes) == {}
    assert renewal_count(r) == 0
    refusal(renew(r, candidate, 2, in_minutes(r, 22)), 404, "CANDIDATE_NOT_FOUND")


@pytest.mark.parametrize(
    "case",
    [
        "past",
        "same_end",
        "before_end",
        "over_retention",
        "over_policy",
        "unconfirmed",
        "missing_confirmed",
        "blank_reason",
    ],
)
def test_end_date_rules(recruitment: Recruitment, case: str) -> None:
    r = recruitment
    candidate = str(r.candidate["id"])
    current_end = datetime.fromisoformat(r.candidate["consent_expires_at"])
    before_renewals, before_changes = renewal_count(r), change_count(r)

    if case == "past":
        expire(r, candidate)
        response = renew(r, candidate, 1, in_minutes(r, -1), contact=r.business.body["email"])
        refusal(response, 422, "CANDIDATE_RENEWAL_END_INVALID", "consent_expires_at")
        assert response.json()["message"] == RENEW_END_MESSAGE
    elif case == "same_end":
        response = renew(r, candidate, 1, current_end)
        refusal(response, 422, "CANDIDATE_RENEWAL_END_INVALID", "consent_expires_at")
    elif case == "before_end":
        response = renew(r, candidate, 1, current_end - timedelta(minutes=1))
        refusal(response, 422, "CANDIDATE_RENEWAL_END_INVALID", "consent_expires_at")
    elif case == "over_retention":
        response = renew(r, candidate, 1, in_minutes(r, 31))
        refusal(response, 422, "CANDIDATE_RENEWAL_END_INVALID", "consent_expires_at")
    elif case == "over_policy":
        policy_end = in_minutes(r, 18)
        with r.workspace.connect() as db:
            db.execute("SET session_replication_role=replica")
            db.execute(
                "UPDATE cv.policy_version SET expires_at=%s WHERE id=%s",
                (policy_end, r.business.body["consent_policy_id"]),
            )
        response = renew(r, candidate, 1, in_minutes(r, 25))
        refusal(response, 422, "CANDIDATE_RENEWAL_END_INVALID", "consent_expires_at")
    elif case == "unconfirmed":
        response = renew(r, candidate, 1, in_minutes(r, 20), confirmed=False)
        refusal(response, 422, "CANDIDATE_INPUT_INVALID", "consent_confirmed")
    elif case == "missing_confirmed":
        response = r.workspace.client.post(
            f"{CANDIDATES}/{candidate}/consent-renewal",
            headers=r.recruiter.headers(),
            json={
                "expected_revision": 1,
                "reason": "Ứng viên xác nhận gia hạn (hư cấu)",
                "consent_expires_at": in_minutes(r, 20).isoformat(),
                "contact": None,
            },
        )
        refusal(response, 422, "CANDIDATE_INPUT_INVALID", "consent_confirmed")
    else:
        response = renew(r, candidate, 1, in_minutes(r, 20), reason="   ")
        refusal(response, 422, "CANDIDATE_INPUT_INVALID", "reason")

    assert (renewal_count(r), change_count(r)) == (before_renewals, before_changes)


def test_resend_and_revision(recruitment: Recruitment) -> None:
    r = recruitment
    candidate = str(r.candidate["id"])
    key = str(uuid4())
    end = in_minutes(r, 20)

    first = checked(renew(r, candidate, 1, end, key=key))
    assert first["replayed"] is False and first["candidate"]["revision"] == 2
    assert renewal_count(r) == 1

    again = checked(renew(r, candidate, 1, end, key=key))
    assert again["replayed"] is True and again["candidate"] == first["candidate"]
    assert renewal_count(r) == 1

    refusal(
        renew(r, candidate, 1, end, key=key, reason="Lý do khác cùng khóa (hư cấu)"),
        409,
        "IDEMPOTENCY_CONFLICT",
    )
    refusal(renew(r, candidate, 1, in_minutes(r, 22)), 409, "CANDIDATE_REVISION_CONFLICT")

    gate = Barrier(2)
    next_end = in_minutes(r, 24)

    def race(tag: str) -> int:
        gate.wait(timeout=5)
        return int(
            renew(
                r,
                candidate,
                2,
                next_end,
                key=str(uuid4()),
                reason=f"Gia hạn đồng thời {tag} (hư cấu)",
            ).status_code
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = list(pool.map(race, ("A", "B")))
    assert sorted(statuses) == [200, 409]
    assert renewal_count(r) == 2


def test_an_erasure_waits_for_a_renewal_under_way_and_keeps_the_person(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    candidate = str(r.candidate["id"])
    limits = Jsonb(candidate_constraints(r.workspace.settings.resources).model_dump())
    response = answer_after_commit(
        r,
        runtime(r, r.recruiter.token),
        [
            (
                "SELECT cv.candidate_consent_renew_v1(%s,1,%s,true,%s,%s,NULL,%s)",
                (candidate, uuid4(), in_minutes(r, 20), "Gia hạn đang lưu (hư cấu)", limits),
            )
        ],
        lambda: erase(r, candidate, 1),
    )
    refusal(response, 409, "CANDIDATE_REVISION_CONFLICT")
    assert footprint(r, candidate)["profiles"] == 1 and renewal_count(r) == 1


def test_history_keeps_every_renewal(recruitment: Recruitment) -> None:
    r = recruitment
    candidate = str(r.candidate["id"])
    end1, end2 = in_minutes(r, 20), in_minutes(r, 25)

    checked(renew(r, candidate, 1, end1, who=r.recruiter, reason="Gia hạn lần một (hư cấu)"))
    checked(renew(r, candidate, 2, end2, who=r.admin, reason="Gia hạn lần hai (hư cấu)"))

    history = checked(
        r.workspace.client.get(f"{CANDIDATES}/{candidate}/history", headers=r.recruiter.headers())
    )["items"]
    assert [item["action"] for item in history] == ["create", "renew", "renew"]
    assert [item["reason"] for item in history[1:]] == [
        "Gia hạn lần một (hư cấu)",
        "Gia hạn lần hai (hư cấu)",
    ]
    assert [item["actor_id"] for item in history[1:]] == [r.recruiter.user, r.admin.user]

    with r.workspace.connect() as db:
        rows = db.execute(
            "SELECT revision, previous_expires_at, expires_at, actor_id::text "
            "FROM cv.consent_renewal WHERE candidate_id=%s ORDER BY revision",
            (candidate,),
        ).fetchall()
    assert len(rows) == 2
    assert rows[0][0] == 2 and rows[0][2] == end1 and rows[0][3] == r.recruiter.user
    assert rows[1][0] == 3 and rows[1][1] == rows[0][2] and rows[1][2] == end2
    assert rows[1][3] == r.admin.user


def test_archived_expired_record_can_be_renewed_then_restored(recruitment: Recruitment) -> None:
    r = recruitment
    candidate = str(r.candidate["id"])
    archived = checked(
        r.workspace.client.post(
            f"{CANDIDATES}/{candidate}/archive",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Lưu trữ trước khi hết hạn (hư cấu)"},
        )
    )["candidate"]
    assert archived["archived_at"] is not None
    expire(r, candidate)

    renewed = checked(renew(r, candidate, 2, in_minutes(r, 20), contact=r.business.body["email"]))[
        "candidate"
    ]
    assert renewed["revision"] == 3
    assert renewed["archived_at"] is not None
    assert renewed["consent_status"] == "active"
    assert renewed["eligibility"]["can_restore"] is True

    restored_rec = checked(
        r.workspace.client.post(
            f"{CANDIDATES}/{candidate}/restore",
            headers=r.recruiter.headers(),
            json={"expected_revision": 3, "reason": "Khôi phục sau gia hạn (hư cấu)"},
        )
    )["candidate"]
    assert restored_rec["revision"] == 4
    assert restored_rec["archived_at"] is None


def test_database_refuses_an_extension_without_its_record(recruitment: Recruitment) -> None:
    r = recruitment
    candidate = str(r.candidate["id"])
    scope = str(r.candidate["scope_id"])
    current_end = datetime.fromisoformat(r.candidate["consent_expires_at"])
    later_end = current_end + timedelta(minutes=5)

    with r.workspace.connect() as db:
        db.execute("SET LOCAL ROLE cv_guard")
        db.execute("SAVEPOINT sp_direct_extend")
        with pytest.raises(psycopg.errors.CheckViolation, match="PRIVACY_SCOPE_IMMUTABLE"):
            db.execute(
                "UPDATE cv.privacy_scope SET consent_expires_at=%s WHERE id=%s",
                (later_end, scope),
            )
        db.execute("ROLLBACK TO SAVEPOINT sp_direct_extend")

        # Ledger row with expires_at <= previous_expires_at is rejected by table CHECK.
        db.execute("SAVEPOINT sp_earlier_ledger")
        with pytest.raises(psycopg.errors.CheckViolation):
            db.execute(
                "INSERT INTO cv.consent_renewal(tenant_id,scope_id,candidate_id,revision,"
                "previous_expires_at,expires_at,actor_id) VALUES(%s,%s,%s,2,%s,%s,%s)",
                (
                    r.admin.tenant,
                    scope,
                    candidate,
                    current_end,
                    current_end - timedelta(minutes=1),
                    r.recruiter.user,
                ),
            )
        db.execute("ROLLBACK TO SAVEPOINT sp_earlier_ledger")

        # Even with a valid matching ledger row, shortening consent_expires_at or changing
        # privacy_epoch is refused by scope_policy_check.
        db.execute(
            "INSERT INTO cv.consent_renewal(tenant_id,scope_id,candidate_id,revision,"
            "previous_expires_at,expires_at,actor_id) VALUES(%s,%s,%s,2,%s,%s,%s)",
            (r.admin.tenant, scope, candidate, current_end, later_end, r.recruiter.user),
        )
        db.execute("SAVEPOINT sp_shorten")
        with pytest.raises(psycopg.errors.CheckViolation, match="PRIVACY_SCOPE_IMMUTABLE"):
            db.execute(
                "UPDATE cv.privacy_scope SET consent_expires_at=%s WHERE id=%s",
                (current_end - timedelta(minutes=1), scope),
            )
        db.execute("ROLLBACK TO SAVEPOINT sp_shorten")

        db.execute("SAVEPOINT sp_epoch")
        with pytest.raises(psycopg.errors.CheckViolation, match="PRIVACY_SCOPE_IMMUTABLE"):
            db.execute(
                "UPDATE cv.privacy_scope SET consent_expires_at=%s,privacy_epoch=gen_random_uuid() "
                "WHERE id=%s",
                (later_end, scope),
            )
        db.execute("ROLLBACK TO SAVEPOINT sp_epoch")
        db.rollback()

    # After a real renewal, UPDATE and DELETE on cv.consent_renewal stay refused.
    checked(renew(r, candidate, 1, in_minutes(r, 20)))
    with r.workspace.connect() as db:
        for statement in (
            "UPDATE cv.consent_renewal SET expires_at=expires_at+interval '1 minute'",
            "DELETE FROM cv.consent_renewal",
        ):
            db.execute("SAVEPOINT sp_immutable")
            with pytest.raises(psycopg.errors.CheckViolation, match="IMMUTABLE_HISTORY"):
                db.execute(statement)
            db.execute("ROLLBACK TO SAVEPOINT sp_immutable")


def test_ended_policy_is_not_renewable(recruitment: Recruitment) -> None:
    r = recruitment
    candidate = str(r.candidate["id"])
    revoke_policy(r.workspace, r.business, "consent")
    refusal(renew(r, candidate, 1, in_minutes(r, 20)), 403, "CANDIDATE_ACCESS_DENIED")


def test_replay_after_renewal(
    recruitment: Recruitment, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    r = recruitment
    candidate = str(r.candidate["id"])
    old_end = datetime.fromisoformat(r.candidate["consent_expires_at"])

    dump_a = dump_of(r, tmp_path)
    checked(renew(r, candidate, 1, in_minutes(r, 20)))
    dump_b = dump_of(r, tmp_path)
    withdraw_from(r, candidate, 2)
    withdrawals = fence(r, "withdrawal")
    assert withdrawals

    with restored(r, monkeypatch, dump_a) as copy_a:
        before_a = checked(
            copy_a.workspace.client.get(
                f"{CANDIDATES}/{candidate}", headers=copy_a.recruiter.headers()
            )
        )
        assert datetime.fromisoformat(before_a["consent_expires_at"]) == old_end
        assert before_a["consent_status"] == "active"
        for record in withdrawals:
            replay(copy_a, record)
        after_a = checked(
            copy_a.workspace.client.get(
                f"{CANDIDATES}/{candidate}", headers=copy_a.recruiter.headers()
            )
        )
        assert after_a["consent_status"] == "withdrawn"
        assert after_a["eligibility"]["can_renew"] is False
        refusal(
            renew(copy_a, candidate, 1, in_minutes(copy_a, 20)),
            409,
            "CANDIDATE_CONSENT_WITHDRAWN",
        )

    with restored(r, monkeypatch, dump_b) as copy_b:
        for record in withdrawals:
            replay(copy_b, record)
        after_b = checked(
            copy_b.workspace.client.get(
                f"{CANDIDATES}/{candidate}", headers=copy_b.recruiter.headers()
            )
        )
        assert after_b["consent_status"] == "withdrawn"
        assert after_b["eligibility"]["can_renew"] is False
        refusal(
            renew(copy_b, candidate, 2, in_minutes(copy_b, 20)),
            409,
            "CANDIDATE_CONSENT_WITHDRAWN",
        )


def test_permission(recruitment: Recruitment) -> None:
    r = recruitment
    candidate = str(r.candidate["id"])
    end = in_minutes(r, 20)
    body = {
        "expected_revision": 1,
        "reason": "Kiểm tra quyền gia hạn (hư cấu)",
        "consent_expires_at": end.isoformat(),
        "consent_confirmed": True,
        "contact": None,
    }
    assert (
        r.workspace.client.post(
            f"{CANDIDATES}/{candidate}/consent-renewal",
            headers={"Idempotency-Key": str(uuid4())},
            json=body,
        ).status_code
        == 401
    )

    # A restricted session (password_change_required) lacks business permissions -> 403.
    replacement = f"SYNTHETIC reset {uuid4().hex}"
    created = checked(
        r.workspace.client.post(
            "/staff/v1/users",
            headers=r.admin.headers(),
            json={
                "login_name": "synthetic-no-write-" + uuid4().hex[:8],
                "password": r.workspace.password,
                "role": "recruiter",
            },
        )
    )
    checked(
        r.workspace.client.post(
            f"/staff/v1/users/{created['user_id']}/password",
            headers=r.admin.headers(),
            json={"password": replacement, "expected_revision": created["revision"]},
        )
    )
    restricted = r.workspace.login(created["login_name"], replacement)
    refusal(
        r.workspace.client.post(
            f"{CANDIDATES}/{candidate}/consent-renewal",
            headers={
                "Authorization": "Bearer " + restricted["token"],
                "Idempotency-Key": str(uuid4()),
            },
            json=body,
        ),
        403,
        "PASSWORD_CHANGE_REQUIRED",
    )

    for role in ("cv_runtime", "cv_public", "cv_probe"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with r.workspace.connect(role) as db:
                db.execute(
                    "SELECT cv.candidate_consent_renew_v1(%s,1,%s,true,%s,%s,NULL,'{}'::jsonb)",
                    (candidate, uuid4(), end, "No session"),
                )
    with r.workspace.connect() as db:
        definition = db.execute(
            "SELECT pg_get_functiondef("
            "'cv.candidate_consent_renew_v1"
            "(uuid,integer,uuid,boolean,timestamptz,text,text,jsonb)'::regprocedure)"
        ).fetchone()
    assert definition is not None and "staff_require_v2('candidate.write')" in definition[0]
    assert renewal_count(r) == 0


def test_pdf_access_after_renewal(scenario: Scenario, client: TestClient) -> None:
    data = pdf(message=b"SYNTHETIC consent renewal PDF")
    other_data = pdf(message=b"SYNTHETIC unfinished upload PDF")
    auth = headers(scenario.business.recruiter)

    key = uuid4()
    assert reserve(client, scenario, key, data) == 200
    uploaded = checked(
        client.put(
            body_url(scenario, key),
            headers={**auth, "Content-Type": "application/pdf"},
            content=data,
        )
    )
    doc_id = str(uploaded["document_id"])

    unfinished_key = uuid4()
    assert reserve(client, scenario, unfinished_key, other_data) == 200

    with scenario.workspace.connect() as db:
        row = db.execute("SELECT clock_timestamp() + interval '20 minutes'").fetchone()
    assert row is not None
    renewed = checked(
        client.post(
            f"{CANDIDATES}/{scenario.candidate_id}/consent-renewal",
            headers=headers(scenario.business.recruiter),
            json={
                "expected_revision": 1,
                "reason": "Gia hạn khi đã có CV (hư cấu)",
                "consent_expires_at": row[0].isoformat(),
                "consent_confirmed": True,
                "contact": None,
            },
        )
    )["candidate"]
    assert renewed["revision"] == 2

    # Unfinished upload from revision 1 is refused with STORAGE_CONFLICT after revision bump.
    conflict = client.put(
        body_url(scenario, unfinished_key),
        headers={**auth, "Content-Type": "application/pdf"},
        content=other_data,
    )
    assert conflict.status_code == 409 and conflict.json()["code"] == "STORAGE_CONFLICT"

    # Existing PDF stays listed and readable under the new revision on the same scope.
    listed = checked(client.get(base(scenario) + "?revision=2", headers=auth))["items"]
    assert [item["document_id"] for item in listed] == [doc_id]
    fetched = client.get(base(scenario) + f"/{doc_id}/content?revision=2", headers=auth)
    assert fetched.status_code == 200 and fetched.content == data

    # Expiring blocks PDF content; renewing with matching contact restores PDF access.
    with scenario.workspace.connect() as db:
        db.execute("SET session_replication_role=replica")
        db.execute(
            "UPDATE cv.privacy_scope SET consent_at=clock_timestamp()-interval '2 days',"
            "consent_expires_at=clock_timestamp()-interval '1 day' WHERE candidate_id=%s",
            (str(scenario.candidate_id),),
        )
    assert (
        client.get(base(scenario) + f"/{doc_id}/content?revision=2", headers=auth).status_code
        == 403
    )

    with scenario.workspace.connect() as db:
        later = db.execute("SELECT clock_timestamp() + interval '24 minutes'").fetchone()
    assert later is not None
    checked(
        client.post(
            f"{CANDIDATES}/{scenario.candidate_id}/consent-renewal",
            headers=headers(scenario.business.recruiter),
            json={
                "expected_revision": 2,
                "reason": "Gia hạn lại sau hết hạn (hư cấu)",
                "consent_expires_at": later[0].isoformat(),
                "consent_confirmed": True,
                "contact": scenario.business.body["email"],
            },
        )
    )
    restored_pdf = client.get(base(scenario) + f"/{doc_id}/content?revision=3", headers=auth)
    assert restored_pdf.status_code == 200 and restored_pdf.content == data


def test_expired_consent_can_be_withdrawn_and_then_cannot_be_renewed(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    candidate = str(r.candidate["id"])
    [scope] = scopes_of(r, candidate)
    expire(r, candidate)

    expired_record = checked(
        r.workspace.client.get(f"{CANDIDATES}/{candidate}", headers=r.recruiter.headers())
    )
    assert expired_record["consent_status"] == "expired"
    assert expired_record["eligibility"]["can_withdraw"] is True
    assert expired_record["eligibility"]["can_renew"] is True
    assert expired_record["eligibility"]["can_edit"] is False
    assert expired_record["eligibility"]["can_archive"] is False

    # Other write ops on an expired scope remain refused.
    refusal(
        r.workspace.client.post(
            f"{CANDIDATES}/{candidate}/archive",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Thử lưu trữ khi hết hạn (hư cấu)"},
        ),
        403,
        "CANDIDATE_ACCESS_DENIED",
    )

    withdraw_key = str(uuid4())
    withdraw_body = {
        "expected_revision": 1,
        "reason": "Ứng viên rút đồng ý sau khi hết hạn (hư cấu)",
    }
    withdrawn = checked(
        r.workspace.client.post(
            f"{CANDIDATES}/{candidate}/withdraw",
            headers=r.recruiter.headers(withdraw_key),
            json=withdraw_body,
        )
    )
    assert withdrawn["replayed"] is False
    record = withdrawn["candidate"]
    assert record["consent_status"] == "withdrawn"
    assert record["revision"] == 2
    assert record["eligibility"]["can_withdraw"] is False
    assert record["eligibility"]["can_renew"] is False

    # Same idempotency key replays; a second withdrawal is refused.
    replayed = checked(
        r.workspace.client.post(
            f"{CANDIDATES}/{candidate}/withdraw",
            headers=r.recruiter.headers(withdraw_key),
            json=withdraw_body,
        )
    )
    assert replayed["replayed"] is True and replayed["candidate"]["revision"] == 2
    refusal(
        r.workspace.client.post(
            f"{CANDIDATES}/{candidate}/withdraw",
            headers=r.recruiter.headers(),
            json={"expected_revision": 2, "reason": "Rút lại lần hai (hư cấu)"},
        ),
        403,
        "CANDIDATE_ACCESS_DENIED",
    )

    # Deferred trigger wrote the withdrawal fence row; renewal with the right contact is refused.
    assert [row.subject for row in fence(r, "withdrawal")] == [scope]
    refusal(
        renew(r, candidate, 2, in_minutes(r, 20), contact=r.business.body["email"]),
        409,
        "CANDIDATE_CONSENT_WITHDRAWN",
    )
    assert renewal_count(r) == 0


def test_withdrawal_replayed_onto_former_scope_revokes_current_scope_and_blocks_renewal(
    recruitment: Recruitment, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    r = recruitment
    candidate = str(r.candidate["id"])
    [s1] = scopes_of(r, candidate)
    dump_b0 = dump_of(r, tmp_path)

    # Contact correction revokes S1 and makes S2 current without writing a fence row.
    correct(r, candidate)
    scopes = set(scopes_of(r, candidate))
    assert s1 in scopes and len(scopes) == 2
    [s2] = [scope for scope in scopes if scope != s1]
    assert fence(r, "withdrawal") == []
    dump_b1 = dump_of(r, tmp_path)

    # Restore B0 (only S1 exists) and record a withdrawal: fences S1 only.
    with restored(r, monkeypatch, dump_b0) as copy_b0:
        withdraw_from(copy_b0, candidate, 1)
        [withdrawal_s1] = fence(copy_b0, "withdrawal")
        assert withdrawal_s1.subject == s1

    # Restore B1 (S1 already revoked by correction, S2 current and active) and replay S1's fence.
    with restored(r, monkeypatch, dump_b1) as copy_b1:
        assert replay(copy_b1, withdrawal_s1) == []
        with copy_b1.workspace.connect() as db:
            revoked_s2 = db.execute(
                "SELECT revoked_at FROM cv.privacy_scope WHERE id=%s", (s2,)
            ).fetchone()
        assert revoked_s2 == (withdrawal_s1.at,)
        assert {row.subject for row in fence(copy_b1, "withdrawal")} == {s1, s2}
        after = checked(
            copy_b1.workspace.client.get(
                f"{CANDIDATES}/{candidate}", headers=copy_b1.recruiter.headers()
            )
        )
        assert after["consent_status"] == "withdrawn"
        assert after["eligibility"]["can_renew"] is False
        assert after["eligibility"]["can_withdraw"] is False
        refusal(
            renew(copy_b1, candidate, 2, in_minutes(copy_b1, 20)),
            409,
            "CANDIDATE_CONSENT_WITHDRAWN",
        )

    # A correction alone writes no fence row, so renewal still works...
    before_fence = checked(
        r.workspace.client.get(f"{CANDIDATES}/{candidate}", headers=r.recruiter.headers())
    )
    assert before_fence["eligibility"]["can_renew"] is True
    checked(renew(r, candidate, 2, in_minutes(r, 20)))

    # ...and even if a DB was already restored before this fix (S1 fenced, S2 still unrevoked),
    # renewal and can_renew both refuse the fenced person.
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at) "
            "VALUES('withdrawal',%s,%s,clock_timestamp())",
            (r.admin.tenant, s1),
        )
    fenced_record = checked(
        r.workspace.client.get(f"{CANDIDATES}/{candidate}", headers=r.recruiter.headers())
    )
    assert fenced_record["eligibility"]["can_renew"] is False
    refusal(renew(r, candidate, 3, in_minutes(r, 25)), 409, "CANDIDATE_CONSENT_WITHDRAWN")


def test_erasure_replayed_onto_former_scope_erases_current_scope_and_fences_both(
    recruitment: Recruitment, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    r = recruitment
    application_s1 = apply(r, "Hoàng Văn Xóa Phát Lại (hư cấu)")
    intent_s1 = store_upload(r, application_s1, "d1" * 32)
    candidate = candidate_of(application_s1)
    [s1] = scopes_of(r, candidate)
    dump_b0 = dump_of(r, tmp_path)

    # Contact correction revokes S1 and makes S2 current; add an application, CV and renewal on S2.
    correct(r, candidate)
    scopes = set(scopes_of(r, candidate))
    assert s1 in scopes and len(scopes) == 2
    [s2] = [scope for scope in scopes if scope != s1]
    second_position = approved_position(r.workspace, r.admin)
    application_s2 = checked(
        r.workspace.client.post(
            APPLICATIONS,
            headers=r.recruiter.headers(),
            json={"candidate_id": candidate, "position_id": second_position["position_id"]},
        ),
        201,
    )
    assert application_s2["application"]["scope_id"] == str(s2)
    intent_s2 = store_upload(r, application_s2, "d2" * 32)
    checked(renew(r, candidate, 2, in_minutes(r, 20)))
    dump_b1 = dump_of(r, tmp_path)

    # Restore B0 (only S1 exists) and erase the person: fences S1 only.
    with restored(r, monkeypatch, dump_b0) as copy_b0:
        checked(erase(copy_b0, candidate, 1))
        [erasure_s1] = fence(copy_b0, "erasure")
        assert erasure_s1.subject == s1

    # Restore B1 (S1 revoked, S2 current with contact, application, CV and renewal) and replay
    # erasure(S1): both S1 and S2 must be erased, both pending file keys returned, and both fenced.
    with restored(r, monkeypatch, dump_b1) as copy_b1:
        assert renewal_count(copy_b1) == 1
        with copy_b1.workspace.connect() as db:
            rows = db.execute(
                "SELECT id,object_key FROM cv.file_intent WHERE id=ANY(%s)",
                ([intent_s1, intent_s2],),
            ).fetchall()
        key_of = {row[0]: row[1].hex for row in rows}
        assert set(key_of) == {intent_s1, intent_s2}

        replayed_keys = replay(copy_b1, erasure_s1)
        assert set(replayed_keys) == {key_of[intent_s1], key_of[intent_s2]}
        assert len(replayed_keys) == 2
        assert footprint(copy_b1, candidate) == GONE
        assert rows_left(copy_b1, [s1, s2]) == {}
        assert renewal_count(copy_b1) == 0
        # Unrelated candidate in the same tenant stays intact.
        assert footprint(copy_b1, str(r.candidate["id"]))["scopes"] == 1
        assert {row.subject for row in fence(copy_b1, "erasure")} == {s1, s2}
        assert {row.at for row in fence(copy_b1, "erasure")} == {erasure_s1.at}

        with copy_b1.workspace.connect() as db:
            requests = db.execute(
                "SELECT requested_at,replayed_at,status,scope_id FROM cv.erasure_request "
                "WHERE replayed_at IS NOT NULL"
            ).fetchall()
            erasure_files = db.execute("SELECT object_key FROM cv.erasure_file").fetchall()
        assert len(requests) == 2
        assert all(
            requested == erasure_s1.at
            and replayed > erasure_s1.at
            and status == "files_pending"
            and scope is None
            for requested, replayed, status, scope in requests
        )
        assert {row[0].hex for row in erasure_files} == {key_of[intent_s1], key_of[intent_s2]}

        refusal(
            copy_b1.workspace.client.get(
                f"{CANDIDATES}/{candidate}", headers=copy_b1.recruiter.headers()
            ),
            404,
            "CANDIDATE_NOT_FOUND",
        )
        refusal(
            renew(copy_b1, candidate, 3, in_minutes(copy_b1, 25)),
            404,
            "CANDIDATE_NOT_FOUND",
        )

        # Replaying S1 again or replaying S2 finds no scope left and changes nothing.
        assert replay(copy_b1, erasure_s1) == []
        erasure_s2 = Fence("erasure", erasure_s1.tenant, s2, erasure_s1.at)
        assert replay(copy_b1, erasure_s2) == []
        with copy_b1.workspace.connect() as db:
            assert db.execute("SELECT count(*) FROM cv.erasure_request").fetchone() == (2,)


def test_erasure_replays_onto_a_scope_whose_policy_forbids_it(
    recruitment: Recruitment, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    r = recruitment
    application_s1 = apply(r, "Trần Văn Chính Sách Cấm Xóa (hư cấu)")
    intent_s1 = store_upload(r, application_s1, "e1" * 32)
    candidate = candidate_of(application_s1)
    [s1] = scopes_of(r, candidate)
    dump_b0 = dump_of(r, tmp_path)

    forbid = checked(
        r.workspace.client.post(
            "/staff/v1/policies",
            headers=r.admin.headers(),
            json=policy_body("erasure", {"candidate_erasure_allowed": False}),
        )
    )
    checked(
        r.workspace.client.post(
            f"{CANDIDATES}/{candidate}",
            headers=r.recruiter.headers(),
            json={
                **r.business.body,
                "erasure_policy_id": str(forbid["policy_id"]),
                "expected_revision": 1,
                "correction_reason": "Đổi sang chính sách không cho xóa (hư cấu)",
                "display_name": "Tên phạm vi cấm xóa (hư cấu)",
            },
        )
    )
    scopes = set(scopes_of(r, candidate))
    assert s1 in scopes and len(scopes) == 2
    [s2] = [scope for scope in scopes if scope != s1]
    second_position = approved_position(r.workspace, r.admin)
    application_s2 = checked(
        r.workspace.client.post(
            APPLICATIONS,
            headers=r.recruiter.headers(),
            json={"candidate_id": candidate, "position_id": second_position["position_id"]},
        ),
        201,
    )
    assert application_s2["application"]["scope_id"] == str(s2)
    intent_s2 = store_upload(r, application_s2, "e2" * 32)
    dump_b1 = dump_of(r, tmp_path)

    with restored(r, monkeypatch, dump_b0) as copy_b0:
        checked(erase(copy_b0, candidate, 1))
        [erasure_s1] = fence(copy_b0, "erasure")
        assert erasure_s1.subject == s1

    with restored(r, monkeypatch, dump_b1) as copy_b1:
        with copy_b1.workspace.connect() as db:
            rows = db.execute(
                "SELECT id,object_key FROM cv.file_intent WHERE id=ANY(%s)",
                ([intent_s1, intent_s2],),
            ).fetchall()
        key_of = {row[0]: row[1].hex for row in rows}
        assert set(key_of) == {intent_s1, intent_s2}

        # An ordinary erase on the scope whose policy forbids it is still refused.
        refusal(erase(copy_b1, candidate, 2), 409, "ERASURE_POLICY_REQUIRED")
        with pytest.raises(psycopg.errors.InsufficientPrivilege, match="ERASURE_POLICY_REQUIRED"):
            with runtime(copy_b1, copy_b1.admin.token) as db:
                db.execute("SELECT cv.erase_scope(%s,%s)", (s2, uuid4()))
                db.execute("SET CONSTRAINTS ALL IMMEDIATE")
                db.execute("SELECT cv.auth_validate_transaction()")
        assert footprint(copy_b1, candidate)["scopes"] == 2

        # Replaying the erasure requested under S1's allowing policy erases and fences both.
        replayed_keys = replay(copy_b1, erasure_s1)
        assert set(replayed_keys) == {key_of[intent_s1], key_of[intent_s2]}
        assert len(replayed_keys) == 2
        assert footprint(copy_b1, candidate) == GONE
        assert rows_left(copy_b1, [s1, s2]) == {}
        assert {row.subject for row in fence(copy_b1, "erasure")} == {s1, s2}
        assert {row.at for row in fence(copy_b1, "erasure")} == {erasure_s1.at}


def test_stale_erasure_after_renewal_is_refused_with_conflict(recruitment: Recruitment) -> None:
    r = recruitment
    application = apply(r, "Bùi Văn Gia Hạn Trước Xóa (hư cấu)")
    store_upload(r, application)
    candidate = candidate_of(application)
    email = checked(
        r.workspace.client.get(f"{CANDIDATES}/{candidate}", headers=r.recruiter.headers())
    )["email"]
    scopes = scopes_of(r, candidate)
    expire(r, candidate)

    [item] = [row for row in due(r)["items"] if row["candidate_id"] == candidate]
    assert item["consent_status"] == "expired"
    assert item["revision"] == 1

    # Another session renews the candidate with matching contact; revision moves to 2.
    renewed = checked(renew(r, candidate, 1, in_minutes(r, 20), contact=email))
    assert renewed["candidate"]["revision"] == 2
    assert candidate not in {row["candidate_id"] for row in due(r)["items"]}

    # Stale erasure from the old due row is refused with 409 and keeps every row intact.
    stale = erase(r, candidate, item["revision"])
    refusal(stale, 409, "CANDIDATE_REVISION_CONFLICT")
    assert stale.json()["message"] == (
        "Hồ sơ này vừa được thay đổi. Tải lại rồi xem lại trước khi xóa."
    )
    assert scopes_of(r, candidate) == scopes
    assert rows_left(r, scopes)
    assert renewal_count(r) == 1
    checked(r.workspace.client.get(f"{CANDIDATES}/{candidate}", headers=r.recruiter.headers()))
    checked(
        r.workspace.client.get(
            f"{APPLICATIONS}/{app_id(application)}", headers=r.recruiter.headers()
        )
    )

    # Erasing with the current revision succeeds; resending gets 404 CANDIDATE_NOT_FOUND.
    checked(erase(r, candidate, 2))
    assert rows_left(r, scopes) == {}
    assert renewal_count(r) == 0
    refusal(erase(r, candidate, 2), 404, "CANDIDATE_NOT_FOUND")


def test_deadlock_victim_returns_retryable_503(recruitment: Recruitment) -> None:
    r = recruitment
    candidate = str(r.candidate["id"])
    key = str(uuid4())
    end = in_minutes(r, 20)

    blocker = r.workspace.connect()
    try:
        # Hold the scope first (like ai_job_create_v2) with a longer deadlock_timeout so the
        # renewal request (profile -> scope) is deterministically chosen as the 40P01 victim.
        blocker.execute("SET LOCAL statement_timeout = '30s'")
        blocker.execute("SET LOCAL lock_timeout = '30s'")
        blocker.execute("SET LOCAL deadlock_timeout = '30s'")
        blocker.execute(
            "SELECT 1 FROM cv.privacy_scope WHERE candidate_id=%s FOR SHARE", (candidate,)
        )
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(renew, r, candidate, 1, end, key=key)
            deadline = time.monotonic() + 10.0
            while time.monotonic() < deadline:
                with r.workspace.connect() as probe:
                    waiting = probe.execute(
                        "SELECT count(*) FROM pg_stat_activity "
                        "WHERE datname=current_database() AND usename='cv_runtime' "
                        "AND wait_event_type='Lock'"
                    ).fetchone()
                if waiting is not None and waiting[0] > 0:
                    break
                time.sleep(0.01)
            else:
                raise AssertionError("renewal request did not block on privacy_scope")
            blocker.execute(
                "SELECT 1 FROM cv.candidate_profile_v2 WHERE candidate_id=%s FOR SHARE",
                (candidate,),
            )
            blocker.rollback()
            response = pending.result(timeout=30)
    finally:
        blocker.rollback()
        blocker.close()

    assert response.status_code == 503, response.text
    body = response.json()
    assert body["code"] == "RETRY_TRANSACTION"
    assert body["action"] == "retry_same_command"
    assert body["message"] == UNKNOWN_OUTCOME_MESSAGE
    assert renewal_count(r) == 0

    # Nothing committed; resending the exact same command and key succeeds.
    retried = checked(renew(r, candidate, 1, end, key=key))
    assert retried["replayed"] is False and retried["candidate"]["revision"] == 2
    assert renewal_count(r) == 1


def test_renewal_closes_running_pdf_extraction_lease(
    scenario: Scenario, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    data = pdf(message=b"SYNTHETIC Python")
    auth = headers(scenario.business.recruiter)
    key = uuid4()
    assert reserve(client, scenario, key, data) == 200
    uploaded = checked(
        client.put(
            body_url(scenario, key),
            headers={**auth, "Content-Type": "application/pdf"},
            content=data,
        )
    )
    doc_id = str(uploaded["document_id"])
    extraction_url = base(scenario) + f"/{doc_id}/extraction"

    def renew_while_extracting(*args: Any, **kwargs: Any) -> Any:
        with scenario.workspace.connect() as db:
            later = db.execute("SELECT clock_timestamp() + interval '20 minutes'").fetchone()
        assert later is not None
        renewed = checked(
            client.post(
                f"{CANDIDATES}/{scenario.candidate_id}/consent-renewal",
                headers=headers(scenario.business.recruiter),
                json={
                    "expected_revision": 1,
                    "reason": "Gia hạn trong lúc đang đọc CV (hư cấu)",
                    "consent_expires_at": later[0].isoformat(),
                    "consent_confirmed": True,
                    "contact": None,
                },
            )
        )["candidate"]
        assert renewed["revision"] == 2
        return run_pdf_extraction(*args, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(pdf_extraction, "run_pdf_extraction", renew_while_extracting)
        interrupted = client.post(extraction_url + "?revision=1", headers=auth)
    assert interrupted.status_code == 409 and interrupted.json()["code"] == "STORAGE_CONFLICT"

    with scenario.workspace.connect() as db:
        attempts = db.execute(
            "SELECT state, error_code, closed_at IS NOT NULL FROM cv.staff_pdf_parse_attempt"
        ).fetchall()
    assert attempts == [("failed", "EXTRACTION_INTERRUPTED", True)]

    # Claiming immediately under revision 2 returns 'claimed', not 'busy'.
    resources = scenario.settings().resources
    definition = definition_digest(
        parser_definition(resources.max_pdf_pages, resources.max_text_characters)
    )
    root_digest = scenario.service().files.root_binding()
    with scenario.workspace.connect("cv_runtime") as db:
        bind(db, scenario.workspace, scenario.business.recruiter)
        db.execute(
            "SELECT cv.storage_use_root_v1(%s,%s::cv.digest)",
            (scenario.workspace.settings.realm, root_digest),
        )
        claim_row = db.execute(
            "SELECT cv.staff_pdf_parse_claim_v1(%s,%s,%s,%s,%s::cv.digest,%s,%s)",
            (
                scenario.workspace.settings.realm,
                scenario.candidate_id,
                2,
                doc_id,
                definition,
                60000,
                1,
            ),
        ).fetchone()
        assert claim_row is not None and claim_row[0]["state"] == "claimed"
        db.rollback()

    # And a new HTTP extraction on revision 2 starts at once and completes.
    retried = checked(client.post(extraction_url + "?revision=2", headers=auth))
    assert retried["state"] == "complete"


def test_expired_profile_matches_only_exact_contact_and_stays_masked(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    expired_email = f"anna-exact-{uuid4().hex[:8]}@example.invalid"
    expired_phone = "+84 (91) 234-5678"
    expired = create_candidate(
        r.workspace,
        r.business,
        display_name="Anna Hết Hạn Tìm Kiếm (hư cấu)",
        email=expired_email,
        phone=expired_phone,
    )
    expired_id = str(expired["id"])
    expire(r, expired_id)

    withdrawn_email = f"withdrawn-exact-{uuid4().hex[:8]}@example.invalid"
    withdrawn_phone = "+84 (92) 345-6789"
    withdrawn = create_candidate(
        r.workspace,
        r.business,
        display_name="Bình Rút Đồng Ý (hư cấu)",
        email=withdrawn_email,
        phone=withdrawn_phone,
    )
    withdrawn_id = str(withdrawn["id"])
    checked(
        r.workspace.client.post(
            f"{CANDIDATES}/{withdrawn_id}/withdraw",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Ứng viên rút đồng ý (hư cấu)"},
        )
    )

    fenced_email = f"fenced-exact-{uuid4().hex[:8]}@example.invalid"
    fenced = create_candidate(
        r.workspace,
        r.business,
        display_name="Châu Rào Chắn (hư cấu)",
        email=fenced_email,
        phone=None,
    )
    fenced_id = str(fenced["id"])
    [fenced_scope] = scopes_of(r, fenced_id)
    expire(r, fenced_id)
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at) "
            "VALUES('withdrawal',%s,%s,clock_timestamp())",
            (r.admin.tenant, fenced_scope),
        )

    def http_search(term: str) -> list[dict[str, Any]]:
        page = checked(
            r.workspace.client.get(
                CANDIDATES, headers=r.recruiter.headers(), params={"q": term, "limit": 25}
            )
        )
        return list(page["items"])

    def sql_search(term: str) -> list[dict[str, Any]]:
        bounds = candidate_constraints(r.workspace.settings.resources).model_dump()
        with r.workspace.connect("cv_runtime") as db:
            db.execute("SELECT cv.auth_bind(%s,%s)", (r.workspace.instance_id, r.recruiter.token))
            row = db.execute(
                "SELECT cv.candidate_page_v2(NULL,%s,false,25,%s)", (term, Jsonb(bounds))
            ).fetchone()
            assert row is not None
            db.execute("SET CONSTRAINTS ALL IMMEDIATE")
            db.execute("SELECT cv.auth_validate_transaction()")
            return list(row[0]["items"])

    # Exact email (case/whitespace normalized) and exact phone (punctuation normalized) match,
    # while the returned record stays masked.
    for term in (
        expired_email,
        f"  {expired_email.upper()}  ",
        expired_phone,
        "+84912345678",
        "+84 91.234-5678",
    ):
        for reader in (http_search, sql_search):
            items = reader(term)
            assert [item["id"] for item in items] == [expired_id], term
            [found] = items
            assert found["consent_status"] == "expired"
            assert found["display_name"] is None
            assert found["email"] is None
            assert found["phone"] is None
            assert found["source_kind"] is None
            assert found["source_description"] is None

    # Partial email, partial phone, name, wildcards, withdrawn and withdrawal-fenced never match.
    for term in (
        expired_email[:-1],
        expired_email.split("@", 1)[0],
        "@example.invalid",
        "912345678",
        "+8491234567",
        "Anna Hết Hạn Tìm Kiếm (hư cấu)",
        "Anna",
        "%",
        "_",
        withdrawn_email,
        withdrawn_phone,
        "+84923456789",
        fenced_email,
    ):
        for reader in (http_search, sql_search):
            ids = [item["id"] for item in reader(term)]
            assert expired_id not in ids, term
            assert withdrawn_id not in ids, term
            assert fenced_id not in ids, term
