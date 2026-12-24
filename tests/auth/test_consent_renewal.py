"""Candidate consent renewal (0067) on real PostgreSQL and loopback HTTP."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path
from threading import Barrier
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient
from role_business_fixture import create_candidate, headers
from role_business_matrix_fixture import revoke_policy
from test_ai_proposal_sql import assess, completed_proposal, document_of, store_upload
from test_applications import APPLICATIONS, Recruitment, checked, refusal
from test_candidate_erasure import candidate_of, due, erase, rows_left, scopes_of, withdraw
from test_companies import RoleAuthority
from test_integrity_signals import recruitment
from test_pdf_upload import base, body_url, client, pdf, reserve
from test_privacy_fence import dump_of, fence, replay, restored, withdraw_from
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

    checked(erase(r, candidate))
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
        response = renew(r, candidate, 1, in_minutes(r, -1))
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
