"""Admin erasure (0058) on a real database: who may erase, what the due list shows, and that an
erasure leaves nothing of the candidate behind."""

from __future__ import annotations

import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from role_business_fixture import create_candidate
from test_ai_proposal_sql import claim, complete, create_job, proposal, runtime, store_upload
from test_applications import Recruitment, checked, refusal
from test_integrity_signals import extract, recruitment
from test_screening import app_id, apply

__all__ = ["recruitment"]

DUE = "/staff/v1/erasure/due"
CV = [
    "Đinh Thị Xóa (hư cấu)",
    "Email: xoa.hu.cau@example.invalid",
    "Kinh nghiệm",
    "03/2019 – nay: Kế toán, Công ty Mẫu E",
]


def candidate_of(application: dict[str, Any]) -> str:
    return str(application["application"]["candidate_id"])


def erase(
    r: Recruitment,
    candidate: str,
    expected_revision: int = 1,
    admin: bool = True,
    only_in_companies: list[str] | None = None,
) -> Any:
    who = r.admin if admin else r.recruiter
    body: dict[str, Any] = {"expected_revision": expected_revision}
    if only_in_companies is not None:
        body["only_in_companies"] = only_in_companies
    return r.workspace.client.post(
        f"/staff/v1/candidates/{candidate}/erasure", headers=who.headers(), json=body
    )


def answer_after_commit(
    r: Recruitment,
    session: psycopg.Connection[Any],
    statements: list[tuple[str, tuple[Any, ...]]],
    request: Callable[[], Any],
) -> Any:
    """The answer to a request sent while another staff transaction, open in `session` with
    `statements` done, holds what it needs: it must wait for that transaction to commit."""
    with session:
        holder = session.info.backend_pid
        for statement, parameters in statements:
            session.execute(statement, parameters)
        with ThreadPoolExecutor(max_workers=1) as pool:
            answer = pool.submit(request)
            deadline = time.monotonic() + r.workspace.configuration.lock_timeout_ms / 1000
            waited = False
            while not waited and not answer.done() and time.monotonic() < deadline:
                with r.workspace.connect() as observer:
                    waited = observer.execute(
                        "SELECT EXISTS(SELECT 1 FROM pg_stat_activity "
                        "WHERE %s=ANY(pg_blocking_pids(pid)))",
                        (holder,),
                    ).fetchone() == (True,)
                time.sleep(0.01)
            session.execute("SET CONSTRAINTS ALL IMMEDIATE")
            session.execute("SELECT cv.auth_validate_transaction()")
            session.commit()
            response = answer.result(timeout=r.workspace.settings.network.request_timeout_ms / 1000)
    assert waited, response.text
    return response


def due(r: Recruitment) -> dict[str, Any]:
    return checked(r.workspace.client.get(DUE, headers=r.admin.headers()))


def withdraw(r: Recruitment, application: dict[str, Any]) -> None:
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{candidate_of(application)}/withdraw",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Ứng viên rút đồng ý (hư cấu)"},
        )
    )


def footprint(r: Recruitment, candidate: str) -> dict[str, int]:
    """Rows still tied to the candidate, read as the database owner."""
    with r.workspace.connect() as db:
        db.execute("SET LOCAL ROLE cv_guard")
        row = db.execute(
            "SELECT (SELECT count(*) FROM cv.privacy_scope WHERE candidate_id=%(c)s),"
            "(SELECT count(*) FROM cv.application WHERE candidate_id=%(c)s),"
            "(SELECT count(*) FROM cv.candidate_profile_v2 WHERE candidate_id=%(c)s),"
            "(SELECT count(*) FROM cv.contact_revision x JOIN cv.privacy_scope s "
            " ON (s.tenant_id,s.id)=(x.tenant_id,x.scope_id) WHERE s.candidate_id=%(c)s)",
            {"c": candidate},
        ).fetchone()
    assert row is not None
    return dict(zip(("scopes", "applications", "profiles", "contacts"), row, strict=True))


def assert_finished(r: Recruitment, receipt: dict[str, Any], *, has_files: bool) -> None:
    """The database part is done; the files part is verified when the API has a document
    store to clean, and stays pending (reported, not hidden) when it has none."""
    statuses = {state["status"] for state in receipt["requests"]}
    if not has_files:
        assert statuses == {"database_purged"} and receipt["complete"] is True, receipt
    elif r.workspace.settings.dependencies.document_storage is None:
        assert statuses == {"files_pending"} and receipt["complete"] is False, receipt
    else:
        assert statuses == {"verified"} and receipt["complete"] is True, receipt


def scopes_of(r: Recruitment, candidate: str) -> list[Any]:
    with r.workspace.connect() as db:
        db.execute("SET LOCAL ROLE cv_guard")
        rows = db.execute(
            "SELECT id FROM cv.privacy_scope WHERE candidate_id=%s", (candidate,)
        ).fetchall()
    return [row[0] for row in rows]


def rows_left(r: Recruitment, scopes: list[Any]) -> dict[str, int]:
    """Every row of every cv table with a scope_id column that still names an erased scope."""
    left: dict[str, int] = {}
    with r.workspace.connect() as db:
        db.execute("SET LOCAL ROLE cv_guard")
        tables = [
            row[0]
            for row in db.execute(
                "SELECT c.table_name FROM information_schema.columns c "
                "JOIN information_schema.tables t "
                "ON (t.table_schema,t.table_name)=(c.table_schema,c.table_name) "
                "WHERE c.table_schema='cv' AND c.column_name='scope_id' "
                "AND t.table_type='BASE TABLE' ORDER BY 1"
            ).fetchall()
        ]
        assert "application" in tables and "contact_revision" in tables
        for table in tables:
            # erasure_request keeps its own row with scope_id set to NULL by design.
            row = db.execute(
                f"SELECT count(*) FROM cv.{table} WHERE scope_id=ANY(%s)",  # noqa: S608
                (scopes,),
            ).fetchone()
            assert row is not None
            if row[0]:
                left[table] = row[0]
    return left


def test_only_an_admin_sees_the_due_list_and_erases(recruitment: Recruitment) -> None:
    r = recruitment
    application = apply(r, "Lương Văn Quyền (hư cấu)")
    refusal(r.workspace.client.get(DUE, headers=r.recruiter.headers()), 403, "STAFF_ACCESS_DENIED")
    refusal(erase(r, candidate_of(application), admin=False), 403, "STAFF_ACCESS_DENIED")
    assert r.workspace.client.get(DUE).status_code == 401
    # Live consent: not due, and still there.
    assert candidate_of(application) not in {i["candidate_id"] for i in due(r)["items"]}
    assert footprint(r, candidate_of(application))["scopes"] == 1


def test_withdrawn_consent_is_due_without_a_name_and_erasure_leaves_nothing(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    application = apply(r, "Đinh Thị Xóa (hư cấu)")
    extract(r, store_upload(r, application, "e1" * 32), CV, "e1" * 32)
    candidate = candidate_of(application)
    withdraw(r, application)
    listed = due(r)
    [item] = [i for i in listed["items"] if i["candidate_id"] == candidate]
    assert item["revision"] == 2
    assert item["consent_status"] == "withdrawn"
    assert item["applications"] == 1
    assert len(item["positions"]) == 1
    assert item["erasure_allowed"] is True
    # The list names no person.
    assert "Xóa" not in str(listed) and "example.invalid" not in str(listed)

    scopes = scopes_of(r, candidate)
    assert scopes and rows_left(r, scopes)
    receipt = checked(erase(r, candidate, item["revision"]))
    assert receipt["candidate_id"] == candidate
    assert len(receipt["requests"]) == 1
    assert_finished(r, receipt, has_files=True)
    assert footprint(r, candidate) == {
        "scopes": 0,
        "applications": 0,
        "profiles": 0,
        "contacts": 0,
    }
    assert rows_left(r, scopes) == {}
    assert candidate not in {i["candidate_id"] for i in due(r)["items"]}
    refusal(
        r.workspace.client.get(f"/staff/v1/candidates/{candidate}", headers=r.admin.headers()),
        404,
        "CANDIDATE_NOT_FOUND",
    )
    refusal(
        r.workspace.client.get(
            f"/staff/v1/applications/{app_id(application)}", headers=r.admin.headers()
        ),
        404,
        "APPLICATION_NOT_FOUND",
    )
    # A resent erasure finds nothing left.
    refusal(erase(r, candidate, item["revision"]), 404, "CANDIDATE_NOT_FOUND")


def test_expired_consent_is_due(recruitment: Recruitment) -> None:
    r = recruitment
    # A consent that ends two seconds from now; nothing in the database is rewritten.
    with r.workspace.connect() as db:
        deadline = db.execute("SELECT clock_timestamp()+interval '2 seconds'").fetchone()
    assert deadline is not None
    person = create_candidate(
        r.workspace,
        r.business,
        display_name="Tạ Văn Hạn (hư cấu)",
        email=f"han-{uuid4().hex[:8]}@example.invalid",
        consent_expires_at=deadline[0].isoformat(),
    )
    candidate = str(person["id"])
    with r.workspace.connect() as db:
        db.execute(
            "SELECT pg_sleep(GREATEST(0,EXTRACT(EPOCH FROM (%s::timestamptz-clock_timestamp()))))",
            (deadline[0],),
        )
    [item] = [i for i in due(r)["items"] if i["candidate_id"] == candidate]
    assert item["revision"] == 1
    assert item["consent_status"] == "expired"
    assert (item["applications"], item["positions"]) == (0, [])
    assert_finished(r, checked(erase(r, candidate, item["revision"])), has_files=False)
    assert footprint(r, candidate)["scopes"] == 0


def test_due_list_reports_uncapped_total_when_capped(recruitment: Recruitment) -> None:
    r = recruitment
    created = [apply(r, f"Nguyễn Văn Tổng {index} (hư cấu)") for index in (1, 2, 3)]
    for application in created:
        withdraw(r, application)

    listed = due(r)
    assert listed["total"] == len(listed["items"]) == 3

    with r.workspace.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (r.workspace.instance_id, r.admin.token))
        row = db.execute("SELECT cv.erasure_due_v1(%s)", (2,)).fetchone()
        assert row is not None
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
        capped = row[0]
    assert len(capped["items"]) == 2
    assert capped["total"] == 3


def test_an_ended_erasure_policy_does_not_keep_data_from_being_erased(
    recruitment: Recruitment,
) -> None:
    # A scope pins its erasure policy for life and every policy version ends one day. The
    # record then cannot be opened any more, but it must still be erasable.
    r = recruitment
    application = apply(r, "Mạc Thị Hết (hư cấu)")
    candidate = candidate_of(application)
    with r.workspace.connect() as db:
        db.execute("SET LOCAL ROLE cv_guard")
        pinned = db.execute(
            "SELECT s.tenant_id,s.erasure_policy_id,(SELECT m.user_id FROM cv.membership m "
            "WHERE m.tenant_id=s.tenant_id LIMIT 1) FROM cv.privacy_scope s "
            "WHERE s.candidate_id=%s",
            (candidate,),
        ).fetchone()
        assert pinned is not None
        db.execute(
            "INSERT INTO cv.policy_revocation VALUES(%s,%s,clock_timestamp(),%s,%s)",
            (pinned[0], pinned[1], pinned[2], "SYNTHETIC erasure policy revoked"),
        )
    opened = r.workspace.client.get(f"/staff/v1/candidates/{candidate}", headers=r.admin.headers())
    assert opened.status_code == 403
    [item] = [i for i in due(r)["items"] if i["candidate_id"] == candidate]
    assert item["revision"] == 1
    assert (item["consent_status"], item["consent_ended_at"]) == ("policy_ended", None)
    assert item["erasure_allowed"] is True
    scopes = scopes_of(r, candidate)
    assert_finished(r, checked(erase(r, candidate, item["revision"])), has_files=False)
    assert rows_left(r, scopes) == {} and footprint(r, candidate)["scopes"] == 0


@pytest.mark.parametrize("target", ["00000000-0000-4000-8000-000000000000"])
def test_an_unknown_candidate_is_not_found(recruitment: Recruitment, target: str) -> None:
    refusal(erase(recruitment, target), 404, "CANDIDATE_NOT_FOUND")


def test_erasure_requires_matching_revision_and_valid_body(recruitment: Recruitment) -> None:
    r = recruitment
    application = apply(r, "Trần Văn Phiên Bản (hư cấu)")
    candidate = candidate_of(application)
    url = f"/staff/v1/candidates/{candidate}/erasure"

    # Missing or malformed expected_revision is refused with 422 before touching data.
    refusal(r.workspace.client.post(url, headers=r.admin.headers()), 422, "ERASURE_INPUT_INVALID")
    for bad in (
        {},
        {"expected_revision": 0},
        {"expected_revision": "1"},
        {"expected_revision": True},
        {"expected_revision": 1, "extra": True},
    ):
        refusal(
            r.workspace.client.post(url, headers=r.admin.headers(), json=bad),
            422,
            "ERASURE_INPUT_INVALID",
        )

    withdraw(r, application)
    stale = erase(r, candidate, 1)
    refusal(stale, 409, "CANDIDATE_REVISION_CONFLICT")
    assert stale.json()["message"] == (
        "Hồ sơ này vừa được thay đổi. Tải lại rồi xem lại trước khi xóa."
    )
    assert footprint(r, candidate)["scopes"] == 1

    assert_finished(r, checked(erase(r, candidate, 2)), has_files=False)
    assert footprint(r, candidate)["scopes"] == 0


def test_function_privileges(recruitment: Recruitment) -> None:
    with recruitment.workspace.connect() as db:
        rows = db.execute(
            "SELECT p.proname,p.prosecdef,pg_get_userbyid(p.proowner),"
            "has_function_privilege('cv_runtime',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_public',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_probe',p.oid,'EXECUTE'),"
            "pg_get_functiondef(p.oid) FROM pg_proc p "
            "WHERE p.pronamespace='cv'::regnamespace AND p.proname IN "
            "('erasure_due_v1','candidate_erase_v1','candidate_erase_v2','erasure_status_v1',"
            "'erasure_authority_v1') ORDER BY 1"
        ).fetchall()
    assert [row[0] for row in rows] == [
        "candidate_erase_v1",
        "candidate_erase_v2",
        "erasure_authority_v1",
        "erasure_due_v1",
        "erasure_status_v1",
    ]
    for name, definer, owner, runtime_ok, public, probe, body in rows:
        assert definer and owner == "cv_guard", name
        assert not public and not probe, name
        # The authority rule is internal and candidate_erase_v1 is retired in favor of v2.
        assert runtime_ok == (name not in {"erasure_authority_v1", "candidate_erase_v1"}), name
        if name != "erasure_authority_v1":
            assert "staff_require_v2('staff.manage')" in body, name


def test_erasure_with_more_than_100_edits_reports_complete(recruitment: Recruitment) -> None:
    r = recruitment
    person = create_candidate(
        r.workspace,
        r.business,
        display_name="Ứng viên Nhiều Hiệu Chỉnh (hư cấu)",
        email=f"many-edits-{uuid4().hex[:8]}@example.invalid",
    )
    candidate = str(person["id"])
    pins = {pin["kind"]: pin["id"] for pin in person["policy_pins"]}
    for revision in range(1, 101):
        checked(
            r.workspace.client.post(
                f"/staff/v1/candidates/{candidate}",
                headers=r.recruiter.headers(),
                json={
                    "display_name": f"Ứng viên Nhiều Hiệu Chỉnh {revision} (hư cấu)",
                    "email": person["email"],
                    "phone": None,
                    "source_kind": person["source_kind"],
                    "source_description": person["source_description"],
                    "source_policy_id": pins["source"],
                    "consent_policy_id": pins["consent"],
                    "retention_policy_id": pins["retention"],
                    "erasure_policy_id": pins["erasure"],
                    "resource_policy_id": pins["resource"],
                    "consent_expires_at": person["consent_expires_at"],
                    "consent_confirmed": True,
                    "synthetic": True,
                    "expected_revision": revision,
                    "correction_reason": f"Hiệu chỉnh lần {revision} (hư cấu)",
                },
            )
        )
    assert len(scopes_of(r, candidate)) == 101
    receipt = checked(erase(r, candidate, expected_revision=101))
    assert receipt["complete"] is True
    assert len(receipt["requests"]) == 101
    assert {state["status"] for state in receipt["requests"]} == {"database_purged"}
    assert footprint(r, candidate)["scopes"] == 0
    assert due(r)["files_pending"] == 0


def _wait_blocked_by(r: Recruitment, holder_pid: int, future: Any) -> bool:
    deadline = time.monotonic() + r.workspace.configuration.lock_timeout_ms / 1000
    waited = False
    while not waited and not future.done() and time.monotonic() < deadline:
        with r.workspace.connect() as observer:
            waited = observer.execute(
                "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE %s=ANY(pg_blocking_pids(pid)))",
                (holder_pid,),
            ).fetchone() == (True,)
        if not waited:
            time.sleep(0.01)
    return waited


@pytest.mark.parametrize(
    "operation",
    ["edit", "archive", "withdraw", "restore", "restore_replay", "renew", "stage_move"],
)
def test_candidate_writes_and_stage_move_lock_candidate_before_profile(
    recruitment: Recruitment, operation: str
) -> None:
    """Every candidate write, consent renewal and stage move must lock cv.candidate before
    cv.candidate_profile_v2 so a mid-flight candidate_erase_v2 or candidate_only_in_companies_v1
    never deadlocks (40P01)."""
    r = recruitment
    application = apply(r, f"Ứng viên Khóa {operation} (hư cấu)")
    candidate = candidate_of(application)
    aid = app_id(application)

    key: str | None = None
    payload: dict[str, Any]
    if operation == "edit":
        url = f"/staff/v1/candidates/{candidate}"
        payload = {
            **r.business.body,
            "display_name": "Ứng viên Sửa Khóa (hư cấu)",
            "expected_revision": 1,
            "correction_reason": "Hiệu chỉnh khóa đồng thời (hư cấu)",
        }
    elif operation == "archive":
        url = f"/staff/v1/candidates/{candidate}/archive"
        payload = {"expected_revision": 1, "reason": "Lưu trữ khóa đồng thời (hư cấu)"}
    elif operation == "withdraw":
        url = f"/staff/v1/candidates/{candidate}/withdraw"
        payload = {"expected_revision": 1, "reason": "Rút đồng ý khóa đồng thời (hư cấu)"}
    elif operation in {"restore", "restore_replay"}:
        checked(
            r.workspace.client.post(
                f"/staff/v1/candidates/{candidate}/archive",
                headers=r.recruiter.headers(),
                json={"expected_revision": 1, "reason": "Lưu trữ trước khôi phục (hư cấu)"},
            )
        )
        key = str(uuid4())
        url = f"/staff/v1/candidates/{candidate}/restore"
        payload = {"expected_revision": 2, "reason": "Khôi phục khóa đồng thời (hư cấu)"}
        if operation == "restore_replay":
            # Keep a removed application so restore_summary_v1 calls application_candidate_v1.
            with r.workspace.connect() as db:
                db.execute(
                    "UPDATE cv.application SET removed_at=clock_timestamp() WHERE id=%s",
                    (aid,),
                )
            checked(r.workspace.client.post(url, headers=r.recruiter.headers(key), json=payload))
    elif operation == "renew":
        with r.workspace.connect() as db:
            later = db.execute("SELECT clock_timestamp() + interval '20 minutes'").fetchone()
        assert later is not None
        url = f"/staff/v1/candidates/{candidate}/consent-renewal"
        payload = {
            "expected_revision": 1,
            "reason": "Gia hạn khóa đồng thời (hư cấu)",
            "consent_expires_at": later[0].isoformat(),
            "consent_confirmed": True,
            "contact": None,
        }
    else:
        url = f"/staff/v1/applications/{aid}/stage"
        payload = {"expected_revision": 1, "target_stage": "evaluating", "reason": None}

    def request() -> Any:
        return r.workspace.client.post(url, headers=r.recruiter.headers(key), json=payload)

    timeout = r.workspace.settings.network.request_timeout_ms / 1000
    with r.workspace.connect() as holder:
        # Step 1 of candidate_erase_v2 and candidate_only_in_companies_v1.
        holder.execute(
            "SELECT 1 FROM cv.candidate WHERE (tenant_id,id)=(%s,%s) FOR UPDATE",
            (r.admin.tenant, candidate),
        )
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(request)
            try:
                waited = _wait_blocked_by(r, holder.info.backend_pid, pending)
                assert waited, f"{operation} did not wait on cv.candidate"
                # Step 2 of candidate_erase_v2 / candidate_only_in_companies_v1:
                # deadlocks (40P01) if `operation` locked candidate_profile_v2 first.
                holder.execute(
                    "SELECT 1 FROM cv.candidate_profile_v2 "
                    "WHERE (tenant_id,candidate_id)=(%s,%s) FOR UPDATE",
                    (r.admin.tenant, candidate),
                )
            finally:
                holder.rollback()
            response = pending.result(timeout=timeout)

    body_out = checked(response)
    if operation == "stage_move":
        assert body_out["application"]["stage"] == "evaluating"
        assert body_out["application"]["revision"] == 2
    elif operation == "restore_replay":
        assert body_out["replayed"] is True
        assert body_out["restore"]["archived_related_ids"] == [aid]
    elif operation == "restore":
        assert body_out["candidate"]["revision"] == 3
    else:
        assert body_out["candidate"]["revision"] == 2


def test_ai_job_complete_serializes_with_candidate_erasure_without_deadlock(
    recruitment: Recruitment,
) -> None:
    """ai_job_complete_v1 locks candidate/profile/privacy_scope before ai_assessment_job so it
    cannot deadlock (40P01) with candidate_erase_v2's privacy_scope deletion cascade."""
    r = recruitment
    application = apply(r, "Ứng viên Khóa AI Xóa (hư cấu)")
    candidate = candidate_of(application)
    [scope] = scopes_of(r, candidate)
    first_job = create_job(r, application)["job"]
    assert claim(r, first_job["id"])["state"] == "running"
    timeout = r.workspace.settings.network.request_timeout_ms / 1000

    # Part 1: hold candidate/profile/privacy_scope FOR UPDATE (mid-flight candidate_erase_v2
    # right before DELETE FROM cv.privacy_scope), then take ai_assessment_job FOR UPDATE.
    # Without ai_job_lock_live_v1 (0073), ai_job_complete_v1 locks ai_assessment_job first and
    # blocks on privacy_scope FOR KEY SHARE, causing a 40P01 deadlock here.
    with r.workspace.connect() as holder:
        holder.execute(
            "SELECT 1 FROM cv.candidate WHERE (tenant_id,id)=(%s,%s) FOR UPDATE",
            (r.admin.tenant, candidate),
        )
        holder.execute(
            "SELECT 1 FROM cv.candidate_profile_v2 "
            "WHERE (tenant_id,candidate_id)=(%s,%s) FOR UPDATE",
            (r.admin.tenant, candidate),
        )
        holder.execute(
            "SELECT 1 FROM cv.privacy_scope WHERE (tenant_id,id)=(%s,%s) FOR UPDATE",
            (r.admin.tenant, scope),
        )
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(complete, r, first_job["id"], proposal())
            try:
                waited = _wait_blocked_by(r, holder.info.backend_pid, pending)
                assert waited, "ai_job_complete_v1 did not wait on erasure locks"
                holder.execute(
                    "SELECT 1 FROM cv.ai_assessment_job WHERE id=%s FOR UPDATE",
                    (first_job["id"],),
                )
            finally:
                holder.rollback()
            stored = pending.result(timeout=timeout)
    assert stored["job_id"] == first_job["id"]

    # Part 2: real committed candidate_erase_v2 racing with a second running AI job completion.
    second_job = create_job(r, application)["job"]
    assert claim(r, second_job["id"])["state"] == "running"
    with runtime(r, r.admin.token) as eraser:
        eraser.execute("SELECT cv.candidate_erase_v2(%s,%s)", (candidate, 1))
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending_complete = pool.submit(complete, r, second_job["id"], proposal())
            waited = _wait_blocked_by(r, eraser.info.backend_pid, pending_complete)
            eraser.execute("SET CONSTRAINTS ALL IMMEDIATE")
            eraser.execute("SELECT cv.auth_validate_transaction()")
            eraser.commit()
            with pytest.raises(psycopg.Error, match="AI_JOB_NOT_FOUND") as err:
                pending_complete.result(timeout=timeout)
    assert waited
    assert err.value.sqlstate == "P1703"
    assert footprint(r, candidate) == {
        "scopes": 0,
        "applications": 0,
        "profiles": 0,
        "contacts": 0,
    }
    with r.workspace.connect() as db:
        assert db.execute(
            "SELECT count(*) FROM cv.ai_assessment_proposal WHERE application_id=%s",
            (app_id(application),),
        ).fetchone() == (0,)
