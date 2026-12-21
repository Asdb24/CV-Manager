"""API integration tests for GET /staff/v1/reports/rubric-health (Sub-Plan C)."""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pytest
from network_fixture import network_workspace
from psycopg.types.json import Jsonb
from test_applications import (
    Recruitment,
    approved_position,
    checked,
    refusal,
    setup_recruitment,
)
from test_assessments import path as assessment_path
from test_assessments import write
from test_companies import disable_staff
from test_reports import REPORTS, app_id, apply, rows, summary

RUBRIC_HEALTH = f"{REPORTS}/rubric-health"
DIGEST = "b" * 64
FORBIDDEN_TERMS = (
    "ai_bias",
    "ai_higher_than_staff",
    "ai_lower",
    "ai_higher_count",
    "ai_lower_count",
    "HIGH_OVERRIDE_RATE",
    "override_rate",
)


@pytest.fixture
def recruitment(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Iterator[Recruitment]:
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as workspace:
        yield setup_recruitment(workspace)


def _insert_proposal(
    r: Recruitment,
    application: dict[str, Any],
    ai_level: int | None,
    *,
    quote_sentinel: str = "TRÍCH_DẪN_CV_BÍ_MẬT_HƯ_CẤU",
) -> str:
    now = datetime.now(UTC)
    aid = UUID(app_id(application))
    job_id, prop_id = uuid4(), uuid4()
    criteria = [
        {
            "criterion_key": "practice",
            "level": ai_level,
            "reason": "scored" if ai_level is not None else "no_quotes",
            "status": "MATCH" if ai_level is not None else "NOT_SHOWN",
            "probabilities": (
                {"1": 0.1, "2": 0.1, "3": 0.2, "4": 0.5, "5": 0.1} if ai_level is not None else None
            ),
            "quotes": (
                [
                    {
                        "page": 1,
                        "start": 0,
                        "end": len(quote_sentinel),
                        "text": quote_sentinel,
                        "kind": "SUPPORTED",
                    }
                ]
                if ai_level is not None
                else []
            ),
            "jd_keywords": [],
            "explanation_vi": quote_sentinel,
            "missing_vi": "",
            "suggested_review_ids": [],
        }
    ]
    with r.workspace.connect() as db:
        scope_row = db.execute(
            "SELECT tenant_id,scope_id,position_id,rubric_definition_id "
            "FROM cv.application WHERE id=%s",
            (aid,),
        ).fetchone()
        assert scope_row is not None
        tenant_id, scope_id, position_id, rubric_id = scope_row
        db.execute(
            "INSERT INTO cv.ai_assessment_job(tenant_id,scope_id,id,application_id,position_id,"
            "rubric_definition_id,source_document_id,source_version,state,error_code,runner_id,"
            "runner_digest,created_by,created_at,started_at,finished_at) "
            "VALUES(%s,%s,%s,%s,%s,%s,%s,1,'completed',NULL,%s,%s,%s,%s,%s,%s)",
            (
                tenant_id,
                scope_id,
                job_id,
                aid,
                position_id,
                rubric_id,
                uuid4(),
                uuid4(),
                DIGEST,
                UUID(r.recruiter.user),
                now,
                now,
                now,
            ),
        )
        db.execute(
            "INSERT INTO cv.ai_assessment_proposal(tenant_id,scope_id,id,job_id,application_id,"
            "position_id,rubric_definition_id,runtime_tag,manifest_digest,criteria,summary_vi,"
            "verify_items_vi,interview_questions_vi,rejected_quotes,created_at) "
            "VALUES(%s,%s,%s,%s,%s,%s,%s,'test-v1',%s,%s,%s,'[]'::jsonb,'[]'::jsonb,0,%s)",
            (
                tenant_id,
                scope_id,
                prop_id,
                job_id,
                aid,
                position_id,
                rubric_id,
                DIGEST,
                Jsonb(criteria),
                quote_sentinel,
                now,
            ),
        )
        db.commit()
    return str(prop_id)


def _write_with_proposal(
    r: Recruitment,
    application: dict[str, Any],
    *,
    staff_level: int | None,
    ai_level: int | None,
    proposal_id: str,
    expected: int = 0,
    reason: str | None = None,
) -> dict[str, Any]:
    overridden = staff_level != ai_level
    rating: dict[str, Any] = {
        "criterion_key": "practice",
        "level": staff_level,
        "evidence_confirmed": staff_level is not None,
    }
    if overridden:
        rating["override_reason"] = "Nhân viên đối chiếu trực tiếp trên CV"
    body: dict[str, Any] = {
        "expected_revision": expected,
        "ratings": [rating],
        "ai_proposal_id": proposal_id,
        "reason": reason,
    }
    return checked(
        r.workspace.client.post(
            assessment_path(application), headers=r.recruiter.headers(), json=body
        ),
        201,
    )


def _health(r: Recruitment, rubric_id: str, headers: dict[str, str] | None = None) -> Any:
    return r.workspace.client.get(
        RUBRIC_HEALTH,
        headers=headers if headers is not None else r.recruiter.headers(),
        params={"rubric_definition_id": rubric_id},
    )


def test_rubric_health_endpoint_raw_counts_unknown_cases_latest_rev_and_no_pii(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    rubric_id = str(r.position["rubric_definition_id"])
    sentinel_name = "Nguyễn Thị Tuyệt Mật (hư cấu)"
    sentinel_quote = "ĐOẠN_CV_TUYỆT_MẬT_API"

    # 1) Small sample (< 5): empty rubric starts with sample_status == "insufficient".
    empty_resp = _health(r, rubric_id)
    assert empty_resp.status_code == 200
    assert empty_resp.headers["cache-control"] == "no-store"
    empty = empty_resp.json()
    assert empty["assessed_count"] == 0
    assert empty["sample_status"] == "insufficient"
    assert empty["min_sample_size"] == 5
    assert empty["ai_disclaimer_vi"] == "AI chưa được kiểm định độc lập"
    assert len(empty["criteria"]) == 1 and empty["criteria"][0]["flags"] == []

    # 2) Seed 7 applications covering every AI/staff/Unknown case + revision + unassessed
    # App 1: rev 1 (level 1) superseded by rev 2 (AI=4, staff=4 -> confirmed)
    a1 = apply(r, sentinel_name, number=1)
    p1 = _insert_proposal(r, a1, 4, quote_sentinel=sentinel_quote)
    checked(write(r, a1, 1), 201)
    _write_with_proposal(
        r, a1, staff_level=4, ai_level=4, proposal_id=p1, expected=1, reason="Chấm lại"
    )

    # App 2: AI=NULL, staff=NULL -> agreed Unknown => ai_confirmed (NOT overridden)
    a2 = apply(r, "Trần Văn Mẫu 2 (hư cấu)", number=2)
    p2 = _insert_proposal(r, a2, None, quote_sentinel=sentinel_quote)
    _write_with_proposal(r, a2, staff_level=None, ai_level=None, proposal_id=p2)

    # App 3: AI=NULL, staff=3 -> overridden involving Unknown
    a3 = apply(r, "Lê Thị Mẫu 3 (hư cấu)", number=3)
    p3 = _insert_proposal(r, a3, None, quote_sentinel=sentinel_quote)
    _write_with_proposal(r, a3, staff_level=3, ai_level=None, proposal_id=p3)

    # App 4: AI=3, staff=NULL -> overridden involving Unknown
    a4 = apply(r, "Phạm Văn Mẫu 4 (hư cấu)", number=4)
    p4 = _insert_proposal(r, a4, 3, quote_sentinel=sentinel_quote)
    _write_with_proposal(r, a4, staff_level=None, ai_level=3, proposal_id=p4)

    # App 5: AI=4, staff=2 -> overridden without Unknown
    a5 = apply(r, "Hoàng Thị Mẫu 5 (hư cấu)", number=5)
    p5 = _insert_proposal(r, a5, 4, quote_sentinel=sentinel_quote)
    _write_with_proposal(r, a5, staff_level=2, ai_level=4, proposal_id=p5)

    # App 6: manual-only (no AI proposal), level=5
    a6 = apply(r, "Vũ Văn Mẫu 6 (hư cấu)", number=6)
    checked(write(r, a6, 5), 201)

    # App 7: unassessed -> counted in applications_count, NOT assessed_count
    apply(r, "Đỗ Thị Chưa Chấm (hư cấu)", number=7)

    resp = _health(r, rubric_id)
    assert resp.status_code == 200
    assert resp.headers["cache-control"] == "no-store"
    body = resp.json()
    dumped = json.dumps(body, ensure_ascii=False)
    assert sentinel_name not in dumped
    assert sentinel_quote not in dumped
    assert "@example.invalid" not in dumped
    for term in FORBIDDEN_TERMS:
        assert term not in dumped

    assert body["applications_count"] == 7
    assert body["assessed_count"] == 6
    assert body["ai_assisted_count"] == 5
    assert body["sample_status"] == "sufficient"
    assert body["rubric_definition_id"] == rubric_id
    assert body["position_id"] == str(r.position["position_id"])
    assert body["company_id"] == str(r.position["company_id"])

    [crit] = body["criteria"]
    # Levels: App1=4 (rev1=1 ignored), App2=NULL, App3=3, App4=NULL, App5=2, App6=5
    assert crit["level_histogram"] == {"1": 0, "2": 1, "3": 1, "4": 1, "5": 1}
    assert crit["unknown_count"] == 2
    assert (
        crit["mandatory_pass_count"],
        crit["mandatory_fail_count"],
        crit["mandatory_unknown_count"],
    ) == (4, 0, 2)
    # AI compared=5: confirmed=2 (4==4, NULL==NULL), overridden=3 (NULL->3, 3->NULL, 4->2),
    # overridden_unknown=2 (NULL->3, 3->NULL)
    assert (
        crit["ai_compared_count"],
        crit["ai_confirmed_count"],
        crit["ai_overridden_count"],
        crit["ai_overridden_unknown_count"],
    ) == (5, 2, 3, 2)


def test_removed_withdrawn_and_erased_applications_excluded_and_existing_reports_unchanged(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    rubric_id = str(r.position["rubric_definition_id"])
    kept = apply(r, "Nguyễn Văn Giữ Lại (hư cấu)", number=1)
    removed = apply(r, "Trần Thị Gỡ Bỏ (hư cấu)", number=2)
    withdrawn = apply(r, "Lê Văn Rút Đồng Ý (hư cấu)", number=3)
    erased = apply(r, "Phạm Thị Xóa Vĩnh Viễn (hư cấu)", number=4)
    for app, lvl in ((kept, 4), (removed, 2), (withdrawn, 3), (erased, 1)):
        checked(write(r, app, lvl), 201)

    # Comparing before and after calling rubric-health only proves the endpoint has no side effects.
    before_summary = summary(r, position_id=r.position["position_id"])
    before_rows = rows(r, position_id=r.position["position_id"])
    before_csv = r.workspace.client.get(
        f"{REPORTS}/applications.csv",
        headers=r.recruiter.headers(),
        params={"position_id": r.position["position_id"]},
    ).content

    assert checked(_health(r, rubric_id))["assessed_count"] == 4

    after_summary = summary(r, position_id=r.position["position_id"])
    after_rows = rows(r, position_id=r.position["position_id"])
    after_csv = r.workspace.client.get(
        f"{REPORTS}/applications.csv",
        headers=r.recruiter.headers(),
        params={"position_id": r.position["position_id"]},
    ).content

    # Normalize only the wall-clock `as_of` timestamp; every other byte must match identically.
    before_summary.pop("as_of")
    after_summary.pop("as_of")
    before_rows.pop("as_of")
    after_rows.pop("as_of")
    assert after_summary == before_summary
    assert after_rows == before_rows
    stamp_re = re.compile(
        rb"Th\xe1\xbb\x9di \xc4\x91i\xe1\xbb\x83m s\xe1\xbb\x91 li\xe1\xbb\x87u,[^\r\n]+"
    )
    assert stamp_re.sub(b"TS", after_csv) == stamp_re.sub(b"TS", before_csv)

    # Exclude removed, withdrawn, and erased records and verify rubric-health drops to 1.
    with r.workspace.connect() as db:
        db.execute(
            "UPDATE cv.application SET removed_at=clock_timestamp() WHERE id=%s",
            (app_id(removed),),
        )
        scope = db.execute(
            "SELECT scope_id FROM cv.application WHERE id=%s", (app_id(erased),)
        ).fetchone()
        db.commit()
    assert scope is not None
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{withdrawn['application']['candidate_id']}/withdraw",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Rút đồng ý (hư cấu)"},
        )
    )
    with r.workspace.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (r.workspace.instance_id, r.admin.token))
        db.execute("SELECT cv.erase_scope(%s,%s)", (scope[0], uuid4()))
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
        db.commit()

    body = checked(_health(r, rubric_id))
    assert body["applications_count"] == 1
    assert body["assessed_count"] == 1
    assert body["sample_status"] == "insufficient"
    assert body["criteria"][0]["level_histogram"] == {"1": 0, "2": 0, "3": 0, "4": 1, "5": 0}


def test_rubric_health_auth_401_403_404_422_and_rubric_selector_endpoints(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    rubric_id = str(r.position["rubric_definition_id"])
    company_id = str(r.position["company_id"])
    position_id = str(r.position["position_id"])

    # Existing rubric selector APIs work for Commit 3 UI (position readiness + rubric-definitions).
    pos = checked(
        r.workspace.client.get(
            f"/staff/v1/companies/{company_id}/positions/{position_id}",
            headers=r.recruiter.headers(),
        )
    )
    assert pos["readiness"]["rubric_id"] == rubric_id
    defs = checked(
        r.workspace.client.get(
            f"/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions",
            headers=r.recruiter.headers(),
        )
    )
    assert any(item["id"] == rubric_id and item["status"] == "approved" for item in defs["items"])

    # 401 unauthenticated
    unauth = r.workspace.client.get(RUBRIC_HEALTH, params={"rubric_definition_id": rubric_id})
    assert unauth.status_code == 401

    # 403 client scope header spoofed
    refusal(
        _health(r, rubric_id, headers={**r.recruiter.headers(), "X-Tenant-Id": str(uuid4())}),
        403,
        "CLIENT_SCOPE_FORBIDDEN",
    )

    # 404 unknown rubric UUID
    refusal(_health(r, str(uuid4())), 404, "REPORT_FILTER_NOT_FOUND")

    # 404 archived position's rubric
    other = approved_position(r.workspace, r.admin)
    with r.workspace.connect() as db:
        db.execute(
            "UPDATE cv.position SET removed_at=clock_timestamp() WHERE id=%s",
            (other["position_id"],),
        )
        db.commit()
    refusal(_health(r, str(other["rubric_definition_id"])), 404, "REPORT_FILTER_NOT_FOUND")

    # 422 missing/invalid query params & extra forbidden fields
    for params in (
        {},
        {"rubric_definition_id": "not-a-uuid"},
        {"rubric_definition_id": rubric_id, "tenant_id": str(uuid4())},
    ):
        bad = r.workspace.client.get(RUBRIC_HEALTH, headers=r.recruiter.headers(), params=params)
        assert bad.status_code == 422, params

    # 401 after logout
    checked(r.workspace.client.post("/auth/v1/logout", headers=r.recruiter.headers()))
    refusal(_health(r, rubric_id), 401, "AUTH_DENIED")

    # 401 when disabling an account that still holds a live session
    live_session = r.workspace.login(r.business.recruiter["identity"]["login_name"])
    live_headers = {"Authorization": "Bearer " + str(live_session["token"])}
    assert _health(r, rubric_id, headers=live_headers).status_code == 200
    disable_staff(r.workspace, r.admin, r.recruiter.user)
    refusal(_health(r, rubric_id, headers=live_headers), 401, "AUTH_DENIED")


def test_rubric_health_foreign_installation_token_denied_without_counts(
    recruitment: Recruitment,
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    """Token from another installation is denied; true cross-tenant test lives in tests/database."""
    r = recruitment
    rubric_id = str(r.position["rubric_definition_id"])
    a1 = apply(r, "Nguyễn Văn Nội Bộ (hư cấu)", number=1)
    checked(write(r, a1, 4), 201)

    server_path = tmp_path / "server"
    server_path.mkdir()
    with network_workspace(pytestconfig, monkeypatch, server_path, realm="server") as server:
        server.bootstrap()
        login = server.login()
        foreign_headers = {"Authorization": "Bearer " + login["token"]}
        response = r.workspace.client.get(
            RUBRIC_HEALTH,
            headers=foreign_headers,
            params={"rubric_definition_id": rubric_id},
        )
        refusal(response, 401, "AUTH_DENIED")
        assert "assessed_count" not in response.text
        assert "Nguyễn Văn Nội Bộ" not in response.text


def test_cache_control_no_store_on_all_statuses_and_zero_pii_in_logs(
    recruitment: Recruitment,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Attack 6: Cache-Control: no-store on 200/401/403/404/422 & zero PII/tokens in caplog."""
    r = recruitment
    rubric_id = str(r.position["rubric_definition_id"])
    sentinel_name = "Võ Thị Nhạy Cảm (hư cấu)"
    sentinel_quote = "BÍ_MẬT_CV_KHÔNG_GHI_LOG"
    a1 = apply(r, sentinel_name, number=99)
    p1 = _insert_proposal(r, a1, 4, quote_sentinel=sentinel_quote)
    _write_with_proposal(r, a1, staff_level=4, ai_level=4, proposal_id=p1)

    with caplog.at_level(logging.DEBUG):
        ok = _health(r, rubric_id)
        assert ok.status_code == 200
        assert "no-store" in ok.headers.get("cache-control", "").lower()

        unauth = r.workspace.client.get(RUBRIC_HEALTH, params={"rubric_definition_id": rubric_id})
        assert unauth.status_code == 401
        assert "no-store" in unauth.headers.get("cache-control", "").lower()

        for bad_headers in (
            {**r.recruiter.headers(), "X-Tenant-Id": str(uuid4())},
            {**r.recruiter.headers(), "Cookie": "sid=fake"},
            {**r.recruiter.headers(), "Origin": "https://evil.example.invalid"},
        ):
            forb = _health(r, rubric_id, headers=bad_headers)
            assert forb.status_code == 403
            assert "no-store" in forb.headers.get("cache-control", "").lower()

        not_found = _health(r, str(uuid4()))
        assert not_found.status_code == 404
        assert "no-store" in not_found.headers.get("cache-control", "").lower()

        invalid = r.workspace.client.get(
            RUBRIC_HEALTH,
            headers=r.recruiter.headers(),
            params={"rubric_definition_id": "not-a-uuid"},
        )
        assert invalid.status_code == 422
        assert "no-store" in invalid.headers.get("cache-control", "").lower()

    logs = caplog.text
    assert sentinel_name not in logs
    assert sentinel_quote not in logs
    assert "@example.invalid" not in logs
    assert r.recruiter.token not in logs


def test_draft_rubric_archived_company_manual_after_ai_and_special_char_csv(
    recruitment: Recruitment,
) -> None:
    """Attack 2, 3, 5, 6, 7: Draft rubric, archived company 404, manual-after-AI, special CSV."""
    r = recruitment
    rubric_id = str(r.position["rubric_definition_id"])
    company_id = str(r.position["company_id"])
    position_id = str(r.position["position_id"])

    # 1) Create a real draft rubric via API -> rubric-health returns 200 with status="draft".
    base = f"/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions"
    current_def = checked(r.workspace.client.get(f"{base}/{rubric_id}", headers=r.admin.headers()))
    pos_detail = checked(
        r.workspace.client.get(
            f"/staff/v1/companies/{company_id}/positions/{position_id}",
            headers=r.admin.headers(),
        )
    )
    draft_resp = checked(
        r.workspace.client.post(
            base,
            headers=r.admin.headers(),
            json={
                "expected_revision": pos_detail["revision"],
                "previous_id": rubric_id,
                "status": "draft",
                "definition": current_def["definition"],
                "reviewed_warnings": [],
            },
        ),
        201,
    )
    draft_id = str(draft_resp["rubric"]["id"])
    draft_health = checked(_health(r, draft_id))
    assert draft_health["rubric_status"] == "draft"
    assert draft_health["applications_count"] == 0
    assert draft_health["assessed_count"] == 0
    assert draft_health["sample_status"] == "insufficient"
    assert draft_health["criteria"][0]["flags"] == []

    # 2) Application with special-char name + 2 AI proposals:
    #    rev 1 manual -> rev 2 AI-assisted -> rev 3 manual again (must not fan out or stick AI).
    app = apply(r, 'Trần, "Thị Đặc Biệt" (hư cấu)', number=77)
    p_old = _insert_proposal(r, app, 1)
    p_new = _insert_proposal(r, app, 4)
    assert p_old != p_new

    checked(write(r, app, 2), 201)
    h1 = checked(_health(r, rubric_id))
    assert (h1["assessed_count"], h1["ai_assisted_count"]) == (1, 0)
    assert h1["criteria"][0]["ai_compared_count"] == 0

    _write_with_proposal(
        r, app, staff_level=4, ai_level=4, proposal_id=p_new, expected=1, reason="Dùng đề xuất AI"
    )
    h2 = checked(_health(r, rubric_id))
    assert (h2["assessed_count"], h2["ai_assisted_count"]) == (1, 1)
    assert (
        h2["criteria"][0]["ai_compared_count"],
        h2["criteria"][0]["ai_confirmed_count"],
        h2["criteria"][0]["ai_overridden_count"],
    ) == (1, 1, 0)

    checked(write(r, app, 5, expected=2, reason="Đánh giá thủ công mới nhất"), 201)
    h3 = checked(_health(r, rubric_id))
    assert (h3["assessed_count"], h3["ai_assisted_count"]) == (1, 0)
    assert h3["criteria"][0]["level_histogram"] == {"1": 0, "2": 0, "3": 0, "4": 0, "5": 1}
    assert h3["criteria"][0]["ai_compared_count"] == 0

    # 3) Comparing CSV before/after rubric-health only proves the endpoint has no side effects.
    csv_before = r.workspace.client.get(
        f"{REPORTS}/applications.csv",
        headers=r.recruiter.headers(),
        params={"position_id": position_id},
    ).content
    assert (
        b'"Tr\xe1\xba\xa7n, ""Th\xe1\xbb\x8b \xc4\x90\xe1\xba\xb7c Bi\xe1\xbb\x87t""' in csv_before
    )
    checked(_health(r, rubric_id))
    csv_after = r.workspace.client.get(
        f"{REPORTS}/applications.csv",
        headers=r.recruiter.headers(),
        params={"position_id": position_id},
    ).content
    stamp_re = re.compile(
        rb"Th\xe1\xbb\x9di \xc4\x91i\xe1\xbb\x83m s\xe1\xbb\x91 li\xe1\xbb\x87u,[^\r\n]+"
    )
    assert stamp_re.sub(b"TS", csv_after) == stamp_re.sub(b"TS", csv_before)

    # 4) Soft-archiving parent company -> 404 REPORT_FILTER_NOT_FOUND + Cache-Control: no-store.
    other = approved_position(r.workspace, r.admin)
    with r.workspace.connect() as db:
        db.execute(
            "UPDATE cv.company SET removed_at=clock_timestamp() WHERE id=%s",
            (other["company_id"],),
        )
        db.commit()
    archived_comp_resp = _health(r, str(other["rubric_definition_id"]))
    refusal(archived_comp_resp, 404, "REPORT_FILTER_NOT_FOUND")
    assert "no-store" in archived_comp_resp.headers.get("cache-control", "").lower()
