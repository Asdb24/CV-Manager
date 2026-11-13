"""Disposable synthetic repositories; never mutate real closed phase evidence."""

from __future__ import annotations

import subprocess
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from scripts.verification.baselines import create
from scripts.verification.core import encoded, executable, sha
from scripts.verification.storage import Coordinator, new_run_id

PROJECT = Path(__file__).resolve().parents[2]


@pytest.fixture
def sandbox(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    root = tmp_path / "worktree"
    root.mkdir()
    subprocess.run(  # noqa: S603 - exact disposable git fixture
        [executable("git"), "init", "--quiet", str(root)], check=True, capture_output=True
    )
    subprocess.run(  # noqa: S603 - exact disposable git fixture
        [executable("git"), "read-tree", "--empty"], cwd=root, check=True, capture_output=True
    )
    (root / ".gitignore").write_text(".local/\n__pycache__/\n", encoding="utf-8")
    (root / "source.py").write_text("VALUE = 'synthetic'\n", encoding="utf-8")
    names = [
        "docs/phases/evidence-07/company-query-plans.json",
        "docs/phases/evidence-08/predecessor-record-integrity-disposition.json",
        "infra/verification/policy.json",
    ]
    for name in names:
        target = root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes((PROJECT / name).read_bytes())
    query = names[0]
    old = root / "docs/phases/evidence-07/final-source-evidence-manifest.json"
    old.write_bytes(
        encoded(
            {
                "files_sha256": {
                    query: "aa417233194ee41b108f5c0356a4dba865a8acae1a9fa4977d9aa258f2b3a220"
                }
            }
        )
    )
    current = root / "docs/phases/evidence-08/current-source-evidence-manifest.json"
    current.write_bytes(
        encoded({"files_sha256": {name: sha((root / name).read_bytes()) for name in names[:2]}})
    )
    migration = root / "contracts/migration-state.json"
    migration.parent.mkdir()
    migration.write_bytes(encoded({"files_sha256": {}, "head": "synthetic-only"}))
    settings = root / ".local/settings.json"
    external = tmp_path / "external"
    create(root, external, settings)
    monkeypatch.setenv("PYTHONPATH", str(PROJECT))
    return {"root": root, "settings": settings, "external": external, "tmp": tmp_path}


@pytest.fixture
def make_run(sandbox: dict[str, Any]) -> Callable[[list[dict[str, Any]] | None], Coordinator]:
    def make(commands: list[dict[str, Any]] | None = None) -> Coordinator:
        root = sandbox["root"]
        commands = commands or [
            {
                "id": "small",
                "kind": "check",
                "cwd": ".",
                "argv": ["{python}", "-c", "print('synthetic check')"],
            }
        ]
        spec = {
            "schema": "cv-acceptance/v1",
            "commands": commands,
            "acceptance": [{"id": "SYNTHETIC-COVERAGE", "commands": [c["id"] for c in commands]}],
        }
        spec_path = root / "infra/verification/requirements.json"
        spec_path.write_bytes(encoded(spec))
        return Coordinator(
            root,
            "synthetic-test",
            new_run_id(),
            "docs/verification-runs",
            sandbox["settings"],
            "tooling-test",
            "infra/verification/requirements.json",
        )

    return make
