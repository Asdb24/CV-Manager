"""Retain run-bound raw synthetic rows privately and verify only observed values."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from scripts.verification.completion import atomic_new
from scripts.verification.core import encoded, fail, private_path, read_json, sha
from scripts.verification.storage import Child


def retain(name: str, values: dict[str, Any]) -> None:
    # Evidence recording is optional: ordinary test runs (CI, developers) have no
    # evidence context, and the test assertions do not depend on this record.
    if not os.environ.get("CV_EVIDENCE_CONTEXT"):
        return
    child = Child.from_environment()
    relative = (
        Path(".local/rubric-sql-observations")
        / child.folder.name
        / child.context["namespace"]
        / (name + ".json")
    ).as_posix()
    path = private_path(child.root, Path(relative))
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = encoded(
        {
            "run": child.folder.relative_to(child.root).as_posix(),
            "namespace": child.context["namespace"],
            "source_digest": read_json(child.folder / "run.json")["source"]["digest"],
            **values,
        }
    )
    atomic_new(path, raw)
    fail("RSQL_RAW_READBACK_MISMATCH", path.read_bytes() == raw)
    child.json(
        "observations/" + name + ".json", {"path": relative, "sha256": sha(raw), "size": len(raw)}
    )


def runtime_observation(value: dict[str, Any]) -> None:
    """Recompute rollback/readback/replay invariants from raw rows, not PASS fields."""
    before = value["before"]
    draft = value["draft"]
    rejected = value["rejected"]
    fail("RSQL_REJECTIONS_MISSING", len(rejected) == 2)
    fail(
        "RSQL_RUNTIME_ROLE_CHANGED",
        value["accepted"]["observed_runtime_role"] == "cv_runtime"
        and value["replay"]["observed_runtime_role"] == "cv_runtime",
    )
    for attempt in rejected:
        fail("RSQL_REJECTED_ROWS_CHANGED", attempt["rows"] == before)
        fail(
            "RSQL_UNSAFE_REJECTION",
            attempt["http_post_status"] == 422 and attempt["code"] == "RUBRIC_INPUT_INVALID",
        )
        fail(
            "RSQL_HISTORY_UNREADABLE_OR_HIDDEN",
            attempt["history_status"] == 200 and attempt["history"] == [draft],
        )
        fail(
            "RSQL_POSITION_CHANGED",
            attempt["position_status"] == 200
            and attempt["position"]["revision"] == value["expected_revision"]
            and attempt["position"]["readiness"]["rubric_id"] is None,
        )
    fail(
        "RSQL_LEGITIMATE_KEY_POISONED",
        value["accepted"]["replayed"] is False
        and value["replay"]["replayed"] is True
        and value["accepted"]["result_id"] == value["replay"]["result_id"],
    )
    fail("RSQL_REPLAY_WROTE_AGAIN", value["after_accepted"] == value["after_replay"])
    fail(
        "RSQL_OLD_HISTORY_CHANGED",
        value["final_history_status"] == 200
        and len(value["final_history"]) == 2
        and value["final_history"][0] == draft
        and value["final_history"][1]["id"] == value["accepted"]["result_id"],
    )


def migration_observation(value: dict[str, Any]) -> None:
    fail("RSQL_MIGRATION_DATA_CHANGED", value["before"] == value["after"])
    if value["case"] in {"valid", "valid_text_predecessor"}:
        fail(
            "RSQL_VALID_UPGRADE_NOT_OBSERVED",
            value["after_catalog"]["revision"] == [["0032_rubric_text_readability"]]
            and value["history_status"] == 200,
        )
        fail(
            "RSQL_POPULATED_DOWNGRADE_NOT_REFUSED",
            value["downgrade_refused"] is True
            and value["after_denied"] == value["after"]
            and value["catalog_after_denied"] == value["after_catalog"],
        )
    else:
        fail(
            "RSQL_MALFORMED_INSTALL_NOT_REFUSED",
            value["error"]
            == (
                "RUBRIC_EXISTING_TEXT_INVALID"
                if value["case"].startswith("text_source_")
                else "RUBRIC_EXISTING_STRUCTURE_INVALID"
            )
            and value["before_catalog"] == value["after_catalog"]
            and value["after_catalog"]["revision"]
            == [
                [
                    "0031_rubric_json_structure"
                    if value["case"].startswith("text_")
                    else "0030_rubric_feature_guard"
                ]
            ],
        )
