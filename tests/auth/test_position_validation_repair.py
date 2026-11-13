"""Authenticated SQL/readback evidence for strict JD dates and safe field errors."""

from __future__ import annotations

from datetime import date
from typing import Any
from uuid import uuid4

import pytest
from conftest import AuthWorkspace
from cv_api.app import create_app
from cv_foundation.position_contracts import PositionErrorRecord
from cv_foundation.settings import Settings
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator
from test_companies import RoleAuthority
from test_companies import create as company_create
from test_positions import create, jd_body, prefix

pytest_plugins = ["test_companies"]


def state(w: AuthWorkspace, tenant: str) -> dict[str, list[Any]]:
    from psycopg import sql

    with w.connect() as db:
        return {
            table: db.execute(
                sql.SQL(
                    "SELECT to_jsonb(r) FROM cv.{} r WHERE tenant_id=%s ORDER BY to_jsonb(r)::text"
                ).format(sql.Identifier(table)),
                (tenant,),
            ).fetchall()
            for table in [
                "position",
                "jd_version",
                "position_change",
                "command_result",
                "command_result_v2",
                "audit_event",
            ]
        }


@pytest.mark.parametrize("workspace", ["local", "server"], indirect=True)
def test_invalid_dates_have_zero_committed_effects_and_do_not_poison_key(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    w, a = workspace, authority
    c = company_create(w, a, "SYNTHETIC date rejection")["id"]
    p = create(w, a, c)
    url = prefix(c) + "/" + p["id"] + "/jd-versions"
    before = state(w, a.tenant)
    unused = str(uuid4())
    invalid: list[Any] = [
        0,
        86400,
        -86400,
        0.5,
        10**30,
        True,
        False,
        "0",
        "86400",
        "",
        " ",
        "2026-10-18T00:00:00",
        "2026-10-18T12:00:00",
        "2026-10-18T00:00:00Z",
        "2026-10-18T00:00:00+07:00",
        "2026-10-18Z",
        " 2026-10-18",
        "2026-10-18 ",
        "2026-1-01",
        "2026-01-1",
        "2026/01/01",
        "2026-01",
        "2023-02-29",
        "2024-02-30",
        "2026-13-01",
        "2026-00-01",
        "2026-01-00",
        "0000-01-01",
        "10000-01-01",
        "２０２６-１０-１８",
        [],
        {},
        ["2026-10-18"],
    ]
    for value in invalid:
        response = w.client.post(
            url, headers=a.headers(unused), json=jd_body(a, p, reference_date=value)
        )
        assert response.status_code == 422
        assert response.json()["code"] == "INPUT_INVALID"
        assert response.json()["field"] == "reference_date"
        assert response.json()["errors"][0]["code"] == "DATE_FORMAT_INVALID"
        assert state(w, a.tenant) == before
    missing = jd_body(a, p)
    del missing["reference_date"]
    response = w.client.post(url, headers=a.headers(unused), json=missing)
    assert response.status_code == 422 and response.json()["errors"][0]["code"] == "FIELD_REQUIRED"
    assert state(w, a.tenant) == before
    corrected = jd_body(a, p, reference_date="2024-02-29", status="approved")
    valid = w.client.post(url, headers=a.headers(unused), json=corrected)
    assert valid.status_code == 201 and valid.json()["jd"]["reference_date"] == "2024-02-29"
    committed = state(w, a.tenant)
    replay = w.client.post(url, headers=a.headers(unused), json=corrected)
    assert replay.status_code == 201 and replay.json()["replayed"] is True
    assert state(w, a.tenant) == committed
    conflict = w.client.post(
        url, headers=a.headers(unused), json={**corrected, "reference_date": None}
    )
    assert conflict.status_code == 409 and conflict.json()["code"] == "IDEMPOTENCY_CONFLICT"
    assert state(w, a.tenant) == committed


@pytest.mark.parametrize("workspace", ["local", "server"], indirect=True)
def test_exact_date_and_null_readback_preserve_previous_versions(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    w, a = workspace, authority
    c = company_create(w, a, "SYNTHETIC canonical dates")["id"]
    p = create(w, a, c)
    old: dict[str, Any] = {}
    for index, value in enumerate([None, "2026-10-18", "2024-02-29", "0001-01-01", "9999-12-31"]):
        url = prefix(c) + "/" + p["id"] + "/jd-versions"
        response = w.client.post(
            url,
            headers=a.headers(),
            json=jd_body(a, p, reference_date=value, status="approved" if index % 2 else "draft"),
        )
        assert response.status_code == 201
        result = response.json()
        j = result["jd"]
        p = result["position"]
        assert j["reference_date"] == value
        read = w.client.get(url + "/" + j["id"], headers=a.headers(), params={})
        assert read.status_code == 200 and read.json() == j
        with w.connect() as db:
            actual = db.execute(
                "SELECT reference_date,content_digest,definition_digest,status "
                "FROM cv.jd_version WHERE (tenant_id,id)=(%s,%s)",
                (a.tenant, j["id"]),
            ).fetchone()
            assert actual is not None
            assert actual[0] == (None if value is None else date.fromisoformat(value))
            assert actual[1:] == (j["content_digest"], j["definition_digest"], j["status"])
            for previous, expected in old.items():
                assert (
                    db.execute(
                        "SELECT to_jsonb(j) FROM cv.jd_version j WHERE (tenant_id,id)=(%s,%s)",
                        (a.tenant, previous),
                    ).fetchone()
                    == expected
                )
            old[j["id"]] = db.execute(
                "SELECT to_jsonb(j) FROM cv.jd_version j WHERE (tenant_id,id)=(%s,%s)",
                (a.tenant, j["id"]),
            ).fetchone()


@pytest.mark.parametrize("error_limit", [1, 3])
def test_authenticated_field_schema_bounds_and_nonleakage(
    workspace: AuthWorkspace,
    authority: RoleAuthority,
    error_limit: int,
    caplog: pytest.LogCaptureFixture,
) -> None:
    w, a = workspace, authority
    caplog.set_level("INFO", logger="cv_api")
    c = company_create(w, a, "SYNTHETIC field errors")["id"]
    p = create(w, a, c)
    raw_settings = w.settings.model_dump(mode="json")
    raw_settings["resources"]["validation_error_limit"] = error_limit
    settings = Settings.model_validate(raw_settings)
    app = create_app(settings)
    document = app.openapi()
    response_schema = document["paths"][
        "/staff/v1/companies/{company_id}/positions/{position_id}/jd-versions"
    ]["post"]["responses"]["422"]["content"]["application/json"]["schema"]
    schema = {**response_schema, "components": document["components"]}
    Draft202012Validator.check_schema(schema)
    validator = Draft202012Validator(schema)
    before = state(w, a.tenant)
    url = prefix(c) + "/" + p["id"]
    sentinel = "SYNTHETIC_PRIVATE_FIELD_93d3b6e"
    with TestClient(app) as client:
        probes = [
            client.post(url + "/jd-versions", headers=a.headers(), json=jd_body(a, p, content=" ")),
            client.post(url + "/jd-versions", headers=a.headers(), json=jd_body(a, p, source=" ")),
            client.post(prefix(c), headers=a.headers(), json={"title": " "}),
            client.post(
                prefix(c),
                headers=a.headers(),
                json={
                    "title": sentinel + "x" * settings.resources.position_title_characters,
                },
            ),
            client.post(
                url + "/jd-versions",
                headers=a.headers(),
                json=jd_body(
                    a, p, content=sentinel + "x" * settings.resources.jd_content_characters
                ),
            ),
            client.post(
                url + "/jd-versions",
                headers=a.headers(),
                json=jd_body(a, p, source=sentinel + "x" * settings.resources.jd_source_characters),
            ),
            client.post(
                url + "/jd-versions", headers=a.headers(), json=jd_body(a, p, status=sentinel)
            ),
            client.post(
                url + "/jd-versions", headers=a.headers(), json=jd_body(a, p, expected_revision=1.5)
            ),
            client.post(
                url + "/jd-versions", headers=a.headers(), json=jd_body(a, p, purpose_id=sentinel)
            ),
            client.post(
                url + "/jd-versions",
                headers={"Authorization": "Bearer " + a.token},
                json=jd_body(a, p),
            ),
            client.get(prefix(c), headers=a.headers(), params={"purpose_id": sentinel}),
            client.get(prefix(c) + "/bad-uuid", headers=a.headers(), params={}),
            client.post(
                url + "/jd-versions",
                headers=a.headers(),
                json={**jd_body(a, p), sentinel: sentinel},
            ),
            client.post(
                url + "/jd-versions",
                headers={**a.headers(), "Content-Type": "application/json"},
                content='{"' + sentinel + '":',
            ),
        ]
        for response in probes:
            assert response.status_code == 422
            value = response.json()
            PositionErrorRecord.model_validate(value)
            validator.validate(value)
            assert value["code"] in {"INPUT_INVALID", "POSITION_INPUT_INVALID"}
            assert 0 < len(value["errors"]) <= error_limit
            assert value["field"] == next(
                (e["field"] for e in value["errors"] if e["field"] is not None), None
            )
            assert sentinel not in response.text and sentinel not in caplog.text
            assert all(
                s not in response.text
                for s in ['"ctx"', '"input"', '"loc"', "Traceback", "pydantic.dev", "SELECT "]
            )
            assert (
                "no-store" in response.headers["cache-control"]
                and response.headers["x-content-type-options"] == "nosniff"
            )
            assert state(w, a.tenant) == before
        multi = jd_body(a, p, reference_date="today", content=" ", expected_revision=False)
        first = client.post(url + "/jd-versions", headers=a.headers(), json=multi)
        second = client.post(
            url + "/jd-versions", headers=a.headers(), json=dict(reversed(list(multi.items())))
        )
        assert first.status_code == second.status_code == 422 and first.json() == second.json()
        assert len(first.json()["errors"]) == error_limit
        # Invalid-input errors do not reveal whether any company/position exists.
        unknown = prefix(str(uuid4())) + "/" + str(uuid4()) + "/jd-versions"
        absent = client.post(unknown, headers=a.headers(), json=multi)
        assert absent.json() == first.json()
        anonymous = client.post(url + "/jd-versions", json=multi)
        assert anonymous.status_code == 401 and "errors" not in anonymous.json()
        denied = client.post(
            url + "/jd-versions",
            headers={**a.headers(), "Origin": "https://denied.example.invalid"},
            json=multi,
        )
        assert denied.status_code == 403 and denied.json()["code"] == "ORIGIN_DENIED"
        assert state(w, a.tenant) == before
