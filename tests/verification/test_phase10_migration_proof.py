"""Reject claimed migration success when raw SQL observations disagree or are missing."""

from __future__ import annotations

from collections.abc import Callable
from copy import deepcopy
from pathlib import Path
from typing import Any

import pytest

from scripts.phase10_acceptance import (
    private_migration_raw,
    verify_legacy_observations,
    verify_lifecycle_observations,
)
from scripts.verification.core import EvidenceError, encoded, sha
from scripts.verification.storage import Coordinator

HEAD = "0030_rubric_feature_guard"


def lifecycle() -> dict[str, Any]:
    rows = {"company": ['{"id":"synthetic-company","name":"SYNTHETIC"}']}
    events = []
    for action, version, tables in [
        ("empty-upgrade", [HEAD], ["company", "rubric_definition"]),
        ("empty-downgrade", [], []),
        ("empty-reupgrade", [HEAD], ["company", "rubric_definition"]),
        ("populated-before", ["0004_command_parameters"], ["company"]),
        ("populated-after", [HEAD], ["company", "rubric_definition"]),
        ("denied-after", [HEAD], ["company", "rubric_definition"]),
    ]:
        events.append({"action": action, "versions": version, "tables": tables})
    return {
        "kind": "lifecycle",
        "events": events,
        "columns": {"company": ["id", "name"]},
        "before": rows,
        "after": deepcopy(rows),
        "after_denial": deepcopy(rows),
        "denial": {"target": "base", "code": "POPULATED_DOWNGRADE_FORBIDDEN"},
    }


def legacy() -> dict[str, Any]:
    row = {
        "versions": ["0010_final_command_authority"],
        "tables": ["evaluation", "evaluation_component"],
        "evaluation": '{"id":"synthetic-evaluation","exact_total":12.5,"total":13}',
        "components": [
            '{"evaluation_id":"synthetic-evaluation","criterion_key":"practice",'
            '"rating":1,"weight":50,"contribution":12.5,'
            '"mandatory_status":"pass","rubric_id":"synthetic-rubric"}'
        ],
    }
    return {
        "kind": "legacy",
        "before": row,
        "after": deepcopy(row),
        "denial": {
            "code": "LEGACY_ROUNDED_COMPONENT_REQUIRES_EXPLICIT_REPAIR",
            "sqlstate": "P0001",
        },
    }


def test_private_raw_readers_accept_complete_observations_without_pass_flags() -> None:
    verify_lifecycle_observations(lifecycle(), HEAD)
    verify_legacy_observations(legacy())


@pytest.mark.parametrize("defect", ["row", "missing_table", "columns", "revision", "downgrade"])
def test_lifecycle_pass_strings_cannot_hide_changed_sql_data(defect: str) -> None:
    raw = lifecycle()
    raw["writer_outcome"] = "PASS"
    if defect == "row":
        raw["after"]["company"] = ['{"id":"synthetic-company","name":"CHANGED"}']
    elif defect == "missing_table":
        raw["after"].pop("company")
    elif defect == "columns":
        raw["after"]["company"] = ['{"id":"synthetic-company"}']
    elif defect == "revision":
        raw["events"][4]["versions"] = ["0004_command_parameters"]
    else:
        raw["after_denial"]["company"] = []
    with pytest.raises(EvidenceError):
        verify_lifecycle_observations(raw, HEAD)


@pytest.mark.parametrize("defect", ["exact_total", "integer", "components", "revision", "denial"])
def test_legacy_pass_strings_cannot_hide_changed_exact_history(defect: str) -> None:
    raw = legacy()
    raw["writer_outcome"] = "PASS"
    if defect == "exact_total":
        # Even a consistently wrong before/after pair fails the fixed fixture value.
        for side in ["before", "after"]:
            raw[side]["evaluation"] = raw[side]["evaluation"].replace("12.5", "12.6")
    elif defect == "integer":
        raw["after"]["evaluation"] = raw["after"]["evaluation"].replace('"total":13', '"total":12')
    elif defect == "components":
        raw["after"]["components"] = []
    elif defect == "revision":
        for side in ["before", "after"]:
            raw[side]["versions"] = [HEAD]
    else:
        raw["denial"]["sqlstate"] = "fabricated"
    with pytest.raises(EvidenceError):
        verify_legacy_observations(raw)


@pytest.mark.parametrize("defect", ["missing", "bytes", "binding"])
def test_private_sql_observation_receipt_cannot_admit_missing_or_substituted_data(
    tmp_path: Path, defect: str
) -> None:
    folder = tmp_path / "docs/verification-runs/phase-10/synthetic-owned"
    namespace = "commands/legacy-precision/attempt-1/artifacts/"
    relative = (
        Path(".local/phase10") / folder.name / namespace / "raw-migration-observations.json"
    ).as_posix()
    target = tmp_path / relative
    target.parent.mkdir(parents=True)
    data = {
        "schema": "cv-phase10-migration-raw/v1",
        "run": folder.relative_to(tmp_path).as_posix(),
        "namespace": namespace,
        "kind": "legacy",
    }
    if defect == "binding":
        data["namespace"] = "another-command"
    raw = encoded(data)
    target.write_bytes(raw)
    receipt = folder / namespace / "migration-raw-receipt.json"
    receipt.parent.mkdir(parents=True)
    receipt.write_bytes(encoded({"path": relative, "size": len(raw), "sha256": sha(raw)}))
    if defect == "missing":
        target.unlink()
    elif defect == "bytes":
        target.write_bytes(raw + b" ")
    with pytest.raises(EvidenceError):
        private_migration_raw(tmp_path, folder, "legacy-precision")


def test_private_receipt_uses_the_actual_framework_artifact_namespace(
    make_run: Callable[[list[dict[str, Any]] | None], Coordinator],
) -> None:
    from scripts.verification.core import read_json

    run = make_run(None)
    _name, context, _scratch = run.command_context("small", 1)
    namespace = read_json(context)["namespace"]
    relative = (
        Path(".local/phase10") / run.folder.name / namespace / "raw-migration-observations.json"
    ).as_posix()
    target = run.root / relative
    target.parent.mkdir(parents=True)
    data = {
        "schema": "cv-phase10-migration-raw/v1",
        "run": run.folder.relative_to(run.root).as_posix(),
        "namespace": namespace,
        "kind": "synthetic namespace probe",
    }
    raw = encoded(data)
    target.write_bytes(raw)
    receipt = run.folder / namespace / "migration-raw-receipt.json"
    receipt.parent.mkdir(parents=True, exist_ok=True)
    receipt.write_bytes(encoded({"path": relative, "sha256": sha(raw), "size": len(raw)}))
    assert private_migration_raw(run.root, run.folder, "small") == data
