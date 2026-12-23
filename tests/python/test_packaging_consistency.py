"""Values the packaging repeats in files that cannot read one another: the shell (Rust), the
workflows (YAML), the pinned ledger and the runtime. Each test fails when one copy moves alone."""

from __future__ import annotations

import json
import re
from pathlib import Path

from cv_api.standalone import cluster, supervisor

from scripts import release_licenses, release_payload, standalone_payload

ROOT = Path(__file__).resolve().parents[2]
WORKFLOWS = ROOT / ".github/workflows"


def text(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def seconds(pattern: str, source: str) -> int:
    found = re.findall(pattern, source)
    assert len(found) == 1, pattern
    return int(found[0].replace("_", ""))


def test_the_shell_waits_for_the_longest_orderly_stop() -> None:
    network = json.loads(text(ROOT / "infra/config/standalone.json"))["network"]
    # Run._shutdown in order: the API, the pre-upgrade copy, the journal, the database.
    api = network["shutdown_timeout_ms"] / 1000 + supervisor.STOP_MARGIN_SECONDS
    retire = cluster.CONNECT_SECONDS
    # msvcrt.locking retries for ten seconds before the journal counts as busy.
    journal = 10 + cluster.CONNECT_SECONDS
    orderly = api + supervisor.KILL_SECONDS + retire + journal + cluster.STOP_SECONDS
    shell = seconds(
        r"const STOP_WAIT: Duration = Duration::from_secs\((\d+)\);",
        text(ROOT / "apps/desktop/src-tauri/src/runtime.rs"),
    )
    assert shell > orderly
    # The installer check gives a normal close longer than the shell gives its runtime.
    closing = seconds(r"WaitForExit\((\d+)\)", text(WORKFLOWS / "release.yml"))
    assert closing / 1000 > shell


def test_ci_and_the_licence_notices_name_the_pinned_downloads() -> None:
    downloads = json.loads(text(release_payload.LEDGER))["downloads"]
    ci = text(WORKFLOWS / "ci.yml")
    assert downloads["postgresql"]["url"] in ci
    assert downloads["postgresql"]["sha256"] in ci
    assert f"/postgresql-{release_payload.POSTGRESQL_VERSION}-" in downloads["postgresql"]["url"]
    assert f"/cpython-{release_licenses.PYTHON_VERSION}%2B" in downloads["python"]["url"]


def test_every_file_of_the_payload_starts_an_installer_check() -> None:
    paths = set(re.findall(r"^      - (\S+)$", text(WORKFLOWS / "release.yml"), re.MULTILINE))
    copied = [f"contracts/{name}" for name in standalone_payload.CONTRACTS]
    copied += [f"infra/config/{name}" for name in standalone_payload.CONFIGURATION]
    assert [name for name in copied if name not in paths] == []
