"""Real PostgreSQL/HTTP definition approval, isolation and immutable version checks."""

from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from typing import Any, cast
from uuid import uuid4

import psycopg
import pytest
from conftest import AuthWorkspace
from test_companies import RoleAuthority
from test_companies import create as create_company
from test_positions import create as create_position
from test_positions import jd_body, prefix

pytest_plugins = ["test_companies"]


def setup_job(
    w: AuthWorkspace, a: RoleAuthority
) -> tuple[str, dict[str, Any], dict[str, Any], dict[str, Any]]:
    company = create_company(w, a, "SYNTHETIC rubric company")["id"]
    position = create_position(w, a, company)
    path = prefix(company) + "/" + position["id"]
    jd = w.client.post(
        path + "/jd-versions", headers=a.headers(), json=jd_body(a, position, status="approved")
    )
    assert jd.status_code == 201, jd.json().get("code")
    position = jd.json()["position"]
    source = w.client.post(
        path + "/job-source-versions",
        headers=a.headers(),
        json={
            "expected_revision": position["revision"],
            "previous_id": None,
            "title": "SYNTHETIC competency source",
            "content": "SYNTHETIC authored domain requirements; not candidate facts.",
            "provenance": "SYNTHETIC staff author",
            "license": "SYNTHETIC test use only",
            "status": "approved",
        },
    )
    assert source.status_code == 201, source.json().get("code")
    position["revision"] = source.json()["position_revision"]
    return company, position, jd.json()["jd"], source.json()["source"]


def body(
    a: RoleAuthority, p: dict[str, Any], jd: dict[str, Any], source: dict[str, Any]
) -> dict[str, Any]:
    return definition_body(p, jd, source)


def definition_body(
    p: dict[str, Any], jd: dict[str, Any], source: dict[str, Any]
) -> dict[str, Any]:
    """Pure authoring values; no authentication input or authority conversion."""
    # Reuse an explicit synthetic authoring fixture, not generated production defaults.
    import importlib.util
    from pathlib import Path

    spec = importlib.util.spec_from_file_location(
        "rubric_unit_fixture", Path("tests/python/test_rubric_definitions.py")
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return {
        "expected_revision": p["revision"],
        "previous_id": None,
        "status": "draft",
        "definition": module.definition_data(jd["id"], source["id"]),
        "reviewed_warnings": [],
    }


def counts(w: AuthWorkspace) -> tuple[int, int, int, int]:
    with w.connect() as db:
        row = db.execute(
            "SELECT (SELECT count(*) FROM cv.rubric_definition),"
            "(SELECT count(*) FROM cv.recommendation_policy_version),"
            "(SELECT count(*) FROM cv.rubric_change),"
            "(SELECT count(*) FROM cv.audit_event WHERE action='rubric.definition')"
        ).fetchone()
        assert row is not None
        return cast(tuple[int, int, int, int], row)


@pytest.mark.parametrize("workspace", ["local", "server"], indirect=True)
def test_real_draft_approval_replay_immutability(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    w, a = workspace, authority
    company, p, j, s = setup_job(w, a)
    path = prefix(company) + "/" + p["id"] + "/rubric-definitions"
    data = body(a, p, j, s)
    key = str(uuid4())
    response = w.client.post(path, headers=a.headers(key), json=data)
    assert response.status_code == 201, response.json().get("code")
    draft = response.json()["rubric"]
    assert draft["status"] == "draft" and draft["approved_by"] is None
    assert draft["execution_state"] == "unqualified" and draft["engine_binding_id"] is None
    assert (
        draft["quality"]["execution_ready"] is False and draft["quality"]["weight_total"] == "100"
    )
    assert w.client.post(path, headers=a.headers(key), json=data).json()["rubric"] == draft
    assert counts(w) == (1, 1, 2, 1)  # One source command and one rubric command.
    changed = deepcopy(data)
    changed["definition"]["title"] = "Changed"
    assert w.client.post(path, headers=a.headers(key), json=changed).status_code == 409
    data.update(
        expected_revision=response.json()["position_revision"],
        previous_id=draft["id"],
        status="approved",
        reviewed_warnings=["SEMANTIC_REVIEW:practice"],
    )
    approved = w.client.post(path, headers=a.headers(), json=data)
    assert approved.status_code == 201, approved.json().get("code")
    record = approved.json()["rubric"]
    assert record["approved_by"] == a.user and record["version"] == 2
    assert record["previous_id"] == draft["id"] and record["quality"]["approval_ready"]
    assert record["quality"]["execution_ready"] is False
    assert record["definition"]["criteria"][0]["levels"][0]["level"] == 1
    assert record["definition"]["criteria"][0]["levels"][-1]["level"] == 5
    assert w.client.get(path + "/" + draft["id"], headers=a.headers(), params={}).json() == draft
    page = w.client.get(path, headers=a.headers(), params={"limit": 1}).json()
    assert page["items"] == [draft] and page["next_after_version"] == 1
    assert counts(w) == (2, 2, 3, 2)
    with w.connect() as db:
        with pytest.raises(psycopg.errors.CheckViolation):
            db.execute(
                "UPDATE cv.rubric_definition SET status='draft' WHERE id=%s", (record["id"],)
            )


@pytest.mark.parametrize(
    "failure",
    [
        "weight",
        "policy",
        "levels",
        "foreign_source",
        "missing_source",
        "warnings",
        "legacy",
        "protected",
    ],
)
def test_failed_approval_has_no_partial_state(
    workspace: AuthWorkspace, authority: RoleAuthority, failure: str
) -> None:
    w, a = workspace, authority
    company, p, j, s = setup_job(w, a)
    data = body(a, p, j, s)
    data.update(status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"])
    d = data["definition"]
    if failure == "weight":
        d["criteria"][0]["weight"] = "99.99"
    if failure == "policy":
        d["policy"]["intervals"][1]["lower"] = "2.249999"
    if failure == "levels":
        d["criteria"][0]["levels"].pop()
    if failure == "missing_source":
        d["criteria"][0]["source_ids"] = [str(uuid4())]
    if failure == "foreign_source":
        _, _, _, foreign = setup_job(w, a)
        d["criteria"][0]["source_ids"] = [foreign["id"]]
    if failure == "warnings":
        data["reviewed_warnings"] = []
    if failure == "legacy":
        d["calculation"] = "legacy-0-4"
    if failure == "protected":
        d["criteria"][0]["description"] = "Select by gender"
    before = counts(w)
    response = w.client.post(
        prefix(company) + "/" + p["id"] + "/rubric-definitions", headers=a.headers(), json=data
    )
    assert response.status_code == 422, response.json().get("code")
    assert counts(w) == before
    current = w.client.get(prefix(company) + "/" + p["id"], headers=a.headers(), params={}).json()
    assert current["revision"] == p["revision"] and current["readiness"]["total_out_of_5"] is None


def test_concurrent_same_revision_commits_once(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    w, a = workspace, authority
    company, p, j, s = setup_job(w, a)
    data = body(a, p, j, s)
    path = prefix(company) + "/" + p["id"] + "/rubric-definitions"

    def run(_: int) -> int:
        return w.client.post(path, headers=a.headers(), json=data).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = sorted(pool.map(run, [0, 1]))
    assert statuses == [201, 409] and counts(w) == (1, 1, 2, 1)


@pytest.mark.parametrize(
    "failure", ["anonymous", "foreign_job", "retired_purpose_input", "revoked_session"]
)
def test_current_scope_denials_leave_no_rubric(
    workspace: AuthWorkspace, authority: RoleAuthority, failure: str
) -> None:
    w, a = workspace, authority
    company, p, j, s = setup_job(w, a)
    data = body(a, p, j, s)
    headers = a.headers()
    if failure == "anonymous":
        headers = {}
    if failure == "foreign_job":
        p = {**p, "id": str(uuid4())}
    if failure == "retired_purpose_input":
        data["purpose_id"] = str(uuid4())
    if failure == "revoked_session":
        response = w.client.post("/auth/v1/logout", headers=a.headers())
        assert response.status_code == 200
    response = w.client.post(
        prefix(company) + "/" + p["id"] + "/rubric-definitions", headers=headers, json=data
    )
    assert response.status_code in {401, 403, 404, 422}
    assert counts(w) == (0, 0, 1, 0)


def test_a_rubric_reused_for_another_company_binds_only_to_the_new_position(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    w, a = workspace, authority
    company_a, pa, ja, sa = setup_job(w, a)
    path_a = prefix(company_a) + "/" + pa["id"]
    data = definition_body(pa, ja, sa)
    data.update(status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"])
    approved = w.client.post(path_a + "/rubric-definitions", headers=a.headers(), json=data)
    assert approved.status_code == 201, approved.json().get("code")
    original: dict[str, Any] = approved.json()["rubric"]

    archived = w.client.post(
        path_a + "/archive",
        headers=a.headers(),
        json={"expected_revision": approved.json()["position_revision"]},
    )
    assert archived.status_code == 200, archived.json().get("code")

    page = w.client.get(prefix(company_a), headers=a.headers(), params={"include_archived": True})
    assert page.status_code == 200
    listed = next(item for item in page.json()["items"] if item["id"] == pa["id"])
    assert listed["readiness"]["rubric_id"] == original["id"]
    assert listed["archived_at"] is not None
    fetched = w.client.get(
        path_a + "/rubric-definitions/" + original["id"], headers=a.headers(), params={}
    )
    assert fetched.status_code == 200
    assert fetched.json() == original

    company_b, pb, jb, sb = setup_job(w, a)
    path_b = prefix(company_b) + "/" + pb["id"]
    foreign_read = w.client.get(
        path_b + "/rubric-definitions/" + original["id"], headers=a.headers(), params={}
    )
    assert foreign_read.status_code == 404
    assert foreign_read.json()["code"] == "RUBRIC_NOT_FOUND"

    copied_definition: dict[str, Any] = deepcopy(original["definition"])
    copy: dict[str, Any] = {
        "expected_revision": pb["revision"],
        "previous_id": None,
        "status": "draft",
        "definition": copied_definition,
        "reviewed_warnings": [],
    }
    before = counts(w)
    refused_both = w.client.post(path_b + "/rubric-definitions", headers=a.headers(), json=copy)
    assert refused_both.status_code == 422
    assert refused_both.json()["code"] == "RUBRIC_REFERENCE_INVALID"

    copied_definition["jd_id"] = jb["id"]
    refused_source = w.client.post(path_b + "/rubric-definitions", headers=a.headers(), json=copy)
    assert refused_source.status_code == 422
    assert refused_source.json()["code"] == "RUBRIC_REFERENCE_INVALID"
    assert counts(w) == before

    for criterion in copied_definition["criteria"]:
        criterion["source_ids"] = [sb["id"]]
    created = w.client.post(path_b + "/rubric-definitions", headers=a.headers(), json=copy)
    assert created.status_code == 201, created.json().get("code")
    saved: dict[str, Any] = created.json()["rubric"]
    assert saved["status"] == "draft"
    assert saved["approved_by"] is None
    assert saved["version"] == 1
    assert saved["previous_id"] is None
    assert saved["definition"]["jd_id"] == jb["id"]
    assert [c["key"] for c in saved["definition"]["criteria"]] == ["practice"]
    assert saved["definition"]["criteria"][0]["source_ids"] == [sb["id"]]
    assert (
        saved["definition"]["criteria"][0]["levels"]
        == original["definition"]["criteria"][0]["levels"]
    )
    assert saved["definition"]["policy"] == original["definition"]["policy"]
    assert sa["id"] not in json.dumps(saved)

    current_b = w.client.get(path_b, headers=a.headers(), params={})
    assert current_b.status_code == 200
    assert current_b.json()["readiness"]["rubric_id"] is None
    still_original = w.client.get(
        path_a + "/rubric-definitions/" + original["id"], headers=a.headers(), params={}
    )
    assert still_original.status_code == 200
    assert still_original.json() == original
