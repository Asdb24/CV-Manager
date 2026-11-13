"""Completion proof rejects drift and substitutions in disposable owned records."""

from __future__ import annotations

from copy import deepcopy
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest

from scripts.phase12_completion_verify import (
    NEW_READERS,
    applicability,
    archived_receipts,
    bound_file,
    current_ui_source,
    digest,
    native_states,
    sealed_archive,
)
from scripts.verification.core import EvidenceError, encoded, sha
from scripts.verification.verify import inventory


@pytest.fixture(scope="module")
def owned() -> Path:
    directory = (
        Path(__file__).resolve().parents[2]
        / ".local/phase12/worker-b"
        / ("completion-proof-" + datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ") + "-" + uuid4().hex)
    )
    directory.mkdir(parents=True)
    return directory


@pytest.fixture
def workspace(owned: Path) -> Path:
    path = owned / uuid4().hex
    path.mkdir()
    return path


def put(root: Path, name: str, value: Any) -> Path:
    path = root / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(encoded(value))
    return path


def ui_inputs() -> tuple[dict[str, str], dict[str, str], dict[str, str], list[dict[str, str]]]:
    archived = {
        name: digest(name)
        for name in (
            "apps/desktop/src/applications/workspace.tsx",
            "packages/api-client/src/application.ts",
            "tests/ui/phase12.spec.ts",
            "infra/config/test.json",
            "docs/verification/phase-12/WRITE_GUARD_REVIEW.md",
            "infra/verification/write-exceptions.json",
        )
    }
    readers = {name: digest("new " + name) for name in NEW_READERS}
    current = {**archived, **readers}
    path = "docs/verification/phase-12/WRITE_GUARD_REVIEW.md"
    current[path] = digest("reviewed metadata change")
    metadata = [
        {
            "path": path,
            "before_sha256": archived[path],
            "after_sha256": current[path],
            "reason": "Reviewed completion reader accounting",
        }
    ]
    return archived, current, readers, metadata


def test_authorized_ui_metadata_delta_is_reported() -> None:
    result = current_ui_source(*ui_inputs())
    assert result["exact_global_equality"] is False
    assert len(result["metadata_changes"]) == 1
    assert set(result["new_readonly_tools"]) == NEW_READERS


def test_catalog_delta_requires_exact_hashes_and_reason() -> None:
    archived, current, readers, metadata = ui_inputs()
    name = "infra/verification/write-exceptions.json"
    current[name] = digest("reviewed exact new proof call keys")
    metadata.append(
        {
            "path": name,
            "before_sha256": archived[name],
            "after_sha256": current[name],
            "reason": "Main reviewed new test writer keys",
        }
    )
    result = current_ui_source(archived, current, readers, metadata)
    assert len(result["metadata_changes"]) == 2
    assert result["exact_global_equality"] is False


def test_arbitrary_extra_tool_path_is_rejected() -> None:
    archived, current, readers, metadata = ui_inputs()
    name = "scripts/arbitrary_proof_bypass.py"
    readers[name] = current[name] = digest("unapproved tooling")
    with pytest.raises(EvidenceError, match="P12_NEW_READER_SET"):
        current_ui_source(archived, current, readers, metadata)


@pytest.mark.parametrize(
    "name",
    [
        "apps/desktop/src/applications/workspace.tsx",
        "packages/api-client/src/application.ts",
        "tests/ui/phase12.spec.ts",
        "infra/config/test.json",
    ],
)
def test_current_ui_runtime_or_test_drift_is_rejected(name: str) -> None:
    archived, current, readers, metadata = ui_inputs()
    current[name] = digest("unexpected runtime change")
    with pytest.raises(EvidenceError, match="P12_CURRENT_UI_SOURCE_DRIFT"):
        current_ui_source(archived, current, readers, metadata)


@pytest.mark.parametrize("fault", ["unlisted", "before", "reason", "missing", "generic-exclusion"])
def test_metadata_exceptions_are_narrow_and_exact(fault: str) -> None:
    archived, current, readers, metadata = ui_inputs()
    if fault == "unlisted":
        current["infra/verification/write-exceptions.json"] = digest("new catalog")
    elif fault == "before":
        metadata[0]["before_sha256"] = digest("wrong predecessor")
    elif fault == "reason":
        metadata[0]["reason"] = " "
    elif fault == "missing":
        metadata[0]["after_sha256"] = current[metadata[0]["path"]] = "DELETED"
    else:
        metadata[0]["path"] = "apps/desktop/src/applications/workspace.tsx"
    with pytest.raises(EvidenceError):
        current_ui_source(archived, current, readers, metadata)


@pytest.mark.parametrize("fault", ["changed", "missing", "new"])
def test_backend_dependency_drift_is_rejected(workspace: Path, fault: str) -> None:
    archived = {"apps/api/src/business.py": digest("old business")}
    current = dict(archived)
    if fault == "changed":
        current[next(iter(current))] = digest("changed business")
    elif fault == "missing":
        current.clear()
    else:
        current["apps/api/src/new_business.py"] = digest("new dependency")
    with pytest.raises(EvidenceError, match="P12_RELEVANT_SOURCE_DRIFT"):
        applicability(workspace, archived, current, {"selected_existing_inputs": archived}, {})


def archive(workspace: Path) -> tuple[Path, dict[str, Any], dict[str, Any]]:
    name = "docs/verification-runs/phase-12-backend/20261110T000000000000Z-aaaaaaaaaaaaaaaa"
    folder = workspace / name
    source: dict[str, Any] = {"schema": "cv-source/v1", "files": {"source.py": digest("synthetic")}}
    run: dict[str, Any] = {
        "schema": "cv-evidence/v1",
        "owner": "phase-12-backend",
        "run_id": folder.name,
        "source": {**source, "digest": digest(source)},
    }
    put(folder, "run.json", run)
    put(folder, "payload.json", {"synthetic": True})
    put(
        folder,
        "manifest.json",
        {
            "schema": "cv-artifact-manifest/v1",
            "exclusions": ["manifest.json", "seal.json"],
            "files": inventory(folder),
        },
    )
    seal = {
        "schema": "cv-run-seal/v1",
        "manifest_sha256": sha((folder / "manifest.json").read_bytes()),
        "outcome": "PASS",
    }
    put(folder, "seal.json", {**seal, "payload_sha256": digest(seal)})
    binding = {
        "run": name,
        "source_digest": run["source"]["digest"],
        "manifest_sha256": seal["manifest_sha256"],
        "seal_sha256": sha((folder / "seal.json").read_bytes()),
    }
    return folder, binding, run


@pytest.mark.parametrize("fault", ["owner", "metadata", "artifact", "seal"])
def test_wrong_run_and_tampered_archive_are_rejected(workspace: Path, fault: str) -> None:
    folder, binding, run = archive(workspace)
    if fault == "owner":
        binding["run"] = binding["run"].replace("phase-12-backend", "phase-12-ui")
    elif fault == "metadata":
        put(folder, "run.json", {**run, "owner": "wrong-owner"})
    elif fault == "artifact":
        put(folder, "payload.json", {"synthetic": False})
    else:
        put(folder, "seal.json", {"schema": "substituted"})
    with pytest.raises(EvidenceError):
        sealed_archive(workspace, binding, "phase-12-backend")


def test_missing_or_tampered_private_input_is_rejected(workspace: Path) -> None:
    path = put(workspace, "private/input.json", {"synthetic": True})
    binding = {"path": "private/input.json", "sha256": sha(path.read_bytes())}
    assert bound_file(workspace, binding) == path
    put(workspace, "private/input.json", {"synthetic": False})
    with pytest.raises(EvidenceError, match="P12_BOUND_INPUT_CHANGED"):
        bound_file(workspace, binding)
    with pytest.raises(FileNotFoundError):
        bound_file(workspace, {**binding, "path": "private/missing.json"})


def test_forged_postseal_result_is_rejected(workspace: Path) -> None:
    folder, binding, run = archive(workspace)
    completion = workspace / "completion"
    receipt = {
        "verified": True,
        "source_digest": run["source"]["digest"],
        "run": binding["run"],
        "outcome": "PASS",
        "sealed": False,
        "manifest_sha256": binding["manifest_sha256"],
    }
    pre = put(completion, "preseal.json", receipt)
    put(completion, "sealed.json", receipt)
    seal = {
        "outcome": "PASS",
        "manifest_sha256": binding["manifest_sha256"],
        "preseal_verifier_output_sha256": sha(pre.read_bytes()),
    }
    put(folder, "seal.json", seal)
    with pytest.raises(EvidenceError, match="COMPLETION_VERIFIER_IDENTITY_MISMATCH"):
        archived_receipts(workspace, folder, completion, run, {"files": {}}, False)


def native_records() -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    before: dict[str, Any] = {
        "applications": [],
        "events": [],
        "receipts": [],
        "lifecycle": {
            "company": [["company", 3, "archived"]],
            "position": [["child", "company", 7, "archived"]],
            "candidate_profile_v2": [],
        },
        "audits": [["user", "company.archive", "company", None]],
        "candidate_changes": [],
    }
    independent = deepcopy(before)

    def add(snapshot: dict[str, Any], name: str, stage: str, revision: int) -> None:
        snapshot["applications"].append(
            {
                "id": name,
                "candidate_id": "candidate",
                "position_id": name,
                "jd_id": "jd-" + name,
                "rubric_definition_id": "rubric-" + name,
                "stage": stage,
                "revision": revision,
                "removed_at": None,
                "scope_id": "scope",
                "tenant_id": "tenant",
            }
        )
        for number in range(1, revision + 1):
            event = {
                "id": name + str(number),
                "application_id": name,
                "actor_id": "user",
                "revision": number,
                "from_stage": None if number == 1 else "received",
                "to_stage": "received" if number == 1 else stage,
                "scope_id": "scope",
                "tenant_id": "tenant",
            }
            snapshot["events"].append(event)
            snapshot["receipts"].append(
                [
                    "application.create" if number == 1 else "application.stage",
                    event["id"],
                    name if number == 1 else event["id"],
                ]
            )
            snapshot["audits"].append(["user", "application", event["id"], "scope"])

    add(independent, "app-a", "evaluating", 2)
    add(independent, "app-b", "not_continuing", 2)
    competing = deepcopy(independent)
    competing["applications"][0].update(stage="interview", revision=3)
    competing["events"].append(
        {
            "id": "app-a3",
            "application_id": "app-a",
            "actor_id": "admin",
            "revision": 3,
            "from_stage": "evaluating",
            "to_stage": "interview",
            "scope_id": "scope",
            "tenant_id": "tenant",
        }
    )
    competing["receipts"].append(["application.stage", "key3", "app-a3"])
    competing["audits"].append(["admin", "application.stage", "app-a3", "scope"])
    restored = deepcopy(competing)
    restored["lifecycle"]["company"] = [["company", 4, None]]
    restored["audits"].append(["user", "company.restore", "company", None])
    corrected = deepcopy(before)
    add(corrected, "app-c", "received", 1)
    full = {
        "before-business": before,
        "after-independent-stages": independent,
        "before-stale-submit": competing,
        "after-stale-submit": deepcopy(competing),
        "after-binding-refusal": deepcopy(competing),
        "after-company-restore": restored,
        "after-recovery": deepcopy(restored),
    }
    fixed = {
        name: deepcopy(corrected)
        for name in ("before-refusal", "after-refusal", "after-explicit-reload")
    }
    return full, fixed


def test_synthetic_native_state_reconciliation() -> None:
    result = native_states(*native_records())
    assert result["independent_events"] == 4
    assert result["company_revision_after"] == 4
    assert result["corrected_side_effects"] == 0


@pytest.mark.parametrize("fault", ["refusal", "recovery", "reload", "history", "child", "actor"])
def test_native_state_changes_cannot_be_hidden_by_summary_flags(fault: str) -> None:
    full, fixed = native_records()
    if fault == "refusal":
        full["after-binding-refusal"]["applications"][0]["revision"] += 1
    elif fault == "recovery":
        full["after-recovery"]["receipts"].pop()
    elif fault == "reload":
        fixed["after-explicit-reload"]["audits"].pop()
    elif fault == "history":
        full["after-independent-stages"]["events"].pop()
    elif fault == "child":
        full["after-company-restore"]["lifecycle"]["position"][0][3] = None
    else:
        full["after-company-restore"]["audits"][-1][0] = "other-user"
    with pytest.raises(EvidenceError):
        native_states(full, fixed)
