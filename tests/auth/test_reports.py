"""M3 reports (REP-001, CSV part of REP-002) over actual loopback HTTP and PostgreSQL.

Only the newest staff-confirmed assessment counts as a score. A null total is never 0:
it sorts after every scored row, in its own group, in both directions.
"""

from __future__ import annotations

import csv
import hashlib
import io
from collections.abc import Iterator
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from cv_api.authentication import Authentication
from cv_api.errors import APPLICATION_ACCESS_DENIED
from cv_api.reports import ReportError, Reports
from cv_api.time_limits import LARGE_OPERATION_TIMEOUT_MS
from cv_foundation.database import Database, Transaction, configured_database
from cv_foundation.report_contracts import ReportCsvQuery
from network_fixture import network_workspace
from role_business_fixture import create_candidate
from test_applications import (
    APPLICATIONS,
    Recruitment,
    approved_position,
    authority,
    checked,
    move,
    refusal,
    setup_recruitment,
)
from test_assessments import write
from test_companies import disable_staff

REPORTS = "/staff/v1/reports"
COLUMNS = [
    "Ứng viên",
    "Công ty",
    "Vị trí",
    "Giai đoạn",
    "Nhóm",
    "Tổng điểm đã chấm",
    "Tổng điểm chính xác",
    "Khuyến nghị",
    "Tiêu chí bắt buộc",
    "Phiên bản bộ tiêu chí",
    "Lần đánh giá",
    "Thời điểm đánh giá",
    "Có tham khảo đề xuất AI",
    "Trạng thái AI",
    "Mã hồ sơ ứng tuyển",
]


@pytest.fixture
def recruitment(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Iterator[Recruitment]:
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as workspace:
        yield setup_recruitment(workspace)


def apply(
    r: Recruitment, name: str, *, position: dict[str, Any] | None = None, number: int = 0
) -> dict[str, Any]:
    """One synthetic (fictional) candidate with one application to the position."""
    candidate = create_candidate(
        r.workspace,
        r.business,
        display_name=name,
        email=f"report-{number}-{uuid4().hex[:8]}@example.invalid",
    )
    return checked(
        r.workspace.client.post(
            APPLICATIONS,
            headers=r.recruiter.headers(),
            json={
                "candidate_id": candidate["id"],
                "position_id": (position or r.position)["position_id"],
            },
        ),
        201,
    )


def app_id(application: dict[str, Any]) -> str:
    return str(application["application"]["id"])


def summary(r: Recruitment, **params: Any) -> dict[str, Any]:
    return checked(
        r.workspace.client.get(f"{REPORTS}/summary", headers=r.recruiter.headers(), params=params)
    )


def rows(r: Recruitment, **params: Any) -> dict[str, Any]:
    return checked(
        r.workspace.client.get(
            f"{REPORTS}/applications", headers=r.recruiter.headers(), params=params
        )
    )


def all_rows(r: Recruitment, **params: Any) -> list[dict[str, Any]]:
    """Walk every keyset page with the given page size."""
    items: list[dict[str, Any]] = []
    cursor: dict[str, Any] | None = None
    while True:
        query = dict(params)
        if cursor is not None:
            query["after_id"] = cursor["id"]
            if cursor["total"] is not None:
                query["after_total"] = cursor["total"]
        page = rows(r, **query)
        items.extend(page["items"])
        cursor = page["next_after"]
        if cursor is None:
            return items


def seeded(r: Recruitment) -> dict[str, dict[str, Any]]:
    """Four applications: 4.00, 2.00, Unknown (no total) and never assessed."""
    made = {
        "high": apply(r, "Nguyễn Văn Cao (hư cấu)", number=1),
        "low": apply(r, "Trần Thị Thấp (hư cấu)", number=2),
        "unknown": apply(r, "Lê Văn Chưa Rõ (hư cấu)", number=3),
        "fresh": apply(r, "Phạm Thị Mới (hư cấu)", number=4),
    }
    checked(write(r, made["high"], 4), 201)
    checked(write(r, made["low"], 2), 201)
    checked(write(r, made["unknown"], None), 201)
    moved = move(r, app_id(made["low"]), 1, "evaluating")
    checked(moved)
    return made


def test_summary_counts_sum_by_stage_with_explicit_denominators(recruitment: Recruitment) -> None:
    r = recruitment
    seeded(r)
    result = summary(r, position_id=r.position["position_id"])
    assert result["applications"] == 4
    assert result["stages"] == {
        "received": 3,
        "evaluating": 1,
        "interview": 0,
        "hired": 0,
        "not_continuing": 0,
    }
    assert sum(result["stages"].values()) == result["applications"]
    assert result["assessments"] == {
        "scored": 2,
        "total_unknown": 1,
        "not_assessed": 1,
        "ai_assisted": 0,
    }
    assert result["recommendations"] == {"tot": 1, "xem_xet": 0, "loai": 1, "pending": 1}
    assert result["mandatory"] == {"passed": 2, "failed": 0, "unknown": 1, "not_required": 0}
    assert result["ai_jobs"] == {
        "none": 4,
        "queued": 0,
        "running": 0,
        "completed": 0,
        "failed": 0,
    }
    assert result["filter"]["position_id"] == r.position["position_id"]
    assert result["filter"]["company_id"] == r.position["company_id"]
    assert result["as_of"]
    # The counts match the authorized database snapshot.
    with r.workspace.connect() as db:
        row = db.execute(
            "SELECT count(*),array_agg(DISTINCT d.version) FROM cv.application a "
            "JOIN cv.rubric_definition d ON (d.tenant_id,d.position_id,d.id)="
            "(a.tenant_id,a.position_id,a.rubric_definition_id) WHERE a.position_id=%s",
            (r.position["position_id"],),
        ).fetchone()
    assert row is not None and row[0] == 4
    assert result["rubric_versions"] == sorted(row[1])
    # The whole agency and the company filter agree here: one position has applications.
    assert summary(r)["applications"] == 4
    assert summary(r, company_id=r.position["company_id"])["applications"] == 4


def test_rows_sort_by_confirmed_total_and_put_missing_totals_last(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    made = seeded(r)
    insufficient = sorted([app_id(made["unknown"]), app_id(made["fresh"])])
    descending = rows(r, position_id=r.position["position_id"])
    ids = [item["application_id"] for item in descending["items"]]
    assert ids == [app_id(made["high"]), app_id(made["low"]), *insufficient]
    assert descending["sort"] == "total_desc" and descending["next_after"] is None
    by_id = {item["application_id"]: item for item in descending["items"]}
    high = by_id[app_id(made["high"])]
    assert high["score_group"] == "scored"
    assert high["assessment"]["total"] == "4.00"
    assert high["assessment"]["recommendation"] == "tot"
    assert high["assessment"]["mandatory"] == "pass"
    assert high["assessment"]["ai_assisted"] is False
    assert high["candidate_name"] == "Nguyễn Văn Cao (hư cấu)"
    assert by_id[app_id(made["low"])]["stage"] == "evaluating"
    # Unknown is null, never 0, and belongs to the "Chưa đủ dữ liệu" group.
    unknown = by_id[app_id(made["unknown"])]
    assert unknown["score_group"] == "insufficient"
    assert unknown["assessment"]["total"] is None
    assert unknown["assessment"]["exact_total"] is None
    assert unknown["assessment"]["recommendation"] == "pending"
    fresh = by_id[app_id(made["fresh"])]
    assert fresh["score_group"] == "insufficient" and fresh["assessment"] is None
    # Ascending still keeps the missing totals last.
    ascending = rows(r, position_id=r.position["position_id"], sort="total_asc")
    assert [item["application_id"] for item in ascending["items"]] == [
        app_id(made["low"]),
        app_id(made["high"]),
        *insufficient,
    ]
    # Keyset pages of one row return the same order, across the group boundary too.
    for sort in ("total_desc", "total_asc"):
        walked = all_rows(r, position_id=r.position["position_id"], sort=sort, limit=1)
        assert [item["application_id"] for item in walked] == [
            item["application_id"]
            for item in rows(r, position_id=r.position["position_id"], sort=sort)["items"]
        ]


def test_stale_revision_is_replaced_by_the_latest(recruitment: Recruitment) -> None:
    r = recruitment
    application = apply(r, "Đỗ Văn Sửa Điểm (hư cấu)")
    checked(write(r, application, 4), 201)
    checked(write(r, application, 2, expected=1, reason="Đã xác minh lại kinh nghiệm"), 201)
    [item] = rows(r)["items"]
    assert item["assessment"]["revision"] == 2
    assert item["assessment"]["total"] == "2.00"
    assert item["assessment"]["recommendation"] == "loai"
    result = summary(r)
    assert result["recommendations"] == {"tot": 0, "xem_xet": 0, "loai": 1, "pending": 0}
    assert result["assessments"]["scored"] == 1


def test_removed_withdrawn_and_erased_records_are_excluded(recruitment: Recruitment) -> None:
    r = recruitment
    made = seeded(r)
    assert summary(r)["applications"] == 4
    with r.workspace.connect() as db:
        db.execute(
            "UPDATE cv.application SET removed_at=clock_timestamp() WHERE id=%s",
            (app_id(made["fresh"]),),
        )
    assert summary(r)["applications"] == 3
    candidate = made["low"]["application"]["candidate_id"]
    withdrawn = r.workspace.client.post(
        f"/staff/v1/candidates/{candidate}/withdraw",
        headers=r.recruiter.headers(),
        json={"expected_revision": 1, "reason": "Ứng viên rút đồng ý (hư cấu)"},
    )
    checked(withdrawn)
    with r.workspace.connect() as db:
        scope = db.execute(
            "SELECT scope_id FROM cv.application WHERE id=%s", (app_id(made["unknown"]),)
        ).fetchone()
    assert scope is not None
    with r.workspace.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (r.workspace.instance_id, r.admin.token))
        db.execute("SELECT cv.erase_scope(%s,%s)", (scope[0], uuid4()))
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    result = summary(r)
    assert result["applications"] == 1
    assert result["stages"]["evaluating"] == 0
    assert result["recommendations"] == {"tot": 1, "xem_xet": 0, "loai": 0, "pending": 0}
    assert [item["application_id"] for item in rows(r)["items"]] == [app_id(made["high"])]
    text = r.workspace.client.get(
        f"{REPORTS}/applications.csv", headers=r.recruiter.headers()
    ).content.decode("utf-8-sig")
    assert "Trần Thị Thấp" not in text and "Lê Văn Chưa Rõ" not in text
    assert "Phạm Thị Mới" not in text


def test_locked_by_consent_counts_only_expired_non_removed_applications(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    other = approved_position(r.workspace, r.admin)
    removed_pos = approved_position(r.workspace, r.admin)

    def expire_candidate(candidate_id: str) -> None:
        with r.workspace.connect() as db:
            db.execute("SET session_replication_role=replica")
            db.execute(
                "UPDATE cv.privacy_scope SET consent_at=clock_timestamp()-interval '2 days',"
                "consent_expires_at=clock_timestamp()-interval '1 day' WHERE candidate_id=%s",
                (candidate_id,),
            )

    active = apply(r, "Nguyễn Văn Còn Hạn (hư cấu)", number=1)
    expired_main = apply(r, "Trần Thị Hết Hạn Chính (hư cấu)", number=2)
    other_email = f"locked-other-{uuid4().hex[:8]}@example.invalid"
    other_person = create_candidate(
        r.workspace,
        r.business,
        display_name="Lê Văn Hết Hạn Khác (hư cấu)",
        email=other_email,
    )
    expired_other = checked(
        r.workspace.client.post(
            APPLICATIONS,
            headers=r.recruiter.headers(),
            json={"candidate_id": other_person["id"], "position_id": other["position_id"]},
        ),
        201,
    )
    withdrawn = apply(r, "Phạm Thị Rút Đồng Ý (hư cấu)", number=4)
    archived = apply(r, "Võ Văn Đã Gỡ (hư cấu)", number=5)
    removed_app = apply(r, "Đỗ Thị Gỡ Ứng Tuyển (hư cấu)", number=6)
    expired_in_removed_pos = apply(r, "Bùi Văn Vị Trí Gỡ (hư cấu)", position=removed_pos, number=7)

    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{withdrawn['application']['candidate_id']}/withdraw",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Ứng viên rút đồng ý (hư cấu)"},
        )
    )
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{archived['application']['candidate_id']}/archive",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Gỡ ứng viên khỏi danh sách (hư cấu)"},
        )
    )
    with r.workspace.connect() as db:
        db.execute(
            "UPDATE cv.application SET removed_at=clock_timestamp() WHERE id=%s",
            (app_id(removed_app),),
        )
        db.execute(
            "UPDATE cv.position SET removed_at=clock_timestamp() WHERE id=%s",
            (removed_pos["position_id"],),
        )

    for application in (
        expired_main,
        expired_other,
        archived,
        removed_app,
        expired_in_removed_pos,
    ):
        expire_candidate(str(application["application"]["candidate_id"]))

    whole = summary(r)
    assert whole["applications"] == 1
    assert whole["locked_by_consent"] == 2
    main_filtered = summary(r, position_id=r.position["position_id"])
    assert main_filtered["applications"] == 1
    assert main_filtered["locked_by_consent"] == 1
    other_filtered = summary(r, company_id=other["company_id"])
    assert other_filtered["applications"] == 0
    assert other_filtered["locked_by_consent"] == 1

    # Expiring the last active application leaves 0 visible and 2 locked in the main position.
    expire_candidate(str(active["application"]["candidate_id"]))
    all_locked = summary(r, position_id=r.position["position_id"])
    assert all_locked["applications"] == 0
    assert all_locked["locked_by_consent"] == 2

    # Renewing the other company's candidate returns it to visible applications and clears locked.
    with r.workspace.connect() as db:
        later = db.execute("SELECT clock_timestamp() + interval '20 minutes'").fetchone()
    assert later is not None
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{other_person['id']}/consent-renewal",
            headers=r.recruiter.headers(),
            json={
                "expected_revision": 1,
                "reason": "Ứng viên đồng ý tiếp qua email (hư cấu)",
                "consent_expires_at": later[0].isoformat(),
                "consent_confirmed": True,
                "contact": other_email,
            },
        )
    )
    renewed_other = summary(r, company_id=other["company_id"])
    assert renewed_other["applications"] == 1
    assert renewed_other["locked_by_consent"] == 0
    assert summary(r)["locked_by_consent"] == 2
    assert expired_other["application"]["id"] in {
        item["application_id"] for item in rows(r)["items"]
    }


def test_ai_job_state_is_reported_and_never_counts_as_a_score(recruitment: Recruitment) -> None:
    r = recruitment
    application = apply(r, "Vũ Thị Chờ AI (hư cấu)")
    with r.workspace.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (r.workspace.instance_id, r.recruiter.token))
        db.execute(
            "SELECT cv.ai_job_create_v1(%s,%s,%s,%s)",
            (app_id(application), uuid4(), uuid4(), hashlib.sha256(b"report").hexdigest()),
        )
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    result = summary(r)
    assert result["ai_jobs"]["queued"] == 1 and result["ai_jobs"]["none"] == 0
    assert result["assessments"]["not_assessed"] == 1 and result["assessments"]["scored"] == 0
    [item] = rows(r)["items"]
    assert item["ai_job_state"] == "queued"
    assert item["score_group"] == "insufficient" and item["assessment"] is None


def test_company_and_position_filters_and_foreign_identifiers(recruitment: Recruitment) -> None:
    r = recruitment
    apply(r, "Hoàng Văn Một (hư cấu)", number=1)
    other = approved_position(r.workspace, r.admin)
    apply(r, "Hoàng Văn Hai (hư cấu)", position=other, number=2)
    assert summary(r)["applications"] == 2
    assert summary(r, company_id=other["company_id"])["applications"] == 1
    assert summary(r, position_id=other["position_id"])["applications"] == 1
    # A position of another company, or a guessed identifier, reveals no count.
    for params in (
        {"company_id": r.position["company_id"], "position_id": other["position_id"]},
        {"position_id": str(uuid4())},
        {"company_id": str(uuid4())},
    ):
        for path in ("summary", "applications", "applications.csv"):
            response = r.workspace.client.get(
                f"{REPORTS}/{path}", headers=r.recruiter.headers(), params=params
            )
            refusal(response, 404, "REPORT_FILTER_NOT_FOUND")
            assert "applications" not in response.json()
    with r.workspace.connect() as db:
        db.execute(
            "UPDATE cv.position SET removed_at=clock_timestamp() WHERE id=%s",
            (other["position_id"],),
        )
    refusal(
        r.workspace.client.get(
            f"{REPORTS}/summary",
            headers=r.recruiter.headers(),
            params={"position_id": other["position_id"]},
        ),
        404,
        "REPORT_FILTER_NOT_FOUND",
    )
    assert summary(r)["applications"] == 1


def test_cross_tenant_probe_is_denied_without_counts(
    recruitment: Recruitment,
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    r = recruitment
    seeded(r)
    foreign_header = {"X-Tenant-Id": str(uuid4())}
    for path in ("summary", "applications", "applications.csv"):
        refusal(
            r.workspace.client.get(
                f"{REPORTS}/{path}", headers={**r.recruiter.headers(), **foreign_header}
            ),
            403,
            "CLIENT_SCOPE_FORBIDDEN",
        )
    server_path = tmp_path / "server"
    server_path.mkdir()
    with network_workspace(pytestconfig, monkeypatch, server_path, realm="server") as server:
        server.bootstrap()
        foreign = authority(server.login())
        assert foreign.tenant != r.admin.tenant
        for path in ("summary", "applications", "applications.csv"):
            response = r.workspace.client.get(
                f"{REPORTS}/{path}",
                headers=foreign.headers(),
                params={"position_id": r.position["position_id"]},
            )
            assert response.status_code in (401, 403)
            assert "Nguyễn Văn Cao" not in response.text and "applications" not in response.text


def test_revoked_session_and_disabled_account_read_nothing(recruitment: Recruitment) -> None:
    r = recruitment
    seeded(r)
    assert r.workspace.client.post("/auth/v1/logout", headers=r.recruiter.headers()).status_code
    for path in ("summary", "applications", "applications.csv"):
        response = r.workspace.client.get(f"{REPORTS}/{path}", headers=r.recruiter.headers())
        refusal(response, 401, "AUTH_DENIED")
    missing = r.workspace.client.get(f"{REPORTS}/summary")
    assert missing.status_code == 401
    disable_staff(r.workspace, r.admin, r.recruiter.user)
    for path in ("summary", "applications.csv"):
        response = r.workspace.client.get(f"{REPORTS}/{path}", headers=r.recruiter.headers())
        assert response.status_code in (401, 403)
        assert "Nguyễn Văn Cao" not in response.text


def test_permission_guard_and_function_privileges(recruitment: Recruitment) -> None:
    r = recruitment
    seeded(r)
    with r.workspace.connect() as db:
        privileges = db.execute(
            "SELECT p.proname,p.prosecdef,pg_get_userbyid(p.proowner),"
            "has_function_privilege('cv_runtime',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_public',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_probe',p.oid,'EXECUTE'),"
            "('search_path=pg_catalog, cv'=ANY(p.proconfig) OR "
            "'search_path=pg_catalog,cv'=ANY(p.proconfig)),"
            "pg_get_functiondef(p.oid) FROM pg_proc p "
            "WHERE p.pronamespace='cv'::regnamespace AND p.proname LIKE 'report\\_%%' "
            "ORDER BY p.proname"
        ).fetchall()
    # 0056 added the v2 readers (the AI job state on the application's own rubric); the
    # runtime reads only those.
    assert [row[0] for row in privileges] == [
        "report_base_v1",
        "report_base_v2",
        "report_filter_v1",
        "report_mandatory_v1",
        "report_rows_v1",
        "report_rows_v2",
        "report_summary_v1",
        "report_summary_v2",
    ]
    for name, definer, owner, runtime, public, probe, search_path, body in privileges:
        assert search_path and not public and not probe, name
        entry = name in ("report_rows_v2", "report_summary_v2")
        assert runtime == entry, name
        if name != "report_mandatory_v1":
            assert definer and owner == "cv_guard", name
        if name.startswith(("report_rows", "report_summary")):
            # The same staff read permission as application reads.
            assert "staff_require_v2('candidate.read')" in body, name
    # Without a bound staff session the runtime role reads nothing.
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with r.workspace.connect("cv_runtime") as db:
            db.execute("SELECT cv.report_summary_v2(NULL,NULL)")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with r.workspace.connect("cv_public") as db:
            db.execute("SELECT cv.report_rows_v2(NULL,NULL,'total_desc',NULL,NULL,10)")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with r.workspace.connect("cv_runtime") as db:
            db.execute("SELECT * FROM cv.report_base_v2(%s,NULL,NULL)", (r.admin.tenant,))


def test_invalid_queries_are_refused(recruitment: Recruitment) -> None:
    r = recruitment
    for params in (
        {"limit": "100000"},
        {"limit": "0"},
        {"sort": "name"},
        {"after_total": "4.00"},
        {"after_total": "=1", "after_id": str(uuid4())},
        {"tenant_id": str(uuid4())},
    ):
        response = r.workspace.client.get(
            f"{REPORTS}/applications", headers=r.recruiter.headers(), params=params
        )
        assert response.status_code == 422, params


def parsed_csv(content: bytes) -> tuple[dict[str, str], list[str], list[list[str]]]:
    assert content.startswith(b"\xef\xbb\xbf")
    lines = list(csv.reader(io.StringIO(content.decode("utf-8-sig"), newline="")))
    blank = lines.index([])
    provenance = {line[0]: line[1] for line in lines[:blank]}
    return provenance, lines[blank + 1], lines[blank + 2 :]


def test_csv_escapes_formulas_and_round_trips_vietnamese(recruitment: Recruitment) -> None:
    r = recruitment
    formula = apply(r, "=1+1 Trần Thị Công Thức (hư cấu)", number=1)
    at = apply(r, "@SUM Lê Văn Mẫu (hư cấu)", number=2)
    plain = apply(r, "Nguyễn Thị Ánh Dương (hư cấu)", number=3)
    checked(write(r, plain, 4), 201)
    checked(write(r, at, None), 201)
    response = r.workspace.client.get(
        f"{REPORTS}/applications.csv",
        headers=r.recruiter.headers(),
        params={"position_id": r.position["position_id"]},
    )
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    assert response.headers["content-disposition"].startswith('attachment; filename="')
    assert response.headers["cache-control"] == "no-store"
    assert b"\r\n" in response.content
    provenance, header, body = parsed_csv(response.content)
    assert header == COLUMNS
    assert "Thời điểm số liệu" in provenance and provenance["Thời điểm số liệu"]
    assert provenance["Bộ lọc"].startswith("Công ty: ")
    assert provenance["Số hồ sơ"] == "3"
    with r.workspace.connect() as db:
        version = db.execute(
            "SELECT version FROM cv.rubric_definition WHERE id=%s",
            (r.position["rubric_definition_id"],),
        ).fetchone()
    assert version is not None and provenance["Phiên bản bộ tiêu chí"] == str(version[0])
    assert "Sắp xếp theo tổng điểm đã chấm" in provenance["Thứ tự"]
    names = [line[0] for line in body]
    # The scored row first, then the "Chưa đủ dữ liệu" group; formulas are neutralised.
    assert names[0] == "Nguyễn Thị Ánh Dương (hư cấu)"
    assert set(names[1:]) == {"'=1+1 Trần Thị Công Thức (hư cấu)", "'@SUM Lê Văn Mẫu (hư cấu)"}
    by_id = {line[-1]: line for line in body}
    assert by_id[app_id(plain)][5] == "4.00" and by_id[app_id(plain)][7] == "Tuyển"
    unknown = by_id[app_id(at)]
    assert unknown[4] == "Chưa đủ dữ liệu" and unknown[5] == "Chưa xác định"
    assert unknown[5] != "0" and unknown[7] == "Chờ bổ sung"
    never = by_id[app_id(formula)]
    assert never[5] == "Chưa xác định" and never[7] == "Chưa đánh giá"
    for line in body:
        assert not any(cell[:1] in ("=", "+", "-", "@", "\t", "\r") for cell in line)


def test_reports_map_mid_transaction_consent_expiry_to_application_access_denied(
    recruitment: Recruitment, monkeypatch: pytest.MonkeyPatch
) -> None:
    r = recruitment
    application = apply(r, "Nguyễn Văn Sắp Hết Hạn (hư cấu)")
    checked(write(r, application, 4), 201)
    candidate_id = str(application["application"]["candidate_id"])
    expiry: list[datetime] = []
    original_validate = Transaction.validate_constraints

    def sleep_past_consent(tx: Transaction) -> None:
        if expiry:
            tx.execute("SELECT pg_sleep_until(%s)", (expiry[0] + timedelta(milliseconds=20),))
        original_validate(tx)

    monkeypatch.setattr(Transaction, "validate_constraints", sleep_past_consent)

    endpoints: list[tuple[str, dict[str, str]]] = [
        ("summary", {}),
        ("applications", {}),
        ("applications.csv", {}),
        ("rubric-health", {"rubric_definition_id": r.position["rubric_definition_id"]}),
    ]
    for path, params in endpoints:
        with r.workspace.connect() as db:
            db.execute("SET session_replication_role=replica")
            row = db.execute(
                "UPDATE cv.privacy_scope "
                "SET consent_at=clock_timestamp()-interval '1 hour',"
                "consent_expires_at=clock_timestamp()+interval '500 milliseconds' "
                "WHERE candidate_id=%s RETURNING consent_expires_at",
                (candidate_id,),
            ).fetchone()
        assert row is not None
        expiry[:] = [row[0]]
        response = r.workspace.client.get(
            f"{REPORTS}/{path}", headers=r.recruiter.headers(), params=params
        )
        body = checked(response, 403)
        assert body["code"] == "APPLICATION_ACCESS_DENIED", (path, body)
        assert body["message"] == APPLICATION_ACCESS_DENIED[1], (path, body)


def test_report_csv_statement_timeout_is_scoped_to_export_transaction(
    recruitment: Recruitment, monkeypatch: pytest.MonkeyPatch
) -> None:
    r = recruitment
    apply(r, "Nguyễn Văn Xuất Báo Cáo (hư cấu)")
    base_db = configured_database(r.workspace.settings)
    assert base_db is not None
    limited = Database(
        base_db.settings.model_copy(
            update={
                "connection_limit": 1,
                "statement_timeout_ms": 5000,
                "lock_timeout_ms": 4000,
            }
        )
    )
    api = Reports(Authentication(limited, r.workspace.settings), r.workspace.settings.resources)
    observed: list[tuple[int, str, str]] = []
    original_execute = Transaction.execute

    def spy_execute(tx: Transaction, statement: str, parameters: Any = None) -> Any:
        if "report_summary_v2" in statement or "report_rows_v2" in statement:
            row = original_execute(
                tx,
                "SELECT pg_backend_pid(),"
                " (SELECT setting FROM pg_settings WHERE name='statement_timeout'),"
                " (SELECT setting FROM pg_settings WHERE name='lock_timeout')",
            ).fetchone()
            assert row is not None
            observed.append((int(row[0]), str(row[1]), str(row[2])))
        return original_execute(tx, statement, parameters)

    monkeypatch.setattr(Transaction, "execute", spy_execute)
    try:
        content = api.csv(r.recruiter.token, ReportCsvQuery())
        assert content.startswith(b"\xef\xbb\xbf")
        assert len(observed) == 2
        export_pid = observed[0][0]
        assert observed == [
            (export_pid, str(LARGE_OPERATION_TIMEOUT_MS), "4000"),
            (export_pid, str(LARGE_OPERATION_TIMEOUT_MS), "4000"),
        ]

        with api.transaction(r.recruiter.token) as tx:
            after_commit = tx.execute(
                "SELECT pg_backend_pid(),"
                " (SELECT setting FROM pg_settings WHERE name='statement_timeout'),"
                " (SELECT setting FROM pg_settings WHERE name='lock_timeout')"
            ).fetchone()
        assert after_commit == (export_pid, "5000", "4000")

        with pytest.raises(ReportError) as missing:
            api.csv(r.recruiter.token, ReportCsvQuery(company_id=uuid4()))
        assert missing.value.record.code == "REPORT_FILTER_NOT_FOUND"

        with api.transaction(r.recruiter.token) as tx:
            after_rollback = tx.execute(
                "SELECT pg_backend_pid(),"
                " (SELECT setting FROM pg_settings WHERE name='statement_timeout'),"
                " (SELECT setting FROM pg_settings WHERE name='lock_timeout')"
            ).fetchone()
        assert after_rollback == (export_pid, "5000", "4000")
    finally:
        limited.close()
