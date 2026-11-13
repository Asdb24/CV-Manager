"""Launch an owned Tauri session for MAIN Computer Use and the private operator."""

from __future__ import annotations

import argparse
import ctypes
import json
import os
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any, BinaryIO
from uuid import uuid4

from cv_foundation.windows_privacy import protect_directory

from scripts.phase12_ui_fixture import MAIN_PRIVATE, ROOT, assignment_for, publish, write_json
from scripts.verification.core import executable, no_links
from scripts.verification.processes import process_identity


@contextmanager
def exclusive_writer(path: Path) -> Iterator[BinaryIO]:
    """Hold a Windows share-denying handle; process exit releases ownership automatically."""
    import msvcrt
    from ctypes import wintypes

    no_links(path)
    if path.parent != MAIN_PRIVATE / "cargo-cache":
        assignment_for(path.parent)
    if os.name != "nt":
        raise RuntimeError("WINDOWS_NATIVE_WRITER_GUARD_REQUIRED")
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateFileW.argtypes = [
        wintypes.LPCWSTR,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.c_void_p,
        wintypes.DWORD,
        wintypes.DWORD,
        wintypes.HANDLE,
    ]
    kernel.CreateFileW.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = kernel.CreateFileW(str(path), 0xC0000000, 0, None, 4, 0x80, None)
    if handle == ctypes.c_void_p(-1).value:
        raise OSError(ctypes.get_last_error(), "NATIVE_CACHE_EXCLUSIVE_WRITER_UNAVAILABLE")
    try:
        descriptor = msvcrt.open_osfhandle(int(handle), os.O_RDWR | os.O_NOINHERIT)
    except BaseException:
        kernel.CloseHandle(handle)
        raise
    with os.fdopen(descriptor, "w+b") as stream:
        stream.seek(0)
        stream.truncate(0)
        yield stream


@contextmanager
def cargo_cache(directory: Path) -> Iterator[Path]:
    if assignment_for(directory, 65229) != "main-native":
        raise ValueError("CARGO_CACHE_REQUIRES_MAIN_NATIVE_ASSIGNMENT")
    cache = MAIN_PRIVATE / "cargo-cache"
    no_links(cache)
    cache.mkdir(exist_ok=True)
    protect_directory(cache)
    acquired = False
    try:
        with exclusive_writer(cache / "writer.lock") as lease:
            acquired = True
            lease.write(
                json.dumps(
                    {"run": directory.name, "process": process_identity(os.getpid())}
                ).encode()
            )
            lease.flush()
            os.fsync(lease.fileno())
            publish(
                directory,
                "phase12-native-cache-acquired.json",
                {
                    "assignment": "main-native",
                    "cache": cache.relative_to(ROOT).as_posix(),
                    "exclusive_writer": True,
                    "process": process_identity(os.getpid()),
                },
            )
            yield cache
    finally:
        if acquired:
            lifetime = directory / "phase12-ui-tauri-lifetime.json"
            observations = (
                json.loads(lifetime.read_bytes())["observations"] if lifetime.is_file() else []
            )
            stopped = bool(
                observations
                and observations[-1].get("event") == "stopped"
                and observations[-1].get("active") is False
            )
            publish(
                directory,
                "phase12-native-cache-released.json",
                {
                    "exclusive_handle_closed": True,
                    "owned_descendants_stopped_before_release": stopped,
                },
            )


def inspect(
    directory: Path, context: dict[str, Any], environment: dict[str, str], seconds: int
) -> int:
    from scripts.phase12_ui_tests import owned_process

    native = json.loads((ROOT / "apps/desktop/src-tauri/tauri.conf.json").read_bytes())
    fixture = context["fixture"]
    if (
        assignment_for(directory, fixture["database_port"]) != "main-native"
        or fixture["assignment"] != "main-native"
    ):
        raise ValueError("NATIVE_LAUNCH_REQUIRES_EXPLICIT_MAIN_ASSIGNMENT")
    native["build"].update(devUrl=fixture["ui_origin"], beforeDevCommand=None)
    native["app"]["windows"][0].update(width=1000, height=760, center=True)
    native["app"]["security"]["csp"] += "; connect-src 'self' " + fixture["api_origin"]
    overlay = directory / "tauri.dev.json"
    write_json(overlay, native)
    publish(
        directory,
        "phase12-native-plan.json",
        {
            "assignment": "main-native",
            "database_port": 65229,
            "seed_after_build": "MAIN invokes native-seed after observing the built native window",
            "consent": "Fresh API-created candidate; original consent window retained",
            "minimum_window": {"width": 640, "height": 480},
            "operator_observations_required": True,
        },
    )
    with (
        cargo_cache(directory) as cache,
        owned_process(
            directory,
            "tauri",
            [
                executable("node"),
                str(ROOT / "node_modules/@tauri-apps/cli/tauri.js"),
                "dev",
                "--no-watch",
                "--config",
                str(overlay),
                "--",
                "--locked",
            ],
            {**environment, "CARGO_TARGET_DIR": str(cache)},
            cwd=ROOT / "apps/desktop",
        ) as process,
    ):
        # MAIN performs actual native interaction and records its observed sizes.
        deadline = time.monotonic() + seconds
        while not context["stop"].wait(min(1, max(0, deadline - time.monotonic()))):
            if process.poll() is not None or time.monotonic() >= deadline:
                break
        completed = context["stop"].is_set()
        publish(
            directory,
            "phase12-native-operator-completion.json",
            {
                "operator_finished": completed,
                "native_ui_acceptance": "MAIN-owned observations required",
            },
        )
        return 0 if completed else 1


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture", type=Path, required=True)
    parser.add_argument(
        "action",
        choices=(
            "readback",
            "stage",
            "revoke",
            "pause-api",
            "resume-api",
            "finish",
            "browser-user",
            "native-seed",
        ),
    )
    parser.add_argument("--application-id")
    parser.add_argument("--expected-revision", type=int)
    parser.add_argument(
        "--target-stage", choices=("received", "evaluating", "interview", "hired", "not_continuing")
    )
    parser.add_argument("--reason")
    parser.add_argument("--session-id")
    parser.add_argument("--built-window-observed", action="store_true")
    args = parser.parse_args()
    target = args.fixture.resolve(strict=True)
    fixture = json.loads(target.read_bytes())
    if assignment_for(target.parent, fixture["database_port"]) != fixture["assignment"]:
        parser.error("fixture assignment does not match its physical root and port")
    if args.action == "native-seed" and fixture["assignment"] != "main-native":
        parser.error("native-seed requires explicit main-native assignment")
    if args.action == "native-seed" and not args.built_window_observed:
        parser.error("native-seed requires MAIN's explicit built-window observation")
    operator = Path(fixture["operator_directory"])
    if operator.resolve() != target.parent / "operator":
        parser.error("operator directory does not match the owned fixture")
    identity = str(uuid4())
    command = {"id": identity, "action": args.action}
    if args.action == "native-seed":
        command["built_window_observed"] = True
    for key in ("application_id", "expected_revision", "target_stage", "reason", "session_id"):
        if (value := getattr(args, key)) is not None:
            command[key] = value
    pending = operator / (identity + ".pending.json")
    write_json(pending, command)
    pending.rename(operator / (identity + ".request.json"))
    response = operator / (identity + ".response.json")
    deadline = time.monotonic() + fixture["request_timeout_ms"] / 1000 * (
        8 if args.action == "native-seed" else 1
    )
    while not response.is_file():
        if time.monotonic() >= deadline:
            raise RuntimeError("PHASE12_OPERATOR_TIMED_OUT")
        time.sleep(0.05)
    result = json.loads(response.read_bytes())
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
