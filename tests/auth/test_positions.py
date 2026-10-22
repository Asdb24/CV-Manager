"""Phase09 real PostgreSQL, authenticated HTTP and immutable version acceptance."""

from __future__ import annotations

import secrets
import socket
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import httpx
import psycopg
import pytest
import uvicorn
from conftest import AuthWorkspace
from cv_api.app import create_app
from cv_api.authentication import Authentication
from cv_api.positions import ACTIVE_PAGE_SQL, ACTIVE_SEARCH_SQL, PositionError, Positions
from cv_foundation.database import Database, configured_database
from cv_foundation.position_contracts import PositionCreate, PositionEdit
from fastapi.testclient import TestClient
from position_history_fixture import add_legacy_history, snapshot
from psycopg.types.json import Jsonb
from test_companies import Authority, grant
from test_companies import create as company_create

from scripts.verification.storage import Child

pytest_plugins = ["test_companies"]


def prefix(company: str) -> str:
    return "/staff/v1/companies/" + company + "/positions"


def create(
    w: AuthWorkspace, a: Authority, c: str, title: str = "SYNTHETIC position"
) -> dict[str, Any]:
    response = w.client.post(
        prefix(c), headers=a.headers(), json={"purpose_id": a.purpose, "title": title}
    )
    assert response.status_code == 201, response.json().get("code")
    return dict(response.json()["position"])


def jd_body(a: Authority, p: dict[str, Any], **changes: Any) -> dict[str, Any]:
    return {
        "purpose_id": a.purpose,
        "expected_revision": p["revision"],
        "content": "SYNTHETIC authored requirements\nEvidence remains a source assertion.",
        "source": "SYNTHETIC staff-authored JD",
        "status": "draft",
        "reference_date": None,
        "previous_jd_id": p["current_jd_id"],
        **changes,
    }


def service(w: AuthWorkspace) -> Positions:
    return Positions(
        Authentication(configured_database(w.settings), w.settings), w.settings.resources
    )


@pytest.mark.parametrize("workspace", ["local", "server"], indirect=True)
def test_position_jd_history_and_idempotency(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    w, a = workspace, authority
    c = company_create(w, a, "SYNTHETIC position company")["id"]
    key = str(uuid4())
    body = {"purpose_id": a.purpose, "title": "  Chuyên viên mẫu  "}
    first = w.client.post(prefix(c), headers=a.headers(key), json=body)
    assert first.status_code == 201
    p = first.json()["position"]
    path = prefix(c) + "/" + p["id"]
    assert p["title"] == "Chuyên viên mẫu" and p["revision"] == 1
    assert p["readiness"] == {
        "authored_requirements": "absent",
        "rubric_id": None,
        "recommendation_policy_id": None,
        "rating_contract": "ordinal-1-5-unknown-v1",
        "rubric_binding": "unbound",
        "ai_execution": "unavailable",
        "total_out_of_5": None,
    }
    retry = w.client.post(prefix(c), headers=a.headers(key), json=body)
    assert retry.status_code == 201 and retry.json()["replayed"] is True
    assert (
        w.client.post(prefix(c), headers=a.headers(key), json={**body, "title": "Changed"}).json()[
            "code"
        ]
        == "IDEMPOTENCY_CONFLICT"
    )
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.position_change").fetchone() == (1,)
        assert db.execute(
            "SELECT count(*) FROM cv.audit_event WHERE action='position.create'"
        ).fetchone() == (1,)
    draft = w.client.post(path + "/jd-versions", headers=a.headers(), json=jd_body(a, p))
    assert draft.status_code == 201, draft.json().get("code")
    d = draft.json()["jd"]
    p = draft.json()["position"]
    assert d["author_id"] == a.user and d["approved_by"] is None and d["version"] == 1
    assert p["readiness"]["authored_requirements"] == "draft"
    key = str(uuid4())
    approved_body = jd_body(a, p, status="approved", reference_date="2026-10-18")
    approved = w.client.post(path + "/jd-versions", headers=a.headers(key), json=approved_body)
    assert approved.status_code == 201, approved.json().get("code")
    j = approved.json()["jd"]
    p = approved.json()["position"]
    assert j["version"] == 2 and j["approved_by"] == a.user and j["previous_jd_id"] == d["id"]
    assert (
        j["content_digest"] == d["content_digest"]
        and j["definition_digest"] != d["definition_digest"]
    )
    assert (
        j["reference_date"] == "2026-10-18"
        and p["readiness"]["authored_requirements"] == "approved"
    )
    replay = w.client.post(path + "/jd-versions", headers=a.headers(key), json=approved_body)
    assert replay.status_code == 201 and replay.json()["jd"] == j and replay.json()["replayed"]
    assert (
        w.client.post(
            path + "/jd-versions",
            headers=a.headers(key),
            json={**approved_body, "source": "Changed"},
        ).json()["code"]
        == "IDEMPOTENCY_CONFLICT"
    )
    assert (
        w.client.get(
            path + "/jd-versions/" + d["id"], headers=a.headers(), params={"purpose_id": a.purpose}
        ).json()
        == d
    )
    page = w.client.get(
        path + "/jd-versions", headers=a.headers(), params={"purpose_id": a.purpose, "limit": 1}
    ).json()
    assert page["items"] == [d] and page["next_after_version"] == 1
    assert w.client.get(
        path + "/jd-versions",
        headers=a.headers(),
        params={"purpose_id": a.purpose, "after_version": 1},
    ).json()["items"] == [j]
    edited = w.client.post(
        path,
        headers=a.headers(),
        json={
            "purpose_id": a.purpose,
            "expected_revision": p["revision"],
            "title": "SYNTHETIC edited",
        },
    )
    assert edited.status_code == 200
    p = edited.json()["position"]
    archived = w.client.post(
        path + "/archive",
        headers=a.headers(),
        json={"purpose_id": a.purpose, "expected_revision": p["revision"]},
    )
    assert archived.status_code == 200
    assert (
        w.client.post(
            path + "/jd-versions", headers=a.headers(), json=jd_body(a, archived.json()["position"])
        ).json()["code"]
        == "POSITION_ARCHIVED"
    )
    assert (
        w.client.get(
            path + "/jd-versions/" + j["id"], headers=a.headers(), params={"purpose_id": a.purpose}
        ).json()
        == j
    )
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.jd_version").fetchone() == (2,)
        assert db.execute("SELECT count(*) FROM cv.position_change").fetchone() == (5,)
        assert db.execute(
            "SELECT count(*) FROM cv.audit_event WHERE action LIKE 'position.%'"
        ).fetchone() == (5,)


def test_scope_parent_and_archive(workspace: AuthWorkspace, authority: Authority) -> None:
    w, a = workspace, authority
    c = company_create(w, a, "SYNTHETIC current company")["id"]
    other = company_create(w, a, "SYNTHETIC sibling company")["id"]
    p = create(w, a, c)
    path = prefix(c) + "/" + p["id"]
    foreign_t, foreign_c, foreign_p = uuid4(), uuid4(), uuid4()
    with w.connect() as db:
        db.execute(
            "INSERT INTO cv.agency VALUES(%s,%s,'SYNTHETIC foreign')",
            (foreign_t, "synthetic-" + uuid4().hex),
        )
        db.execute(
            "INSERT INTO cv.company(tenant_id,id,name,revision) "
            "VALUES(%s,%s,'SYNTHETIC foreign',1)",
            (foreign_t, foreign_c),
        )
        db.execute(
            "INSERT INTO cv.position(tenant_id,id,company_id,title,revision) "
            "VALUES(%s,%s,%s,'SYNTHETIC foreign',1)",
            (foreign_t, foreign_p, foreign_c),
        )
        db.execute(
            "INSERT INTO cv.company(tenant_id,id,name,revision) "
            "VALUES(%s,%s,'SYNTHETIC same UUID foreign company',1)",
            (foreign_t, c),
        )
        db.execute(
            "INSERT INTO cv.position(tenant_id,id,company_id,title,revision) "
            "VALUES(%s,%s,%s,'SYNTHETIC foreign shared parent identifier',1)",
            (foreign_t, uuid4(), c),
        )
    scoped = w.client.get(
        prefix(c), headers=a.headers(), params={"purpose_id": a.purpose, "limit": 1}
    ).json()
    assert [x["id"] for x in scoped["items"]] == [p["id"]] and scoped["next_after"] is None
    assert (
        w.client.get(
            prefix(c), headers=a.headers(), params={"purpose_id": a.purpose, "q": "foreign"}
        ).json()["items"]
        == []
    )
    assert (
        w.client.get(prefix(other), headers=a.headers(), params={"purpose_id": a.purpose}).json()[
            "items"
        ]
        == []
    )
    for parent in [str(foreign_c), str(uuid4())]:
        assert (
            w.client.get(
                prefix(parent), headers=a.headers(), params={"purpose_id": a.purpose}
            ).status_code
            == 404
        )
        assert (
            w.client.post(
                prefix(parent),
                headers=a.headers(),
                json={"purpose_id": a.purpose, "title": "Denied"},
            ).status_code
            == 404
        )
    for target in [str(foreign_p), str(uuid4())]:
        assert (
            w.client.get(
                prefix(c) + "/" + target, headers=a.headers(), params={"purpose_id": a.purpose}
            ).status_code
            == 404
        )
    assert (
        w.client.get(
            prefix(other) + "/" + p["id"], headers=a.headers(), params={"purpose_id": a.purpose}
        ).status_code
        == 404
    )
    assert (
        w.client.post(
            prefix(other) + "/" + p["id"],
            headers=a.headers(),
            json={"purpose_id": a.purpose, "expected_revision": 1, "title": "Denied"},
        ).status_code
        == 404
    )
    assert (
        w.client.post(
            "/staff/v1/companies/" + c + "/archive",
            headers=a.headers(),
            json={"purpose_id": a.purpose, "expected_revision": 1},
        ).json()["code"]
        == "COMPANY_ACTIVE_POSITIONS"
    )
    assert (
        w.client.post(
            path + "/archive",
            headers=a.headers(),
            json={"purpose_id": a.purpose, "expected_revision": 1},
        ).status_code
        == 200
    )
    assert (
        w.client.post(
            "/staff/v1/companies/" + c + "/archive",
            headers=a.headers(),
            json={"purpose_id": a.purpose, "expected_revision": 1},
        ).status_code
        == 200
    )
    assert (
        w.client.post(
            prefix(c), headers=a.headers(), json={"purpose_id": a.purpose, "title": "Denied"}
        ).json()["code"]
        == "POSITION_PARENT_ARCHIVED"
    )
    assert (
        w.client.get(path, headers=a.headers(), params={"purpose_id": a.purpose}).status_code == 200
    )
    assert w.client.get(path).status_code == 401
    assert w.client.get(
        path,
        headers={**a.headers(), "X-Tenant-ID": str(foreign_t)},
        params={"purpose_id": a.purpose},
    ).status_code in {400, 403}


def test_recruiter_revocation_and_replay(workspace: AuthWorkspace, authority: Authority) -> None:
    w, a = workspace, authority
    c = company_create(w, a, "SYNTHETIC recruiter company")["id"]
    password = secrets.token_urlsafe(32)
    user = w.client.post(
        "/staff/v1/users",
        headers=a.headers(),
        json={
            "login_name": "synthetic-position-recruiter",
            "password": password,
            "role": "recruiter",
        },
    ).json()["user_id"]
    grant(w, a.token, user, a.purpose)
    login = w.login("synthetic-position-recruiter", password)
    r = Authority(login["token"], a.purpose, a.tenant, user)
    key = str(uuid4())
    body = {"purpose_id": a.purpose, "title": "SYNTHETIC recruiter owned"}
    result = w.client.post(prefix(c), headers=r.headers(key), json=body)
    assert result.status_code == 201
    p = result.json()["position"]
    path = prefix(c) + "/" + p["id"]
    authored = w.client.post(
        path + "/jd-versions", headers=r.headers(), json=jd_body(r, p, status="approved")
    )
    assert authored.status_code == 201 and authored.json()["jd"]["approved_by"] == user
    p = authored.json()["position"]
    edited = w.client.post(
        path,
        headers=r.headers(),
        json={
            "purpose_id": r.purpose,
            "expected_revision": p["revision"],
            "title": "SYNTHETIC recruiter edited",
        },
    )
    assert edited.status_code == 200
    assert (
        w.client.post(
            path + "/archive",
            headers=r.headers(),
            json={
                "purpose_id": r.purpose,
                "expected_revision": edited.json()["position"]["revision"],
            },
        ).status_code
        == 200
    )
    revoked = w.client.post(
        "/staff/v1/purpose-grants",
        headers=a.headers(),
        json={"user_id": user, "purpose_id": a.purpose, "active": False, "expected_revision": 1},
    )
    assert revoked.status_code == 200
    assert w.client.post(prefix(c), headers=r.headers(key), json=body).status_code == 403
    assert (
        w.client.get(prefix(c), headers=r.headers(), params={"purpose_id": a.purpose}).status_code
        == 403
    )
    assert (
        len(
            w.client.get(
                prefix(c),
                headers=a.headers(),
                params={"purpose_id": a.purpose, "include_archived": True},
            ).json()["items"]
        )
        == 1
    )


def test_position_lock_timeout_and_same_key_recovery(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    w, a = workspace, authority
    c = company_create(w, a, "SYNTHETIC bounded position failure")["id"]
    p = create(w, a, c)
    database = configured_database(w.settings)
    assert database is not None
    bounded = Database(
        database.settings.model_copy(update={"lock_timeout_ms": w.configuration.lock_timeout_ms})
    )
    positions = Positions(Authentication(bounded, w.settings), w.settings.resources)
    key = uuid4()
    body = PositionEdit(
        purpose_id=UUID(a.purpose), expected_revision=1, title="SYNTHETIC recovered"
    )
    with w.connect() as blocker:
        blocker.execute("SELECT id FROM cv.position WHERE id=%s FOR UPDATE", (p["id"],))
        with pytest.raises(PositionError) as caught:
            positions.command("edit", a.token, key, UUID(c), body, UUID(p["id"]))
        assert caught.value.status == 503 and str(caught.value) == "DATABASE_BUSY"
        assert blocker.execute("SELECT count(*) FROM cv.position_change").fetchone() == (1,)
    recovered = positions.command("edit", a.token, key, UUID(c), body, UUID(p["id"]))
    assert recovered.position.revision == 2 and not recovered.replayed
    assert positions.command("edit", a.token, key, UUID(c), body, UUID(p["id"])).replayed
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.position_change").fetchone() == (2,)


@pytest.mark.parametrize(
    "body",
    [
        {"title": ""},
        {"title": "  "},
        {"title": "x\u0001"},
        {"title": "x", "tenant_id": str(uuid4())},
        {"title": "x", "rating": 5},
        {"title": "x", "policy": "fake"},
    ],
)
def test_invalid_position_inputs(
    workspace: AuthWorkspace, authority: Authority, body: dict[str, Any]
) -> None:
    c = company_create(workspace, authority, "SYNTHETIC invalid inputs")["id"]
    response = workspace.client.post(
        prefix(c), headers=authority.headers(), json={"purpose_id": authority.purpose, **body}
    )
    assert response.status_code == 422
    with workspace.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.position").fetchone() == (0,)


@pytest.mark.parametrize(
    "changes",
    [
        {"content": "\n\t"},
        {"content": "x\r"},
        {"source": " "},
        {"status": "published"},
        {"reference_date": "today"},
        {"previous_jd_id": str(uuid4())},
        {"score": 5},
    ],
)
def test_invalid_jd_inputs(
    workspace: AuthWorkspace, authority: Authority, changes: dict[str, Any]
) -> None:
    w, a = workspace, authority
    c = company_create(w, a, "SYNTHETIC invalid JD")["id"]
    p = create(w, a, c)
    response = w.client.post(
        prefix(c) + "/" + p["id"] + "/jd-versions",
        headers=a.headers(),
        json=jd_body(a, p, **changes),
    )
    assert response.status_code in {409, 422}
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.jd_version").fetchone() == (0,)
        assert db.execute("SELECT revision FROM cv.position").fetchone() == (1,)


def test_concurrent_keys_revision_and_lineage(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    w, a = workspace, authority
    c = company_create(w, a, "SYNTHETIC concurrency")["id"]
    key = uuid4()
    body = PositionCreate(purpose_id=UUID(a.purpose), title="SYNTHETIC same-key")

    def write(_: int) -> Any:
        return service(w).command("create", a.token, key, UUID(c), body)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(write, [1, 2]))
    assert len({r.position.id for r in results}) == 1 and sum(r.replayed for r in results) == 1
    p = results[0].position.model_dump(mode="json")
    path = prefix(c) + "/" + p["id"]

    def jd_write(_: int) -> int:
        return w.client.post(
            path + "/jd-versions", headers=a.headers(), json=jd_body(a, p)
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = list(pool.map(jd_write, [1, 2]))
    assert sorted(statuses) == [201, 409]
    current = w.client.get(path, headers=a.headers(), params={"purpose_id": a.purpose}).json()
    assert (
        w.client.post(
            path,
            headers=a.headers(),
            json={"purpose_id": a.purpose, "expected_revision": 1, "title": "Stale"},
        ).json()["code"]
        == "POSITION_REVISION_CONFLICT"
    )
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.jd_version").fetchone() == (1,)
        assert db.execute("SELECT count(*) FROM cv.position_change").fetchone() == (2,)
    assert current["revision"] == 2


def test_final_revoke_and_restricted_sql(workspace: AuthWorkspace, authority: Authority) -> None:
    w, a = workspace, authority
    c = company_create(w, a, "SYNTHETIC finalization")["id"]
    bounds = Jsonb(
        w.settings.resources.model_dump(
            include={"position_title_characters", "jd_content_characters", "jd_source_characters"}
        )
    )
    with pytest.raises(PositionError):
        with service(w).transaction(a.token, UUID(a.purpose)) as (tx, _):
            tx.execute(
                "SELECT cv.position_write_v1(%s,%s,%s,%s,%s,%s,%s,%s)",
                (
                    "create",
                    c,
                    None,
                    None,
                    a.purpose,
                    uuid4(),
                    Jsonb({"title": "SYNTHETIC revoked before commit"}),
                    bounds,
                ),
            )
            tx.validate_constraints()
            with w.connect() as db:
                db.execute(
                    "UPDATE cv.purpose_grant SET active=false "
                    "WHERE (tenant_id,user_id,purpose_id)=(%s,%s,%s)",
                    (a.tenant, a.user, a.purpose),
                )
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.position").fetchone() == (0,)
        assert db.execute("SELECT count(*) FROM cv.position_change").fetchone() == (0,)
    for role in ["cv_runtime", "cv_public"]:
        with w.connect(role) as db:
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                db.execute(
                    "INSERT INTO cv.position(tenant_id,id,company_id,title,revision) "
                    "VALUES(%s,%s,%s,'Denied',1)",
                    (a.tenant, uuid4(), c),
                )
    with w.connect("cv_public") as db:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            db.execute("SELECT cv.position_write_v1(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)")


def test_jd_sql_immutability_and_no_history_rebinding(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    w, a = workspace, authority
    c = company_create(w, a, "SYNTHETIC immutable")["id"]
    p = create(w, a, c)
    path = prefix(c) + "/" + p["id"]
    first = w.client.post(
        path + "/jd-versions", headers=a.headers(), json=jd_body(a, p, status="approved")
    ).json()
    j = first["jd"]
    engine, rubric = uuid4(), uuid4()
    with w.connect() as db:
        # Explicit legacy fixture, never an automatic product rubric or rating.
        db.execute(
            "INSERT INTO cv.engine_definition VALUES(%s,%s,'synthetic-legacy-four',%s,%s,"
            "'final-integer-half-up','positive-weight-unknown-blocks-total')",
            (a.tenant, engine, Jsonb({"rating_max": 4}), "1" * 64),
        )
        db.execute(
            "INSERT INTO cv.rubric_version(tenant_id,id,position_id,jd_id,engine_id,version,"
            "reference_date,definition,definition_digest,author_id) "
            "VALUES(%s,%s,%s,%s,%s,1,NULL,%s,%s,%s)",
            (a.tenant, rubric, p["id"], j["id"], engine, Jsonb({"legacy": True}), "2" * 64, a.user),
        )
        db.execute(
            "INSERT INTO cv.rubric_criterion(tenant_id,rubric_id,criterion_key,ordinal,weight,"
            "adapter,mandatory_definition) VALUES(%s,%s,'explicit-legacy-fixture',0,100,%s,NULL)",
            (a.tenant, rubric, Jsonb({"values": [0, 1, 2, 3, 4]})),
        )
        bound_before = db.execute(
            "SELECT to_jsonb(r) FROM cv.rubric_version r WHERE id=%s", (rubric,)
        ).fetchone()
    history_before = add_legacy_history(w, a, p["id"], j["id"], rubric)
    with w.connect() as db:
        before = db.execute(
            "SELECT to_jsonb(j) FROM cv.jd_version j WHERE id=%s", (j["id"],)
        ).fetchone()
        with pytest.raises(psycopg.errors.CheckViolation):
            db.execute("UPDATE cv.jd_version SET content='changed' WHERE id=%s", (j["id"],))
        db.rollback()
        with pytest.raises(psycopg.errors.CheckViolation):
            db.execute("DELETE FROM cv.jd_version WHERE id=%s", (j["id"],))
        db.rollback()
    next_jd = w.client.post(
        path + "/jd-versions",
        headers=a.headers(),
        json=jd_body(
            a, first["position"], content="SYNTHETIC new job requirements", status="approved"
        ),
    )
    assert next_jd.status_code == 201
    with w.connect() as db:
        assert (
            db.execute("SELECT to_jsonb(j) FROM cv.jd_version j WHERE id=%s", (j["id"],)).fetchone()
            == before
        )
        assert (
            db.execute(
                "SELECT to_jsonb(r) FROM cv.rubric_version r WHERE id=%s", (rubric,)
            ).fetchone()
            == bound_before
        )
        assert db.execute("SELECT count(*) FROM cv.evaluation").fetchone() == (1,)
        assert db.execute("SELECT count(*) FROM cv.application").fetchone() == (1,)
    assert snapshot(w) == history_before


def test_literal_search_pagination_and_effective_limits(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    w, a = workspace, authority
    c = company_create(w, a, "SYNTHETIC pages")["id"]
    for title in ["MẪU 100%_one", "mẫu other", "SYNTHETIC plain"]:
        create(w, a, c, title)
    params: dict[str, str | int] = {"purpose_id": a.purpose, "limit": 1}
    seen: list[str] = []
    while True:
        response = w.client.get(prefix(c), headers=a.headers(), params=params)
        assert response.status_code == 200
        page = response.json()
        seen.extend(x["id"] for x in page["items"])
        if page["next_after"] is None:
            break
        params["after"] = page["next_after"]
    assert len(seen) == len(set(seen)) == 3 and seen == sorted(seen)
    for term, count in [("mẫu", 2), ("%_", 1), ("' OR 1=1 --", 0), ("\\", 0)]:
        assert (
            len(
                w.client.get(
                    prefix(c), headers=a.headers(), params={"purpose_id": a.purpose, "q": term}
                ).json()["items"]
            )
            == count
        )
    raw = w.settings.model_dump(mode="json")
    raw["resources"].update(
        position_title_characters=3,
        position_page_size=1,
        position_max_page_size=2,
        position_search_characters=3,
        jd_content_characters=4,
        jd_source_characters=3,
    )
    with TestClient(
        create_app(type(w.settings).model_validate(raw)), base_url=w.settings.network.api_origin
    ) as client:
        page = client.get(prefix(c), headers=a.headers(), params={"purpose_id": a.purpose}).json()
        assert page["limit"] == 1 and page["constraints"]["title_characters"] == 3
        assert (
            client.get(
                prefix(c), headers=a.headers(), params={"purpose_id": a.purpose, "limit": 3}
            ).status_code
            == 422
        )
        assert (
            client.post(
                prefix(c), headers=a.headers(), json={"purpose_id": a.purpose, "title": "four"}
            ).status_code
            == 422
        )
        assert (
            client.get(
                prefix(c), headers=a.headers(), params={"purpose_id": a.purpose, "q": "four"}
            ).status_code
            == 422
        )
        p = page["items"][0]
        path = prefix(c) + "/" + p["id"] + "/jd-versions"
        assert (
            client.post(
                path, headers=a.headers(), json=jd_body(a, p, content="12345", source="abc")
            ).status_code
            == 422
        )
        assert (
            client.post(
                path, headers=a.headers(), json=jd_body(a, p, content="1234", source="abcd")
            ).status_code
            == 422
        )
        assert (
            client.post(
                path, headers=a.headers(), json=jd_body(a, p, content="1234", source="abc")
            ).status_code
            == 201
        )


def test_model_free_core_and_actual_http_socket(
    workspace: AuthWorkspace, authority: Authority, tmp_path: Path
) -> None:
    w, a = workspace, authority
    raw = w.settings.model_dump(mode="json")
    raw["dependencies"]["model_manifest"] = str(tmp_path / "absent-model-assets.json")
    app = create_app(type(w.settings).model_validate(raw))
    with socket.socket() as sock:
        sock.bind((w.configuration.host, 0))
        port = sock.getsockname()[1]
    server = uvicorn.Server(
        uvicorn.Config(
            app,
            host=w.configuration.host,
            port=port,
            log_level="warning",
            timeout_keep_alive=w.settings.network.keep_alive_seconds,
        )
    )
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    try:
        deadline = time.monotonic() + w.configuration.startup_timeout_seconds
        while not server.started and thread.is_alive() and time.monotonic() < deadline:
            time.sleep(0.01)
        assert server.started
        with httpx.Client(
            base_url=f"http://{w.configuration.host}:{port}",
            timeout=w.configuration.connect_timeout_seconds,
            trust_env=False,
        ) as client:
            assert client.get("/live").status_code == 200
            company = client.post(
                "/staff/v1/companies",
                headers=a.headers(),
                json={"purpose_id": a.purpose, "name": "SYNTHETIC socket"},
            ).json()["company"]
            created = client.post(
                prefix(company["id"]),
                headers=a.headers(),
                json={"purpose_id": a.purpose, "title": "SYNTHETIC no model"},
            )
            assert (
                created.status_code == 201
                and created.json()["position"]["readiness"]["total_out_of_5"] is None
            )
            attachment = {
                "task_id": str(uuid4()),
                "provenance": {
                    **{
                        k: "synthetic-unqualified"
                        for k in [
                            "input_manifest_digest",
                            "model_manifest_digest",
                            "tokenizer_digest",
                            "runtime_version",
                            "rule_version",
                            "template_version",
                            "ranking_version",
                            "device_session_reference",
                        ]
                    },
                    "execution_mode": "standalone",
                },
                "input_manifest": {
                    **{
                        k: str(uuid4())
                        for k in [
                            "manifest_id",
                            "person_id",
                            "privacy_epoch",
                            "application_revision",
                            "profile_revision",
                            "jd_version",
                        ]
                    },
                    "realm_key": w.settings.realm_key,
                    "purpose_version": "synthetic-only",
                    "consent_version": "synthetic-only",
                    "evidence": [],
                    "opaque_input_handle": "synthetic-not-admitted",
                    "expires_at": (datetime.now(UTC) + timedelta(minutes=1)).isoformat(),
                    "manifest_digest": "a" * 64,
                },
                "semantic_evidence": [],
                "findings": [],
                "questions": [],
            }
            unavailable = client.post(
                "/staff/advisory-attachments", headers=a.headers(), json=attachment
            )
            assert unavailable.status_code == 503
            assert unavailable.json()["code"] == "ADVISORY_ATTACHMENT_NOT_IMPLEMENTED"
            assert client.get("/ready").json()["capabilities"]["local_ai"]["state"] == "unavailable"
            assert client.get("/public/jobs").status_code == 503
            assert client.post("/public/applications", json={}).status_code in {422, 503}
            with w.connect() as db:
                for table in [
                    "rubric_version",
                    "rubric_criterion",
                    "engine_definition",
                    "evaluation",
                ]:
                    # Fixed allowlist in a synthetic test, never request-supplied SQL.
                    from psycopg import sql

                    assert db.execute(
                        sql.SQL("SELECT count(*) FROM cv.{}").format(sql.Identifier(table))
                    ).fetchone() == (0,)
    finally:
        server.should_exit = True
        thread.join(timeout=w.configuration.startup_timeout_seconds)
        assert not thread.is_alive()


def test_actual_scoped_query_plans(
    workspace: AuthWorkspace, authority: Authority, pytestconfig: pytest.Config
) -> None:
    w, a = workspace, authority
    c = company_create(w, a, "SYNTHETIC query company")["id"]
    with w.connect() as db:
        db.execute(
            "INSERT INTO cv.position(tenant_id,id,company_id,title,revision) "
            "SELECT %s,gen_random_uuid(),%s,'SYNTHETIC plan '||s,1 FROM generate_series(1,%s) s",
            (a.tenant, c, w.configuration.synthetic_company_count),
        )
        db.execute("ANALYZE cv.position")
    plans = []
    with w.connect("cv_runtime") as db:
        observed = db.execute(
            "SELECT current_user,c.relrowsecurity,c.relforcerowsecurity "
            "FROM pg_class c WHERE c.oid='cv.position'::regclass"
        ).fetchone()
        assert observed == ("cv_runtime", True, True)
        db.execute("SELECT cv.auth_bind(%s,%s)", (w.instance_id, a.token))
        db.execute("SELECT cv.company_authorize(%s)", (a.purpose,))
        for name, statement, params in [
            (
                "active-page",
                ACTIVE_PAGE_SQL,
                (a.tenant, c, None, None, w.settings.resources.position_page_size + 1),
            ),
            (
                "literal-search",
                ACTIVE_SEARCH_SQL,
                (
                    a.tenant,
                    c,
                    None,
                    None,
                    "%plan 1999%",
                    w.settings.resources.position_page_size + 1,
                ),
            ),
        ]:
            row = db.execute(
                "EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) " + statement, params
            ).fetchone()
            assert row is not None
            plans.append({"name": name, "sql": statement, "plan": row[0]})
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    assert plans[0]["plan"][0]["Plan"]["Actual Rows"] == w.settings.resources.position_page_size + 1
    if pytestconfig.getoption("evidence_export"):
        Child.from_environment().json(
            "position-query-plans.json",
            {
                "role": "cv_runtime",
                "observed_role_rls_forced_rls": observed,
                "company_rows": w.configuration.synthetic_company_count,
                "plans": plans,
                "planner_forcing": False,
                "forced_rls": True,
            },
        )
