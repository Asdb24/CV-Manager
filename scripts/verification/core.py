"""Shared schema, path and source checks; no artifact writer."""

from __future__ import annotations

import hashlib
import importlib.metadata
import json
import math
import os
import platform
import re
import shutil
import stat
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath, PureWindowsPath
from typing import Any, cast

SCHEMA = "cv-evidence/v1"
OWNER = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")
RUN_ID = re.compile(r"[0-9]{8}T[0-9]{12}Z-[a-f0-9]{16}\Z")
IDENTIFIER = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")
EXCLUSIONS = (
    ".local/",
    ".git/",
    "node_modules/",
    ".venv/",
    "artifacts/",
    "test-results/",
    "playwright-report/",
    ".pytest_cache/",
    ".mypy_cache/",
    ".ruff_cache/",
)
BINARY_SUFFIXES = {".exe", ".dll", ".zip", ".onnx", ".bin", ".png", ".jpg", ".pdf", ".pyc"}
SECRET = re.compile(
    rb"Bearer [A-Za-z0-9_-]{24,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"
    rb"|postgres(?:ql)?://[^\s:/]+:[^\s@]+@"
)


class EvidenceError(ValueError):
    """Stable failure code without raw secrets or database error content."""


def fail(code: str, condition: bool) -> None:
    if not condition:
        raise EvidenceError(code)


def utc() -> str:
    return datetime.now(UTC).isoformat()


def executable(name: str) -> str:
    resolved = shutil.which(name)
    if resolved is None:
        raise EvidenceError("LOCKED_EXECUTABLE_UNAVAILABLE")
    return str(Path(resolved).resolve(strict=True))


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def encoded(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode()


def read_json(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as error:
        raise EvidenceError("EVIDENCE_JSON_MISSING_OR_INVALID") from error
    fail("EVIDENCE_JSON_OBJECT_REQUIRED", isinstance(value, dict))
    return cast(dict[str, Any], value)


def git(root: Path, *args: str) -> str:
    return subprocess.check_output(  # noqa: S603 - fixed git executable, caller-owned argv
        [executable("git"), *args],
        cwd=root,
        text=True,
        encoding="utf-8",
        env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"},
        stderr=subprocess.PIPE,
        timeout=30,
    ).strip()


def git_head(root: Path) -> str:
    try:
        return git(root, "rev-parse", "--verify", "HEAD")
    except subprocess.CalledProcessError:
        # A disposable/new repository can have an unborn branch; never invent a SHA.
        git(root, "symbolic-ref", "HEAD")
        return "UNBORN"


def no_links(path: Path) -> None:
    for current in [path, *path.parents]:
        if current.exists() or current.is_symlink():
            attrs = current.lstat()
            fail(
                "EVIDENCE_REPARSE_FORBIDDEN",
                not current.is_symlink()
                and not (
                    getattr(attrs, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                ),
            )


def relative(value: str) -> PurePosixPath:
    fail("EVIDENCE_CHILD_PATH_INVALID", isinstance(value, str) and bool(value))
    fail(
        "EVIDENCE_CHILD_PATH_INVALID",
        "\\" not in value and ":" not in value and "\x00" not in value,
    )
    posix = PurePosixPath(value)
    devices = {
        "CON",
        "PRN",
        "AUX",
        "NUL",
        *{f"COM{i}" for i in range(1, 10)},
        *{f"LPT{i}" for i in range(1, 10)},
    }
    fail(
        "EVIDENCE_CHILD_PATH_INVALID",
        all(part.split(".", 1)[0].upper() not in devices for part in posix.parts),
    )
    fail(
        "EVIDENCE_CHILD_PATH_INVALID",
        not posix.is_absolute() and not PureWindowsPath(value).is_absolute(),
    )
    fail(
        "EVIDENCE_CHILD_PATH_INVALID",
        value == posix.as_posix()
        and all(part not in {"", ".", ".."} and part.rstrip(". ") == part for part in posix.parts),
    )
    return posix


def contained(root: Path, name: str) -> Path:
    child = root / relative(name)
    no_links(child)
    fail("EVIDENCE_PATH_ESCAPE", child.resolve().is_relative_to(root.resolve()))
    return child


def private_path(root: Path, value: Path) -> Path:
    candidate = value if value.is_absolute() else root / value
    no_links(candidate)
    fail(
        "PRIVATE_OUTPUT_MUST_BE_IGNORED_LOCAL",
        candidate.resolve().is_relative_to((root / ".local").resolve()),
    )
    return candidate.resolve()


def project_root(value: Path) -> Path:
    no_links(value)
    root = value.resolve(strict=True)
    fail(
        "ACTUAL_GIT_ROOT_REQUIRED",
        Path(git(root, "rev-parse", "--show-toplevel")).resolve() == root,
    )
    return root


def policy(root: Path) -> dict[str, Any]:
    value: dict[str, Any] = read_json(root / "infra/verification/policy.json")
    expected = {
        "schema",
        "command_timeout_seconds",
        "review_timeout_seconds",
        "process_grace_seconds",
        "poll_seconds",
        "max_log_bytes",
        "max_artifact_bytes",
    }
    fail(
        "EVIDENCE_POLICY_INVALID",
        set(value) == expected and value["schema"] == "cv-evidence-policy/v1",
    )
    for name in expected - {"schema"}:
        fail(
            "EVIDENCE_POLICY_INVALID",
            type(value[name]) in {int, float}
            and math.isfinite(value[name])
            and value[name] > 0
            and (name == "poll_seconds" or type(value[name]) is int),
        )
    return value


def source(root: Path) -> dict[str, Any]:
    listing = git(root, "ls-files", "--cached", "--others", "--exclude-standard", "-z")
    files: dict[str, str] = {}
    for name in sorted(set(listing.rstrip("\x00").split("\x00")) - {""}):
        if name.startswith(EXCLUSIONS) or any(
            part in {"__pycache__", ".next", "target", "dist"} for part in PurePosixPath(name).parts
        ):
            continue
        if PurePosixPath(name).suffix.lower() in BINARY_SUFFIXES:
            continue
        path = contained(root, name)
        files[name] = sha(path.read_bytes()) if path.is_file() else "DELETED"
    identity = {
        "schema": "cv-source/v1",
        "algorithm": "sha256(canonical sorted path-to-byte-sha256 JSON)",
        "exclusions": list(EXCLUSIONS),
        "binary_suffixes": sorted(BINARY_SUFFIXES),
        "files": files,
    }
    return {**identity, "digest": sha(encoded(identity))}


def environment(profile: str) -> dict[str, str]:
    fail("EVIDENCE_PROFILE_REQUIRED", bool(OWNER.fullmatch(profile)))
    versions = {name: importlib.metadata.version(name) for name in ["pytest", "ruff", "mypy"]}
    powershell = subprocess.check_output(  # noqa: S603 - resolved pwsh, fixed read-only version query
        [
            executable("pwsh"),
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "$PSVersionTable.PSVersion.ToString()",
        ],
        text=True,
        encoding="utf-8",
        timeout=10,
    )
    return {
        **versions,
        "powershell": powershell.strip(),
        "application_profile": os.environ.get("APP_PROFILE", "NOT_SELECTED"),
        "application_configuration_sha256": sha(Path(os.environ["APP_CONFIG_FILE"]).read_bytes())
        if os.environ.get("APP_CONFIG_FILE")
        else "NOT_SELECTED",
        "os": platform.system(),
        "os_release": platform.release(),
        "architecture": platform.machine(),
        "python": platform.python_version(),
        "node": subprocess.check_output(  # noqa: S603 - resolved locked Node version
            [executable("node"), "--version"], text=True, timeout=10
        ).strip(),
        "profile": profile,
    }  # noqa: S603


def redact(data: bytes, sentinels: tuple[bytes, ...] = ()) -> bytes:
    output = SECRET.sub(b"[REDACTED]", data)
    output = re.sub(
        rb'(?i)("?(?:password|token|secret)"?\s*[:=]\s*)("[^"\r\n]+"|[^\s,;]+)',
        rb"\1[REDACTED]",
        output,
    )
    for sentinel in sentinels:
        if sentinel:
            output = output.replace(sentinel, b"[REDACTED]")
    return output


def redaction_sentinels() -> tuple[bytes, ...]:
    values = json.loads(os.environ.get("CV_EVIDENCE_REDACTION_SENTINELS", "[]"))
    fail(
        "REDACTION_SETTINGS_INVALID",
        isinstance(values, list) and all(isinstance(v, str) and v for v in values),
    )
    return tuple(v.encode() for v in values)


def safe_argv(argv: list[str], root: Path) -> list[str]:
    fail(
        "COMMAND_ARGV_REQUIRED",
        bool(argv) and all(isinstance(v, str) and "\x00" not in v for v in argv),
    )
    sentinels = redaction_sentinels()
    result = []
    for value in argv:
        fail(
            "SENSITIVE_COMMAND_ARGUMENT",
            not SECRET.search(value.encode())
            and not any(sentinel in value.encode() for sentinel in sentinels)
            and not re.search(r"(?i)^--?(password|token|secret|dsn)(=|$)", value),
        )
        if value == sys.executable:
            value = "<locked-python>"
        elif value.startswith(str(root)):
            value = "<project>/" + Path(value).relative_to(root).as_posix()
        result.append(value)
    return result


def command_argv(spec: dict[str, Any]) -> list[str]:
    return [sys.executable if arg == "{python}" else arg for arg in spec["argv"]]
