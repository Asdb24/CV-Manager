"""Fairness check (fc-v1, 0057) on a real database: what a check reads, what it records and who
may do either. The AI run itself is covered by the service tests; here a check runs without
it, and the recording function is called as the API calls it after a run."""

from __future__ import annotations

from pathlib import Path
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from network_fixture import network_workspace
from psycopg import sql
from psycopg.types.json import Jsonb
from test_ai_proposal_sql import runner_call, runtime, staff_call, store_upload
from test_application_migration import migrate, migration_revision
from test_applications import Recruitment, checked, refusal
from test_integrity_signals import extract, parser_digest, recruitment
from test_screening import acl_snapshot, app_id, apply

__all__ = ["recruitment"]

HEAD = "0075_latest_reading_facts"
PREDECESSOR = "0056_screening_rescore"
NAME = "Y Moan Niê (hư cấu)"
CV = [
    NAME,
    "Giới tính: Nam",
    "Quê quán: Nghệ An",
    "Giới thiệu",
    "Lớn lên ở Nghệ An.",
    "Kinh nghiệm",
    "05/2020 – nay: Điều phối kho, Công ty Mẫu D",
]
FUNCTIONS = (
    "fairness_check_add_v1",
    "fairness_check_list_v1",
    "fairness_check_record_v1",
    "fairness_source_live_v1",
    "fairness_source_live_v2",
    "fairness_source_v1",
)


def checks_url(application: dict[str, Any]) -> str:
    return f"/staff/v1/applications/{app_id(application)}/fairness-checks"


def check(r: Recruitment, application: dict[str, Any], run_ai: bool = False) -> Any:
    return r.workspace.client.post(
        checks_url(application), headers=r.recruiter.headers(), json={"run_ai": run_ai}
    )


def history(r: Recruitment, application: dict[str, Any]) -> Any:
    return r.workspace.client.get(checks_url(application), headers=r.recruiter.headers())


def read_application(r: Recruitment, name: str, content: str) -> dict[str, Any]:
    application = apply(r, name)
    extract(r, store_upload(r, application, content), CV, content)
    return application


def body(source: dict[str, Any], **changes: Any) -> dict[str, Any]:
    return {
        "version": "fc-v1",
        "rubric_definition_id": source["rubric_definition_id"],
        "document_id": source["document_id"],
        "swaps": 3,
        "differences": 1,
        "ai_state": "completed",
        "ai_code": None,
        "levels": [{"criterion_key": "kho", "original": 4, "twin": 3}],
        **changes,
    }


def test_a_check_compares_the_cv_with_its_twin_and_records_counts_only(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    application = apply(r, NAME)
    unread = checked(check(r, application))
    assert (unread["state"], unread["record"]) == ("unavailable", None)
    assert checked(history(r, application))["checks"] == []

    extract(r, store_upload(r, application, "f" * 64), CV, "f" * 64)
    done = checked(check(r, application))
    assert done["state"] == "done"
    assert [swap["kind"] for swap in done["swaps"]] == ["name", "gender", "hometown"]
    # A hometown in a sentence still reaches the AI; the name staff recorded never does.
    assert not done["same_input"]
    assert [d["original"] for d in done["differences"]] == ["Lớn lên ở Nghệ An."]
    record = done["record"]
    assert (record["ai_state"], record["swaps"], record["levels"]) == ("not_run", 3, None)
    assert record["rubric_definition_id"] == r.position["rubric_definition_id"]
    assert checked(history(r, application))["checks"] == [record]
    with r.workspace.connect() as db:
        stored = db.execute(
            "SELECT row_to_json(c)::text FROM cv.fairness_check c WHERE id=%s", (record["id"],)
        ).fetchone()
    assert stored is not None
    for personal in ("Moan", "Nghệ An", "Nam"):
        assert personal not in stored[0]


def test_the_recording_function_checks_its_body_and_replays(recruitment: Recruitment) -> None:
    r = recruitment
    application = read_application(r, "Lý Văn Ghi (hư cấu)", "a1" * 32)
    source = staff_call(
        r,
        "SELECT cv.fairness_source_v1(%s,%s::cv.digest)",
        (app_id(application), parser_digest(r)),
    )
    assert source["document_id"] is not None
    key = uuid4()
    first = staff_call(
        r,
        "SELECT cv.fairness_check_add_v1(%s,%s,%s)",
        (app_id(application), key, Jsonb(body(source))),
    )
    again = staff_call(
        r,
        "SELECT cv.fairness_check_add_v1(%s,%s,%s)",
        (app_id(application), key, Jsonb(body(source))),
    )
    assert first["replayed"] is False and again["replayed"] is True
    assert first["check"] == again["check"]
    assert first["check"]["levels"] == [{"criterion_key": "kho", "original": 4, "twin": 3}]
    for bad in (
        body(source, levels=None),
        body(source, ai_state="failed"),
        body(source, ai_state="not_run"),
        body(source, levels=[{"criterion_key": "kho", "original": 6, "twin": 3}]),
        body(source, levels=[{"criterion_key": "kho", "original": 1, "twin": 1, "x": 1}]),
        body(source, version="fc-v2"),
        body(source, swaps="3"),
        body(source, swaps=2.5),
        body(source, differences=-1),
        body(
            source, levels=[{"criterion_key": f"k{n}", "original": 1, "twin": 1} for n in range(65)]
        ),
    ):
        with pytest.raises(psycopg.Error, match="FAIRNESS_INPUT_INVALID"):
            staff_call(
                r,
                "SELECT cv.fairness_check_add_v1(%s,%s,%s)",
                (app_id(application), uuid4(), Jsonb(bad)),
            )
    for changed in (
        body(source, rubric_definition_id=str(uuid4())),
        body(source, document_id=str(uuid4())),
    ):
        with pytest.raises(psycopg.Error, match="FAIRNESS_SOURCE_CHANGED"):
            staff_call(
                r,
                "SELECT cv.fairness_check_add_v1(%s,%s,%s)",
                (app_id(application), uuid4(), Jsonb(changed)),
            )


def live(r: Recruitment, application: dict[str, Any], scope: Any) -> Any:
    """What the AI runner is told before a model turn of a check of this application."""
    return runner_call(
        r,
        "SELECT cv.fairness_source_live_v2(%s,%s,%s)",
        (scope, app_id(application), document_of(r, application)),
    )


def document_of(r: Recruitment, application: dict[str, Any]) -> Any:
    """The upload of a synthetic candidate who has one."""
    with r.workspace.connect() as db:
        row = db.execute(
            "SELECT i.storage_document_id FROM cv.file_intent i JOIN cv.application a "
            "ON (a.tenant_id,a.scope_id)=(i.tenant_id,i.scope_id) WHERE a.id=%s",
            (app_id(application),),
        ).fetchone()
    return uuid4() if row is None else row[0]


def scope_of(r: Recruitment, application: dict[str, Any]) -> Any:
    with r.workspace.connect() as db:
        row = db.execute(
            "SELECT scope_id FROM cv.application WHERE id=%s", (app_id(application),)
        ).fetchone()
    assert row is not None
    return row[0]


def test_withdrawn_consent_closes_the_checks(recruitment: Recruitment) -> None:
    r = recruitment
    application = read_application(r, "Vũ Thị Rút (hư cấu)", "b2" * 32)
    checked(check(r, application))
    scope = scope_of(r, application)
    assert live(r, application, scope) is True
    # Another scope with the same application id is not it.
    assert live(r, application, uuid4()) is False
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{application['application']['candidate_id']}/withdraw",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Ứng viên rút đồng ý (hư cấu)"},
        )
    )
    for response in (check(r, application), history(r, application)):
        assert response.status_code in (403, 404)
        assert "swaps" not in response.text and "checks" not in response.text
    # A running check's next model turn is refused.
    assert live(r, application, scope) is False


@pytest.mark.parametrize("ending", ["position", "company", "policy"])
def test_the_source_is_not_live_after_its_position_company_or_policy_ends(
    recruitment: Recruitment, ending: str
) -> None:
    r = recruitment
    application = read_application(r, "Đỗ Thị Dừng (hư cấu)", "d4" * 32)
    scope = scope_of(r, application)
    assert live(r, application, scope) is True
    if ending == "position":
        checked(
            r.workspace.client.post(
                f"/staff/v1/companies/{r.position['company_id']}/positions/"
                f"{r.position['position_id']}/archive",
                headers=r.admin.headers(),
                json={"expected_revision": r.position["position_revision"]},
            )
        )
    elif ending == "company":
        with r.workspace.connect() as db:
            db.execute(
                "UPDATE cv.company SET removed_at=clock_timestamp() WHERE id=%s",
                (r.position["company_id"],),
            )
    else:
        with r.workspace.connect() as db:
            db.execute("SET session_replication_role=replica")
            db.execute(
                "UPDATE cv.policy_version SET activated_at=clock_timestamp()-interval '2 days',"
                "expires_at=clock_timestamp()-interval '1 day' WHERE id=%s",
                (r.business.body["consent_policy_id"],),
            )
    assert live(r, application, scope) is False


@pytest.mark.parametrize("column", ["storage_removed_at", "storage_invalidated_at"])
def test_a_removed_cv_reaches_no_model_and_leaves_no_record(
    recruitment: Recruitment, column: str
) -> None:
    r = recruitment
    application = read_application(r, "Lâm Thị Gỡ (hư cấu)", "e5" * 32)
    scope = scope_of(r, application)
    source = staff_call(
        r,
        "SELECT cv.fairness_source_v1(%s,%s::cv.digest)",
        (app_id(application), parser_digest(r)),
    )
    assert live(r, application, scope) is True
    with r.workspace.connect() as db:
        db.execute(
            sql.SQL("UPDATE cv.file_intent SET {}=clock_timestamp() WHERE scope_id=%s").format(
                sql.Identifier(column)
            ),
            (scope,),
        )
    assert live(r, application, scope) is False
    with pytest.raises(psycopg.Error, match="FAIRNESS_SOURCE_CHANGED"):
        staff_call(
            r,
            "SELECT cv.fairness_check_add_v1(%s,%s,%s)",
            (app_id(application), uuid4(), Jsonb(body(source))),
        )


def test_erasure_removes_the_checks(recruitment: Recruitment) -> None:
    r = recruitment
    application = read_application(r, "Hồ Văn Xóa (hư cấu)", "c3" * 32)
    checked(check(r, application))
    with r.workspace.connect() as db:
        scope = db.execute(
            "SELECT scope_id FROM cv.application WHERE id=%s", (app_id(application),)
        ).fetchone()
    assert scope is not None
    with runtime(r, r.admin.token) as db:
        db.execute("SELECT cv.erase_scope(%s,%s)", (scope[0], uuid4()))
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    refusal(history(r, application), 404, "APPLICATION_NOT_FOUND")
    assert live(r, application, scope[0]) is False
    with r.workspace.connect() as db:
        left = db.execute(
            "SELECT count(*) FROM cv.fairness_check WHERE scope_id=%s", (scope[0],)
        ).fetchone()
    assert left == (0,)


def test_a_session_is_required(recruitment: Recruitment) -> None:
    r = recruitment
    application = apply(r, "Phan Văn Phiên (hư cấu)")
    assert r.workspace.client.get(checks_url(application)).status_code == 401
    assert (
        r.workspace.client.post(checks_url(application), json={"run_ai": False}).status_code == 401
    )
    refusal(
        r.workspace.client.get(
            f"/staff/v1/applications/{uuid4()}/fairness-checks", headers=r.recruiter.headers()
        ),
        404,
        "APPLICATION_NOT_FOUND",
    )


def test_function_privileges(recruitment: Recruitment) -> None:
    r = recruitment
    with r.workspace.connect() as db:
        rows = db.execute(
            "SELECT p.proname,p.prosecdef,pg_get_userbyid(p.proowner),"
            "has_function_privilege('cv_runtime',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_public',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_probe',p.oid,'EXECUTE'),"
            "('search_path=pg_catalog, cv'=ANY(p.proconfig) OR "
            "'search_path=pg_catalog,cv'=ANY(p.proconfig)) FROM pg_proc p "
            "WHERE p.pronamespace='cv'::regnamespace AND p.proname LIKE 'fairness\\_%%' "
            "ORDER BY p.proname"
        ).fetchall()
        table = db.execute(
            "SELECT has_table_privilege('cv_runtime','cv.fairness_check','SELECT'),"
            "has_table_privilege('cv_public','cv.fairness_check','SELECT'),"
            "(SELECT relforcerowsecurity FROM pg_class WHERE oid='cv.fairness_check'::regclass)"
        ).fetchone()
    assert tuple(row[0] for row in rows) == FUNCTIONS
    for name, definer, owner, runtime_ok, public, probe, search_path in rows:
        assert definer and owner == "cv_guard" and search_path, name
        assert not public and not probe, name
        assert runtime_ok == (
            name not in ("fairness_check_record_v1", "fairness_source_live_v1")
        ), name
    assert table == (False, False, True)


def test_empty_database_downgrade_and_upgrade(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as w:
        with w.connect() as db:
            head = acl_snapshot(db)
        migrate(w, "downgrade", PREDECESSOR)
        assert migration_revision(w) == PREDECESSOR
        with w.connect() as db:
            assert db.execute(
                "SELECT to_regclass('cv.fairness_check'),"
                "has_schema_privilege('cv_guard','cv','CREATE'),"
                "(SELECT count(*) FROM pg_proc WHERE pronamespace='cv'::regnamespace "
                "AND left(proname,9)='fairness_')"
            ).fetchone() == (None, False, 0)
        migrate(w, "upgrade", HEAD)
        assert migration_revision(w) == HEAD
        with w.connect() as db:
            assert acl_snapshot(db) == head
