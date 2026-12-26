"""Values the packaging repeats in files that cannot read one another: the shell (Rust), the
workflows (YAML), the pinned ledger and the runtime. Each test fails when one copy moves alone."""

from __future__ import annotations

import ast
import base64
import json
import re
import tomllib
from pathlib import Path
from typing import Any

from cv_api.standalone import cluster, supervisor
from cv_api.standalone.layout import Layout

from scripts import gpu_backend, release_licenses, release_payload, standalone_payload

ROOT = Path(__file__).resolve().parents[2]
WORKFLOWS = ROOT / ".github/workflows"
STANDALONE = ROOT / "apps/api/src/cv_api/standalone"
CODE = re.compile(r"^[A-Z][A-Z0-9_]+$")
STARTUP_MODULES = (
    "layout",
    "ansi",
    "secrets",
    "ports",
    "cluster",
    "startup",
    "installation",
    "upgrade",
    "runtime",
    "journal",
    "supervisor",
    "restore",
    "cli",
)
# Raised only by commands or endpoints outside startup / `run` / `restore --pending`.
NOT_FROM_STARTUP = frozenset(
    {
        "INSTALLATION_INITIALIZED",
        "MODEL_SOURCE_NOT_FOUND",
        "OWNED_PORT_UNAVAILABLE",
    }
)
SHELL_AND_RUNTIME_CODES = frozenset(
    {
        "START_TIMEOUT",
        "RUNTIME_START_FAILED",
        "RUNTIME_STOPPED",
        "STILL_CLOSING",
        "WEBVIEW2_MISSING",
        "JOB_OBJECT_UNAVAILABLE",
        "WINDOW_UNAVAILABLE",
        "INTERNAL_ERROR",
        "DATABASE_UNAVAILABLE",
        "BACKUP_NEWER_THAN_APPLICATION",
        "BACKUP_UNSUPPORTED_FORMAT",
        "BACKUP_SOURCE_UNREADABLE",
    }
)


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
    for pattern, script in (
        (r"WaitForExit\((\d+)\)", WORKFLOWS / "release.yml"),
        (r"\$closeMilliseconds = (\d+)", ROOT / "tests/installer-upgrade.ps1"),
    ):
        assert seconds(pattern, text(script)) / 1000 > shell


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
    copied.append("scripts/llama_archive.py")
    assert [name for name in copied if name not in paths] == []


def test_vulkan_ledger_and_manifests_agree() -> None:
    ledger = json.loads(text(release_payload.LEDGER))
    tag = ledger["llama_tag"]
    vulkan_download = ledger["downloads"]["llama_vulkan"]
    archive_name = vulkan_download["url"].rsplit("/", 1)[1]
    assert tag in archive_name
    assert gpu_backend.OFFICIAL["vulkan"] == {archive_name: vulkan_download["sha256"]}
    cpu = json.loads(text(release_payload.MODEL_MANIFEST))
    vulkan = json.loads(text(release_payload.VULKAN_MANIFEST))
    assert cpu["runtime_tag"] == tag
    assert vulkan["runtime_tag"] == f"{tag}-vulkan"
    cpu_runtime = {a["path"]: a["sha256"] for a in cpu["assets"] if a["role"] == "runtime"}
    vulkan_runtime = {a["path"]: a["sha256"] for a in vulkan["assets"] if a["role"] == "runtime"}
    assert len(cpu_runtime) == 23
    assert {name: vulkan_runtime.get(name) for name in cpu_runtime} == cpu_runtime
    assert set(vulkan_runtime) - set(cpu_runtime) == {"ggml-vulkan.dll"}


def test_write_app_creates_every_payload_runtime_folder_layout_names(tmp_path: Path) -> None:
    payload = standalone_payload.write_app(tmp_path / "payload")
    layout = Layout.of(payload, tmp_path / "data")
    assert layout.cpu_runtime.is_dir()
    assert layout.gpu_runtime("vulkan").is_dir()


def test_every_file_carries_the_same_product_version() -> None:
    def read(path: str) -> dict[str, Any]:
        source = text(ROOT / path)
        return tomllib.loads(source) if path.endswith((".toml", ".lock")) else json.loads(source)

    def locked(path: str, name: str) -> str:
        (found,) = [x["version"] for x in read(path)["package"] if x["name"] == name]
        return str(found)

    # The installer decides from tauri.conf.json whether it upgrades; backups and the licence
    # notices record release-installed.json.
    version = read("apps/desktop/src-tauri/tauri.conf.json")["version"]
    project = read("pyproject.toml")["project"]
    shell = read("apps/desktop/src-tauri/Cargo.toml")["package"]
    versions = {
        "release-installed.json": read("infra/config/release-installed.json")["manifest_version"],
        "pyproject.toml": project["version"],
        "uv.lock": locked("uv.lock", project["name"]),
        "Cargo.toml": shell["version"],
        "Cargo.lock": locked("apps/desktop/src-tauri/Cargo.lock", shell["name"]),
        "staff.openapi.json": read("contracts/generated/staff.openapi.json")["info"]["version"],
        "licences": release_licenses.product_version(),
    }
    packages = read("package-lock.json")["packages"]
    for folder in ("", "apps/desktop", "apps/web", "packages/api-client", "packages/ui"):
        manifest = read(f"{folder}/package.json" if folder else "package.json")
        for name, entry in (("package.json", manifest), ("package-lock.json", packages[folder])):
            versions[f"{folder}/{name}"] = entry["version"]
            own = {k: x for k, x in entry.get("dependencies", {}).items() if k.startswith("@cv/")}
            versions |= {f"{folder}/{name} {k}": x for k, x in own.items()}
    assert {name: found for name, found in versions.items() if found != version} == {}


def test_the_licence_inventory_lists_the_locked_crates() -> None:
    lock = tomllib.loads(text(ROOT / "apps/desktop/src-tauri/Cargo.lock"))
    inventory = json.loads(text(ROOT / "docs/architecture/DEPENDENCY_LICENSES.json"))
    listed = {(item["name"], item["version"]) for item in inventory["rust"]}
    # Out of date: run scripts/licenses.py.
    assert listed == {(x["name"], x["version"]) for x in lock["package"] if "source" in x}


def test_an_installed_copy_trusts_one_update_key_and_the_signed_version() -> None:
    release = json.loads(text(ROOT / "apps/desktop/src-tauri/tauri.release.conf.json"))
    updater = release["plugins"]["updater"]
    # release.yml makes the installer's address from this one.
    (endpoint,) = updater["endpoints"]
    assert re.fullmatch(
        r"https://github\.com/[\w-]+/[\w-]+/releases/latest/download/latest\.json", endpoint
    )
    # Without it, an old signed installer could be offered under a new version number.
    assert updater["requireSignedVersion"] is True
    assert not {key for key in updater if key.startswith("dangerous")}
    comment, key = base64.b64decode(updater["pubkey"], validate=True).decode().split("\n")[:2]
    assert comment.startswith("untrusted comment: minisign public key")
    assert len(base64.b64decode(key, validate=True)) == 42


def _call_name(call: ast.Call) -> str | None:
    if isinstance(call.func, ast.Name):
        return call.func.id
    if isinstance(call.func, ast.Attribute):
        return call.func.attr
    return None


def _python_error_codes(source: str) -> set[str]:
    codes: set[str] = set()
    for node in ast.walk(ast.parse(source)):
        if not isinstance(node, ast.Call):
            continue
        name = _call_name(node)
        target: ast.AST | None = None
        if name == "StandaloneError" and node.args:
            target = node.args[0]
        elif name == "_run" and len(node.args) >= 4:
            target = node.args[3]
        elif name == "exclusive" and len(node.args) >= 3:
            target = node.args[2]
        if target is None:
            continue
        for child in ast.walk(target):
            if (
                isinstance(child, ast.Constant)
                and isinstance(child.value, str)
                and CODE.fullmatch(child.value)
            ):
                codes.add(child.value)
    return codes


def test_every_startup_and_runtime_error_code_has_a_shell_explanation() -> None:
    python_codes: set[str] = set()
    for module in STARTUP_MODULES:
        python_codes |= _python_error_codes(text(STANDALONE / f"{module}.py"))
    main_rs = text(ROOT / "apps/desktop/src-tauri/src/main.rs").split("#[cfg(test)]", 1)[0]
    shell_codes = set(
        re.findall(r'\b(?:failure_text|fail|fail_stopped)\([^)]*"([A-Z][A-Z0-9_]+)"', main_rs)
    )
    assert NOT_FROM_STARTUP <= python_codes
    required = (python_codes | shell_codes | SHELL_AND_RUNTIME_CODES) - NOT_FROM_STARTUP
    runtime_rs = text(ROOT / "apps/desktop/src-tauri/src/runtime.rs")
    after_header = runtime_rs.split("pub fn failure_reason(code: &str)", 1)[1]
    body = after_header.split("_ => return None,", 1)[0]
    handled = set(re.findall(r'"([A-Z][A-Z0-9_]+)"(?=\s*(?:\||=>))', body))
    assert len(required) >= 40
    assert sorted(required - handled) == []
