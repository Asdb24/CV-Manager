"""CV integrity signal contracts (ig-v1): API, OpenAPI, worker parity and the schema head."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, get_args

from cv_api.app import create_app
from cv_foundation.database import SCHEMA_REVISION
from cv_foundation.integrity_contracts import (
    EXCERPT_MAX_CHARACTERS,
    IntegrityCode,
    IntegrityReport,
    IntegritySignal,
    IntegritySummary,
)
from cv_foundation.migration_ledger import current_migrations
from cv_foundation.settings import Component, Profile, load_settings
from cv_worker import integrity
from cv_worker.pdf_extract import parser_definition

ROOT = Path(__file__).resolve().parents[2]
PATH = "/staff/v1/applications/{application_id}/integrity"


def staff_schema() -> dict[str, Any]:
    value: dict[str, Any] = json.loads(
        (ROOT / "contracts/generated/staff.openapi.json").read_bytes()
    )
    return value


def test_the_api_serves_one_read_of_an_applications_signals() -> None:
    settings = load_settings(ROOT / "infra/config/test.json", Profile.TEST, Component.API)
    paths = create_app(settings).openapi()["paths"]
    assert set(paths[PATH]) == {"get"}
    operation = paths[PATH]["get"]
    assert operation["operationId"] == "getIntegrityReport"
    assert operation["tags"] == ["staff"]
    assert {"401", "403", "404", "503"} <= set(operation["responses"])


def test_the_generated_staff_contract_carries_the_signals() -> None:
    schema = staff_schema()
    assert schema["paths"][PATH]["get"]["operationId"] == "getIntegrityReport"
    schemas = schema["components"]["schemas"]
    for name in ("IntegrityReport", "IntegritySignal", "IntegritySummary"):
        assert name in schemas
    board_row = schemas["BoardRow"]
    assert "integrity" in board_row["properties"]
    assert "integrity" not in board_row.get("required", [])
    # A board summary never carries an excerpt.
    assert "excerpt" not in schemas["IntegritySummary"]["properties"]


def test_foundation_and_worker_agree() -> None:
    assert get_args(IntegrityCode) == get_args(integrity.SignalCode)
    assert set(IntegritySignal.model_fields) == set(integrity.Signal.model_fields)
    assert EXCERPT_MAX_CHARACTERS == integrity.EXCERPT_MAX_CHARS
    version = IntegrityReport.model_fields["version"].annotation
    assert get_args(version) == (integrity.VERSION,)
    assert get_args(IntegritySummary.model_fields["version"].annotation) == (integrity.VERSION,)


def test_the_signals_are_not_part_of_the_parser_definition() -> None:
    definition = json.dumps(parser_definition(100, 500000))
    assert "integrity" not in definition and "text_fold" not in definition


def test_the_integrity_migration_follows_the_screening_migration() -> None:
    manifest = current_migrations(ROOT)
    assert manifest["head"] == SCHEMA_REVISION
    revisions = manifest["expected_revisions"]
    at = revisions.index("0055_integrity_signals")
    assert revisions[at - 1] == "0054_screening_run"
    added = {name for name in manifest["files_sha256"] if "0055_" in name}
    assert added == {
        f"apps/api/migrations/versions/0055_integrity_signals{suffix}"
        for suffix in (".py", ".sql", "_down.sql")
    }


def test_the_migration_only_adds_read_functions() -> None:
    sql = (ROOT / "apps/api/migrations/versions/0055_integrity_signals.sql").read_text("utf-8")
    upper = sql.upper()
    for statement in (
        "CREATE TABLE",
        "INSERT ",
        "UPDATE ",
        "DELETE ",
        "CREATE OR REPLACE",
        "_AUDIT",
    ):
        assert statement not in upper
    # application_visible_v1 locks rows FOR SHARE: a STABLE caller would fail at run time.
    assert " STABLE " not in upper and " IMMUTABLE " not in upper
    assert sql.count("SECURITY DEFINER SET search_path=pg_catalog,cv") == 3
    down = (ROOT / "apps/api/migrations/versions/0055_integrity_signals_down.sql").read_text(
        "utf-8"
    )
    assert down.count("DROP FUNCTION") == 3 and "TABLE" not in down.upper()
