"""Company permanent purge with data and delete preview (migration 0069) on SQL and HTTP."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from cv_api.auth_boundary import COMPANY_SELECTION_BODY_IDS, LISTED_ID_BYTES
from network_fixture import network_workspace
from psycopg import sql
from psycopg.types.json import Jsonb
from role_business_fixture import create_candidate
from test_ai_proposal_sql import (
    assess,
    claim,
    complete,
    completed_proposal,
    create_job,
    proposal,
    proposal_count,
    runtime,
)
from test_applications import (
    APPLICATIONS,
    Recruitment,
    approved_position,
    checked,
    refusal,
    setup_recruitment,
)
from test_assessments import write
from test_candidate_erasure import (
    answer_after_commit,
    due,
    erase,
    footprint,
    rows_left,
    scopes_of,
)
from test_companies import PREFIX
from test_screening import add, app_id, apply, open_run
from test_staff_chat import sent

REPORTS = "/staff/v1/reports"
UNSUPPORTED_MESSAGE = (
    "Công ty có dữ liệu từ bản thử nghiệm cũ nên phiên bản này chưa xóa được. "
    "Hãy lưu trữ công ty và báo người phụ trách ứng dụng."
)


@pytest.fixture
def recruitment(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Iterator[Recruitment]:
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as workspace:
        yield setup_recruitment(workspace)


def admin_call(r: Recruitment, statement: str, parameters: tuple[Any, ...]) -> Any:
    """One admin transaction as the API runs it: bind, call, validate, commit."""
    with runtime(r, r.admin.token) as db:
        row = db.execute(statement, parameters).fetchone()
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    assert row is not None
    return row[0]


def company_revision(r: Recruitment, company_id: str) -> int:
    record = checked(r.workspace.client.get(f"{PREFIX}/{company_id}", headers=r.admin.headers()))
    return int(record["revision"])


def preview_request(r: Recruitment, company_ids: list[str], *, admin: bool = True) -> Any:
    actor = r.admin if admin else r.recruiter
    return r.workspace.client.post(
        PREFIX + "/delete-preview",
        headers={"Authorization": "Bearer " + actor.token},
        json={"company_ids": company_ids},
    )


def delete_request(
    r: Recruitment,
    company_id: str,
    expected_revision: int,
    positions: int,
    applications: int,
    *,
    admin: bool = True,
    key: str | None = None,
) -> Any:
    actor = r.admin if admin else r.recruiter
    return r.workspace.client.post(
        f"{PREFIX}/{company_id}/delete",
        headers=actor.headers(key),
        json={
            "expected_revision": expected_revision,
            "positions": positions,
            "applications": applications,
        },
    )


def apply_candidate(r: Recruitment, candidate_id: str, position_id: str) -> dict[str, Any]:
    return checked(
        r.workspace.client.post(
            APPLICATIONS,
            headers=r.recruiter.headers(),
            json={"candidate_id": candidate_id, "position_id": position_id},
        ),
        201,
    )


def test_delete_removes_everything_of_the_company_only(recruitment: Recruitment) -> None:
    r = recruitment
    company_a = str(r.position["company_id"])
    pos_a = str(r.position["position_id"])
    other = approved_position(r.workspace, r.admin)
    company_b = str(other["company_id"])
    pos_b = str(other["position_id"])

    app_a1 = r.create()
    app_a2 = apply(r, "Ứng viên Công ty A hai (hư cấu)")
    cand_shared = str(app_a2["application"]["candidate_id"])
    app_b = apply_candidate(r, cand_shared, pos_b)

    run_a = checked(open_run(r), 201)["run"]["id"]
    checked(add(r, run_a, app_a1))
    checked(add(r, run_a, app_a2))
    ai = completed_proposal(r, app_a1, level=3)
    checked(assess(r, app_a1, 3, expected=0, proposal_id=ai["id"]), 201)
    checked(write(r, app_b, 4), 201)
    sent(
        r,
        r.recruiter,
        r.recruiter.user,
        "Tin nhắn gắn hồ sơ công ty A (hư cấu)",
        application=app_id(app_a1),
    )
    kept_message = sent(
        r,
        r.recruiter,
        r.recruiter.user,
        "Tin nhắn chung không gắn hồ sơ (hư cấu)",
    )

    def kept_counts() -> dict[str, int]:
        with r.workspace.connect() as db:
            db.execute("SET LOCAL ROLE cv_guard")
            row = db.execute(
                "SELECT (SELECT count(*) FROM cv.company WHERE id=%s),"
                "(SELECT count(*) FROM cv.position WHERE company_id=%s),"
                "(SELECT count(*) FROM cv.application WHERE position_id=%s),"
                "(SELECT count(*) FROM cv.assessment WHERE position_id=%s),"
                "(SELECT count(*) FROM cv.jd_version WHERE position_id=%s),"
                "(SELECT count(*) FROM cv.rubric_definition WHERE position_id=%s),"
                "(SELECT count(*) FROM cv.candidate),"
                "(SELECT count(*) FROM cv.privacy_scope),"
                "(SELECT count(*) FROM cv.file_intent),"
                "(SELECT count(*) FROM cv.contact_revision),"
                "(SELECT count(*) FROM cv.consent_renewal),"
                "(SELECT count(*) FROM cv.support_message WHERE id=%s)",
                (
                    company_b,
                    company_b,
                    pos_b,
                    pos_b,
                    pos_b,
                    pos_b,
                    kept_message["id"],
                ),
            ).fetchone()
        assert row is not None
        names = (
            "company_b",
            "position_b",
            "application_b",
            "assessment_b",
            "jd_b",
            "rubric_b",
            "candidate",
            "privacy_scope",
            "file_intent",
            "contact_revision",
            "consent_renewal",
            "kept_message",
        )
        return dict(zip(names, (int(value) for value in row), strict=True))

    before_kept = kept_counts()
    rev_a = company_revision(r, company_a)
    result = admin_call(
        r,
        "SELECT cv.company_delete_v2(%s,%s,%s,%s,%s)",
        (company_a, rev_a, 1, 2, uuid4()),
    )
    assert result == {"id": company_a, "replayed": False}

    with r.workspace.connect() as db:
        db.execute("SET LOCAL ROLE cv_guard")
        tables = [
            str(row[0])
            for row in db.execute(
                "SELECT c.table_name FROM information_schema.columns c "
                "JOIN information_schema.tables t "
                "ON (t.table_schema,t.table_name)=(c.table_schema,c.table_name) "
                "WHERE c.table_schema='cv' AND c.column_name='position_id' "
                "AND t.table_type='BASE TABLE' ORDER BY 1"
            ).fetchall()
        ]
        assert {
            "ai_assessment_job",
            "ai_assessment_proposal",
            "application",
            "assessment",
            "jd_version",
            "job_source_version",
            "position_change",
            "rubric_change",
            "rubric_definition",
            "screening_item",
            "screening_run",
        } <= set(tables)
        for table in tables:
            left = db.execute(
                sql.SQL("SELECT count(*) FROM cv.{} WHERE position_id=%s").format(
                    sql.Identifier(table)
                ),
                (pos_a,),
            ).fetchone()
            assert left == (0,), table
        assert db.execute(
            "SELECT count(*) FROM cv.stage_event WHERE application_id = ANY(%s)",
            ([UUID(app_id(app_a1)), UUID(app_id(app_a2))],),
        ).fetchone() == (0,)
        assert db.execute(
            "SELECT (SELECT count(*) FROM cv.company WHERE id=%s),"
            "(SELECT count(*) FROM cv.company_change WHERE company_id=%s),"
            "(SELECT count(*) FROM cv.position WHERE id=%s),"
            "(SELECT count(*) FROM cv.company_purge_context),"
            "(SELECT count(*) FROM cv.support_message WHERE application_id = ANY(%s)),"
            "(SELECT count(*) FROM cv.audit_event "
            " WHERE action='company.delete' AND record_id=%s AND scope_id IS NULL)",
            (
                company_a,
                company_a,
                pos_a,
                [UUID(app_id(app_a1)), UUID(app_id(app_a2))],
                company_a,
            ),
        ).fetchone() == (0, 0, 0, 0, 0, 1)

    assert kept_counts() == before_kept


def test_context_opens_only_its_own_company(recruitment: Recruitment) -> None:
    r = recruitment
    company_a = str(r.position["company_id"])
    pos_a = str(r.position["position_id"])
    other = approved_position(r.workspace, r.admin)
    pos_b = str(other["position_id"])

    with r.workspace.connect() as db:
        try:
            # Context for company A refuses deleting immutable history of company B.
            db.execute("SET LOCAL ROLE cv_guard")
            db.execute(
                "INSERT INTO cv.company_purge_context("
                "backend_pid, transaction_id, tenant_id, company_id) "
                "VALUES(pg_backend_pid(), pg_current_xact_id(), %s, %s) "
                "ON CONFLICT(backend_pid) DO UPDATE SET transaction_id=excluded.transaction_id, "
                "tenant_id=excluded.tenant_id, company_id=excluded.company_id",
                (r.admin.tenant, company_a),
            )
            with pytest.raises(psycopg.errors.CheckViolation, match="IMMUTABLE_HISTORY"):
                db.execute("DELETE FROM cv.position_change WHERE position_id=%s", (pos_b,))
            db.rollback()

            # Without context, deleting immutable history of company A is refused.
            db.execute("SET LOCAL ROLE cv_guard")
            with pytest.raises(psycopg.errors.CheckViolation, match="IMMUTABLE_HISTORY"):
                db.execute("DELETE FROM cv.position_change WHERE position_id=%s", (pos_a,))
            db.rollback()

            # A context row left by another transaction_id is refused.
            db.execute("SET LOCAL ROLE cv_guard")
            db.execute(
                "INSERT INTO cv.company_purge_context("
                "backend_pid, transaction_id, tenant_id, company_id) "
                "VALUES(pg_backend_pid(), pg_current_xact_id(), %s, %s) "
                "ON CONFLICT(backend_pid) DO UPDATE SET transaction_id=excluded.transaction_id, "
                "tenant_id=excluded.tenant_id, company_id=excluded.company_id",
                (r.admin.tenant, company_a),
            )
            db.commit()

            db.execute("SET LOCAL ROLE cv_guard")
            with pytest.raises(psycopg.errors.CheckViolation, match="IMMUTABLE_HISTORY"):
                db.execute("DELETE FROM cv.position_change WHERE position_id=%s", (pos_a,))
            db.rollback()
        finally:
            db.execute("SET LOCAL ROLE cv_guard")
            db.execute("DELETE FROM cv.company_purge_context")
            db.commit()


def test_more_than_confirmed_is_refused(recruitment: Recruitment) -> None:
    r = recruitment
    company_a = str(r.position["company_id"])
    pos_a = str(r.position["position_id"])
    r.create()
    apply(r, "Ứng viên thứ hai (hư cấu)")
    rev = company_revision(r, company_a)

    with pytest.raises(psycopg.Error, match="COMPANY_CONTENTS_CHANGED") as too_few_apps:
        admin_call(
            r, "SELECT cv.company_delete_v2(%s,%s,%s,%s,%s)", (company_a, rev, 1, 1, uuid4())
        )
    assert too_few_apps.value.sqlstate == "P0713"

    with pytest.raises(psycopg.Error, match="COMPANY_CONTENTS_CHANGED") as too_few_pos:
        admin_call(
            r, "SELECT cv.company_delete_v2(%s,%s,%s,%s,%s)", (company_a, rev, 0, 2, uuid4())
        )
    assert too_few_pos.value.sqlstate == "P0713"

    with r.workspace.connect() as db:
        assert db.execute(
            "SELECT (SELECT count(*) FROM cv.company WHERE id=%s),"
            "(SELECT count(*) FROM cv.position WHERE id=%s),"
            "(SELECT count(*) FROM cv.application WHERE position_id=%s)",
            (company_a, pos_a, pos_a),
        ).fetchone() == (1, 1, 2)

    result = admin_call(
        r, "SELECT cv.company_delete_v2(%s,%s,%s,%s,%s)", (company_a, rev, 1, 3, uuid4())
    )
    assert result == {"id": company_a, "replayed": False}
    with r.workspace.connect() as db:
        assert db.execute(
            "SELECT count(*) FROM cv.company WHERE id=%s", (company_a,)
        ).fetchone() == (0,)


def test_people_leave_only_when_every_application_is_selected(recruitment: Recruitment) -> None:
    r = recruitment
    company_a = str(r.position["company_id"])
    pos_a = str(r.position["position_id"])
    other = approved_position(r.workspace, r.admin)
    company_b = str(other["company_id"])
    pos_b = str(other["position_id"])

    # P1 only in A; archiving raises revision to 2 and proves revision comes from profile_v2.
    r.create()
    p1 = str(r.candidate["id"])
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{p1}/archive",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Lưu trữ để kiểm tra revision (hư cấu)."},
        )
    )

    # P2 in A and B (both active).
    p2_record = create_candidate(
        r.workspace,
        r.business,
        display_name="Ứng viên Hai Công ty (hư cấu)",
        email=f"p2-{uuid4().hex[:8]}@example.invalid",
    )
    p2 = str(p2_record["id"])
    apply_candidate(r, p2, pos_a)
    apply_candidate(r, p2, pos_b)

    # P3 in A and has a removed application in B.
    p3_record = create_candidate(
        r.workspace,
        r.business,
        display_name="Ứng viên Hồ sơ Đã gỡ (hư cấu)",
        email=f"p3-{uuid4().hex[:8]}@example.invalid",
    )
    p3 = str(p3_record["id"])
    apply_candidate(r, p3, pos_a)
    p3_b = apply_candidate(r, p3, pos_b)
    with r.workspace.connect() as db:
        db.execute(
            "UPDATE cv.application SET removed_at=clock_timestamp() WHERE id=%s",
            (app_id(p3_b),),
        )

    only_a = admin_call(r, "SELECT cv.company_delete_preview_v1(%s)", ([UUID(company_a)],))
    assert only_a["leaving"] == [{"id": p1, "revision": 2}]
    assert only_a["totals"]["people"] == 3
    assert only_a["totals"]["positions"] == 1
    assert only_a["totals"]["applications"] == 3

    both = admin_call(
        r,
        "SELECT cv.company_delete_preview_v1(%s)",
        ([UUID(company_a), UUID(company_b)],),
    )
    expected_leaving = sorted(
        [
            {"id": p1, "revision": 2},
            {"id": p2, "revision": 1},
            {"id": p3, "revision": 1},
        ],
        key=lambda item: str(item["id"]),
    )
    assert both["leaving"] == expected_leaving
    assert both["totals"]["people"] == 3

    with_unknown = admin_call(
        r,
        "SELECT cv.company_delete_preview_v1(%s)",
        ([UUID(company_a), uuid4()],),
    )
    assert len(with_unknown["companies"]) == 1
    assert with_unknown["companies"][0]["id"] == company_a

    with_duplicate = admin_call(
        r,
        "SELECT cv.company_delete_preview_v1(%s)",
        ([UUID(company_a), UUID(company_a)],),
    )
    assert len(with_duplicate["companies"]) == 1
    assert with_duplicate["totals"]["positions"] == 1

    for bad_targets in (None, [], [UUID(company_a), None]):
        with pytest.raises(psycopg.Error, match="COMPANY_INPUT_INVALID") as invalid:
            admin_call(r, "SELECT cv.company_delete_preview_v1(%s::uuid[])", (bad_targets,))
        assert invalid.value.sqlstate == "P0701"


def test_expired_consent_does_not_block(recruitment: Recruitment) -> None:
    r = recruitment
    company_a = str(r.position["company_id"])
    pos_a = str(r.position["position_id"])
    with r.workspace.connect() as db:
        deadline = db.execute("SELECT clock_timestamp() + interval '2 seconds'").fetchone()
    assert deadline is not None
    person = create_candidate(
        r.workspace,
        r.business,
        display_name="Tạ Văn Hết Hạn (hư cấu)",
        email=f"expired-{uuid4().hex[:8]}@example.invalid",
        consent_expires_at=deadline[0].isoformat(),
    )
    candidate_id = str(person["id"])
    apply_candidate(r, candidate_id, pos_a)
    with r.workspace.connect() as db:
        db.execute(
            "SELECT pg_sleep(GREATEST(0,EXTRACT(EPOCH FROM (%s::timestamptz-clock_timestamp()))))",
            (deadline[0],),
        )
    [before_item] = [i for i in due(r)["items"] if i["candidate_id"] == candidate_id]
    assert before_item["consent_status"] == "expired" and before_item["applications"] == 1

    rev = company_revision(r, company_a)
    checked(delete_request(r, company_a, rev, 1, 1))
    [after_item] = [i for i in due(r)["items"] if i["candidate_id"] == candidate_id]
    assert after_item["consent_status"] == "expired" and after_item["applications"] == 0


def test_running_ai_job_disappears(recruitment: Recruitment) -> None:
    r = recruitment
    company_a = str(r.position["company_id"])
    application = r.create()
    job = create_job(r, application)["job"]
    assert claim(r, job["id"])["id"] == job["id"]

    rev = company_revision(r, company_a)
    checked(delete_request(r, company_a, rev, 1, 1))

    with pytest.raises(psycopg.Error, match="AI_JOB_NOT_FOUND") as missing:
        complete(r, job["id"], proposal(3))
    assert missing.value.sqlstate == "P1703"
    assert proposal_count(r) == 0


def test_erasure_and_delete_serialize(recruitment: Recruitment) -> None:
    r = recruitment
    company_a = str(r.position["company_id"])
    r.create()
    rev = company_revision(r, company_a)
    candidate_id = str(r.candidate["id"])
    candidate_rev = int(r.candidate["revision"])

    response = answer_after_commit(
        r,
        runtime(r, r.admin.token),
        [("SELECT cv.candidate_erase_v2(%s,%s)", (candidate_id, candidate_rev))],
        lambda: delete_request(r, company_a, rev, 1, 1),
    )
    assert checked(response) == {"id": company_a, "replayed": False}


def test_a_person_leaves_only_with_all_of_their_companies(recruitment: Recruitment) -> None:
    r = recruitment
    company_a = str(r.position["company_id"])
    other = approved_position(r.workspace, r.admin)
    company_b = str(other["company_id"])
    person = str(r.candidate["id"])

    # Nobody applied anywhere yet: the person does not leave with any company.
    refusal(erase(r, person, only_in_companies=[company_a]), 409, "CANDIDATE_APPLIED_ELSEWHERE")
    r.create()
    apply_candidate(r, person, str(other["position_id"]))
    kept = erase(r, person, only_in_companies=[company_a])
    refusal(kept, 409, "CANDIDATE_APPLIED_ELSEWHERE")
    assert kept.json()["message"] == (
        "Người này không còn chỉ ứng tuyển vào công ty đang xóa nên được giữ lại."
    )
    refusal(erase(r, person, only_in_companies=[]), 422, "ERASURE_INPUT_INVALID")
    refusal(erase(r, str(uuid4()), only_in_companies=[company_a]), 404, "CANDIDATE_NOT_FOUND")
    assert footprint(r, person)["applications"] == 2

    checked(erase(r, person, only_in_companies=[company_a, company_b]))
    assert set(footprint(r, person).values()) == {0}


def test_an_application_added_during_the_deletion_keeps_the_person(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    company_a = str(r.position["company_id"])
    other = approved_position(r.workspace, r.admin)
    person = str(r.candidate["id"])
    r.create()
    assert [item["id"] for item in checked(preview_request(r, [company_a]))["leaving"]] == [person]

    # The recruiter's application at the other company is not committed when the erasure starts.
    response = answer_after_commit(
        r,
        runtime(r, r.recruiter.token),
        [
            (
                "SELECT cv.application_create_v1(%s,%s,%s)",
                (person, str(other["position_id"]), uuid4()),
            )
        ],
        lambda: erase(r, person, only_in_companies=[company_a]),
    )
    refusal(response, 409, "CANDIDATE_APPLIED_ELSEWHERE")
    assert footprint(r, person)["applications"] == 2


def test_an_application_waits_for_the_erasure_that_started_first(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    company_a = str(r.position["company_id"])
    other = approved_position(r.workspace, r.admin)
    person = str(r.candidate["id"])
    r.create()
    response = answer_after_commit(
        r,
        runtime(r, r.admin.token),
        [
            ("SELECT cv.candidate_only_in_companies_v1(%s,%s)", (person, [UUID(company_a)])),
            ("SELECT cv.candidate_erase_v2(%s,%s)", (person, 1)),
        ],
        lambda: r.workspace.client.post(
            APPLICATIONS,
            headers=r.recruiter.headers(),
            json={"candidate_id": person, "position_id": str(other["position_id"])},
        ),
    )
    refusal(response, 404, "APPLICATION_NOT_FOUND")
    assert set(footprint(r, person).values()) == {0}


def legacy_rubric(r: Recruitment, position: dict[str, Any]) -> None:
    """A rubric of the first schema, which the purge does not cover."""
    engine_id, rubric_id = uuid4(), uuid4()
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.engine_definition VALUES(%s,%s,'synthetic-legacy',%s,%s,"
            "'final-integer-half-up','positive-weight-unknown-blocks-total')",
            (r.admin.tenant, engine_id, Jsonb({"rating_max": 4}), "1" * 64),
        )
        db.execute(
            "INSERT INTO cv.rubric_version(tenant_id,id,position_id,jd_id,engine_id,version,"
            "reference_date,definition,definition_digest,author_id) "
            "VALUES(%s,%s,%s,%s,%s,1,NULL,%s,%s,%s)",
            (
                r.admin.tenant,
                rubric_id,
                position["position_id"],
                position["jd_id"],
                engine_id,
                Jsonb({"legacy": True}),
                "2" * 64,
                r.admin.user,
            ),
        )
        db.execute(
            "INSERT INTO cv.rubric_criterion(tenant_id,rubric_id,criterion_key,ordinal,weight,"
            "adapter,mandatory_definition) "
            "VALUES(%s,%s,'explicit-legacy-fixture',0,100,%s,NULL)",
            (r.admin.tenant, rubric_id, Jsonb({"values": [0, 1, 2, 3, 4]})),
        )


def test_legacy_rows_refuse(recruitment: Recruitment) -> None:
    r = recruitment
    # 1. Legacy cv.rubric_version blocks deletion with 409 COMPANY_PURGE_UNSUPPORTED.
    company_a = str(r.position["company_id"])
    legacy_rubric(r, r.position)
    rev_a = company_revision(r, company_a)
    denied_rubric = delete_request(r, company_a, rev_a, 1, 0)
    assert denied_rubric.status_code == 409
    assert denied_rubric.json() == {
        "code": "COMPANY_PURGE_UNSUPPORTED",
        "message": UNSUPPORTED_MESSAGE,
        "field": None,
        "action": None,
    }

    # 2. Legacy cv.publication_snapshot blocks deletion too.
    second = approved_position(r.workspace, r.admin)
    company_b = str(second["company_id"])
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.publication_snapshot("
            "tenant_id,id,position_id,jd_id,version,agency_display,company_display,role_title,"
            "approved_jd,application_instructions,approved_by,approved_at) "
            "VALUES(%s,%s,%s,%s,1,'SYNTHETIC agency','SYNTHETIC co','SYNTHETIC role',"
            "'SYNTHETIC JD','SYNTHETIC apply',%s,clock_timestamp())",
            (
                r.admin.tenant,
                uuid4(),
                second["position_id"],
                second["jd_id"],
                r.admin.user,
            ),
        )
    denied_pub = delete_request(r, company_b, company_revision(r, company_b), 1, 0)
    assert denied_pub.status_code == 409
    assert denied_pub.json()["code"] == "COMPANY_PURGE_UNSUPPORTED"
    assert denied_pub.json()["message"] == UNSUPPORTED_MESSAGE

    # 3. Legacy cv.advisory_manifest without rubric_version/publication_snapshot blocks deletion.
    third = approved_position(r.workspace, r.admin)
    company_c = str(third["company_id"])
    app_c = apply_candidate(r, str(r.candidate["id"]), str(third["position_id"]))
    profile_id = uuid4()
    digest = "b" * 64
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.profile_revision("
            "tenant_id,scope_id,id,version,previous_id,factual_content,"
            "factual_digest,author_id,reason) "
            "SELECT a.tenant_id,a.scope_id,%s,1,NULL,'{}'::jsonb,%s,%s,'SYNTHETIC' "
            "FROM cv.application a WHERE a.id=%s",
            (profile_id, digest, r.admin.user, app_id(app_c)),
        )
        db.execute(
            "INSERT INTO cv.advisory_manifest("
            "tenant_id,scope_id,id,application_id,position_id,profile_id,jd_id,"
            "input_digest,model_digest,tokenizer_digest,rule_digest,template_digest,"
            "config_digest,manifest_digest,definition,approved_by,expires_at) "
            "SELECT a.tenant_id,a.scope_id,%s,a.id,a.position_id,%s,%s,"
            "%s,%s,%s,%s,%s,%s,%s,'{}'::jsonb,%s,clock_timestamp()+interval '1 hour' "
            "FROM cv.application a WHERE a.id=%s",
            (
                uuid4(),
                profile_id,
                third["jd_id"],
                digest,
                digest,
                digest,
                digest,
                digest,
                digest,
                digest,
                r.admin.user,
                app_id(app_c),
            ),
        )
    denied_advisory = delete_request(r, company_c, company_revision(r, company_c), 1, 1)
    assert denied_advisory.status_code == 409
    assert denied_advisory.json()["code"] == "COMPANY_PURGE_UNSUPPORTED"
    assert denied_advisory.json()["message"] == UNSUPPORTED_MESSAGE
    with r.workspace.connect() as db:
        assert db.execute(
            "SELECT count(*) FROM cv.company WHERE id = ANY(%s)",
            ([UUID(company_a), UUID(company_b), UUID(company_c)],),
        ).fetchone() == (3,)


def test_http_preview_and_delete(recruitment: Recruitment) -> None:
    r = recruitment
    company_a = str(r.position["company_id"])
    app_1 = r.create()
    app_2 = apply(r, "Ứng viên HTTP hai (hư cấu)")

    shown = checked(preview_request(r, [company_a]))
    assert shown["totals"] == {
        "positions": 1,
        "applications": 2,
        "screening_runs": 0,
        "assessments": 0,
        "ai_proposals": 0,
        "messages": 0,
        "people": 2,
    }
    assert len(shown["companies"]) == 1
    assert shown["companies"][0]["positions"] == 1
    assert shown["companies"][0]["applications"] == 2
    assert shown["companies"][0]["unsupported"] is False
    assert {item["id"] for item in shown["leaving"]} == {
        str(r.candidate["id"]),
        str(app_2["application"]["candidate_id"]),
    }
    assert all(item["revision"] == 1 for item in shown["leaving"])

    rev = int(shown["companies"][0]["revision"])
    key = str(uuid4())
    deleted = checked(delete_request(r, company_a, rev, 1, 2, key=key))
    assert deleted == {"id": company_a, "replayed": False}

    replayed = checked(delete_request(r, company_a, rev, 1, 2, key=key))
    assert replayed == {"id": company_a, "replayed": True}

    conflict = delete_request(r, company_a, rev, 1, 3, key=key)
    refusal(conflict, 409, "IDEMPOTENCY_CONFLICT")

    assert (
        r.workspace.client.get(f"{PREFIX}/{company_a}", headers=r.admin.headers()).status_code
        == 404
    )
    refusal(
        r.workspace.client.get(f"{APPLICATIONS}/{app_id(app_1)}", headers=r.admin.headers()),
        404,
        "APPLICATION_NOT_FOUND",
    )
    assert (
        r.workspace.client.get(
            f"/staff/v1/candidates/{r.candidate['id']}", headers=r.admin.headers()
        ).status_code
        == 200
    )


def test_http_preview_limits(recruitment: Recruitment) -> None:
    r = recruitment
    ten_thousand = [str(uuid4()) for _ in range(10_000)]
    ok = checked(preview_request(r, ten_thousand))
    assert ok["companies"] == [] and ok["leaving"] == []
    assert all(value == 0 for value in ok["totals"].values())

    # Contract has no max_length: 10,001 ids are accepted.
    more = checked(preview_request(r, [*ten_thousand, str(uuid4())]))
    assert more["companies"] == []

    empty = preview_request(r, [])
    assert empty.status_code == 422

    # Body larger than the preview route's dedicated guard returns 413 REQUEST_LIMIT.
    oversized = (
        b'{"company_ids":['
        + b" " * (COMPANY_SELECTION_BODY_IDS * LISTED_ID_BYTES + 100_000)
        + b"]}"
    )
    too_big = r.workspace.client.post(
        PREFIX + "/delete-preview",
        headers={
            "Authorization": "Bearer " + r.admin.token,
            "Content-Type": "application/json",
        },
        content=oversized,
    )
    assert too_big.status_code == 413 and too_big.json()["code"] == "REQUEST_LIMIT"

    # General company routes keep their smaller body limit.
    general = r.workspace.client.post(
        PREFIX,
        headers={**r.admin.headers(), "Content-Type": "application/json"},
        content=b'{"name":"' + b"a" * 40_000 + b'"}',
    )
    assert general.status_code == 413 and general.json()["code"] == "REQUEST_LIMIT"


def test_preview_counts_thousands_of_companies_within_the_time_limit(
    recruitment: Recruitment,
) -> None:
    """The counts are read once for the whole selection, not once per company."""
    r = recruitment
    companies = 5_000
    with r.workspace.connect() as db:
        ids = [
            str(row[0])
            for row in db.execute(
                "INSERT INTO cv.company(tenant_id,id,name,revision) "
                "SELECT %s,gen_random_uuid(),'Công ty ' || n || ' (hư cấu)',1 "
                "FROM generate_series(1,%s) n RETURNING id",
                (r.admin.tenant, companies),
            ).fetchall()
        ]
        db.execute(
            "INSERT INTO cv.position(tenant_id,id,company_id,title,revision) "
            "SELECT %s,gen_random_uuid(),c.id,'Vị trí ' || n || ' (hư cấu)',1 "
            "FROM unnest(%s::uuid[]) c(id) CROSS JOIN generate_series(1,8) n WHERE c.id<>%s",
            (r.admin.tenant, ids, ids[0]),
        )
    preview = checked(preview_request(r, ids))
    counts = {c["id"]: (c["positions"], c["applications"]) for c in preview["companies"]}
    assert counts == {one: (0 if one == ids[0] else 8, 0) for one in ids}
    assert preview["totals"]["positions"] == 8 * (companies - 1)


def test_recruiter_is_denied(recruitment: Recruitment) -> None:
    r = recruitment
    company_a = str(r.position["company_id"])
    rev = company_revision(r, company_a)

    refusal(preview_request(r, [company_a], admin=False), 403, "COMPANY_ACCESS_DENIED")
    refusal(
        delete_request(r, company_a, rev, 1, 0, admin=False),
        403,
        "COMPANY_ACCESS_DENIED",
    )
    with r.workspace.connect() as db:
        assert db.execute(
            "SELECT (SELECT count(*) FROM cv.company WHERE id=%s),"
            "(SELECT count(*) FROM cv.position WHERE company_id=%s)",
            (company_a, company_a),
        ).fetchone() == (1, 1)


def test_reports_after_delete(recruitment: Recruitment) -> None:
    r = recruitment
    company_a = str(r.position["company_id"])
    other = approved_position(r.workspace, r.admin)
    company_b = str(other["company_id"])

    app_a = r.create()
    checked(write(r, app_a, 4), 201)
    app_b = apply(r, "Ứng viên Báo cáo B (hư cấu)", other["position_id"])
    checked(write(r, app_b, 3), 201)

    rev = company_revision(r, company_a)
    checked(delete_request(r, company_a, rev, 1, 1))

    refusal(
        r.workspace.client.get(
            f"{REPORTS}/summary",
            headers=r.recruiter.headers(),
            params={"company_id": company_a},
        ),
        404,
        "REPORT_FILTER_NOT_FOUND",
    )
    refusal(
        r.workspace.client.get(
            f"{REPORTS}/applications",
            headers=r.recruiter.headers(),
            params={"company_id": company_a},
        ),
        404,
        "REPORT_FILTER_NOT_FOUND",
    )
    unfiltered_rows = checked(
        r.workspace.client.get(f"{REPORTS}/applications", headers=r.recruiter.headers())
    )
    assert [item["application_id"] for item in unfiltered_rows["items"]] == [app_id(app_b)]
    assert [item["company_id"] for item in unfiltered_rows["items"]] == [company_b]
    unfiltered_summary = checked(
        r.workspace.client.get(f"{REPORTS}/summary", headers=r.recruiter.headers())
    )
    assert unfiltered_summary["applications"] == 1


def test_preview_marks_legacy_companies_unsupported_and_excludes_from_totals_and_leaving(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    # C1: legacy rubric_version + exclusive candidate U1.
    company_rubric = str(r.position["company_id"])
    pos_rubric = str(r.position["position_id"])
    u1_app = r.create()
    u1 = str(u1_app["application"]["candidate_id"])
    legacy_rubric(r, r.position)

    # C2: legacy publication_snapshot + exclusive candidate U2.
    second = approved_position(r.workspace, r.admin)
    company_pub = str(second["company_id"])
    u2_app = apply(r, "Ứng viên Bản công bố Cũ (hư cấu)", second["position_id"])
    u2 = str(u2_app["application"]["candidate_id"])
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.publication_snapshot("
            "tenant_id,id,position_id,jd_id,version,agency_display,company_display,role_title,"
            "approved_jd,application_instructions,approved_by,approved_at) "
            "VALUES(%s,%s,%s,%s,1,'SYNTHETIC agency','SYNTHETIC co','SYNTHETIC role',"
            "'SYNTHETIC JD','SYNTHETIC apply',%s,clock_timestamp())",
            (r.admin.tenant, uuid4(), second["position_id"], second["jd_id"], r.admin.user),
        )

    # C3: legacy advisory_manifest + exclusive candidate U3.
    third = approved_position(r.workspace, r.admin)
    company_adv = str(third["company_id"])
    u3_app = apply(r, "Ứng viên Manifest Cũ (hư cấu)", third["position_id"])
    u3 = str(u3_app["application"]["candidate_id"])
    profile_id = uuid4()
    digest = "c" * 64
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.profile_revision("
            "tenant_id,scope_id,id,version,previous_id,factual_content,"
            "factual_digest,author_id,reason) "
            "SELECT a.tenant_id,a.scope_id,%s,1,NULL,'{}'::jsonb,%s,%s,'SYNTHETIC' "
            "FROM cv.application a WHERE a.id=%s",
            (profile_id, digest, r.admin.user, app_id(u3_app)),
        )
        db.execute(
            "INSERT INTO cv.advisory_manifest("
            "tenant_id,scope_id,id,application_id,position_id,profile_id,jd_id,"
            "input_digest,model_digest,tokenizer_digest,rule_digest,template_digest,"
            "config_digest,manifest_digest,definition,approved_by,expires_at) "
            "SELECT a.tenant_id,a.scope_id,%s,a.id,a.position_id,%s,%s,"
            "%s,%s,%s,%s,%s,%s,%s,'{}'::jsonb,%s,clock_timestamp()+interval '1 hour' "
            "FROM cv.application a WHERE a.id=%s",
            (
                uuid4(),
                profile_id,
                third["jd_id"],
                digest,
                digest,
                digest,
                digest,
                digest,
                digest,
                digest,
                r.admin.user,
                app_id(u3_app),
            ),
        )

    # C4: deletable company with exclusive U4 and shared U_shared (also in C1).
    fourth = approved_position(r.workspace, r.admin)
    company_ok = str(fourth["company_id"])
    u4_app = apply(r, "Ứng viên Công ty Xóa Được (hư cấu)", fourth["position_id"])
    u4 = str(u4_app["application"]["candidate_id"])
    shared_record = create_candidate(
        r.workspace,
        r.business,
        display_name="Ứng viên Chung Cũ Mới (hư cấu)",
        email=f"shared-legacy-{uuid4().hex[:8]}@example.invalid",
    )
    u_shared = str(shared_record["id"])
    apply_candidate(r, u_shared, pos_rubric)
    apply_candidate(r, u_shared, str(fourth["position_id"]))

    # Previewing only unsupported companies yields empty totals and no leaving people.
    only_legacy = checked(preview_request(r, [company_rubric, company_pub, company_adv]))
    assert {c["id"]: c["unsupported"] for c in only_legacy["companies"]} == {
        company_rubric: True,
        company_pub: True,
        company_adv: True,
    }
    assert all(value == 0 for value in only_legacy["totals"].values())
    assert only_legacy["leaving"] == []

    # Mixed batch marks the 3 legacy companies unsupported, counts only C4, and leaves only U4.
    mixed = checked(preview_request(r, [company_rubric, company_pub, company_adv, company_ok]))
    assert {c["id"]: c["unsupported"] for c in mixed["companies"]} == {
        company_rubric: True,
        company_pub: True,
        company_adv: True,
        company_ok: False,
    }
    assert mixed["totals"]["positions"] == 1
    assert mixed["totals"]["applications"] == 2
    assert mixed["totals"]["people"] == 2
    assert [item["id"] for item in mixed["leaving"]] == [u4]
    assert {u1, u2, u3, u_shared}.isdisjoint({item["id"] for item in mixed["leaving"]})


def test_step_two_erasure_after_company_delete_keeps_candidates_of_kept_company(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    c1 = str(r.position["company_id"])
    pos_1 = str(r.position["position_id"])
    second = approved_position(r.workspace, r.admin)
    c2 = str(second["company_id"])
    pos_2 = str(second["position_id"])

    u_only_c1 = str(r.create()["application"]["candidate_id"])
    u_only_c2 = str(apply(r, "Ứng viên Chỉ C2 (hư cấu)", pos_2)["application"]["candidate_id"])
    shared = create_candidate(
        r.workspace,
        r.business,
        display_name="Ứng viên Cả C1 Và C2 (hư cấu)",
        email=f"both-c1-c2-{uuid4().hex[:8]}@example.invalid",
    )
    u_both = str(shared["id"])
    apply_candidate(r, u_both, pos_1)
    apply_candidate(r, u_both, pos_2)

    preview = checked(preview_request(r, [c1, c2]))
    assert {item["id"] for item in preview["leaving"]} == {u_only_c1, u_only_c2, u_both}

    # Step 1: C1 is kept (409 conflict), while C2 is deleted (200 OK).
    refusal(
        delete_request(r, c1, company_revision(r, c1) + 5, 1, 2),
        409,
        "COMPANY_REVISION_CONFLICT",
    )
    checked(delete_request(r, c2, company_revision(r, c2), 1, 2))

    # Step 2: only_in_companies carries only deleted [c2]. U_only_c2 is erased even though C2 and
    # its applications are already gone; U_only_c1 and U_both are kept with 409.
    checked(erase(r, u_only_c2, expected_revision=1, only_in_companies=[c2]))
    assert set(footprint(r, u_only_c2).values()) == {0}

    refusal(
        erase(r, u_only_c1, expected_revision=1, only_in_companies=[c2]),
        409,
        "CANDIDATE_APPLIED_ELSEWHERE",
    )
    refusal(
        erase(r, u_both, expected_revision=1, only_in_companies=[c2]),
        409,
        "CANDIDATE_APPLIED_ELSEWHERE",
    )
    assert footprint(r, u_only_c1)["applications"] == 1
    assert footprint(r, u_both)["applications"] == 1


def test_unapplied_candidate_is_not_erased_after_unrelated_company_purge(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    empty_company = str(r.position["company_id"])
    unapplied = str(r.candidate["id"])

    checked(delete_request(r, empty_company, company_revision(r, empty_company), 1, 0))
    refusal(
        erase(r, unapplied, expected_revision=1, only_in_companies=[empty_company]),
        409,
        "CANDIDATE_APPLIED_ELSEWHERE",
    )
    assert footprint(r, unapplied)["scopes"] == 1


def test_candidate_of_separately_deleted_company_is_not_erased_by_other_company_batch(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    company_a = str(r.position["company_id"])
    second = approved_position(r.workspace, r.admin)
    company_b = str(second["company_id"])
    pos_b = str(second["position_id"])

    cand_y = str(r.create()["application"]["candidate_id"])
    cand_x = str(apply(r, "Ứng viên Chỉ Công ty B (hư cấu)", pos_b)["application"]["candidate_id"])
    x_scopes = scopes_of(r, cand_x)
    y_scopes = scopes_of(r, cand_y)

    preview = checked(preview_request(r, [company_a, company_b]))
    assert {item["id"] for item in preview["leaving"]} == {cand_y, cand_x}

    # Admin 1 fails on A (revision conflict) and deletes only B -> deletedIds = [company_b].
    refusal(
        delete_request(r, company_a, company_revision(r, company_a) + 3, 1, 1),
        409,
        "COMPANY_REVISION_CONFLICT",
    )
    checked(delete_request(r, company_b, company_revision(r, company_b), 1, 1))

    # Admin 2 deletes A separately while keeping candidates -> cand_y now has 0 applications.
    checked(delete_request(r, company_a, company_revision(r, company_a), 1, 1))

    # Admin 1's step 2 passes only_in_companies=[company_b]: cand_y never applied to B and stays.
    refusal(
        erase(r, cand_y, expected_revision=1, only_in_companies=[company_b]),
        409,
        "CANDIDATE_APPLIED_ELSEWHERE",
    )
    assert footprint(r, cand_y)["scopes"] == 1

    # cand_x did belong to company_b, so step 2 erases cand_x and cascades purge tracking rows.
    checked(erase(r, cand_x, expected_revision=1, only_in_companies=[company_b]))
    assert set(footprint(r, cand_x).values()) == {0}
    assert rows_left(r, x_scopes) == {}

    # Erasing cand_y against company_a (where cand_y actually applied) succeeds and cleans up too.
    checked(erase(r, cand_y, expected_revision=1, only_in_companies=[company_a]))
    assert set(footprint(r, cand_y).values()) == {0}
    assert rows_left(r, y_scopes) == {}


def test_candidate_across_two_companies_leaves_only_with_final_company_and_tracking_is_locked(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    company_a = str(r.position["company_id"])
    second = approved_position(r.workspace, r.admin)
    company_b = str(second["company_id"])
    pos_b = str(second["position_id"])

    cand_z = str(r.create()["application"]["candidate_id"])
    apply_candidate(r, cand_z, pos_b)
    z_scopes = scopes_of(r, cand_z)

    # First delete A while Z still has an application in B: Z must stay.
    checked(delete_request(r, company_a, company_revision(r, company_a), 1, 1))
    refusal(
        erase(r, cand_z, expected_revision=1, only_in_companies=[company_a]),
        409,
        "CANDIDATE_APPLIED_ELSEWHERE",
    )
    assert footprint(r, cand_z)["applications"] == 1

    # Later delete B: preview shows Z leaving, step 2 erases Z and removes all tracking rows.
    preview_b = checked(preview_request(r, [company_b]))
    assert preview_b["leaving"] == [{"id": cand_z, "revision": 1}]
    checked(delete_request(r, company_b, company_revision(r, company_b), 1, 1))
    checked(erase(r, cand_z, expected_revision=1, only_in_companies=[company_b]))
    assert set(footprint(r, cand_z).values()) == {0}
    assert rows_left(r, z_scopes) == {}

    with r.workspace.connect() as db:
        db.execute("SET LOCAL ROLE cv_guard")
        assert db.execute(
            "SELECT count(*) FROM cv.company_purge_candidate WHERE candidate_id=%s",
            (cand_z,),
        ).fetchone() == (0,)
        assert db.execute(
            "SELECT has_table_privilege('cv_runtime','cv.company_purge_candidate','SELECT'),"
            "has_table_privilege('cv_runtime','cv.company_purge_candidate','INSERT'),"
            "has_table_privilege('cv_public','cv.company_purge_candidate','SELECT'),"
            "has_table_privilege('cv_probe','cv.company_purge_candidate','SELECT')"
        ).fetchone() == (False, False, False, False)


def _strip_parens(expr: str) -> str:
    expr = expr.strip()
    while expr.startswith("(") and expr.endswith(")"):
        depth = 0
        enclosed = True
        for index, ch in enumerate(expr):
            if ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
                if depth == 0 and index < len(expr) - 1:
                    enclosed = False
                    break
        if not enclosed:
            break
        expr = expr[1:-1].strip()
    return expr


def _split_top_and(expr: str) -> list[str]:
    expr = _strip_parens(expr)
    depth = 0
    parts: list[str] = []
    start = 0
    i = 0
    while i < len(expr):
        ch = expr[i]
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        elif depth == 0 and expr[i : i + 5] == " AND ":
            parts.append(expr[start:i])
            i += 5
            start = i
            continue
        i += 1
    parts.append(expr[start:])
    return parts


def _predicate_only_fk_not_null(predicate: str | None, fk_columns: set[str]) -> bool:
    if predicate is None:
        return True
    parts = _split_top_and(predicate)
    if len(parts) > 1:
        return all(_predicate_only_fk_not_null(part, fk_columns) for part in parts)
    atom = _strip_parens(parts[0])
    suffix = " IS NOT NULL"
    return atom.endswith(suffix) and atom[: -len(suffix)].strip() in fk_columns


def test_every_reference_the_purge_checks_has_an_index(recruitment: Recruitment) -> None:
    targets = [
        "company",
        "position",
        "jd_version",
        "job_source_version",
        "recommendation_policy_version",
        "rubric_definition",
        "screening_run",
        "application",
    ]
    with recruitment.workspace.connect() as db:
        fks = db.execute(
            "SELECT c.conrelid,rel.relname,"
            "ARRAY(SELECT a.attname FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum,ord) "
            " JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.attnum "
            " ORDER BY k.ord),"
            "ARRAY(SELECT k.attnum FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum,ord) "
            " ORDER BY k.ord) "
            "FROM pg_constraint c "
            "JOIN pg_class rel ON rel.oid=c.conrelid "
            "JOIN pg_class ref ON ref.oid=c.confrelid "
            "WHERE c.contype='f' AND c.connamespace='cv'::regnamespace "
            "AND ref.relnamespace='cv'::regnamespace AND ref.relname=ANY(%s) "
            "ORDER BY rel.relname,c.conname",
            (targets,),
        ).fetchall()
        index_rows = db.execute(
            "SELECT i.indrelid,"
            "ARRAY(SELECT k.attnum "
            " FROM unnest(i.indkey::smallint[]) WITH ORDINALITY AS k(attnum,ord) "
            " WHERE k.ord<=i.indnkeyatts ORDER BY k.ord),"
            "pg_get_expr(i.indpred,i.indrelid) "
            "FROM pg_index i "
            "JOIN pg_class rel ON rel.oid=i.indrelid "
            "WHERE rel.relnamespace='cv'::regnamespace AND i.indisvalid"
        ).fetchall()
    assert fks
    by_table: dict[int, list[tuple[list[int], str | None]]] = {}
    for relid, key_attnums, predicate in index_rows:
        pred = None if predicate is None else str(predicate)
        by_table.setdefault(int(relid), []).append(([int(k) for k in key_attnums], pred))
    uncovered: set[str] = set()
    for relid, table_name, fk_col_names, fk_attnums in fks:
        fk_col_set = {str(name) for name in fk_col_names}
        fk_attnum_set = {int(attnum) for attnum in fk_attnums}
        covered = any(
            _predicate_only_fk_not_null(predicate, fk_col_set)
            and len(key_attnums) >= 2
            and len(set(key_attnums[:2])) == 2
            and set(key_attnums[:2]) <= fk_attnum_set
            for key_attnums, predicate in by_table.get(int(relid), [])
        )
        if not covered:
            uncovered.add(str(table_name))
    assert uncovered == {"rubric_engine_activation", "company_change"}
