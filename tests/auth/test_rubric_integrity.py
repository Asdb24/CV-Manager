"""Real authoring transport, configuration, authority and atomicity boundaries."""

from __future__ import annotations

import secrets
from copy import deepcopy
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from conftest import AuthWorkspace
from cv_api.app import create_app
from cv_api.authentication import Authentication
from cv_api.positions import PositionError, Positions
from cv_foundation.database import configured_database
from cv_foundation.rubric_contracts import RubricErrorRecord, RubricResult
from cv_foundation.settings import Settings
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb
from test_companies import Authority, grant
from test_positions import jd_body, prefix
from test_rubrics import body, counts, setup_job

pytest_plugins = ["test_companies"]


def endpoint(company: str, position: dict[str, Any]) -> str:
    return prefix(company) + "/" + str(position["id"]) + "/rubric-definitions"


@pytest.mark.parametrize("cap", [16, 64])
def test_selected_decimal_caps_roundtrip_exactly_on_real_database(
    workspace: AuthWorkspace, authority: Authority, cap: int
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    data = body(a, p, j, s)
    first = data["definition"]["criteria"][0]
    first["weight"] = "33." + "3" * (cap - 3)
    second = deepcopy(first)
    second.update(key="second", weight="66." + "6" * (cap - 4) + "7")
    data["definition"]["criteria"].append(second)
    data.update(
        status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice", "SEMANTIC_REVIEW:second"]
    )
    raw = w.settings.model_dump(mode="json")
    raw["resources"].update(
        rubric_decimal_characters=cap, position_page_size=1, position_max_page_size=2
    )
    with TestClient(create_app(Settings.model_validate(raw))) as client:
        response = client.post(endpoint(c, p), headers=a.headers(), json=data)
        assert response.status_code == 201, response.json().get("code")
        saved = RubricResult.model_validate(response.json())
        assert saved.rubric is not None and saved.rubric.quality.approval_ready
        assert saved.rubric.quality.weight_total == "100"
        assert saved.rubric.definition.criteria[0].weight == first["weight"]
        assert saved.rubric.definition.criteria[1].weight == second["weight"]
        before = counts(w)
        over = deepcopy(data)
        over.update(
            previous_id=str(saved.rubric.id),
            expected_revision=saved.position_revision,
            status="draft",
        )
        over["definition"]["criteria"][0]["weight"] += "1"
        denied = client.post(endpoint(c, p), headers=a.headers(), json=over)
        assert denied.status_code == 422 and counts(w) == before
        assert RubricErrorRecord.model_validate(denied.json()).code == "RUBRIC_LIMIT_EXCEEDED"
        page = client.get(endpoint(c, p), headers=a.headers(), params={"purpose_id": a.purpose})
        assert page.json()["bounds"]["decimal_characters"] == cap
        assert page.json()["items"][0] == response.json()["rubric"]


@pytest.mark.parametrize(
    "failure",
    [
        "missing",
        "null",
        "float",
        "bool",
        "extra",
        "precedence",
        "unapproved_source",
        "mandatory",
        "query",
    ],
)
def test_safe_transport_errors_deny_all_related_side_effects(
    workspace: AuthWorkspace, authority: Authority, failure: str, caplog: pytest.LogCaptureFixture
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    data = body(a, p, j, s)
    data.update(status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"])
    sentinel = "SYNTHETIC_PRIVATE_INPUT_" + uuid4().hex
    data["definition"]["title"] = sentinel
    if failure == "missing":
        data.pop("previous_id")
    elif failure == "null":
        data["definition"] = None
    elif failure == "float":
        data["definition"]["criteria"][0]["weight"] = 100.0
    elif failure == "bool":
        data["definition"]["policy"]["intervals"][0]["lower_closed"] = 1
    elif failure == "extra":
        data[sentinel] = sentinel
    elif failure == "precedence":
        data["definition"]["policy"].pop("precedence")
    elif failure == "mandatory":
        data["definition"]["criteria"][0]["mandatory"] = {"kind": sentinel, "level": 0}
    elif failure == "unapproved_source":
        draft = w.client.post(
            prefix(c) + "/" + p["id"] + "/job-source-versions",
            headers=a.headers(),
            json={
                "purpose_id": a.purpose,
                "expected_revision": p["revision"],
                "previous_id": s["id"],
                "title": "SYNTHETIC draft",
                "content": sentinel,
                "provenance": "staff",
                "license": "synthetic",
                "status": "draft",
            },
        )
        assert draft.status_code == 201
        data["expected_revision"] = draft.json()["position_revision"]
        data["definition"]["criteria"][0]["source_ids"] = [draft.json()["source"]["id"]]
    before = counts(w)
    response = (
        w.client.get(
            endpoint(c, p), headers=a.headers(), params={"purpose_id": a.purpose, "limit": "1.5"}
        )
        if failure == "query"
        else w.client.post(endpoint(c, p), headers=a.headers(), json=data)
    )
    assert response.status_code == 422 and counts(w) == before
    error = RubricErrorRecord.model_validate(response.json())
    assert error.code and sentinel not in response.text and sentinel not in caplog.text
    assert {item.strip() for item in response.headers["cache-control"].split(",")} == {"no-store"}


@pytest.mark.parametrize("cause", ["revoked_purpose", "revoked_membership", "expired_session"])
def test_recruiter_replay_rechecks_current_authority(
    workspace: AuthWorkspace, authority: Authority, cause: str
) -> None:
    w, admin = workspace, authority
    c, p, j, s = setup_job(w, admin)
    password = secrets.token_urlsafe(32)
    user = w.client.post(
        "/staff/v1/users",
        headers=admin.headers(),
        json={
            "login_name": "synthetic-rubric-recruiter",
            "password": password,
            "role": "recruiter",
        },
    ).json()["user_id"]
    grant(w, admin.token, user, admin.purpose)
    login = w.login("synthetic-rubric-recruiter", password)
    a = Authority(login["token"], admin.purpose, admin.tenant, user)
    data = body(a, p, j, s)
    key = str(uuid4())
    committed = w.client.post(endpoint(c, p), headers=a.headers(key), json=data)
    assert committed.status_code == 201
    before = counts(w)
    with w.connect() as db:
        if cause == "revoked_purpose":
            db.execute(
                "UPDATE cv.purpose_grant SET active=false "
                "WHERE (tenant_id,user_id,purpose_id)=(%s,%s,%s)",
                (a.tenant, a.user, a.purpose),
            )
        elif cause == "revoked_membership":
            db.execute(
                "UPDATE cv.membership SET active=false WHERE (tenant_id,user_id)=(%s,%s)",
                (a.tenant, a.user),
            )
        else:
            db.execute(
                "UPDATE cv.staff_session SET expires_at=clock_timestamp() "
                "WHERE (tenant_id,user_id)=(%s,%s)",
                (a.tenant, a.user),
            )
    replay = w.client.post(endpoint(c, p), headers=a.headers(key), json=data)
    read = w.client.get(endpoint(c, p), headers=a.headers(), params={"purpose_id": a.purpose})
    assert replay.status_code in {401, 403} and read.status_code in {401, 403}
    assert counts(w) == before
    assert w.client.get(
        endpoint(c, p), headers=admin.headers(), params={"purpose_id": admin.purpose}
    ).json()["items"] == [committed.json()["rubric"]]


@pytest.mark.parametrize("interrupt", ["caller", "final_revocation"])
def test_uncommitted_rubric_policy_receipt_and_audit_roll_back_together(
    workspace: AuthWorkspace, authority: Authority, interrupt: str
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    data = body(a, p, j, s)
    payload = {k: v for k, v in data.items() if k not in {"purpose_id", "expected_revision"}}
    service = Positions(
        Authentication(configured_database(w.settings), w.settings), w.settings.resources
    )
    before = counts(w)
    key = uuid4()
    with pytest.raises(RuntimeError, match="SYNTHETIC_INTERRUPT|POSITION_ACCESS_DENIED"):
        with service.transaction(a.token, UUID(a.purpose)) as (tx, _):
            tx.execute(
                "SELECT cv.rubric_write_v1(%s,%s,%s,%s,%s,%s,%s)",
                ("definition", c, p["id"], p["revision"], a.purpose, key, Jsonb(payload)),
            )
            tx.validate_constraints()
            if interrupt == "caller":
                raise RuntimeError("SYNTHETIC_INTERRUPT")
            with w.connect() as db:
                db.execute(
                    "UPDATE cv.purpose_grant SET active=false "
                    "WHERE (tenant_id,user_id,purpose_id)=(%s,%s,%s)",
                    (a.tenant, a.user, a.purpose),
                )
    assert counts(w) == before
    with w.connect() as db:
        assert db.execute(
            "SELECT count(*) FROM cv.command_result WHERE operation_key=%s", (key,)
        ).fetchone() == (0,)
        assert db.execute(
            "SELECT revision,current_rubric_definition_id FROM cv.position WHERE id=%s", (p["id"],)
        ).fetchone() == (p["revision"], None)


def test_actual_foreign_tenant_record_is_invisible_to_staff(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    tenant, company, position = uuid4(), uuid4(), uuid4()
    with w.connect() as db:
        db.execute(
            "INSERT INTO cv.agency(id,realm_key,name) VALUES(%s,%s,'SYNTHETIC foreign')",
            (tenant, str(tenant)),
        )
        db.execute(
            "INSERT INTO cv.company(tenant_id,id,name,revision) "
            "VALUES(%s,%s,'SYNTHETIC foreign',1)",
            (tenant, company),
        )
        db.execute(
            "INSERT INTO cv.position(tenant_id,id,company_id,title,revision) "
            "VALUES(%s,%s,%s,'SYNTHETIC foreign',1)",
            (tenant, position, company),
        )
    path = endpoint(str(company), {"id": str(position)})
    before = counts(w)
    assert (
        w.client.get(path, headers=a.headers(), params={"purpose_id": a.purpose}).status_code == 404
    )
    assert w.client.post(path, headers=a.headers(), json=body(a, p, j, s)).status_code == 404
    assert counts(w) == before


def test_runtime_cannot_admit_qualification_or_bypass_activation(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    # Qualification is not a staff-authored success flag. No synthetic accepted
    # engine is inserted, and no model inference/positive qualification is claimed.
    for role in ["cv_runtime", "cv_public"]:
        with w.connect(role) as db:
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                db.execute(
                    "INSERT INTO cv.qualified_rubric_engine(tenant_id,id) VALUES(%s,%s)",
                    (a.tenant, uuid4()),
                )
        with w.connect(role) as db:
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                db.execute(
                    "INSERT INTO cv.rubric_engine_activation(tenant_id,id) VALUES(%s,%s)",
                    (a.tenant, uuid4()),
                )
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.qualified_rubric_engine").fetchone() == (0,)
        assert db.execute("SELECT count(*) FROM cv.rubric_engine_activation").fetchone() == (0,)


def test_direct_guarded_sql_also_denies_explicit_protected_declarations(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    data = body(a, p, j, s)
    data.update(status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"])
    data["definition"]["criteria"][0]["description"] = "Select by gender"
    payload = {k: v for k, v in data.items() if k not in {"purpose_id", "expected_revision"}}
    service = Positions(
        Authentication(configured_database(w.settings), w.settings), w.settings.resources
    )
    before = counts(w)
    with pytest.raises(PositionError, match="RUBRIC_APPROVAL_INCOMPLETE"):
        with service.transaction(a.token, UUID(a.purpose)) as (tx, _):
            tx.execute(
                "SELECT cv.rubric_write_v1(%s,%s,%s,%s,%s,%s,%s)",
                ("definition", c, p["id"], p["revision"], a.purpose, uuid4(), Jsonb(payload)),
            )
    assert counts(w) == before


def test_new_jd_never_silently_rebinds_an_approved_rubric_history(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    data = body(a, p, j, s)
    data.update(status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"])
    approved = w.client.post(endpoint(c, p), headers=a.headers(), json=data)
    assert approved.status_code == 201
    old = approved.json()["rubric"]
    path = prefix(c) + "/" + p["id"]
    current = w.client.get(path, headers=a.headers(), params={"purpose_id": a.purpose}).json()
    assert current["readiness"]["rubric_id"] == old["id"]
    changed = jd_body(a, current, status="approved")
    changed["content"] = "SYNTHETIC separately approved requirements; no silent rubric move."
    changed["previous_jd_id"] = j["id"]
    new_jd = w.client.post(path + "/jd-versions", headers=a.headers(), json=changed)
    assert new_jd.status_code == 201
    readiness = new_jd.json()["position"]["readiness"]
    assert readiness["rubric_id"] is None and readiness["total_out_of_5"] is None
    assert readiness["rubric_binding"] == "unbound"
    retained = w.client.get(
        endpoint(c, p) + "/" + old["id"], headers=a.headers(), params={"purpose_id": a.purpose}
    )
    assert retained.status_code == 200 and retained.json() == old
    assert retained.json()["definition"]["jd_id"] == j["id"]
