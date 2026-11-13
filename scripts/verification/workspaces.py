"""Physical, run-owned Next workspaces; protected authored inputs are never generated output."""

from __future__ import annotations

import ctypes
import json
import os
import socket
import stat
import subprocess
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from ctypes import wintypes
from pathlib import Path
from typing import Any

import httpx
from cv_foundation.settings import Component, Profile, client_projection, load_settings

from .command_process import OwnedTree
from .core import (
    IDENTIFIER,
    RUN_ID,
    EvidenceError,
    encoded,
    executable,
    fail,
    no_links,
    private_path,
    read_json,
    relative,
    safe_argv,
    sha,
    source,
    utc,
)
from .core import (
    policy as evidence_policy,
)
from .processes import process_identity
from .storage import Child, new_run_id

POLICY = "infra/verification/prephase10-workspaces.json"
PREFIXES = ("apps/web/", "packages/ui/", "packages/api-client/")
ROOT_FILES = {"package.json", "package-lock.json", "tsconfig.base.json", "scripts/config.mjs"}
WORKSPACE_LINKS = {
    "api-client": "packages/api-client",
    "ui": "packages/ui",
    "desktop": "apps/desktop",
    "web": "apps/web",
}


def _authored_inventory(folder: Path) -> set[str]:
    """Enumerate the actual copied authored tree; only owned derived roots are pruned."""
    result: set[str] = set()
    roots = [folder, folder / "node_modules/@cv/ui", folder / "node_modules/@cv/api-client"]
    for base in roots:
        no_links(base)
        for current, dirs, names in os.walk(base, followlinks=False):
            directory = Path(current)
            no_links(directory)
            for name in list(dirs):
                child = directory / name
                no_links(child)
                rel = child.relative_to(folder).as_posix()
                if rel in {"node_modules", "apps/web/.next", "generated-history"}:
                    dirs.remove(name)
            for name in names:
                path = directory / name
                no_links(path)
                result.add(path.relative_to(folder).as_posix())
    return result


_COPY_CONTEXT: tuple[Path, Path, set[Path]] | None = None


def _source_directory(path: Path, checked: set[Path]) -> None:
    """Ancestor cache belongs only to this admitted copy, never another command."""
    if path in checked:
        return
    for part in [*reversed(path.parents), path]:
        if part in checked:
            continue
        attrs = part.lstat()
        fail(
            "EVIDENCE_REPARSE_FORBIDDEN",
            not stat.S_ISLNK(attrs.st_mode)
            and not (getattr(attrs, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT),
        )
        checked.add(part)


def _copy_worker_init(context_name: str, folder_name: str) -> None:
    global _COPY_CONTEXT
    child = Child(Path(context_name))
    run = read_json(child.folder / "run.json")
    registration = read_json(child.folder / child.context["registration"])
    folder = Path(folder_name)
    identity = folder.name.removeprefix("web workspace ")
    fail("WORKSPACE_COPY_ID_INVALID", bool(RUN_ID.fullmatch(identity)))
    expected = (
        f".local/verification-workspaces/{run['owner']}/{run['run_id']}/"
        f"{registration['command']}/attempt-{registration['attempt']}/web workspace {identity}"
    )
    fail("WORKSPACE_COPY_LOCATION_MISMATCH", folder == private_path(child.root, Path(expected)))
    _COPY_CONTEXT = child.root, folder, set()


def _copy_dependency(
    root: Path, folder: Path, item: tuple[str, int], checked: set[Path]
) -> tuple[str, dict[str, Any]]:
    name, expected_size = item
    relative(name)
    fail("WORKSPACE_DEPENDENCY_PATH_INVALID", name.startswith("node_modules/"))
    source_file = root / name
    _source_directory(source_file.parent, checked)
    source_attrs = source_file.lstat()
    fail(
        "WORKSPACE_DEPENDENCY_REPARSE_FORBIDDEN",
        not stat.S_ISLNK(source_attrs.st_mode)
        and not (
            getattr(source_attrs, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
        ),
    )
    raw = source_file.read_bytes()
    fail("WORKSPACE_DEPENDENCY_SIZE_CHANGED", len(raw) == expected_size)
    digest = sha(raw)
    target = folder / name
    target.parent.mkdir(parents=True, exist_ok=True)
    actual_parent = target.parent.resolve()
    fail(
        "WORKSPACE_OUTPUT_REDIRECTED",
        actual_parent == target.parent.absolute() and actual_parent.is_relative_to(folder),
    )
    attrs = target.parent.lstat()
    fail(
        "WORKSPACE_OUTPUT_REDIRECTED",
        not (getattr(attrs, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT),
    )
    with target.open("xb") as stream:
        stream.write(raw)
    target_attrs = target.lstat()
    fail(
        "WORKSPACE_OUTPUT_REDIRECTED",
        not stat.S_ISLNK(target_attrs.st_mode)
        and not (
            getattr(target_attrs, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
        ),
    )
    fail(
        "WORKSPACE_DEPENDENCY_READBACK",
        sha(target.read_bytes()) == digest and target.stat().st_nlink == 1,
    )
    return name, {"sha256": digest, "size": len(raw)}


def _copy_dependency_batch(items: list[tuple[str, int]]) -> list[tuple[str, dict[str, Any]]]:
    fail("WORKSPACE_COPY_CONTEXT_MISSING", _COPY_CONTEXT is not None)
    if _COPY_CONTEXT is None:
        raise EvidenceError("WORKSPACE_COPY_CONTEXT_MISSING")
    root, folder, checked = _COPY_CONTEXT
    return [_copy_dependency(root, folder, item, checked) for item in items]


def _copy_inventory(
    child: Child, folder: Path, items: list[tuple[str, int]], policy: dict[str, Any]
) -> dict[str, Any]:
    """New policy fields are required; no fallback or less guarded fast path."""
    count = len(items)
    checked: set[Path] = set()
    workers = policy["max_copy_workers"]
    if workers == 1 or count < policy["parallel_copy_min_files"]:
        return dict(_copy_dependency(child.root, folder, item, checked) for item in items)
    context_file = child.folder / Path(child.context["registration"]).with_name(
        "child-context.json"
    )
    results: dict[str, Any] = {}
    batch_size = policy["copy_batch_files"]
    # All workers inherit the already-owned common Windows Job before any code.
    # At most one batch per worker is pending, and no raw file bytes cross IPC.
    with ProcessPoolExecutor(
        max_workers=workers,
        initializer=_copy_worker_init,
        initargs=(str(context_file), str(folder)),
    ) as executor:
        for offset in range(0, count, workers * batch_size):
            chunk = items[offset : offset + workers * batch_size]
            batches = [chunk[n : n + batch_size] for n in range(0, len(chunk), batch_size)]
            for batch in executor.map(_copy_dependency_batch, batches):
                for name, record in batch:
                    fail("WORKSPACE_COPY_DUPLICATE", name not in results)
                    results[name] = record
    fail("WORKSPACE_COPY_COUNT_MISMATCH", len(results) == count)
    return results


def listener_pids(host: str, port: int) -> set[int]:
    """Read the Windows kernel TCP owner table; an HTTP200 alone cannot prove ownership."""
    fail("WORKSPACE_WINDOWS_LISTENER_REQUIRED", os.name == "nt")
    api = ctypes.WinDLL("iphlpapi", use_last_error=True)
    api.GetExtendedTcpTable.argtypes = [
        ctypes.c_void_p,
        ctypes.POINTER(wintypes.DWORD),
        wintypes.BOOL,
        wintypes.ULONG,
        ctypes.c_int,
        wintypes.ULONG,
    ]
    api.GetExtendedTcpTable.restype = wintypes.DWORD
    families = {row[0] for row in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)}
    found: set[int] = set()
    for family in families:
        size = wintypes.DWORD()
        result = api.GetExtendedTcpTable(None, ctypes.byref(size), False, family, 3, 0)
        fail("WORKSPACE_LISTENER_TABLE_UNAVAILABLE", result in {0, 122})
        while True:
            data = ctypes.create_string_buffer(size.value)
            result = api.GetExtendedTcpTable(data, ctypes.byref(size), False, family, 3, 0)
            if result == 0:
                break
            fail("WORKSPACE_LISTENER_TABLE_UNAVAILABLE", result == 122)
        count = wintypes.DWORD.from_buffer(data, 0).value
        row_size, port_offset, pid_offset = (
            (24, 8, 20) if family == socket.AF_INET else (56, 20, 52)
        )
        fail("WORKSPACE_LISTENER_TABLE_INVALID", 4 + count * row_size <= len(data))
        for index in range(count):
            offset = 4 + index * row_size
            value = wintypes.DWORD.from_buffer(data, offset + port_offset).value
            if socket.ntohs(value & 0xFFFF) == port:
                found.add(wintypes.DWORD.from_buffer(data, offset + pid_offset).value)
    return found


def workspace_policy(root: Path) -> dict[str, Any]:
    policy = read_json(root / POLICY)
    fail(
        "WORKSPACE_POLICY_INVALID",
        set(policy)
        == {
            "schema",
            "max_dependency_files",
            "max_dependency_bytes",
            "max_copy_workers",
            "copy_batch_files",
            "parallel_copy_min_files",
        }
        and policy["schema"] == "prephase10-workspaces/v1",
    )
    for key in [
        "max_dependency_files",
        "max_dependency_bytes",
        "max_copy_workers",
        "copy_batch_files",
        "parallel_copy_min_files",
    ]:
        fail("WORKSPACE_POLICY_INVALID", type(policy[key]) is int and policy[key] > 0)
    fail(
        "WORKSPACE_POLICY_INVALID",
        policy["max_copy_workers"] in {1, 2, 4} and policy["copy_batch_files"] <= 64,
    )
    return policy


def copy_exact(source_file: Path, target: Path, expected: str) -> None:
    no_links(source_file)
    no_links(target)
    raw = source_file.read_bytes()
    fail("WORKSPACE_INPUT_CHANGED", sha(raw) == expected)
    target.parent.mkdir(parents=True, exist_ok=True)
    no_links(target.parent)
    with target.open("xb") as stream:
        stream.write(raw)
    fail(
        "WORKSPACE_COPY_READBACK_FAILED",
        sha(target.read_bytes()) == expected and target.stat().st_nlink == 1,
    )


def generated_inventory(folder: Path) -> dict[str, dict[str, Any]]:
    rows = {}
    for name in ["next-env.d.ts"]:
        path = folder / "apps/web" / name
        no_links(path)
        if path.is_file():
            rows["apps/web/" + name] = {
                "sha256": sha(path.read_bytes()),
                "size": path.stat().st_size,
            }
    output = folder / "apps/web/.next"
    no_links(output)
    paths = [output / name for name in ["BUILD_ID", "build-manifest.json", "routes-manifest.json"]]
    for kind in ["types", "dev/types"]:
        paths.extend((output / kind).rglob("*.ts"))
    for path in paths:
        no_links(path)
        if path.is_file():
            raw = path.read_bytes()
            rows[path.relative_to(folder).as_posix()] = {"sha256": sha(raw), "size": len(raw)}
    return rows


class Workspace:
    def __init__(self, child: Child, folder: Path, record: dict[str, Any]):
        self.child, self.folder, self.record = child, folder, record
        self.app = folder / "apps/web"
        run = read_json(child.folder / "run.json")
        registration = read_json(child.folder / child.context["registration"])
        fail("WORKSPACE_ID_INVALID", bool(RUN_ID.fullmatch(record["id"])))
        expected = (
            f".local/verification-workspaces/{run['owner']}/{run['run_id']}/"
            f"{registration['command']}/attempt-{registration['attempt']}/"
            f"web workspace {record['id']}"
        )
        fail(
            "WORKSPACE_LOCATION_MISMATCH",
            folder == private_path(child.root, Path(expected)) and record["folder"] == expected,
        )
        fail(
            "WORKSPACE_ADMISSION_MISMATCH",
            record["run"] == child.context["run_relative"]
            and record["namespace"] == child.context["namespace"]
            and record["source_digest"] == run["source"]["digest"],
        )
        selected = {
            n: h
            for n, h in run["source"]["files"].items()
            if n.startswith(PREFIXES) or n in ROOT_FILES
        }
        fail("WORKSPACE_SELECTED_INPUTS_MISMATCH", selected == record["selected_inputs"])
        fail(
            "WORKSPACE_POLICY_MISMATCH",
            record["policy_sha256"] == sha((child.root / POLICY).read_bytes()),
        )
        fail(
            "WORKSPACE_CONFIGURATION_MISMATCH",
            record["configuration_sha256"] == run["environment"]["application_configuration_sha256"]
            and record["application_profile"] == run["environment"]["application_profile"],
        )
        expected_copies = {
            name: {"source": name, "sha256": digest} for name, digest in selected.items()
        }
        original = (child.root / "scripts/config.mjs").read_text(encoding="utf-8")
        anchor = "export const python = path.join("
        fail("WORKSPACE_CONFIG_ADAPTER_CHANGED", original.count(anchor) == 1)
        start = original.index(anchor)
        end = original.index(");", start) + 2
        derived = (
            original[:start]
            + "export const python = "
            + json.dumps(sys.executable)
            + ";"
            + original[end:]
        ).encode()
        expected_copies["scripts/config.mjs"]["sha256"] = sha(derived)
        for package in ["ui", "api-client"]:
            prefix = WORKSPACE_LINKS[package] + "/"
            for name, digest in selected.items():
                if name.startswith(prefix):
                    expected_copies[
                        "node_modules/@cv/" + package + "/" + name.removeprefix(prefix)
                    ] = {"source": name, "sha256": digest}
        fail("WORKSPACE_COPY_ADMISSION_MISMATCH", record["physical_copies"] == expected_copies)

    @classmethod
    def create(cls, child: Child) -> Workspace:
        root = child.root
        admitted = read_json(child.folder / "run.json")["source"]
        fail("WORKSPACE_SOURCE_CHANGED", source(root) == admitted)
        policy = workspace_policy(root)
        copy_started_at = utc()
        identity = new_run_id()
        run = read_json(child.folder / "run.json")
        registration = read_json(child.folder / child.context["registration"])
        folder_name = (
            f".local/verification-workspaces/{run['owner']}/{run['run_id']}/"
            f"{registration['command']}/attempt-{registration['attempt']}/web workspace {identity}"
        )
        folder = private_path(root, Path(folder_name))
        no_links(folder)
        fail("WORKSPACE_OUTPUT_OCCUPIED", not folder.exists())
        folder.mkdir(parents=True, exist_ok=False)
        selected = {
            n: h for n, h in admitted["files"].items() if n.startswith(PREFIXES) or n in ROOT_FILES
        }
        fail(
            "WORKSPACE_REQUIRED_INPUT_MISSING",
            ROOT_FILES.issubset(selected) and "apps/web/next-env.d.ts" in selected,
        )
        copied = {}
        for name, digest in sorted(selected.items()):
            fail("WORKSPACE_DELETED_INPUT", digest != "DELETED")
            copy_exact(root / name, folder / name, digest)
            copied[name] = {"source": name, "sha256": digest}
        original = (root / "scripts/config.mjs").read_text(encoding="utf-8")
        anchor = "export const python = path.join("
        fail("WORKSPACE_CONFIG_ADAPTER_CHANGED", original.count(anchor) == 1)
        start = original.index(anchor)
        end = original.index(");", start) + 2
        derived = (
            original[:start]
            + "export const python = "
            + json.dumps(sys.executable)
            + ";"
            + original[end:]
        )
        adapter = folder / "scripts/config.mjs"
        fail(
            "WORKSPACE_CONFIG_COPY_CHANGED",
            sha(adapter.read_bytes()) == selected["scripts/config.mjs"],
        )
        adapter.write_text(derived, encoding="utf-8", newline="\n")
        copied["scripts/config.mjs"]["sha256"] = sha(adapter.read_bytes())
        # Workspace packages are physical copies, never junctions into original authors' files.
        for package in ["ui", "api-client"]:
            prefix = WORKSPACE_LINKS[package] + "/"
            for name, digest in selected.items():
                if name.startswith(prefix):
                    target = "node_modules/@cv/" + package + "/" + name.removeprefix(prefix)
                    copy_exact(root / name, folder / target, digest)
                    copied[target] = {"source": name, "sha256": digest}
        items: list[tuple[str, int]] = []
        total = 0
        source_directories: set[Path] = set()
        for current, dirs, names in os.walk(root / "node_modules", followlinks=False):
            # Inspect ancestry once for each immutable admitted dependency directory,
            # rather than repeat the entire root walk for each individual file.
            _source_directory(Path(current), source_directories)
            for name in list(dirs):
                path = Path(current) / name
                directory_attrs = path.lstat()
                if stat.S_ISLNK(directory_attrs.st_mode) or (
                    getattr(directory_attrs, "st_file_attributes", 0)
                    & stat.FILE_ATTRIBUTE_REPARSE_POINT
                ):
                    relative = path.relative_to(root).as_posix()
                    expected = (
                        WORKSPACE_LINKS.get(name)
                        if relative == "node_modules/@cv/" + name
                        else None
                    )
                    fail(
                        "WORKSPACE_DEPENDENCY_REPARSE_FORBIDDEN",
                        expected is not None and path.resolve() == (root / expected).resolve(),
                    )
                    dirs.remove(name)
                elif name in {".cache", ".vite"}:
                    dirs.remove(name)
            for name in names:
                path = Path(current) / name
                attrs = path.lstat()
                fail(
                    "WORKSPACE_DEPENDENCY_REPARSE_FORBIDDEN",
                    not stat.S_ISLNK(attrs.st_mode)
                    and not (
                        getattr(attrs, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                    ),
                )
                relative_name = path.relative_to(root).as_posix()
                total += attrs.st_size
                fail(
                    "WORKSPACE_DEPENDENCY_LIMIT",
                    len(items) < policy["max_dependency_files"]
                    and total <= policy["max_dependency_bytes"],
                )
                items.append((relative_name, attrs.st_size))
        dependencies = _copy_inventory(child, folder, items, policy)
        fail(
            "WORKSPACE_COPY_TOTAL_MISMATCH",
            len(dependencies) == len(items)
            and sum(row["size"] for row in dependencies.values()) == total,
        )
        record = {
            "schema": "cv-next-workspace/v1",
            "id": identity,
            "run": child.context["run_relative"],
            "namespace": child.context["namespace"],
            "created_at": utc(),
            "copy_started_at": copy_started_at,
            "copy_finished_at": utc(),
            "folder": folder.relative_to(root).as_posix(),
            "source_digest": admitted["digest"],
            "configuration_sha256": run["environment"]["application_configuration_sha256"],
            "application_profile": run["environment"]["application_profile"],
            "selected_inputs": selected,
            "physical_copies": copied,
            "dependencies": dependencies,
            "dependency_bytes": total,
            "copy_execution": {
                "method": "bounded-process-pool"
                if policy["max_copy_workers"] > 1
                and len(items) >= policy["parallel_copy_min_files"]
                else "serial",
                "max_workers": policy["max_copy_workers"],
                "batch_files": policy["copy_batch_files"],
            },
            "policy_sha256": sha((root / POLICY).read_bytes()),
            "lock_sha256": selected["package-lock.json"],
            "derived_config": {
                "original_sha256": selected["scripts/config.mjs"],
                "sha256": sha(adapter.read_bytes()),
                "change": (
                    "Select original locked Python; retain complete original projection validation."
                ),
            },
            "generated": ["apps/web/next-env.d.ts", "apps/web/.next/"],
            "links_into_protected_originals": False,
        }
        child.json("workspaces/" + identity + "/admission.json", record)
        return cls(child, folder, record)

    def check_inputs(self) -> None:
        no_links(self.folder)
        fail(
            "WORKSPACE_AUTHORED_PATH_SET_CHANGED",
            _authored_inventory(self.folder) == set(self.record["physical_copies"]),
        )
        fail(
            "WORKSPACE_LOCK_CHANGED",
            sha((self.child.root / "package-lock.json").read_bytes()) == self.record["lock_sha256"],
        )
        for name, expected in self.record["selected_inputs"].items():
            fail(
                "WORKSPACE_AUTHORED_INPUT_CHANGED",
                sha((self.child.root / name).read_bytes()) == expected,
            )
        for name, item in self.record["physical_copies"].items():
            if name == "apps/web/next-env.d.ts":
                continue
            path = self.folder / name
            no_links(path)
            fail(
                "WORKSPACE_STAGED_AUTHORED_CHANGED",
                sha(path.read_bytes()) == item["sha256"] and path.stat().st_nlink == 1,
            )

    def client(self) -> dict[str, Any]:
        path = os.environ.get("APP_CONFIG_FILE")
        profile = os.environ.get("APP_PROFILE")
        if path is None or profile is None:
            raise EvidenceError("WORKSPACE_EXPLICIT_CONFIG_REQUIRED")
        fail(
            "WORKSPACE_CONFIGURATION_CHANGED",
            sha(Path(path).read_bytes()) == self.record["configuration_sha256"]
            and profile == self.record["application_profile"],
        )
        fail("TLS_VERIFICATION_REQUIRED", os.environ.get("NODE_TLS_REJECT_UNAUTHORIZED") != "0")
        try:
            settings = load_settings(Path(path or ""), Profile(profile), Component.WEB)
        except (OSError, ValueError):
            raise EvidenceError("WORKSPACE_CONFIGURATION_INVALID") from None
        fail(
            "WORKSPACE_DEVELOPMENT_PROFILE_REQUIRED",
            settings.profile in {Profile.DEVELOPMENT, Profile.TEST},
        )
        return client_projection(settings).model_dump(mode="json")

    def runtime_env(self) -> dict[str, str]:
        client = self.client()
        return {
            **os.environ,
            "PYTHONDONTWRITEBYTECODE": "1",
            "CV_CLIENT_CONFIG": json.dumps(client),
            "CV_WEB_ORIGIN": client["web_origin"],
            "CV_DESKTOP_ORIGIN": client["desktop_origin"],
            "CV_PUBLIC_API_ORIGIN": client["api_origin"],
            "CV_REQUEST_TIMEOUT_MS": str(client["request_timeout_ms"]),
        }

    def next_argv(self, mode: str) -> list[str]:
        client = self.client()
        argv = [executable("node"), str(self.folder / "node_modules/next/dist/bin/next"), mode]
        if mode in {"dev", "build"}:
            argv += ["--webpack"]
        if mode in {"dev", "start"}:
            argv += ["--hostname", client["web_host"], "--port", str(client["web_port"])]
        return argv

    def typecheck(self) -> dict[str, Any]:
        self.check_inputs()
        argv = [
            executable("node"),
            str(self.folder / "node_modules/typescript/bin/tsc"),
            "-p",
            str(self.app / "tsconfig.json"),
            "--incremental",
            "false",
        ]
        started = utc()
        result = subprocess.run(  # noqa: S603 - physical admitted TypeScript copy, explicit argv
            argv,
            cwd=self.folder,
            env=self.runtime_env(),
            check=False,
            shell=False,
        )
        fail("WORKSPACE_TYPECHECK_FAILED", result.returncode == 0)
        self.check_inputs()
        return {
            "argv": safe_argv(argv, self.child.root),
            "started_at": started,
            "finished_at": utc(),
            "actual_exit_code": result.returncode,
        }

    def _finite_owned(self, argv: list[str], label: str) -> dict[str, Any]:
        limits = evidence_policy(self.child.root)
        tree = OwnedTree()
        process: subprocess.Popen[bytes] | None = None
        status = "incomplete"
        observations: list[dict[str, Any]] = []
        started = utc()
        try:
            process = subprocess.Popen(  # noqa: S603 - trusted host, release after job assignment
                [sys.executable, "-B", str(Path(__file__).with_name("command_host.py"))],
                cwd=self.app,
                env=self.runtime_env(),
                shell=False,
                stdin=subprocess.PIPE,
                creationflags=(subprocess.CREATE_NEW_PROCESS_GROUP | 0x4) if os.name == "nt" else 0,
                start_new_session=os.name != "nt",
            )
            tree.bind(process)
            pipe = process.stdin
            fail("WORKSPACE_RELEASE_PIPE_MISSING", pipe is not None)
            if pipe is not None:
                pipe.write(encoded(argv))
                pipe.close()
            deadline = time.monotonic() + limits["command_timeout_seconds"]
            while process.poll() is None or tree.active():
                members = tree.members()
                if not observations or observations[-1]["members"] != members:
                    observations.append(
                        {"at": utc(), "members": members, "root_exit_code": process.poll()}
                    )
                if time.monotonic() >= deadline:
                    status = "timeout"
                    break
                time.sleep(limits["poll_seconds"])
            if status == "incomplete":
                status = "completed"
        finally:
            try:
                if process is not None and (process.poll() is None or tree.active()):
                    tree.stop(process, limits["process_grace_seconds"])
                remaining = tree.members()
            finally:
                tree.close()
        record = {
            "schema": "cv-next-owned-process/v1",
            "argv": safe_argv(argv, self.child.root),
            "started_at": started,
            "finished_at": utc(),
            "status": status,
            "actual_root_exit_code": process.returncode if process is not None else None,
            "remaining_owned": remaining,
            "observations": observations,
            "host_release": "after-ownership-before-command",
        }
        self.child.json("workspaces/" + self.record["id"] + "/process-" + label + ".json", record)
        fail(
            "WORKSPACE_NEXT_INCOMPLETE",
            status == "completed" and record["actual_root_exit_code"] == 0 and not remaining,
        )
        return record

    def finite(self, mode: str, *, label: str | None = None) -> dict[str, Any]:
        label = mode if label is None else label
        fail("WORKSPACE_OPERATION_LABEL_INVALID", bool(IDENTIFIER.fullmatch(label)))
        self.check_inputs()
        no_links(self.app / ".next")
        fail("WORKSPACE_OUTPUT_OCCUPIED", not (self.app / ".next").exists())
        fail("WORKSPACE_FINITE_MODE_INVALID", mode in {"build", "typegen"})
        argv = self.next_argv(mode)
        started = utc()
        process_record = self._finite_owned(argv, label)
        types = self.app / ".next/types"
        fail(
            "WORKSPACE_GENERATED_TYPES_MISSING",
            (types / "routes.d.ts").is_file()
            and (types / "root-params.d.ts").is_file()
            and (self.app / "next-env.d.ts").is_file(),
        )
        if mode == "build":
            fail("WORKSPACE_BUILD_ARTIFACT_MISSING", (self.app / ".next/BUILD_ID").is_file())
        typed = self.typecheck()
        result_record = {
            "schema": "cv-next-finite-operation/v1",
            "mode": mode,
            "argv": safe_argv(argv, self.child.root),
            "started_at": started,
            "finished_at": utc(),
            "actual_exit_code": process_record["actual_root_exit_code"],
            "process": process_record,
            "typecheck": typed,
            "generated": generated_inventory(self.folder),
        }
        self.child.json("workspaces/" + self.record["id"] + "/" + label + ".json", result_record)
        return result_record

    def archive_generated(self, label: str, expected: dict[str, Any]) -> dict[str, Any]:
        fail("WORKSPACE_OPERATION_LABEL_INVALID", bool(IDENTIFIER.fullmatch(label)))
        self.check_inputs()
        fail("WORKSPACE_GENERATED_CHANGED", generated_inventory(self.folder) == expected)
        original = self.app / ".next"
        no_links(original)
        fail("WORKSPACE_ARCHIVE_ESCAPE", original.resolve().is_relative_to(self.folder))
        for path in original.rglob("*"):
            no_links(path)
        archive = self.folder / "generated-history" / label
        no_links(archive)
        fail("WORKSPACE_ARCHIVE_OCCUPIED", not archive.exists())
        archive.mkdir(parents=True, exist_ok=False)
        fail("WORKSPACE_ARCHIVE_ESCAPE", archive.resolve().is_relative_to(self.folder))
        original.rename(archive / ".next")
        copy_exact(
            self.app / "next-env.d.ts",
            archive / "next-env.d.ts",
            expected["apps/web/next-env.d.ts"]["sha256"],
        )
        result = {"archive": archive.relative_to(self.child.root).as_posix(), "generated": expected}
        self.child.json("workspaces/" + self.record["id"] + "/archive-" + label + ".json", result)
        return result

    def serve(
        self, mode: str, *, stop_after_ready: bool = False, label: str = "server"
    ) -> int | dict[str, Any]:
        fail("WORKSPACE_OPERATION_LABEL_INVALID", bool(IDENTIFIER.fullmatch(label)))
        fail("WORKSPACE_SERVER_MODE_INVALID", mode in {"dev", "start"})
        if mode == "start":
            self.finite("build")
        self.check_inputs()
        client = self.client()
        fail("WORKSPACE_PORT_OCCUPIED", not listener_pids(client["web_host"], client["web_port"]))
        if mode == "dev":
            no_links(self.app / ".next")
            fail("WORKSPACE_OUTPUT_OCCUPIED", not (self.app / ".next").exists())
        argv = self.next_argv(mode)
        started = utc()
        tree = OwnedTree()
        process: subprocess.Popen[bytes] | None = None
        try:
            process = subprocess.Popen(  # noqa: S603 - trusted host released after job assignment
                [sys.executable, "-B", str(Path(__file__).with_name("command_host.py"))],
                cwd=self.app,
                env=self.runtime_env(),
                shell=False,
                stdin=subprocess.PIPE,
                creationflags=(subprocess.CREATE_NEW_PROCESS_GROUP | 0x4) if os.name == "nt" else 0,
                start_new_session=os.name != "nt",
            )
            tree.bind(process)
            pipe = process.stdin
            fail("WORKSPACE_RELEASE_PIPE_MISSING", pipe is not None)
            if pipe is not None:
                pipe.write(encoded(argv))
                pipe.close()
            self.child.json(
                "workspaces/" + self.record["id"] + "/" + label + "-started.json",
                {
                    "argv": safe_argv(argv, self.child.root),
                    "started_at": started,
                    "identity": process_identity(process.pid),
                    "members": tree.members(),
                    "mode": mode,
                },
            )
            deadline = time.monotonic() + client["request_timeout_ms"] * 6 / 1000
            while True:
                fail("WORKSPACE_SERVER_EXITED", process.poll() is None)
                try:
                    response = httpx.get(
                        client["web_origin"],
                        timeout=client["request_timeout_ms"] / 1000,
                        trust_env=False,
                    )
                    if response.status_code == 200:
                        break
                except httpx.HTTPError:
                    pass
                fail("WORKSPACE_READINESS_TIMEOUT", time.monotonic() < deadline)
                time.sleep(
                    read_json(self.child.root / "infra/verification/policy.json")["poll_seconds"]
                )
            kind = ".next/dev/types" if mode == "dev" else ".next/types"
            members = tree.members()
            listeners = listener_pids(client["web_host"], client["web_port"])
            owned_listeners = [
                m
                for m in members
                if m["pid"] in listeners
                and m.get("identity") is not None
                and m["identity"]["running"]
                and m.get("in_owned_job") is True
            ]
            fail(
                "WORKSPACE_LISTENER_NOT_OWNED",
                bool(owned_listeners) and {m["pid"] for m in owned_listeners} == listeners,
            )
            fail(
                "WORKSPACE_GENERATED_TYPES_MISSING",
                (self.app / kind / "routes.d.ts").is_file()
                and (self.app / kind / "root-params.d.ts").is_file(),
            )
            self.child.json(
                "workspaces/" + self.record["id"] + "/" + label + "-ready.json",
                {
                    "mode": mode,
                    "identity": process_identity(process.pid),
                    "members": tree.members(),
                    "listeners": owned_listeners,
                    "status": response.status_code,
                    "body_sha256": sha(response.content),
                    "generated": generated_inventory(self.folder),
                    "at": utc(),
                    "namespace": self.child.context["namespace"],
                },
            )
            print("CV_NEXT_WORKSPACE_READY " + self.record["id"], flush=True)
            if stop_after_ready:
                tree.stop(process, evidence_policy(self.child.root)["process_grace_seconds"])
                remaining = tree.members()
                fail("WORKSPACE_SERVER_CLEANUP_INCOMPLETE", not remaining and not tree.active())
                typed = self.typecheck()
                record = {
                    "schema": "cv-next-controlled-development/v1",
                    "mode": mode,
                    "ready_http_status": response.status_code,
                    "listeners": owned_listeners,
                    "actual_root_exit_code": process.returncode,
                    "termination": "requested-fixture-stop-after-real-ready",
                    "remaining_owned": remaining,
                    "typecheck": typed,
                    "generated": generated_inventory(self.folder),
                }
                self.child.json("workspaces/" + self.record["id"] + "/" + label + ".json", record)
                return record
            return process.wait()
        finally:
            try:
                if process is not None and (process.poll() is None or tree.active()):
                    tree.stop(
                        process,
                        read_json(self.child.root / "infra/verification/policy.json")[
                            "process_grace_seconds"
                        ],
                    )
            finally:
                tree.close()


def browser(dev: bool) -> int:
    child = Child.from_environment()
    workspace = Workspace.create(child)
    admission_file = (
        child.folder
        / child.context["namespace"]
        / "workspaces"
        / workspace.record["id"]
        / "admission.json"
    )
    binding = {
        "schema": "cv-next-server-binding/v1",
        "workspace_id": workspace.record["id"],
        "admission_sha256": sha(admission_file.read_bytes()),
        "run": child.context["run_relative"],
        "namespace": child.context["namespace"],
        "source_digest": workspace.record["source_digest"],
    }
    binding_file = child.scratch("next-server-binding.json")
    with binding_file.open("xb") as stream:
        stream.write(encoded(binding))
    child.json("next-server-binding.json", binding)
    server_env = {
        **os.environ,
        "CV_NEXT_WORKSPACE_BINDING": str(binding_file),
        "CV_NEXT_WORKSPACE_BINDING_SHA256": sha(binding_file.read_bytes()),
    }
    argv = [
        executable("node"),
        str(child.root / "node_modules/@playwright/test/cli.js"),
        "test",
        "-c",
        "tests/ui/playwright.dev.config.ts" if dev else "tests/ui/playwright.config.ts",
    ]
    result = subprocess.run(  # noqa: S603 - locked installed Playwright, explicit config and argv
        argv, cwd=child.root, env=server_env, check=False, shell=False
    )
    fail("WORKSPACE_BROWSER_FAILED", result.returncode == 0)
    admission = workspace.record
    folder = workspace.folder
    ready = read_json(
        child.folder
        / child.context["namespace"]
        / "workspaces"
        / admission["id"]
        / "server-ready.json"
    )
    fail("WORKSPACE_BROWSER_MODE_MISMATCH", ready["mode"] == ("dev" if dev else "start"))
    typed = workspace.typecheck()
    child.json(
        "workspaces/" + admission["id"] + "/browser-final.json",
        {
            "actual_browser_exit": result.returncode,
            "typecheck": typed,
            "source_digest": admission["source_digest"],
            "generated": generated_inventory(folder),
        },
    )
    return result.returncode


def main() -> int:
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    nxt = sub.add_parser("next")
    nxt.add_argument("mode", choices=["build", "dev", "start", "typegen"])
    br = sub.add_parser("browser")
    br.add_argument("--development", action="store_true")
    args = parser.parse_args()
    if args.action == "browser":
        return browser(args.development)
    child = Child.from_environment()
    selected = os.environ.get("CV_NEXT_WORKSPACE_BINDING")
    selected_hash = os.environ.get("CV_NEXT_WORKSPACE_BINDING_SHA256")
    if selected is not None or selected_hash is not None:
        fail("WORKSPACE_BINDING_INCOMPLETE", selected is not None and selected_hash is not None)
        expected_file = child.scratch("next-server-binding.json")
        fail("WORKSPACE_BINDING_LOCATION", Path(selected or "") == expected_file)
        fail("WORKSPACE_BINDING_CHANGED", sha(expected_file.read_bytes()) == selected_hash)
        binding = read_json(expected_file)
        fail(
            "WORKSPACE_BINDING_CONTEXT",
            binding["schema"] == "cv-next-server-binding/v1"
            and binding["run"] == child.context["run_relative"]
            and binding["namespace"] == child.context["namespace"]
            and binding["source_digest"] == read_json(child.folder / "run.json")["source"]["digest"]
            and args.mode in {"dev", "start"},
        )
        fail(
            "WORKSPACE_BINDING_PUBLICATION_CHANGED",
            binding
            == read_json(child.folder / child.context["namespace"] / "next-server-binding.json"),
        )
        fail("WORKSPACE_BINDING_ID", bool(RUN_ID.fullmatch(binding["workspace_id"])))
        published = (
            child.folder
            / child.context["namespace"]
            / "workspaces"
            / binding["workspace_id"]
            / "admission.json"
        )
        fail(
            "WORKSPACE_ADMISSION_CHANGED",
            sha(published.read_bytes()) == binding["admission_sha256"],
        )
        admission = read_json(published)
        workspace = Workspace(child, child.root / admission["folder"], admission)
    else:
        workspace = Workspace.create(child)
    if args.mode in {"dev", "start"}:
        result = workspace.serve(args.mode)
        if not isinstance(result, int):
            raise EvidenceError("WORKSPACE_SERVER_RESULT_INVALID")
        return result
    workspace.finite(args.mode)
    return 0


if __name__ == "__main__":
    sys.exit(main())
