"""Execute candidate migration on owned empty/populated predecessor databases."""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from candidate_fixture import legacy_candidate_fixture, legacy_policy_command
from conftest import AuthWorkspace, make_workspace
from cv_api import candidates, companies, positions
from cv_foundation import database
from psycopg import sql
from sqlalchemy import URL, create_engine
from sqlalchemy.pool import NullPool


def snapshots(workspace: AuthWorkspace) -> dict[str, Any]:
    with workspace.connect() as db:
        result = {}
        for table in (
            "candidate",
            "privacy_scope",
            "contact_revision",
            "policy_version",
            "auth_command",
            "auth_audit",
            "auth_grant_revision",
        ):
            row = db.execute(
                # Exact source-owned table allowlist; all records are synthetic in
                # this individually created fixture, never a runtime SQL input.
                sql.SQL(
                    "SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text),"
                    "'[]'::jsonb) FROM {} x"
                ).format(sql.Identifier("cv", table))
            ).fetchone()
            assert row is not None
            result[table] = row[0]
        return result


def upgrade(workspace: AuthWorkspace) -> None:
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
            config.attributes.update(connection=connection, direction="upgrade")
            # This retained case proves the original 0035 -> 0036 boundary.
            # The separate limits suite owns the subsequent 0036 -> 0037 step.
            command.upgrade(config, "0036_candidate_consent")
    finally:
        engine.dispose()


@pytest.mark.parametrize("populated", [False, True])
def test_candidate_forward_upgrade_preserves_exact_prior_rows(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    populated: bool,
) -> None:
    root = Path(__file__).resolve().parents[2]
    frozen = json.loads((root / "contracts/migration-state-project-audit-utf8.json").read_bytes())[
        "files_sha256"
    ]
    for name, digest in frozen.items():
        assert hashlib.sha256((root / name).read_bytes()).hexdigest() == digest
    with make_workspace(
        pytestconfig, monkeypatch, "local", tmp_path, migration_revision="0035_rubric_utf8_terms"
    ) as workspace:
        if populated:
            fixture = legacy_candidate_fixture(workspace)
            authority, body = fixture.authority, fixture.body
            legacy_key = str(uuid4())
            legacy_request = {
                "kind": "purpose",
                "version": "synthetic-legacy-upgrade-replay",
                "expires_at": (datetime.now(UTC) + timedelta(minutes=15)).isoformat(),
                "definition": {
                    "synthetic_only": True,
                    "production_approval": False,
                    "clock": "database-utc",
                    "description": "SYNTHETIC legacy policy command",
                },
            }
            legacy = legacy_policy_command(
                workspace, authority.token, "policy-activate", legacy_key, legacy_request
            )
            legacy_policy_id = legacy["policy_id"]
            person, scope, contact = uuid4(), uuid4(), uuid4()
            with workspace.connect() as db:
                db.execute(
                    "INSERT INTO cv.candidate VALUES(%s,%s,1,NULL)", (authority.tenant, person)
                )
                db.execute(
                    "INSERT INTO cv.privacy_scope(tenant_id,id,candidate_id,"
                    "purpose_id,privacy_epoch,"
                    "source_policy_id,consent_policy_id,retention_policy_id,erasure_policy_id,resource_policy_id,"
                    "consent_at,consent_expires_at,revoked_at,synthetic) VALUES("
                    "%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,clock_timestamp(),%s,NULL,true)",
                    (
                        authority.tenant,
                        scope,
                        person,
                        authority.purpose,
                        uuid4(),
                        body["source_policy_id"],
                        body["consent_policy_id"],
                        body["retention_policy_id"],
                        body["erasure_policy_id"],
                        body["resource_policy_id"],
                        body["consent_expires_at"],
                    ),
                )
                db.execute(
                    "INSERT INTO cv.contact_revision VALUES(%s,%s,%s,1,%s,%s,%s,%s)",
                    (
                        authority.tenant,
                        scope,
                        contact,
                        body["display_name"],
                        body["email"],
                        body["phone"],
                        authority.user,
                    ),
                )
        before = snapshots(workspace)
        assert bool(before["candidate"]) is populated
        upgrade(workspace)
        assert snapshots(workspace) == before
        with workspace.connect() as db:
            assert db.execute("SELECT version_num FROM alembic_version").fetchone() == (
                "0036_candidate_consent",
            )
            assert db.execute("SELECT count(*) FROM cv.candidate_context").fetchone() == (0,)
            assert db.execute("SELECT count(*) FROM cv.candidate_change").fetchone() == (0,)
            # New source/consent assertions are not invented for historical rows.
            assert db.execute(
                "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
                "WHERE n.nspname='cv' AND c.relname IN ('candidate_context','candidate_assertion',"
                "'candidate_normalization','candidate_change','candidate_command') "
                "AND c.relrowsecurity AND c.relforcerowsecurity"
            ).fetchone() == (5,)
        for module in (database, companies, positions, candidates):
            monkeypatch.setattr(module, "SCHEMA_REVISION", "0036_candidate_consent")
        if populated:
            replay = legacy_policy_command(
                workspace, authority.token, "policy-activate", legacy_key, legacy_request
            )
            assert replay["policy_id"] == legacy_policy_id
            assert snapshots(workspace) == before
    for name, digest in frozen.items():
        assert hashlib.sha256((root / name).read_bytes()).hexdigest() == digest
