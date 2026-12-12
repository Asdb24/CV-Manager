"""Batch screening (migration 0054) over actual loopback HTTP and PostgreSQL.

A run holds no personal data; an item lives in its application's privacy scope. The board
shows a staff-confirmed score and an AI estimate as different things and never both on one
row; reports and the CSV never see an estimate.
"""

from __future__ import annotations

import copy
import csv
import io
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from phase12_fixture import network_workspace
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
from role_business_fixture import create_candidate
from test_ai_proposal_sql import (
    claim,
    complete,
    create_job,
    proposal,
    runtime,
    staff_call,
    store_upload,
)
from test_assessments import write
from test_phase12_backend import (
    APPLICATIONS,
    Recruitment,
    approved_position,
    checked,
    refusal,
    setup_recruitment,
)
from test_phase12_migration import migrate, migration_revision

RUNS = "/staff/v1/screening-runs"
PREVIEW = "/staff/v1/intake/preview"
LIMITS = "/staff/v1/intake/limits"
PREDECESSOR = "0053_reports"
# The database's head: the ACL snapshot below is taken there (0055 to 0057 came after 0054).
HEAD = "0059_privacy_fence"


@pytest.fixture
def recruitment(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Iterator[Recruitment]:
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as workspace:
        yield setup_recruitment(workspace)


def open_run(
    r: Recruitment,
    *,
    position: str | None = None,
    key: str | None = None,
    title: str = "Lô thử nghiệm (hư cấu)",
) -> Any:
    return r.workspace.client.post(
        RUNS,
        headers=r.recruiter.headers(key),
        json={"position_id": position or r.position["position_id"], "title": title},
    )


def apply(r: Recruitment, name: str, position: str | None = None) -> dict[str, Any]:
    candidate = create_candidate(
        r.workspace,
        r.business,
        display_name=name,
        email=f"screening-{uuid4().hex[:8]}@example.invalid",
    )
    return checked(
        r.workspace.client.post(
            APPLICATIONS,
            headers=r.recruiter.headers(),
            json={
                "candidate_id": candidate["id"],
                "position_id": position or r.position["position_id"],
            },
        ),
        201,
    )


def app_id(application: dict[str, Any]) -> str:
    return str(application["application"]["id"])


def add(r: Recruitment, run: str, application: dict[str, Any], key: str | None = None) -> Any:
    return r.workspace.client.post(
        f"{RUNS}/{run}/items",
        headers=r.recruiter.headers(key),
        json={"application_id": app_id(application)},
    )


def board(r: Recruitment, run: str) -> dict[str, Any]:
    return checked(r.workspace.client.get(f"{RUNS}/{run}/board", headers=r.recruiter.headers()))


def row_of(result: dict[str, Any], application: dict[str, Any]) -> dict[str, Any]:
    rows: list[dict[str, Any]] = [
        x for x in result["items"] if x["application_id"] == app_id(application)
    ]
    (row,) = rows
    return row


def item_count(r: Recruitment) -> int:
    with r.workspace.connect() as db:
        found = db.execute("SELECT count(*) FROM cv.screening_item").fetchone()
    assert found is not None
    return int(found[0])


def test_open_list_and_replay_a_run(recruitment: Recruitment) -> None:
    r = recruitment
    key = str(uuid4())
    created = checked(open_run(r, key=key), 201)
    run = created["run"]
    assert created["replayed"] is False
    assert run["position_id"] == r.position["position_id"]
    # The board's way back opens the position's company.
    assert run["company_id"] == r.position["company_id"]
    assert run["rubric_definition_id"] == r.position["rubric_definition_id"]
    assert run["title"] == "Lô thử nghiệm (hư cấu)"
    # The same key replays the stored run; another body under it is a conflict.
    again = checked(open_run(r, key=key), 201)
    assert again == {**created, "replayed": True}
    refusal(open_run(r, key=key, title="Lô khác"), 409, "IDEMPOTENCY_CONFLICT")
    # A title is one trimmed line.
    response = open_run(r, title="  Lô\u0007  ")
    assert response.status_code == 422
    listed = checked(
        r.workspace.client.get(
            RUNS, headers=r.recruiter.headers(), params={"position_id": r.position["position_id"]}
        )
    )
    assert [x["id"] for x in listed["items"]] == [run["id"]]
    refusal(open_run(r, position=str(uuid4())), 404, "SCREENING_NOT_FOUND")
    assert r.workspace.client.get(RUNS, params={"position_id": str(uuid4())}).status_code == 401


def test_a_run_needs_an_approved_rubric(recruitment: Recruitment) -> None:
    r = recruitment
    from test_rubrics import setup_job

    _, position, _, _ = setup_job(r.workspace, r.admin)
    refusal(open_run(r, position=position["id"]), 409, "SCREENING_RUBRIC_REQUIRED", "position_id")


def test_items_are_idempotent_and_stay_on_the_runs_position(recruitment: Recruitment) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    first = apply(r, "Nguyễn Văn Lô (hư cấu)")
    key = str(uuid4())
    added = checked(add(r, run, first, key))
    assert added["added"] is True and added["replayed"] is False
    assert checked(add(r, run, first, key))["replayed"] is True
    # A second request for the same application returns its item, not a second one.
    again = checked(add(r, run, first))
    assert again["added"] is False and again["item"] == added["item"]
    assert item_count(r) == 1
    # An application of another position is refused and writes nothing.
    other = approved_position(r.workspace, r.admin)
    foreign = apply(r, "Trần Thị Khác (hư cấu)", other["position_id"])
    refusal(add(r, run, foreign), 409, "SCREENING_POSITION_MISMATCH", "application_id")
    refusal(add(r, str(uuid4()), first), 404, "SCREENING_NOT_FOUND")
    assert item_count(r) == 1


def test_a_run_holds_at_most_its_cap(recruitment: Recruitment) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    statement = "SELECT cv.screening_item_add_v1(%s,%s,%s,2)"
    for number in range(2):
        application = apply(r, f"Ứng viên {number} (hư cấu)")
        staff_call(r, statement, (run, app_id(application), uuid4()))
    third = apply(r, "Ứng viên thừa (hư cấu)")
    with pytest.raises(psycopg.Error) as refused:
        staff_call(r, statement, (run, app_id(third), uuid4()))
    assert refused.value.diag.message_primary == "SCREENING_RUN_FULL"
    assert item_count(r) == 2


def test_board_separates_confirmed_scores_from_ai_estimates(recruitment: Recruitment) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    plain = apply(r, "Lê Văn Chưa Chạy (hư cấu)")
    estimated = apply(r, "Phạm Thị Ước Tính (hư cấu)")
    unknown = apply(r, "Võ Văn Chưa Rõ (hư cấu)")
    confirmed = apply(r, "Đặng Thị Đã Chấm (hư cấu)")
    for application in (plain, estimated, unknown, confirmed):
        checked(add(r, run, application))
    for application, level in ((estimated, 4), (unknown, None), (confirmed, 4)):
        job = create_job(r, application)["job"]
        claim(r, job["id"])
        complete(r, job["id"], proposal(level))
    checked(write(r, confirmed, 2), 201)

    result = board(r, run)
    assert [x["application_id"] for x in result["items"]] == [
        app_id(x) for x in (plain, estimated, unknown, confirmed)
    ]
    row = row_of(result, plain)
    assert row["confirmed"] is None and row["ai_estimate"] is None and row["ai_job"] is None
    assert row["candidate_name"] == "Lê Văn Chưa Chạy (hư cấu)"
    assert row["document"] == {
        "upload": "none",
        "document_id": None,
        "version_number": None,
        "extraction": None,
        "extraction_error": None,
    }
    row = row_of(result, estimated)
    assert row["confirmed"] is None
    assert row["ai_estimate"]["kind"] == "ai_estimate"
    assert row["ai_estimate"]["total"] == "4.00" and row["ai_estimate"]["exact_total"] == "4"
    # An estimate never carries a recommendation.
    assert set(row["ai_estimate"]) == {"kind", "proposal_id", "total", "exact_total"}
    assert row["ai_job"]["state"] == "completed" and row["document"]["upload"] == "ready"
    assert row["rubric_matches_run"] is True
    # Unknown on a weighted criterion is no estimate at all, never 0.
    assert row_of(result, unknown)["ai_estimate"] is None
    # Once staff confirm, the row shows only their score, even though AI proposed 4.
    row = row_of(result, confirmed)
    assert row["ai_estimate"] is None
    assert row["confirmed"]["kind"] == "staff_confirmed"
    assert row["confirmed"]["total"] == "2.00" and row["confirmed"]["recommendation"] == "loai"
    assert row["confirmed"]["rubric_version"] == row["rubric_version"]
    assert result["ai_median_ms"] is not None
    assert all("total" not in x and "recommendation" not in x for x in result["items"])


# The demo rubric's weights; the fixture's one criterion keeps its key and opens the list.
QUARTERS: tuple[tuple[str, str, str, dict[str, Any] | None], ...] = (
    ("practice", "Kinh nghiệm thực hành", "30", {"kind": "minimum_level", "level": 3}),
    ("sql", "SQL", "25", None),
    ("docker", "Docker", "25", {"kind": "evidence_present"}),
    ("english", "Tiếng Anh", "20", None),
)


def approve_quarters_rubric(r: Recruitment) -> dict[str, Any]:
    """Staff approve a four-criterion rubric (30/25/25/20, a minimum level on the first) for
    the position; runs and applications opened from now on use it."""
    p = r.position
    base = f"/staff/v1/companies/{p['company_id']}/positions/{p['position_id']}/rubric-definitions"
    definition = checked(
        r.workspace.client.get(f"{base}/{p['rubric_definition_id']}", headers=r.admin.headers())
    )["definition"]
    template = definition["criteria"][0]
    definition["title"] = "SYNTHETIC rubric, four criteria"
    definition["criteria"] = [
        copy.deepcopy(template)
        | {"key": key, "title": title, "weight": weight, "mandatory": mandatory}
        for key, title, weight, mandatory in QUARTERS
    ]
    body: dict[str, Any] = {
        "expected_revision": p["position_revision"],
        "previous_id": p["rubric_definition_id"],
        "status": "draft",
        "definition": definition,
        "reviewed_warnings": [],
    }
    draft = checked(r.workspace.client.post(base, headers=r.admin.headers(), json=body), 201)
    body.update(
        expected_revision=draft["position_revision"],
        previous_id=draft["rubric"]["id"],
        status="approved",
        reviewed_warnings=[f"SEMANTIC_REVIEW:{key}" for key, *_ in QUARTERS],
    )
    approved = checked(r.workspace.client.post(base, headers=r.admin.headers(), json=body), 201)
    r.position = {
        **p,
        "position_revision": approved["position_revision"],
        "rubric_definition_id": approved["rubric"]["id"],
    }
    rubric: dict[str, Any] = approved["rubric"]
    return rubric


def quarters_proposal(**levels: int | None) -> dict[str, Any]:
    """A valid proposal for the four-criterion rubric; a criterion not named is Unknown."""
    body = proposal(3)
    known, unknown = proposal(3)["criteria"][0], proposal(None)["criteria"][0]
    body["criteria"] = [
        copy.deepcopy(known if levels.get(key) is not None else unknown)
        | {"criterion_key": key, "level": levels.get(key)}
        for key, *_ in QUARTERS
    ]
    return body


def estimate_keys(row: dict[str, Any]) -> tuple[bool, bool, bool]:
    return (
        row["ai_estimate"] is not None,
        row["ai_partial_estimate"] is not None,
        row["ai_coverage"] is not None,
    )


def test_board_estimates_on_the_criteria_the_ai_knew(recruitment: Recruitment) -> None:
    r = recruitment
    approve_quarters_rubric(r)
    run = checked(open_run(r), 201)["run"]["id"]
    partly = apply(r, "Lý Thị Một Phần (hư cấu)")
    thin = apply(r, "Mai Văn Ít Rõ (hư cấu)")
    blank = apply(r, "Hà Thị Chưa Rõ (hư cấu)")
    full = apply(r, "Tô Văn Đủ (hư cấu)")
    for application, levels in (
        (partly, {"practice": 5, "docker": 4, "english": 4}),  # 75%: 330/75
        (thin, {"practice": 5}),  # one criterion: no number
        (blank, {}),
        (full, {"practice": 2, "sql": 5, "docker": 1, "english": 4}),
    ):
        checked(add(r, run, application))
        job = create_job(r, application)["job"]
        claim(r, job["id"])
        complete(r, job["id"], quarters_proposal(**levels))
    result = board(r, run)

    row = row_of(result, partly)
    assert estimate_keys(row) == (False, True, True)
    assert row["ai_partial_estimate"] == {
        "kind": "ai_partial_estimate",
        "proposal_id": row["ai_proposal"]["id"],
        "value": "4.40",
        "exact_value": "4.4",
    }
    coverage = row["ai_coverage"]
    assert (coverage["known"], coverage["weighted"]) == (3, 4)
    assert (coverage["known_weight_percent"], coverage["exact_share"]) == (75, "0.75")
    assert coverage["unknown"] == [{"key": "sql", "title": "SQL"}]
    row = row_of(result, thin)
    assert estimate_keys(row) == (False, False, True)
    assert row["ai_coverage"]["known"] == 1
    row = row_of(result, blank)
    assert estimate_keys(row) == (False, False, True)
    assert row["ai_coverage"]["known"] == 0
    assert [n["key"] for n in row["ai_coverage"]["mandatory_unknown"]] == ["practice"]
    row = row_of(result, full)
    assert estimate_keys(row) == (True, False, True)
    assert set(row["ai_estimate"]) == {"kind", "proposal_id", "total", "exact_total"}
    assert row["ai_coverage"]["mandatory_below"] == [
        {"key": "practice", "title": "Kinh nghiệm thực hành", "level": 2, "minimum": 3}
    ]
    for item in result["items"]:
        assert "recommendation" not in (item["ai_partial_estimate"] or {})
        assert "total" not in (item["ai_partial_estimate"] or {})


def test_a_proposal_from_a_replaced_cv_or_an_older_job_never_estimates(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    application = apply(r, "Trịnh Văn CV Mới (hư cấu)")
    checked(add(r, run, application))
    job = create_job(r, application)["job"]
    claim(r, job["id"])
    complete(r, job["id"], proposal(4))
    row = row_of(board(r, run), application)
    assert row["ai_proposal"]["source_state"] == "current"
    assert row["ai_proposal"]["from_latest_job"] is True
    assert row["ai_estimate"]["total"] == "4.00"
    # A newer CV: the proposal read the old one, so it no longer ranks the row.
    store_upload(r, application, "c" * 64)
    row = row_of(board(r, run), application)
    assert row["ai_proposal"]["source_state"] == "replaced"
    assert row["ai_estimate"] is None
    # A job queued for the new CV: the old proposal is not the newest job's either.
    newer = create_job(r, application)["job"]
    row = row_of(board(r, run), application)
    assert row["ai_job"]["id"] == newer["id"] and row["ai_job"]["state"] == "queued"
    assert row["ai_proposal"]["from_latest_job"] is False
    assert row["ai_estimate"] is None


def reserve(r: Recruitment, application: dict[str, Any]) -> None:
    """A staff PDF reservation as the upload route leaves it before any bytes arrive."""
    intent = uuid4()
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.file_intent(tenant_id,scope_id,id,object_key,purpose,state,byte_count,"
            "content_digest,expires_at,revision,storage_instance_id,storage_candidate_id,"
            "storage_epoch,storage_candidate_revision,storage_actor_id,storage_operation_key,"
            "storage_document_id,storage_scan_required) "
            "SELECT s.tenant_id,s.id,%s,%s,'resume','reserved',1000,%s,now()+interval '15 minutes',"
            "1,%s,s.candidate_id,s.privacy_epoch,1,%s,%s,%s,false "
            "FROM cv.application a JOIN cv.privacy_scope s "
            "ON (s.tenant_id,s.id)=(a.tenant_id,a.scope_id) WHERE a.id=%s",
            (
                intent,
                uuid4(),
                "b" * 64,
                r.workspace.instance_id,
                r.recruiter.user,
                uuid4(),
                uuid4(),
                app_id(application),
            ),
        )
        db.execute(
            "INSERT INTO cv.staff_pdf_upload(tenant_id,scope_id,intent_id,file_name,"
            "duplicate_allowed) SELECT i.tenant_id,i.scope_id,i.id,'cv.pdf',false "
            "FROM cv.file_intent i WHERE i.id=%s",
            (intent,),
        )


def test_upload_state_ignores_abandoned_intents_and_shows_held_cvs(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    receiving = apply(r, "Mai Văn Đang Tải (hư cấu)")
    held = apply(r, "Lý Thị Chờ Kiểm Tra (hư cấu)")
    checked(add(r, run, receiving))
    checked(add(r, run, held))
    reserve(r, receiving)
    store_upload(r, held, storage_invalidated_at=datetime.now(UTC))
    result = board(r, run)
    assert row_of(result, receiving)["document"]["upload"] == "receiving"
    # A quarantined CV was stored: it is held back, not missing.
    assert row_of(result, held)["document"]["upload"] == "held"
    # The reservation was abandoned (refused bytes, a crash): once it expires it is none,
    # even though nothing offline ever cleans it up.
    with r.workspace.connect() as db:
        db.execute(
            "UPDATE cv.file_intent SET expires_at=now()-interval '1 second' "
            "WHERE state='reserved' AND scope_id=(SELECT scope_id FROM cv.application "
            "WHERE id=%s)",
            (app_id(receiving),),
        )
    assert row_of(board(r, run), receiving)["document"]["upload"] == "none"


def test_board_follows_current_visibility(recruitment: Recruitment) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    kept = apply(r, "Ngô Văn Ở Lại (hư cấu)")
    archived = apply(r, "Bùi Thị Lưu Trữ (hư cấu)")
    checked(add(r, run, kept))
    checked(add(r, run, archived))
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{archived['application']['candidate_id']}/archive",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Lưu trữ để kiểm tra bảng (hư cấu)."},
        )
    )
    assert [x["application_id"] for x in board(r, run)["items"]] == [app_id(kept)]


def test_erasing_a_scope_deletes_its_items(recruitment: Recruitment) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    application = apply(r, "Hồ Văn Xóa (hư cấu)")
    checked(add(r, run, application))
    with r.workspace.connect() as db:
        scope = db.execute(
            "SELECT scope_id FROM cv.application WHERE id=%s", (app_id(application),)
        ).fetchone()
    assert scope is not None and item_count(r) == 1
    with runtime(r, r.admin.token) as db:
        db.execute("SELECT cv.erase_scope(%s,%s)", (scope[0], uuid4()))
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    assert item_count(r) == 0
    # The run itself holds no personal data and stays.
    assert board(r, run)["items"] == []


def test_runtime_cannot_touch_the_tables_and_items_are_immutable(recruitment: Recruitment) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    checked(add(r, run, apply(r, "Mai Văn Bảng (hư cấu)")))
    for table in ("cv.screening_run", "cv.screening_item"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with r.workspace.connect("cv_runtime") as db:
                db.execute(f"SELECT count(*) FROM {table}")  # noqa: S608 - fixed names
    with pytest.raises(psycopg.Error):
        with r.workspace.connect() as db:
            db.execute("UPDATE cv.screening_item SET added_at=now()")
    with r.workspace.connect() as db:
        rows = db.execute(
            "SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class "
            "WHERE oid IN ('cv.screening_run'::regclass,'cv.screening_item'::regclass) "
            "ORDER BY relname"
        ).fetchall()
    assert rows == [("screening_item", True, True), ("screening_run", True, True)]


def report_rows(r: Recruitment) -> list[dict[str, Any]]:
    page = checked(
        r.workspace.client.get(
            "/staff/v1/reports/applications",
            headers=r.recruiter.headers(),
            params={"position_id": r.position["position_id"]},
        )
    )
    return list(page["items"])


def report_csv_table(r: Recruitment) -> list[list[str]]:
    response = r.workspace.client.get(
        "/staff/v1/reports/applications.csv",
        headers=r.recruiter.headers(),
        params={"position_id": r.position["position_id"]},
    )
    assert response.status_code == 200
    lines = list(csv.reader(io.StringIO(response.content.decode("utf-8-sig"))))
    # Drop the provenance block (it carries the time of the snapshot).
    return lines[lines.index([]) + 1 :]


def test_reports_and_csv_never_see_a_run_or_an_estimate(recruitment: Recruitment) -> None:
    r = recruitment
    estimated = apply(r, "Trịnh Văn Báo Cáo (hư cấu)")
    job = create_job(r, estimated)["job"]
    claim(r, job["id"])
    complete(r, job["id"], proposal(5))
    before_rows, before_csv = report_rows(r), report_csv_table(r)
    run = checked(open_run(r), 201)["run"]["id"]
    checked(add(r, run, estimated))
    assert row_of(board(r, run), estimated)["ai_estimate"]["total"] == "5.00"
    assert report_rows(r) == before_rows and report_csv_table(r) == before_csv
    (row,) = before_rows
    assert row["assessment"] is None and row["score_group"] == "insufficient"


def test_reports_and_csv_never_see_a_partial_estimate(recruitment: Recruitment) -> None:
    """The printed report (PDF) is drawn from the same report rows, so it never sees one."""
    r = recruitment
    approve_quarters_rubric(r)
    partly = apply(r, "Lý Văn Báo Cáo (hư cấu)")
    job = create_job(r, partly)["job"]
    claim(r, job["id"])
    complete(r, job["id"], quarters_proposal(practice=5, docker=4, english=4))
    before_rows, before_csv = report_rows(r), report_csv_table(r)
    run = checked(open_run(r), 201)["run"]["id"]
    checked(add(r, run, partly))
    assert row_of(board(r, run), partly)["ai_partial_estimate"]["value"] == "4.40"
    rows, table = report_rows(r), report_csv_table(r)
    assert rows == before_rows and table == before_csv
    text = repr(rows) + repr(table)
    for word in ("ai_partial_estimate", "ai_coverage", "4.40", "4.4"):
        assert word not in text


def cv_pdf(*lines: bytes) -> bytes:
    writer = PdfWriter()
    page = writer.add_blank_page(width=400, height=300)
    page[NameObject("/Resources")] = DictionaryObject(
        {
            NameObject("/Font"): DictionaryObject(
                {
                    NameObject("/F1"): DictionaryObject(
                        {
                            NameObject("/Type"): NameObject("/Font"),
                            NameObject("/Subtype"): NameObject("/Type1"),
                            NameObject("/BaseFont"): NameObject("/Helvetica"),
                        }
                    )
                }
            )
        }
    )
    content = DecodedStreamObject()
    shown = b" 0 -20 Td ".join(b"(" + line + b") Tj" for line in lines)
    content.set_data(b"BT /F1 12 Tf 20 260 Td " + shown + b" ET")
    page[NameObject("/Contents")] = writer._add_object(content)
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def test_preview_guesses_a_name_and_contacts_and_stores_nothing(recruitment: Recruitment) -> None:
    r = recruitment
    data = cv_pdf(
        b"NGUYEN VAN XEM TRUOC",
        b"Email: xem.truoc@example.invalid",
        b"Phone: 0901 234 567",
        b"Kinh nghiem: Python 3 nam",
    )
    before = item_count(r)
    with r.workspace.connect() as db:
        candidates = db.execute("SELECT count(*) FROM cv.candidate").fetchone()
    result = checked(
        r.workspace.client.post(
            PREVIEW,
            headers={**r.recruiter.headers(), "Content-Type": "application/pdf"},
            content=data,
        )
    )
    assert result["display_name"] == "Nguyen Van Xem Truoc"
    assert {"kind": "email", "value": "xem.truoc@example.invalid"} in result["contacts"]
    assert set(result) == {"display_name", "contacts"}
    with r.workspace.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.candidate").fetchone() == candidates
    assert item_count(r) == before
    # Not a PDF, the wrong media type, and no session are all refused.
    wrong = r.workspace.client.post(
        PREVIEW, headers={**r.recruiter.headers(), "Content-Type": "application/pdf"}, content=b"x"
    )
    assert wrong.status_code == 422
    media = r.workspace.client.post(
        PREVIEW, headers={**r.recruiter.headers(), "Content-Type": "text/plain"}, content=data
    )
    assert media.status_code == 415
    anonymous = r.workspace.client.post(
        PREVIEW, headers={"Content-Type": "application/pdf"}, content=data
    )
    assert anonymous.status_code == 401
    # The upload byte limit, so the desktop refuses a larger file before storing anything.
    limits = checked(r.workspace.client.get(LIMITS, headers=r.recruiter.headers()))
    assert set(limits) == {"max_bytes"} and limits["max_bytes"] > 0
    assert r.workspace.client.get(LIMITS).status_code == 401


def acl_snapshot(db: psycopg.Connection[Any]) -> list[tuple[Any, ...]]:
    return db.execute(
        "SELECT 'schema',nspname,nspacl::text FROM pg_namespace WHERE nspname='cv' "
        "UNION ALL SELECT 'function',p.oid::regprocedure::text,p.proacl::text FROM pg_proc p "
        "WHERE p.pronamespace='cv'::regnamespace "
        "UNION ALL SELECT 'table',c.relname,c.relacl::text FROM pg_class c "
        "WHERE c.relnamespace='cv'::regnamespace AND c.relkind='r' ORDER BY 1,2"
    ).fetchall()


def test_empty_database_downgrade_restores_privileges_and_upgrade_returns(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as w:
        with w.connect() as db:
            head = acl_snapshot(db)
        migrate(w, "downgrade", PREDECESSOR)
        assert migration_revision(w) == PREDECESSOR
        with w.connect() as db:
            before = acl_snapshot(db)
            assert db.execute(
                "SELECT to_regclass('cv.screening_run'),to_regclass('cv.screening_item'),"
                "has_schema_privilege('cv_guard','cv','CREATE'),"
                "(SELECT count(*) FROM pg_proc WHERE pronamespace='cv'::regnamespace "
                "AND left(proname,10)='screening_')"
            ).fetchone() == (None, None, False, 0)
        migrate(w, "upgrade", HEAD)
        assert migration_revision(w) == HEAD
        with w.connect() as db:
            assert acl_snapshot(db) == head
            # The API reads the board 0056 added; the 0054 board is no longer granted.
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard','cv','CREATE'),"
                "has_function_privilege('cv_runtime','cv.screening_board_v2(uuid,cv.digest)',"
                "'EXECUTE'),"
                "has_function_privilege('cv_public','cv.screening_board_v2(uuid,cv.digest)',"
                "'EXECUTE'),"
                "has_function_privilege('cv_runtime',"
                "'cv.screening_document_v1(uuid,uuid,cv.digest)','EXECUTE'),"
                "has_function_privilege('cv_runtime','cv.screening_board_v1(uuid,cv.digest)',"
                "'EXECUTE')"
            ).fetchone() == (False, True, False, False, False)
            # Every new SECURITY DEFINER function is guard-owned with a fixed search_path.
            assert db.execute(
                "SELECT count(*) FROM pg_proc WHERE pronamespace='cv'::regnamespace "
                "AND left(proname,10)='screening_' AND (NOT prosecdef OR "
                "pg_get_userbyid(proowner)<>'cv_guard' OR NOT "
                "('search_path=pg_catalog, cv'=ANY(proconfig) OR "
                "'search_path=pg_catalog,cv'=ANY(proconfig)))"
            ).fetchone() == (0,)
        migrate(w, "downgrade", PREDECESSOR)
        with w.connect() as db:
            assert acl_snapshot(db) == before
