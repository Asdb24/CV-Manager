"""Normal operator configuration and preservation; owned disposable fixtures only."""

from __future__ import annotations

import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from alembic import command
from alembic.config import Config
from candidate_fixture import (
    CandidateFixture,
    LegacyCandidateFixture,
    candidate_fixture,
    legacy_candidate_command,
    legacy_candidate_fixture,
)
from conftest import AuthWorkspace, make_workspace
from cv_api import candidates, companies, positions
from cv_api.authentication import Authentication
from cv_api.candidates import CandidateError, Candidates
from cv_foundation import database
from cv_foundation.candidate_contracts import CandidateCreate, candidate_constraints
from cv_foundation.settings import Resources
from psycopg import sql
from psycopg.types.json import Jsonb
from sqlalchemy import URL, create_engine
from sqlalchemy.exc import DBAPIError
from sqlalchemy.pool import NullPool

from scripts import phase11_configure_limits as limits_operator

HEAD = "0037_candidate_limits"
PREDECESSOR = "0036_candidate_consent"
WRITE_SIGNATURE = "(text,uuid,integer,uuid,uuid,jsonb,jsonb)"


def definition(workspace: AuthWorkspace) -> dict[str, Any]:
    return candidate_constraints(workspace.settings.resources).model_dump()


def alternative(workspace: AuthWorkspace) -> Resources:
    original = workspace.settings.resources
    return Resources.model_validate(
        {
            **original.model_dump(),
            "policy_version": original.policy_version + ".next",
            "candidate_page_size": original.candidate_max_page_size
            if original.candidate_page_size != original.candidate_max_page_size
            else 1,
        }
    )


def configure(workspace: AuthWorkspace, expected: int, value: object) -> int:
    with workspace.connect("cv_migrator") as connection:
        result = connection.execute(
            "SELECT cv.candidate_configure_limits(%s,%s,%s)",
            (workspace.instance_id, expected, Jsonb(value)),
        ).fetchone()
        assert result is not None
        return int(result[0])


def revisions(workspace: AuthWorkspace) -> list[Any]:
    with workspace.connect() as connection:
        return connection.execute(
            "SELECT to_jsonb(r) FROM cv.candidate_limit_revision r ORDER BY revision"
        ).fetchall()


def business(workspace: AuthWorkspace) -> dict[str, Any]:
    result = {}
    with workspace.connect() as connection:
        for table in (
            "candidate",
            "privacy_scope",
            "contact_revision",
            "candidate_context",
            "candidate_assertion",
            "candidate_normalization",
            "candidate_change",
            "candidate_command",
            "policy_version",
            "policy_revocation",
            "auth_command",
            "auth_audit",
            "auth_grant_revision",
            "candidate_profile_v2",
            "candidate_legacy_lineage_v2",
            "candidate_change_v2",
            "command_result_v2",
        ):
            if table.endswith("_v2") and connection.execute(
                "SELECT to_regclass(%s)", ("cv." + table,)
            ).fetchone() == (None,):
                continue
            row = connection.execute(
                sql.SQL(
                    "SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text),"
                    "'[]'::jsonb) FROM {} x"
                ).format(sql.Identifier("cv", table))
            ).fetchone()
            assert row is not None
            result[table] = row[0]
    return result


def installed(
    workspace: AuthWorkspace, fixture: CandidateFixture | LegacyCandidateFixture
) -> dict[str, Any]:
    with workspace.connect("cv_runtime") as connection:
        connection.execute(
            "SELECT cv.auth_bind(%s,%s)", (workspace.instance_id, fixture.authority.token)
        )
        row = connection.execute("SELECT cv.candidate_installed_limits()").fetchone()
        assert row is not None
        connection.execute("SET CONSTRAINTS ALL IMMEDIATE")
        connection.execute("SELECT cv.auth_validate_transaction()")
        return dict(row[0])


def service(workspace: AuthWorkspace, resources: Resources) -> Candidates:
    return Candidates(
        Authentication(database.configured_database(workspace.settings), workspace.settings),
        resources,
    )


def advance(workspace: AuthWorkspace, target: str, *, direction: str = "upgrade") -> None:
    engine = create_engine(
        URL.create(
            "postgresql+psycopg",
            username="cv_migrator",
            password=workspace.credentials["cv_migrator"],
            host=workspace.configuration.host,
            port=workspace.configuration.port,
            database=workspace.configuration.database,
        ),
        poolclass=NullPool,
        hide_parameters=True,
    )
    try:
        with engine.begin() as connection:
            config = Config("apps/api/alembic.ini")
            config.attributes.update(connection=connection, direction=direction)
            if direction == "upgrade":
                command.upgrade(config, target)
            else:
                command.downgrade(config, target)
    finally:
        engine.dispose()


def test_operator_noop_append_conflict_and_rollback(workspace: AuthWorkspace) -> None:
    first = revisions(workspace)
    assert len(first) == 1 and first[0][0]["definition"] == definition(workspace)
    assert first[0][0]["configured_by"] == "cv_migrator"
    before = business(workspace)
    assert configure(workspace, 0, definition(workspace)) == 1
    assert revisions(workspace) == first
    changed = candidate_constraints(alternative(workspace)).model_dump()
    with pytest.raises(psycopg.Error) as conflict:
        configure(workspace, 0, changed)
    assert conflict.value.sqlstate == "P1103" and revisions(workspace) == first
    with workspace.connect("cv_migrator") as connection:
        assert connection.execute(
            "SELECT cv.candidate_configure_limits(%s,1,%s)",
            (workspace.instance_id, Jsonb(changed)),
        ).fetchone() == (2,)
        connection.rollback()
    assert revisions(workspace) == first
    assert configure(workspace, 1, changed) == 2
    after = revisions(workspace)
    assert len(after) == 2 and after[0] == first[0] and after[1][0]["definition"] == changed
    assert configure(workspace, 0, changed) == 2
    assert revisions(workspace) == after and business(workspace) == before


@pytest.mark.parametrize(
    "invalid",
    [
        "sql_null",
        "json_null",
        "array",
        "missing",
        "extra",
        "version_null",
        "version_empty",
        "version_number",
        "string",
        "boolean",
        "null",
        "fraction",
        "decimal_integer",
        "zero",
        "negative",
        "integer_overflow",
        "page_order",
        "duplicate_order",
    ],
)
def test_operator_rejects_invalid_definition_without_rows(
    workspace: AuthWorkspace, invalid: str
) -> None:
    value: Any = definition(workspace)
    changes: dict[str, Any] = {
        "version_null": None,
        "version_empty": "",
        "version_number": 1,
        "string": "1",
        "boolean": True,
        "null": None,
        "fraction": 1.5,
        "decimal_integer": 1.0,
        "zero": 0,
        "negative": -1,
        "integer_overflow": 2147483648,
    }
    if invalid == "sql_null":
        parameter: Any = None
    else:
        if invalid == "json_null":
            value = None
        elif invalid == "array":
            value = []
        elif invalid == "missing":
            del value["phone_characters"]
        elif invalid == "extra":
            value["unexpected"] = 1
        elif invalid == "page_order":
            value["page_size"] = value["max_page_size"] + 1
        elif invalid == "duplicate_order":
            value["duplicate_limit"] = value["max_page_size"] + 1
        else:
            value["version" if invalid.startswith("version_") else "phone_characters"] = changes[
                invalid
            ]
        parameter = Jsonb(value)
    before, history = business(workspace), revisions(workspace)
    with workspace.connect("cv_migrator") as connection:
        with pytest.raises(psycopg.Error) as caught:
            connection.execute(
                "SELECT cv.candidate_configure_limits(%s,1,%s)",
                (workspace.instance_id, parameter),
            )
    assert caught.value.sqlstate == "P1107"
    assert revisions(workspace) == history and business(workspace) == before


@pytest.mark.parametrize(
    "identity", ["wrong_instance", "null_instance", "negative_revision", "null_revision"]
)
def test_operator_identity_and_revision_inputs(workspace: AuthWorkspace, identity: str) -> None:
    instance = (
        str(uuid4())
        if identity == "wrong_instance"
        else None
        if identity == "null_instance"
        else workspace.instance_id
    )
    expected = None if identity == "null_revision" else -1 if identity == "negative_revision" else 1
    history = revisions(workspace)
    with workspace.connect("cv_migrator") as connection:
        with pytest.raises(psycopg.Error) as caught:
            connection.execute(
                "SELECT cv.candidate_configure_limits(%s,%s,%s)",
                (instance, expected, Jsonb(definition(workspace))),
            )
    assert caught.value.sqlstate == "P1107" and revisions(workspace) == history


def test_permissions_catalog_and_immutable_configuration(workspace: AuthWorkspace) -> None:
    history = revisions(workspace)
    with workspace.connect() as connection:
        assert connection.execute(
            "SELECT relrowsecurity,relforcerowsecurity FROM pg_class "
            "WHERE oid='cv.candidate_limit_revision'::regclass"
        ).fetchone() == (True, True)
        policies = connection.execute(
            "SELECT cmd,roles::text FROM pg_policies WHERE schemaname='cv' "
            "AND tablename='candidate_limit_revision' ORDER BY cmd"
        ).fetchall()
        assert policies == [("INSERT", "{cv_guard}"), ("SELECT", "{cv_guard}")]
        for role in ("cv_runtime", "cv_public", "cv_probe"):
            assert connection.execute(
                "SELECT has_function_privilege(%s,%s,'EXECUTE'),"
                "has_function_privilege(%s,%s,'EXECUTE')",
                (
                    role,
                    "cv.candidate_configure_limits(uuid,integer,jsonb)",
                    role,
                    "cv.candidate_write_0036" + WRITE_SIGNATURE,
                ),
            ).fetchone() == (False, False)
        assert connection.execute(
            "SELECT has_function_privilege('cv_migrator',"
            "'cv.candidate_configure_limits(uuid,integer,jsonb)','EXECUTE'),"
            "has_function_privilege('cv_runtime','cv.candidate_installed_limits()','EXECUTE')"
        ).fetchone() == (True, True)
        assert connection.execute(
            "SELECT has_table_privilege('cv_guard','cv.candidate_limit_revision','SELECT'),"
            "has_table_privilege('cv_guard','cv.candidate_limit_revision','INSERT'),"
            "has_table_privilege('cv_guard','cv.candidate_limit_revision','UPDATE'),"
            "has_table_privilege('cv_guard','cv.candidate_limit_revision','DELETE')"
        ).fetchone() == (True, True, False, False)
    for role in ("cv_runtime", "cv_public"):
        with workspace.connect(role) as connection:
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                connection.execute("SELECT * FROM cv.candidate_limit_revision")
            connection.rollback()
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                connection.execute(
                    "SELECT cv.candidate_configure_limits(%s,1,%s)",
                    (workspace.instance_id, Jsonb(definition(workspace))),
                )
    for statement in (
        "UPDATE cv.candidate_limit_revision SET configured_at=clock_timestamp()",
        "DELETE FROM cv.candidate_limit_revision",
        "TRUNCATE cv.candidate_limit_revision",
    ):
        with workspace.connect() as connection:
            with pytest.raises(psycopg.errors.CheckViolation):
                connection.execute(statement)
    assert revisions(workspace) == history


def test_authenticated_definition_and_api_compatibility(workspace: AuthWorkspace) -> None:
    fixture = candidate_fixture(workspace)
    authority = fixture.authority
    with workspace.connect("cv_runtime") as connection:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            connection.execute("SELECT cv.candidate_installed_limits()")
    assert installed(workspace, fixture) == {"revision": 1, "definition": definition(workspace)}
    original_api = service(workspace, workspace.settings.resources)
    result = original_api.command(
        "create", authority.token, uuid4(), CandidateCreate.model_validate(fixture.body)
    )
    before = business(workspace)
    changed_resources = alternative(workspace)
    changed = candidate_constraints(changed_resources).model_dump()
    assert configure(workspace, 1, changed) == 2
    assert installed(workspace, fixture) == {"revision": 2, "definition": changed}
    with workspace.connect("cv_runtime") as connection:
        connection.execute("SELECT cv.auth_bind(%s,%s)", (workspace.instance_id, authority.token))
        with pytest.raises(psycopg.Error) as stale_configuration:
            connection.execute(
                "SELECT cv.candidate_write_v2('create',NULL,NULL,%s,%s,%s)",
                (
                    uuid4(),
                    Jsonb({k: v for k, v in fixture.body.items() if k != "purpose_id"}),
                    Jsonb(definition(workspace)),
                ),
            )
    assert stale_configuration.value.sqlstate == "P1107" and business(workspace) == before
    with workspace.connect("cv_runtime") as connection:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            connection.execute(
                "SELECT cv.candidate_write_0036('create',NULL,NULL,%s,%s,%s,%s)",
                (
                    uuid4(),
                    uuid4(),
                    Jsonb({k: v for k, v in fixture.body.items() if k != "purpose_id"}),
                    Jsonb(changed),
                ),
            )
    path = "/staff/v1/candidates/" + str(result.candidate.id)
    response = workspace.client.get(path, headers=authority.headers())
    assert response.status_code == 503
    assert response.json()["code"] == "CANDIDATE_CONFIGURATION_INVALID"
    assert "definition" not in response.text and "input" not in response.json()
    denied = workspace.client.post(
        "/staff/v1/candidates", headers=authority.headers(), json=fixture.body
    )
    assert denied.status_code == 503 and business(workspace) == before
    compatible_api = service(workspace, changed_resources)
    assert compatible_api.get(authority.token, result.candidate.id) == result.candidate
    second = compatible_api.command(
        "create", authority.token, uuid4(), CandidateCreate.model_validate(fixture.body)
    )
    assert second.candidate.id != result.candidate.id
    assert workspace.client.get("/auth/v1/session", headers=authority.headers()).status_code == 200
    assert configure(workspace, 2, definition(workspace)) == 3
    assert original_api.get(authority.token, result.candidate.id) == result.candidate
    rows = revisions(workspace)
    assert len(rows) == 3 and rows[0][0]["definition"] == rows[2][0]["definition"]


def test_installation_lock_and_concurrent_identical_configuration(workspace: AuthWorkspace) -> None:
    fixture = candidate_fixture(workspace)
    changed = candidate_constraints(alternative(workspace)).model_dump()
    first = revisions(workspace)
    with workspace.connect("cv_runtime") as reader:
        reader.execute(
            "SELECT cv.auth_bind(%s,%s)", (workspace.instance_id, fixture.authority.token)
        )
        assert reader.execute("SELECT cv.candidate_installed_limits()").fetchone() is not None
        with workspace.connect("cv_migrator") as operator:
            # Test-owned short lock deadline, never a product operational default.
            operator.execute("SET LOCAL lock_timeout='50ms'")
            with pytest.raises(psycopg.errors.LockNotAvailable):
                operator.execute(
                    "SELECT cv.candidate_configure_limits(%s,1,%s)",
                    (workspace.instance_id, Jsonb(changed)),
                )
        reader.execute("SET CONSTRAINTS ALL IMMEDIATE")
        reader.execute("SELECT cv.auth_validate_transaction()")
    assert revisions(workspace) == first
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: configure(workspace, 1, changed), (1, 2)))
    assert results == [2, 2]
    rows = revisions(workspace)
    assert len(rows) == 2 and rows[0] == first[0]


def test_operator_cli_noop_changed_settings_and_committed_readback(
    workspace: AuthWorkspace,
) -> None:
    fixture = candidate_fixture(workspace)
    first, before = revisions(workspace), business(workspace)
    same = limits_operator.configure(
        workspace.configuration, workspace.settings, UUID(workspace.instance_id), 0
    )
    assert same["code"] == "CANDIDATE_LIMITS_CONFIGURED"
    assert same["revision"] == 1 and same["committed_readback"] is True
    assert (
        same["definition_sha256"]
        == hashlib.sha256(
            json.dumps(definition(workspace), sort_keys=True, separators=(",", ":")).encode()
        ).hexdigest()
    )
    assert revisions(workspace) == first and business(workspace) == before
    changed_resources = alternative(workspace)
    changed_settings = workspace.settings.model_copy(update={"resources": changed_resources})
    changed = limits_operator.configure(
        workspace.configuration, changed_settings, UUID(workspace.instance_id), 1
    )
    assert changed["revision"] == 2 and changed["committed_readback"] is True
    rows = revisions(workspace)
    assert len(rows) == 2 and rows[0] == first[0]
    assert rows[1][0]["definition"] == candidate_constraints(changed_resources).model_dump()
    assert business(workspace) == before
    with pytest.raises(CandidateError) as mismatch:
        with service(workspace, workspace.settings.resources).transaction(fixture.authority.token):
            pytest.fail("Mismatched configuration must refuse before candidate business SQL")
    assert mismatch.value.status == 503
    assert mismatch.value.record.code == "CANDIDATE_CONFIGURATION_INVALID"
    with service(workspace, changed_resources).transaction(fixture.authority.token) as tx:
        current = tx.execute("SELECT cv.candidate_installed_limits()").fetchone()
        assert current is not None and current[0]["revision"] == 2
    assert (
        limits_operator.configure(
            workspace.configuration, changed_settings, UUID(workspace.instance_id), 0
        )
        == changed
    )
    assert revisions(workspace) == rows and business(workspace) == before


@pytest.mark.parametrize("wrong", ["target", "instance"])
def test_operator_cli_refuses_wrong_target_or_instance_before_writes(
    workspace: AuthWorkspace, wrong: str
) -> None:
    before, rows = business(workspace), revisions(workspace)
    # The different target is rejected before any connection to it is attempted.
    configuration = (
        workspace.configuration.model_copy(
            update={"database": workspace.configuration.database + "_wrong"}
        )
        if wrong == "target"
        else workspace.configuration
    )
    instance = uuid4() if wrong == "instance" else UUID(workspace.instance_id)
    with pytest.raises(limits_operator.ConfigurationError) as caught:
        limits_operator.configure(configuration, workspace.settings, instance, 1)
    assert str(caught.value) == (
        "CANDIDATE_LIMITS_TARGET_MISMATCH"
        if wrong == "target"
        else "CANDIDATE_LIMITS_INSTANCE_MISMATCH"
    )
    assert revisions(workspace) == rows and business(workspace) == before


def test_current_role_cutover_refuses_down_and_preserves_configuration(
    workspace: AuthWorkspace,
) -> None:
    before, rows = business(workspace), revisions(workspace)
    with pytest.raises(DBAPIError, match="FORWARD_ONLY_ROLE_AUTHORITY"):
        advance(workspace, PREDECESSOR, direction="downgrade")
    assert revisions(workspace) == rows and business(workspace) == before
    with workspace.connect() as connection:
        assert connection.execute("SELECT version_num FROM alembic_version").fetchone() == (
            database.SCHEMA_REVISION,
        )


def test_down_refuses_configuration_history(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    # Preserve the original0037 guard proof on its actual schema. Current0040
    # refuses earlier in its own forward-only migration, tested separately above.
    with make_workspace(
        pytestconfig, monkeypatch, "local", tmp_path, migration_revision=HEAD
    ) as workspace:
        before, rows = business(workspace), revisions(workspace)
        assert rows
        with pytest.raises(DBAPIError, match="FORWARD_ONLY_CANDIDATE_CONFIGURATION"):
            advance(workspace, PREDECESSOR, direction="downgrade")
        assert revisions(workspace) == rows and business(workspace) == before
        with workspace.connect() as connection:
            assert connection.execute("SELECT version_num FROM alembic_version").fetchone() == (
                HEAD,
            )


@pytest.mark.parametrize("populated", [False, True])
def test_forward_configuration_upgrade_preserves_0036_and_requires_installation(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    populated: bool,
) -> None:
    with make_workspace(
        pytestconfig, monkeypatch, "local", tmp_path, migration_revision=PREDECESSOR
    ) as workspace:
        fixture = legacy_candidate_fixture(workspace)
        authority, key = fixture.authority, uuid4()
        candidate_dto = CandidateCreate.model_validate(
            {k: v for k, v in fixture.body.items() if k != "purpose_id"}
        )
        payload = candidate_dto.model_dump(mode="json", exclude={"purpose_id", "expected_revision"})
        old_result = None
        if populated:
            with workspace.connect("cv_runtime") as connection:
                connection.execute(
                    "SELECT cv.auth_bind(%s,%s)", (workspace.instance_id, authority.token)
                )
                row = connection.execute(
                    "SELECT cv.candidate_write_v1('create',NULL,NULL,%s,%s,%s,%s)",
                    (authority.purpose, key, Jsonb(payload), Jsonb(definition(workspace))),
                ).fetchone()
                assert row is not None
                old_result = row[0]
                connection.execute("SET CONSTRAINTS ALL IMMEDIATE")
                connection.execute("SELECT cv.auth_validate_transaction()")
        before = business(workspace)
        assert bool(before["candidate"]) is populated
        old_receipts = before["candidate_command"]
        assert len(old_receipts) == int(populated)
        if populated:
            assert old_receipts[0]["operation_key"] == str(key)

        def assert_preserved() -> None:
            current = business(workspace)
            assert current["candidate_command"] == old_receipts
            assert current == before
            assert (
                candidate_dto.model_dump(mode="json", exclude={"purpose_id", "expected_revision"})
                == payload
            )

        with workspace.connect() as connection:
            old_source = connection.execute(
                "SELECT prosrc FROM pg_proc WHERE oid=%s::regprocedure",
                ("cv.candidate_write_v1" + WRITE_SIGNATURE,),
            ).fetchone()
        advance(workspace, HEAD)
        assert_preserved()
        assert revisions(workspace) == []
        with workspace.connect() as connection:
            assert connection.execute("SELECT version_num FROM alembic_version").fetchone() == (
                HEAD,
            )
            assert (
                connection.execute(
                    "SELECT prosrc FROM pg_proc WHERE oid=%s::regprocedure",
                    ("cv.candidate_write_0036" + WRITE_SIGNATURE,),
                ).fetchone()
                == old_source
            )
        for module in (database, candidates, companies, positions, limits_operator):
            monkeypatch.setattr(module, "SCHEMA_REVISION", HEAD)
        missing = workspace.client.get(
            "/staff/v1/candidates/" + str(uuid4()),
            headers=authority.headers(),
        )
        assert missing.status_code == 503
        assert missing.json()["code"] == "CANDIDATE_CONFIGURATION_INVALID"
        with workspace.connect("cv_runtime") as connection:
            connection.execute(
                "SELECT cv.auth_bind(%s,%s)", (workspace.instance_id, authority.token)
            )
            with pytest.raises(psycopg.Error) as caught:
                connection.execute("SELECT cv.candidate_installed_limits()")
        assert caught.value.sqlstate == "P1107"
        assert_preserved()
        initial = limits_operator.configure(
            workspace.configuration, workspace.settings, UUID(workspace.instance_id), 0
        )
        assert initial["revision"] == 1 and initial["committed_readback"] is True
        assert revisions(workspace)[0][0]["definition"] == definition(workspace)
        assert_preserved()
        if old_result is not None:
            replay = legacy_candidate_command(workspace, fixture, "create", str(key), payload)
            assert replay["replayed"] and replay["candidate"]["id"] == old_result["candidate"]["id"]
            assert_preserved()
            with pytest.raises(psycopg.Error) as conflict:
                legacy_candidate_command(
                    workspace,
                    fixture,
                    "create",
                    str(key),
                    {**payload, "source_kind": "candidate_provided"},
                )
            assert conflict.value.sqlstate == "P1105"
            assert_preserved()
        with pytest.raises(RuntimeError, match="POPULATED_DOWNGRADE_FORBIDDEN"):
            advance(workspace, PREDECESSOR, direction="downgrade")
        assert len(revisions(workspace)) == 1
        assert_preserved()
        with workspace.connect() as connection:
            assert connection.execute("SELECT version_num FROM alembic_version").fetchone() == (
                HEAD,
            )
