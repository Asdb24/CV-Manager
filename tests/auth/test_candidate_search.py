"""P11-R1 contact search and forward-history regressions on owned synthetic databases."""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from candidate_fixture import (
    CandidateFixture,
    candidate_fixture,
    legacy_candidate_command,
    legacy_candidate_fixture,
)
from conftest import AuthWorkspace, make_workspace
from cv_api import candidates, companies, positions
from cv_api.candidates import CandidateError
from cv_foundation import database
from cv_foundation.candidate_contracts import candidate_constraints
from psycopg import sql
from psycopg.types.json import Jsonb
from test_candidate_limits_configuration import advance, business, service

from scripts import phase11_configure_limits as limits_operator

HEAD = "0038_candidate_search"
PREDECESSOR = "0037_candidate_limits"
PREFIX = "/staff/v1/candidates"
PHONE = "+84 (00) 123-456"
CANONICAL = "+8400123456"


def snapshot(workspace: AuthWorkspace) -> dict[str, Any]:
    result = business(workspace)
    with workspace.connect() as connection:
        for table in ("candidate_limit_revision", "audit_event", "application", "evaluation"):
            row = connection.execute(
                sql.SQL(
                    "SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text),"
                    "'[]'::jsonb) FROM {} x"
                ).format(sql.Identifier("cv", table))
            ).fetchone()
            assert row is not None
            result[table] = row[0]
    return result


def create(workspace: AuthWorkspace, fixture: CandidateFixture, **changes: Any) -> dict[str, Any]:
    response = workspace.client.post(
        PREFIX, headers=fixture.authority.headers(), json={**fixture.body, **changes}
    )
    assert response.status_code == 201, response.json().get("code")
    return dict(response.json()["candidate"])


def http_page(
    workspace: AuthWorkspace,
    fixture: CandidateFixture,
    term: str,
    *,
    after: str | None = None,
    limit: int = 1,
    archived: bool = False,
) -> dict[str, Any]:
    response = workspace.client.get(
        PREFIX,
        headers=fixture.authority.headers(),
        params={
            "q": term,
            "limit": limit,
            "include_archived": "true" if archived else "false",
            **({"after": after} if after else {}),
        },
    )
    assert response.status_code == 200, response.json().get("code")
    return dict(response.json())


def sql_page(
    workspace: AuthWorkspace,
    fixture: CandidateFixture,
    term: str,
    *,
    after: str | None = None,
    limit: int = 1,
    archived: bool = False,
) -> dict[str, Any]:
    with workspace.connect("cv_runtime") as connection:
        connection.execute(
            "SELECT cv.auth_bind(%s,%s)", (workspace.instance_id, fixture.authority.token)
        )
        row = connection.execute(
            "SELECT cv.candidate_page_v2(%s,%s,%s,%s,%s)",
            (
                after,
                term,
                archived,
                limit,
                Jsonb(candidate_constraints(workspace.settings.resources).model_dump()),
            ),
        ).fetchone()
        assert row is not None
        connection.execute("SET CONSTRAINTS ALL IMMEDIATE")
        connection.execute("SELECT cv.auth_validate_transaction()")
        return dict(row[0])


def matches(
    workspace: AuthWorkspace,
    fixture: CandidateFixture,
    term: str,
    expected: list[str],
    *,
    archived: bool = False,
) -> None:
    # Both paths traverse real keyset pages, final authorization and commit.
    for read in (http_page, sql_page):
        found: list[str] = []
        after = None
        for _ in range(len(expected) + 1):
            page = read(workspace, fixture, term, after=after, archived=archived)
            found.extend(item["id"] for item in page["items"])
            after = page["next_after"]
            if after is None:
                break
        assert after is None and found == sorted(expected)


@pytest.mark.parametrize("realm", ["local", "server"])
def test_displayed_phone_roundtrip_multiple_people_and_keyset(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    realm: str,
) -> None:
    # Actual before-fix proof: reviewer independent-risk-06, source08,
    # 20261025T113858401572Z-aa1ecbfbbb309da0. Do not repeat that failed run here.
    with make_workspace(pytestconfig, monkeypatch, realm, tmp_path) as workspace:
        fixture = candidate_fixture(workspace)
        first = create(
            workspace, fixture, display_name="SYNTHETIC phone A", email=None, phone=PHONE
        )
        second = create(
            workspace, fixture, display_name="SYNTHETIC phone B", email=None, phone=PHONE
        )
        assert first["id"] != second["id"] and first["phone"] == second["phone"] == PHONE
        before = snapshot(workspace)
        for term in (
            PHONE,
            CANONICAL,
            "+84.00.123-456",
            "＋８４（００）１２３－４５６",
            "00123456",
        ):
            matches(workspace, fixture, term, [first["id"], second["id"]])
        duplicate = workspace.client.get(
            PREFIX + "/" + first["id"] + "/duplicates",
            headers=fixture.authority.headers(),
        )
        assert duplicate.status_code == 200
        assert [item["id"] for item in duplicate.json()["items"]] == [second["id"]]
        assert duplicate.json()["items"][0]["matched_fields"] == ["phone"]
        assert duplicate.json()["automatic_merge"] is False
        assert snapshot(workspace) == before
        assert len(before["candidate"]) == 2
        assert before["application"] == before["evaluation"] == []
        assert {item["phone_key"] for item in before["candidate_normalization"]} == {CANONICAL}
        assert {item["revision"] for item in before["candidate_profile_v2"]} == {1}
        archived_response = workspace.client.post(
            PREFIX + "/" + first["id"] + "/archive",
            headers=fixture.authority.headers(),
            json={
                "expected_revision": 1,
                "reason": "Synthetic operational removal",
            },
        )
        assert archived_response.status_code == 200
        removed = snapshot(workspace)
        matches(workspace, fixture, PHONE, [second["id"]])
        matches(workspace, fixture, PHONE, [first["id"], second["id"]], archived=True)
        assert snapshot(workspace) == removed


def test_literal_name_email_phone_punctuation_and_empty_phone_form(
    workspace: AuthWorkspace,
) -> None:
    fixture = candidate_fixture(workspace)
    name = create(
        workspace, fixture, display_name="SYNTHETIC name%_\\ (A-B)", email=None, phone=PHONE
    )
    email = create(
        workspace, fixture, display_name="Mail holder", email="mail%_\\@example.invalid", phone=None
    )
    phone = create(
        workspace, fixture, display_name="Phone holder", email=None, phone="+83%_\\ (00)-567"
    )
    create(workspace, fixture, display_name="Ordinary holder", email=None, phone="+82 (00) 765-432")
    before = snapshot(workspace)
    for term in ("%", "_", "\\"):
        matches(workspace, fixture, term, [name["id"], email["id"], phone["id"]])
    matches(workspace, fixture, "name%_\\", [name["id"]])
    matches(workspace, fixture, "mail%_\\", [email["id"]])
    matches(workspace, fixture, "+83%_\\ (00)-567", [phone["id"]])
    matches(workspace, fixture, "(A-B)", [name["id"]])
    matches(workspace, fixture, "-", [name["id"]])
    matches(workspace, fixture, "().-", [])
    assert snapshot(workspace) == before


def foreign_phone_overlap(
    workspace: AuthWorkspace, fixture: CandidateFixture, source: dict[str, Any]
) -> str:
    """Explicit administrator-owned foreign-tenant seed, never runtime onboarding."""
    foreign, person, scope, contact = (str(uuid4()) for _ in range(4))
    authority = fixture.authority
    with workspace.connect() as connection:
        connection.execute(
            "INSERT INTO cv.agency(id,realm_key,name) VALUES(%s,%s,'SYNTHETIC search foreign')",
            (foreign, foreign),
        )

        def copy(
            table: str, patch: dict[str, str], condition: str, parameters: tuple[Any, ...]
        ) -> None:
            # Table names and predicates are fixed source-owned fixture calls below.
            connection.execute(
                sql.SQL(
                    "INSERT INTO cv.{} SELECT (jsonb_populate_record(NULL::cv.{},"
                    "to_jsonb(x)||%s)).* FROM cv.{} x WHERE "
                ).format(*(sql.Identifier(table) for _ in range(3)))
                + sql.SQL(condition),
                (Jsonb(patch), *parameters),
            )

        local = (authority.tenant,)
        copy("staff_user", {"tenant_id": foreign}, "tenant_id=%s", local)
        copy("membership", {"tenant_id": foreign}, "tenant_id=%s", local)
        copy("policy_version", {"tenant_id": foreign}, "tenant_id=%s", local)
        copy(
            "candidate",
            {"tenant_id": foreign, "id": person},
            "tenant_id=%s AND id=%s",
            (authority.tenant, source["id"]),
        )
        copy(
            "privacy_scope",
            {
                "tenant_id": foreign,
                "id": scope,
                "candidate_id": person,
                "privacy_epoch": str(uuid4()),
            },
            "tenant_id=%s AND id=%s",
            (authority.tenant, source["scope_id"]),
        )
        scoped = (authority.tenant, source["scope_id"])
        copy(
            "contact_revision",
            {"tenant_id": foreign, "scope_id": scope, "id": contact},
            "tenant_id=%s AND scope_id=%s",
            scoped,
        )
        for table in ("candidate_assertion", "candidate_normalization"):
            copy(
                table,
                {"tenant_id": foreign, "scope_id": scope, "contact_id": contact},
                "tenant_id=%s AND scope_id=%s",
                scoped,
            )
        copy(
            "candidate_profile_v2",
            {"tenant_id": foreign, "current_scope_id": scope, "candidate_id": person},
            "tenant_id=%s AND current_scope_id=%s",
            scoped,
        )
    return person


def test_phone_overlap_does_not_disclose_foreign_tenant_or_accept_retired_authority(
    workspace: AuthWorkspace,
) -> None:
    fixture = candidate_fixture(workspace)
    authority = fixture.authority
    own = create(workspace, fixture, email=None, phone=PHONE)
    foreign = foreign_phone_overlap(workspace, fixture, own)
    before = snapshot(workspace)
    for term in (PHONE, CANONICAL):
        matches(workspace, fixture, term, [own["id"]])
        assert workspace.client.get(PREFIX, params={"q": term}).status_code == 401
        assert (
            workspace.client.get(
                PREFIX, headers=authority.headers(), params={"purpose_id": str(uuid4()), "q": term}
            ).status_code
            == 422
        )
        assert (
            workspace.client.get(
                PREFIX, headers=authority.headers(), params={"tenant_id": str(uuid4()), "q": term}
            ).status_code
            == 422
        )
    assert (
        workspace.client.get(PREFIX + "/" + foreign, headers=authority.headers()).status_code == 404
    )
    with workspace.connect("cv_runtime") as connection:
        connection.execute("SELECT cv.auth_bind(%s,%s)", (workspace.instance_id, authority.token))
        assert connection.execute(
            "SELECT count(*) FROM cv.candidate WHERE id=%s", (foreign,)
        ).fetchone() == (0,)
        connection.execute("SET CONSTRAINTS ALL IMMEDIATE")
        connection.execute("SELECT cv.auth_validate_transaction()")
    with workspace.connect("cv_public") as connection:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            connection.execute(
                "SELECT cv.candidate_page_v2(NULL,%s,false,1,%s)",
                (PHONE, Jsonb(candidate_constraints(workspace.settings.resources).model_dump())),
            )
    assert snapshot(workspace) == before


@pytest.mark.parametrize("revocation", ["withdraw", "account", "source", "expiry"])
def test_phone_search_excludes_withdrawn_expired_or_revoked_scopes(
    workspace: AuthWorkspace, revocation: str
) -> None:
    fixture = candidate_fixture(workspace)
    authority = fixture.authority
    changes: dict[str, Any] = {}
    deadline = None
    if revocation == "expiry":
        with workspace.connect() as connection:
            row = connection.execute("SELECT clock_timestamp()+interval '2 seconds'").fetchone()
            assert row is not None
            deadline = row[0]
        changes["consent_expires_at"] = deadline.isoformat()
    person = create(workspace, fixture, email=None, phone=PHONE, **changes)
    if revocation == "withdraw":
        withdrawn = workspace.client.post(
            PREFIX + "/" + person["id"] + "/withdraw",
            headers=authority.headers(),
            json={
                "expected_revision": 1,
                "reason": "Synthetic withdrawal",
            },
        )
        assert withdrawn.status_code == 200
    elif revocation == "account":
        with workspace.connect() as connection:
            connection.execute(
                "UPDATE cv.membership SET active=false WHERE (tenant_id,user_id)=(%s,%s)",
                (authority.tenant, authority.user),
            )
    elif revocation == "source":
        with workspace.connect() as connection:
            connection.execute(
                "INSERT INTO cv.policy_revocation "
                "VALUES(%s,%s,clock_timestamp(),%s,'SYNTHETIC search revocation')",
                (authority.tenant, fixture.body["source_policy_id"], authority.user),
            )
    else:
        with workspace.connect() as connection:
            connection.execute(
                "SELECT pg_sleep(GREATEST(0,EXTRACT(EPOCH FROM "
                "(%s::timestamptz-clock_timestamp()))))",
                (deadline,),
            )
            assert connection.execute("SELECT clock_timestamp()>=%s", (deadline,)).fetchone() == (
                True,
            )
    before = snapshot(workspace)
    for term in (PHONE, CANONICAL):
        if revocation == "account":
            # A disabled account has no live session left: 401 signs the desktop out.
            assert (
                workspace.client.get(
                    PREFIX,
                    headers=authority.headers(),
                    params={"q": term},
                ).status_code
                == 401
            )
            with pytest.raises(psycopg.Error) as denied:
                sql_page(workspace, fixture, term)
            assert denied.value.sqlstate == "42501"
        elif revocation == "expiry":
            # An expired, not withdrawn profile matches exact contact only and stays masked.
            matches(workspace, fixture, term, [person["id"]])
            for read in (http_page, sql_page):
                [item] = read(workspace, fixture, term)["items"]
                assert item["consent_status"] == "expired"
                assert item["display_name"] is None
                assert item["email"] is None
                assert item["phone"] is None
        else:
            matches(workspace, fixture, term, [])
    if revocation == "expiry":
        for term in ("00123456", fixture.body["display_name"]):
            matches(workspace, fixture, term, [])
    assert snapshot(workspace) == before


def test_search_consent_is_rechecked_after_early_constraints(workspace: AuthWorkspace) -> None:
    fixture = candidate_fixture(workspace)
    create(
        workspace,
        fixture,
        email=None,
        phone=PHONE,
        consent_expires_at=(datetime.now(UTC) + timedelta(seconds=2)).isoformat(),
    )
    before = snapshot(workspace)
    api = service(workspace, workspace.settings.resources)
    with pytest.raises(CandidateError) as denied:
        with api.transaction(fixture.authority.token) as tx:
            row = tx.execute(
                "SELECT cv.candidate_page_v2(NULL,%s,false,1,%s)",
                (PHONE, Jsonb(api.constraints.model_dump())),
            ).fetchone()
            assert row is not None and len(row[0]["items"]) == 1
            tx.validate_constraints()
            tx.execute("SELECT pg_sleep(2)")
    assert denied.value.status == 403
    assert snapshot(workspace) == before


@pytest.mark.parametrize("populated", [False, True])
def test_0037_to_0038_preserves_history_limits_and_exact_command_replay(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    populated: bool,
) -> None:
    root = Path(__file__).resolve().parents[2]
    ledger_path = root / "contracts/migration-state-11-limits.json"
    ledger_bytes = ledger_path.read_bytes()
    frozen = json.loads(ledger_bytes)["files_sha256"]
    for name, digest in frozen.items():
        assert hashlib.sha256((root / name).read_bytes()).hexdigest() == digest
    with make_workspace(
        pytestconfig, monkeypatch, "local", tmp_path, migration_revision=PREDECESSOR
    ) as workspace:
        for module in (database, candidates, companies, positions, limits_operator):
            monkeypatch.setattr(module, "SCHEMA_REVISION", PREDECESSOR)
        fixture = legacy_candidate_fixture(workspace) if populated else None
        payload, person, key = None, None, uuid4()
        if fixture is not None:
            payload = {**fixture.body, "email": None, "phone": PHONE}
            original = legacy_candidate_command(workspace, fixture, "create", str(key), payload)
            person = original["candidate"]
        before = snapshot(workspace)
        assert bool(before["candidate"]) is populated
        with workspace.connect() as connection:
            writers = connection.execute(
                "SELECT proname,prosrc,proacl::text FROM pg_proc "
                "WHERE pronamespace='cv'::regnamespace "
                "AND proname IN ('candidate_write_v1','candidate_write_0036',"
                "'candidate_configure_limits',"
                "'candidate_installed_limits') ORDER BY proname"
            ).fetchall()
        advance(workspace, HEAD)
        assert snapshot(workspace) == before
        with workspace.connect() as connection:
            assert connection.execute("SELECT version_num FROM alembic_version").fetchone() == (
                HEAD,
            )
            assert (
                connection.execute(
                    "SELECT proname,prosrc,proacl::text FROM pg_proc "
                    "WHERE pronamespace='cv'::regnamespace "
                    "AND proname IN ('candidate_write_v1','candidate_write_0036',"
                    "'candidate_configure_limits',"
                    "'candidate_installed_limits') ORDER BY proname"
                ).fetchall()
                == writers
            )
        for module in (database, candidates, companies, positions, limits_operator):
            monkeypatch.setattr(module, "SCHEMA_REVISION", HEAD)
        if fixture is not None and payload is not None and person is not None:
            replay = legacy_candidate_command(workspace, fixture, "create", str(key), payload)
            assert replay["replayed"] and replay["candidate"] == person
            for term in (PHONE, CANONICAL):
                with workspace.connect("cv_runtime") as connection:
                    connection.execute(
                        "SELECT cv.auth_bind(%s,%s)",
                        (workspace.instance_id, fixture.authority.token),
                    )
                    row = connection.execute(
                        "SELECT cv.candidate_page_v1(%s,NULL,%s,false,1,%s)",
                        (
                            fixture.authority.purpose,
                            term,
                            Jsonb(candidate_constraints(workspace.settings.resources).model_dump()),
                        ),
                    ).fetchone()
                    assert row is not None and [item["id"] for item in row[0]["items"]] == [
                        person["id"]
                    ]
                    connection.execute("SET CONSTRAINTS ALL IMMEDIATE")
                    connection.execute("SELECT cv.auth_validate_transaction()")
            assert snapshot(workspace) == before

    assert ledger_path.read_bytes() == ledger_bytes
    for name, digest in frozen.items():
        assert hashlib.sha256((root / name).read_bytes()).hexdigest() == digest
