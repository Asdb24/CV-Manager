"""Transactional installation/refusal using actual immutable predecessor rows."""

from __future__ import annotations

from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pytest
from alembic import command as alembic_command
from alembic.config import Config
from conftest import AuthWorkspace, make_workspace
from cv_api.rubrics import Rubrics
from cv_foundation import database
from cv_foundation.database import Transaction
from psycopg.types.json import Jsonb
from sqlalchemy import URL, create_engine
from sqlalchemy.pool import NullPool
from test_companies import Authority, company_authority, historical_transaction
from test_rubric_sql_structure import snapshot
from test_rubrics import definition_body

from scripts.rubric_sql_observations import retain

PREDECESSOR = "0030_rubric_feature_guard"
HEAD = "0032_rubric_text_readability"


def legacy_company_create(w: AuthWorkspace, a: Authority, name: str) -> dict[str, Any]:
    bounds = w.settings.resources.model_dump(
        include={
            "company_name_characters",
            "company_location_characters",
            "company_email_characters",
            "company_phone_characters",
        }
    )
    with historical_transaction(w, a) as db:
        row = db.execute(
            "SELECT cv.company_write_v1(%s,%s,%s,%s,%s,%s,%s)",
            ("create", None, None, a.purpose, uuid4(), Jsonb({"name": name}), Jsonb(bounds)),
        ).fetchone()
        assert row is not None
        return dict(row[0]["company"])


def legacy_position_command(
    w: AuthWorkspace,
    a: Authority,
    c: str,
    p: dict[str, Any] | None,
    op: str,
    payload: dict[str, Any],
    key: UUID,
) -> dict[str, Any]:
    bounds = w.settings.resources.model_dump(
        include={"position_title_characters", "jd_content_characters", "jd_source_characters"}
    )
    with historical_transaction(w, a) as db:
        row = db.execute(
            "SELECT cv.position_write_v1(%s,%s,%s,%s,%s,%s,%s,%s)",
            (
                op,
                c,
                p["id"] if p else None,
                p["revision"] if p else None,
                a.purpose,
                key,
                Jsonb(payload),
                Jsonb(bounds),
            ),
        ).fetchone()
        assert row is not None
        return dict(row[0])


def legacy_rubric_command(
    w: AuthWorkspace,
    a: Authority,
    c: str,
    p: dict[str, Any],
    data: dict[str, Any],
    key: UUID,
    kind: str = "definition",
) -> dict[str, Any]:
    payload = {k: v for k, v in data.items() if k != "expected_revision"}
    with historical_transaction(w, a) as db:
        row = db.execute(
            "SELECT cv.rubric_write_v1(%s,%s,%s,%s,%s,%s,%s)",
            (kind, c, p["id"], data["expected_revision"], a.purpose, key, Jsonb(payload)),
        ).fetchone()
        assert row is not None
        return {**dict(row[0]), "observed_runtime_role": "cv_runtime"}


def legacy_rubric_read(
    w: AuthWorkspace, a: Authority, position: str, identity: str
) -> dict[str, Any]:
    # Current pure projection/DTO code can decode old rows; no current HTTP route
    # or v2 authorization function is presented as predecessor runtime evidence.
    with historical_transaction(w, a) as db:
        tx = Transaction(db)
        try:
            return Rubrics.rubric_record(
                tx, UUID(a.tenant), UUID(position), UUID(identity)
            ).model_dump(mode="json")
        finally:
            tx._close()


def legacy_setup_job(
    w: AuthWorkspace, a: Authority
) -> tuple[str, dict[str, Any], dict[str, Any], dict[str, Any]]:
    c = legacy_company_create(w, a, "SYNTHETIC historical rubric company")["id"]
    p = legacy_position_command(
        w, a, c, None, "create", {"title": "SYNTHETIC historical position"}, uuid4()
    )["position"]
    saved = legacy_position_command(
        w,
        a,
        c,
        p,
        "jd",
        {
            "content": "SYNTHETIC authored requirements",
            "source": "SYNTHETIC staff-authored JD",
            "status": "approved",
            "reference_date": None,
            "previous_jd_id": None,
        },
        uuid4(),
    )
    p, j = saved["position"], saved["jd"]
    source = legacy_rubric_command(
        w,
        a,
        c,
        p,
        {
            "expected_revision": p["revision"],
            "previous_id": None,
            "title": "SYNTHETIC competency source",
            "content": "SYNTHETIC authored domain requirements; not candidate facts.",
            "provenance": "SYNTHETIC staff author",
            "license": "SYNTHETIC test use only",
            "status": "approved",
        },
        uuid4(),
        kind="source",
    )
    # Frozen rubric_write_v1 returns receipt IDs, not the HTTP-projected SourceRecord.
    # Read that exact historical row under the actual predecessor authority.
    with historical_transaction(w, a) as db:
        tx = Transaction(db)
        try:
            projected = Rubrics.source_record(
                tx, UUID(a.tenant), UUID(p["id"]), UUID(source["result_id"])
            ).model_dump(mode="json")
        finally:
            tx._close()
    assert projected["id"] == source["result_id"]
    assert projected["position_id"] == p["id"] and projected["author_id"] == a.user
    assert projected["status"] == "approved"
    p["revision"] = source["position_revision"]
    return str(c), dict(p), dict(j), projected


def migrate(w: AuthWorkspace, direction: str, revision: str) -> None:
    # This suite preserves the bounded0032 installation contract. Current-head
    # upgrade/refusal is independently covered by test_project_audit_repair.py.
    revision = HEAD if revision == "head" else revision
    engine = create_engine(
        URL.create(
            "postgresql+psycopg",
            username="cv_migrator",
            password=w.credentials["cv_migrator"],
            host=w.configuration.host,
            port=w.configuration.port,
            database=w.configuration.database,
        ),
        poolclass=NullPool,
        hide_parameters=True,
    )
    try:
        with engine.begin() as connection:
            config = Config("apps/api/alembic.ini")
            config.attributes.update(connection=connection, direction=direction)
            if direction == "upgrade":
                alembic_command.upgrade(config, revision)
            else:
                alembic_command.downgrade(config, revision)
    finally:
        engine.dispose()


def catalog(w: AuthWorkspace) -> dict[str, Any]:
    with w.connect() as db:
        return {
            "revision": db.execute("SELECT version_num FROM alembic_version").fetchall(),
            "functions": db.execute(
                "SELECT p.oid::regprocedure::text,p.prosrc,p.prosecdef,p.proconfig::text,"
                "p.proacl::text,r.rolname FROM pg_proc p "
                "JOIN pg_namespace n ON n.oid=p.pronamespace "
                "JOIN pg_roles r ON r.oid=p.proowner WHERE n.nspname='cv' ORDER BY 1"
            ).fetchall(),
            "constraints": db.execute(
                "SELECT c.conrelid::regclass::text,c.conname,pg_get_constraintdef(c.oid) "
                "FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace "
                "WHERE n.nspname='cv' ORDER BY 1,2"
            ).fetchall(),
            "roles": db.execute(
                "SELECT rolname,rolsuper,rolcreaterole,rolcreatedb,rolbypassrls "
                "FROM pg_roles WHERE rolname LIKE 'cv_%' ORDER BY 1"
            ).fetchall(),
            "schema": db.execute(
                "SELECT nspacl::text FROM pg_namespace WHERE nspname='cv'"
            ).fetchall(),
        }


@pytest.mark.parametrize(
    "case",
    ["valid", "null_key", "mandatory_empty", "mandatory_kind_null", "mandatory_level_missing"],
)
def test_populated_forward_or_refused_install_preserves_all_bytes(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path, case: str
) -> None:
    with make_workspace(
        pytestconfig, monkeypatch, "local", tmp_path, migration_revision=PREDECESSOR
    ) as w:
        a = company_authority(w)
        c, p, j, s = legacy_setup_job(w, a)
        data = definition_body(p, j, s)
        data.update(status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"])
        criterion = data["definition"]["criteria"][0]
        if case == "null_key":
            criterion["key"] = None
            data["reviewed_warnings"] = [None]
        elif case == "mandatory_empty":
            criterion["mandatory"] = {}
        elif case == "mandatory_kind_null":
            criterion["mandatory"] = {"kind": None}
        elif case == "mandatory_level_missing":
            criterion["mandatory"] = {"kind": "minimum_level"}
        saved = legacy_rubric_command(w, a, c, p, data, uuid4())
        before, before_catalog = snapshot(w), catalog(w)
        if case != "valid":
            with pytest.raises(Exception, match="RUBRIC_EXISTING_STRUCTURE_INVALID"):
                migrate(w, "upgrade", "head")
            after, after_catalog = snapshot(w), catalog(w)
            assert after == before and after_catalog == before_catalog
        else:
            migrate(w, "upgrade", "head")
            monkeypatch.setattr(database, "SCHEMA_REVISION", HEAD)
            from cv_api import companies, positions

            monkeypatch.setattr(companies, "SCHEMA_REVISION", HEAD)
            monkeypatch.setattr(positions, "SCHEMA_REVISION", HEAD)
            after, after_catalog = snapshot(w), catalog(w)
            assert after == before
            assert after_catalog["revision"] == [(HEAD,)]
            response = legacy_rubric_read(w, a, p["id"], saved["result_id"])
            assert response["status"] == "approved"
            with pytest.raises(RuntimeError, match="POPULATED_DOWNGRADE_FORBIDDEN"):
                migrate(w, "downgrade", PREDECESSOR)
            assert snapshot(w) == after and catalog(w) == after_catalog
        retain(
            "migration-" + case,
            {
                "case": case,
                "before": before,
                "before_catalog": before_catalog,
                "after": after,
                "after_catalog": after_catalog,
                "error": None if case == "valid" else "RUBRIC_EXISTING_STRUCTURE_INVALID",
                "history_projection_decoded": case == "valid",
                "downgrade_refused": case == "valid",
                "after_denied": snapshot(w),
                "catalog_after_denied": catalog(w),
            },
        )


def test_empty_database_can_downgrade_then_upgrade_under_existing_policy(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with make_workspace(pytestconfig, monkeypatch, "local", tmp_path, migration_revision=HEAD) as w:
        before = snapshot(w)
        migrate(w, "downgrade", PREDECESSOR)
        old_catalog = catalog(w)
        after_down = snapshot(w)
        assert old_catalog["revision"] == [(PREDECESSOR,)] and after_down == before
        assert not any("rubric_structure_v1" in row[0] for row in old_catalog["functions"])
        migrate(w, "upgrade", "head")
        assert catalog(w)["revision"] == [(HEAD,)] and snapshot(w) == before
        retain(
            "migration-empty",
            {
                "case": "empty",
                "before": before,
                "after_down": after_down,
                "after_up": snapshot(w),
                "down_revision": old_catalog["revision"],
                "up_revision": catalog(w)["revision"],
            },
        )


TEXT_CASES = [
    "valid_text_predecessor",
    "text_definition_control",
    "text_definition_format",
    "text_source_control",
    "text_source_format",
]


@pytest.mark.parametrize("case", TEXT_CASES)
def test_text_predecessor_rows_are_preserved_or_refused(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path, case: str
) -> None:
    predecessor = "0031_rubric_json_structure"
    with make_workspace(
        pytestconfig, monkeypatch, "local", tmp_path, migration_revision=predecessor
    ) as w:
        a = company_authority(w)
        c, p, j, s = legacy_setup_job(w, a)
        source = case.startswith("text_source_")
        if source:
            data = {
                "expected_revision": p["revision"],
                "previous_id": s["id"],
                "status": "approved",
                "title": "SYNTHETIC source",
                "content": s["content"],
                "provenance": s["provenance"],
                "license": s["license"],
            }
        else:
            data = definition_body(p, j, s)
            data.update(status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"])
        if case != "valid_text_predecessor":
            text = "SYNTHETIC" + ("\x01" if case.endswith("control") else "\u202e") + "text"
            if source:
                data["title"] = text
            else:
                data["definition"]["title"] = text
        saved = legacy_rubric_command(
            w, a, c, p, data, uuid4(), kind="source" if source else "definition"
        )
        before, before_catalog = snapshot(w), catalog(w)
        error = "RUBRIC_EXISTING_TEXT_INVALID" if source else "RUBRIC_EXISTING_STRUCTURE_INVALID"
        history_status: str | None = None
        if case == "valid_text_predecessor":
            migrate(w, "upgrade", "head")
            from cv_api import companies, positions

            for module in [database, companies, positions]:
                monkeypatch.setattr(module, "SCHEMA_REVISION", HEAD)
            after, after_catalog = snapshot(w), catalog(w)
            assert after == before and after_catalog["revision"] == [(HEAD,)]
            read = legacy_rubric_read(w, a, p["id"], saved["result_id"])
            history_status = "decoded"
            assert read["status"] == "approved"
            with pytest.raises(RuntimeError, match="POPULATED_DOWNGRADE_FORBIDDEN"):
                migrate(w, "downgrade", predecessor)
            assert snapshot(w) == after and catalog(w) == after_catalog
        else:
            with pytest.raises(Exception, match=error):
                migrate(w, "upgrade", "head")
            after, after_catalog = snapshot(w), catalog(w)
            assert after == before and after_catalog == before_catalog
        retain(
            "migration-" + case,
            {
                "case": case,
                "before": before,
                "before_catalog": before_catalog,
                "after": after,
                "after_catalog": after_catalog,
                "error": None if case == "valid_text_predecessor" else error,
                "history_status": history_status,
                "downgrade_refused": case == "valid_text_predecessor",
                "after_denied": snapshot(w),
                "catalog_after_denied": catalog(w),
            },
        )
