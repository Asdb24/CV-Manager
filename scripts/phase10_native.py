"""Owned native shell; narrow synthetic inspection controls, without arbitrary execution."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any
from uuid import UUID

from scripts.verification.command_process import OwnedTree
from scripts.verification.core import (
    encoded,
    executable,
    fail,
    no_links,
    policy,
    read_json,
    sha,
    utc,
)
from scripts.verification.processes import process_identity
from scripts.verification.storage import Child


def shell_members(members: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """A missing image path cannot identify a shell; it is not an empty process."""
    return [
        member
        for member in members
        if isinstance(member.get("image_path"), str)
        and Path(member["image_path"]).name == "agency-cv-shell.exe"
    ]


def capture_extension(raw: bytes) -> str:
    """Keep actual tool image bytes; never relabel JPEG as PNG."""
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if raw.startswith(b"\xff\xd8\xff") and raw.endswith(b"\xff\xd9"):
        return ".jpg"
    raise ValueError("NATIVE_CAPTURE_FORMAT_UNSUPPORTED")


def inspect(
    child: Child,
    directory: Path,
    configuration: Path,
    viewport: str,
    workspace: Any,
    authority: Any,
    company: dict[str, Any],
    recruiter: str,
    pause_api: Callable[[], None],
    resume_api: Callable[[], None],
) -> int:
    dimensions = {"1280x800": (1280, 800), "1024x768": (1024, 768)}
    fail("NATIVE_VIEWPORT_NOT_ADMITTED", viewport in dimensions)
    limits = policy(child.root)
    # Explicit API setup, not native-authored evidence. The real native workflow
    # must edit/save/approve another immutable version and read it back.
    from test_rubrics import body, setup_job

    _company, position, jd, source_record = setup_job(workspace, authority)
    company = workspace.client.get(
        "/staff/v1/companies/" + _company,
        headers=authority.headers(),
        params={"purpose_id": authority.purpose},
    ).json()
    data = body(authority, position, jd, source_record)
    data["definition"]["title"] = "SYNTHETIC native seeded draft " + viewport
    for index, anchor in enumerate(data["definition"]["criteria"][0]["levels"]):
        anchor["duration"] = {
            "unit": "months",
            "lower": str(index) + ".5",
            "upper": str(index + 1) + ".5" if index < 4 else None,
            "lower_closed": True,
            "upper_closed": False,
        }
    response = workspace.client.post(
        "/staff/v1/companies/"
        + company["id"]
        + "/positions/"
        + position["id"]
        + "/rubric-definitions",
        headers=authority.headers(),
        json=data,
    )
    fail("NATIVE_SEED_DRAFT_FAILED", response.status_code == 201)
    seed = {
        "company": company,
        "position": position,
        "jd": jd,
        "source": source_record,
        "draft": response.json(),
        "scope": "API-seeded setup only; native changes/approval still required",
    }
    with (directory / "native-seed.json").open("xb") as stream:
        stream.write(encoded(seed))
    child.json("native-seed-setup.json", seed)
    config = read_json(configuration)
    native = read_json(child.root / "apps/desktop/src-tauri/tauri.conf.json")
    width, height = dimensions[viewport]
    native["build"].update(devUrl=config["network"]["desktop_origin"], beforeDevCommand=None)
    native["app"]["windows"][0].update(width=width, height=height)
    native["app"]["security"]["csp"] += "; connect-src 'self' " + config["network"]["api_origin"]
    overlay = directory / "tauri.dev.json"
    with overlay.open("xb") as stream:
        stream.write(encoded(native))
    controls, captures = directory / "controls", directory / "native-captures"
    controls.mkdir(exist_ok=False)
    captures.mkdir(exist_ok=False)
    tree = OwnedTree()
    process: subprocess.Popen[bytes] | None = None
    observations: list[dict[str, Any]] = []
    handled: set[str] = set()
    captured: set[str] = set()
    capture_bytes = 0
    started = time.monotonic()
    try:
        with (
            child.scratch("native-stdout.log").open("xb") as stdout,
            child.scratch("native-stderr.log").open("xb") as stderr,
        ):
            process = subprocess.Popen(  # noqa: S603 - fixed host, release only after owned job binding
                [sys.executable, "-B", str(child.root / "scripts/verification/command_host.py")],
                cwd=child.root / "apps/desktop",
                env={**os.environ, "APP_CONFIG_FILE": str(configuration), "APP_PROFILE": "test"},
                stdin=subprocess.PIPE,
                stdout=stdout,
                stderr=stderr,
                creationflags=(
                    subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP | 0x4
                )
                if os.name == "nt"
                else 0,
                start_new_session=os.name != "nt",
            )
            tree.bind(process)
            if process.stdin is None:
                raise RuntimeError("NATIVE_RELEASE_PIPE_MISSING")
            observations.append(
                {
                    "at": utc(),
                    "phase": "bound-before-release",
                    "root": process_identity(process.pid),
                    "members": tree.members(),
                }
            )
            process.stdin.write(
                encoded(
                    [
                        executable("node"),
                        str(child.root / "node_modules/@tauri-apps/cli/tauri.js"),
                        "dev",
                        "--no-watch",
                        "--config",
                        str(overlay),
                        "--",
                        "--locked",
                    ]
                )
            )
            process.stdin.close()
            ready = False
            while True:
                fail(
                    "NATIVE_INSPECTION_DEADLINE",
                    time.monotonic() - started < limits["command_timeout_seconds"],
                )
                fail("NATIVE_LAUNCHER_EXITED", process.poll() is None)
                members = tree.members()
                shells = shell_members(members)
                if not ready and len(shells) == 1:
                    binary = Path(shells[0]["image_path"])
                    fail(
                        "NATIVE_BINARY_OUTSIDE_OWNED_BUILD",
                        binary.resolve()
                        == (
                            child.root / "apps/desktop/src-tauri/target/debug/agency-cv-shell.exe"
                        ).resolve(),
                    )
                    receipt = {
                        "run": child.folder.relative_to(child.root).as_posix(),
                        "viewport_requested": viewport,
                        "shell": shells[0],
                        "binary_sha256": sha(binary.read_bytes()),
                        "binary_copy": (directory / "inspected-shell.exe")
                        .relative_to(child.root)
                        .as_posix(),
                        "configuration": str(configuration),
                        "controls": str(controls),
                        "captures": str(captures),
                        "ready_scope": "owned process observed; native geometry "
                        "and business proof pending",
                    }
                    # Preserve the exact inspected debug image before another
                    # viewport build can replace the shared Cargo output.
                    with (directory / "inspected-shell.exe").open("xb") as stream:
                        stream.write(binary.read_bytes())
                    with (directory / "native-ready.json").open("xb") as stream:
                        stream.write(encoded(receipt))
                    child.json("native-process-ready.json", receipt)
                    print(
                        json.dumps({"native_ready": str(directory / "native-ready.json")}),
                        flush=True,
                    )
                    ready = True
                for record in sorted(captures.glob("*.json")):
                    if record.stem in captured:
                        continue
                    UUID(record.stem)
                    no_links(record)
                    item = read_json(record)
                    fail(
                        "NATIVE_CAPTURE_SCHEMA_INVALID",
                        set(item) == {"window", "screenshot_id", "action", "image_file", "at"},
                    )
                    fail(
                        "NATIVE_CAPTURE_PATH_INVALID",
                        item["image_file"] in {record.stem + ".png", record.stem + ".jpg"},
                    )
                    image_file = captures / item["image_file"]
                    no_links(image_file)
                    raw = image_file.read_bytes()
                    fail(
                        "NATIVE_CAPTURE_FORMAT_MISMATCH",
                        image_file.suffix == capture_extension(raw),
                    )
                    capture_bytes += len(raw)
                    fail(
                        "NATIVE_CAPTURE_BUDGET_EXCEEDED",
                        capture_bytes <= limits["max_artifact_bytes"],
                    )
                    child.publish("native-captures/" + item["image_file"], raw)
                    child.json(
                        "native-captures/" + record.name,
                        {
                            **item,
                            "image_sha256": sha(raw),
                            "scope": "actual Computer Use capture; no automatic accessibility "
                            "or OS attestation claim",
                            "owned_shell": shells,
                        },
                    )
                    captured.add(record.stem)
                for control in sorted(controls.glob("*.json")):
                    if control.stem in handled:
                        continue
                    UUID(control.stem)
                    no_links(control)
                    command = read_json(control)
                    fail(
                        "NATIVE_CONTROL_INVALID",
                        set(command) == {"op", "run"}
                        and command["run"] == child.folder.relative_to(child.root).as_posix(),
                    )
                    op = command["op"]
                    result: dict[str, Any] = {"at": utc(), "op": op, "control_id": control.stem}
                    if op == "finish":
                        child.json("native-controls/" + control.name, result)
                        child.json(
                            "native-observations.json",
                            {
                                "viewport_requested": viewport,
                                "captures": sorted(captured),
                                "inspection_finish_requested": True,
                                "business_gate": "NOT_DECIDED; native geometry, actual "
                                "workflows/readbacks and review required",
                            },
                        )
                        return 0
                    if op == "geometry":
                        fail("NATIVE_ONE_OWNED_SHELL_REQUIRED", len(shells) == 1)
                        measured = subprocess.run(  # noqa: S603 - fixed read-only helper and owned PID
                            [
                                sys.executable,
                                "-B",
                                str(child.root / "scripts/native_ui_geometry.py"),
                                "--pid",
                                str(shells[0]["pid"]),
                            ],
                            cwd=child.root,
                            capture_output=True,
                            check=False,
                            timeout=limits["process_grace_seconds"],
                        )
                        fail("NATIVE_GEOMETRY_FAILED", measured.returncode == 0)
                        result["geometry"] = json.loads(measured.stdout)
                    elif op == "readback":
                        response = workspace.client.get(
                            "/staff/v1/companies/" + company["id"] + "/positions",
                            headers=authority.headers(),
                            params={"purpose_id": authority.purpose},
                        )
                        result.update(status=response.status_code, positions=response.json())
                        fail("NATIVE_READBACK_FAILED", response.status_code == 200)
                        # Preserve actual same-job histories, not a screenshot-only claim.
                        histories = []
                        for position in response.json()["items"]:
                            path = (
                                "/staff/v1/companies/"
                                + company["id"]
                                + "/positions/"
                                + position["id"]
                            )
                            row: dict[str, Any] = {"position_id": position["id"]}
                            for kind in [
                                "jd-versions",
                                "job-source-versions",
                                "rubric-definitions",
                            ]:
                                reply = workspace.client.get(
                                    path + "/" + kind,
                                    headers=authority.headers(),
                                    params={"purpose_id": authority.purpose},
                                )
                                fail("NATIVE_HISTORY_READBACK_FAILED", reply.status_code == 200)
                                row[kind] = reply.json()
                            histories.append(row)
                        result["histories"] = histories
                        result["pagination_limit"] = (
                            "Only the returned pages; next cursors retained explicitly."
                        )
                    elif op == "pause-api":
                        pause_api()
                    elif op == "resume-api":
                        resume_api()
                    elif op == "expire-synthetic-recruiter":
                        with workspace.connect() as connection:
                            connection.execute(
                                "UPDATE cv.staff_session SET expires_at=clock_timestamp() "
                                "WHERE tenant_id=%s AND user_id=%s",
                                (authority.tenant, recruiter),
                            )
                    else:
                        raise ValueError("NATIVE_CONTROL_OPERATION_NOT_ADMITTED")
                    child.json("native-controls/" + control.name, result)
                    handled.add(control.stem)
                time.sleep(limits["poll_seconds"])
    finally:
        try:
            if process is not None:
                observations.append(
                    {
                        "at": utc(),
                        "phase": "controlled-native-stop",
                        "members": tree.members(),
                        "root_exit_before_stop": process.poll(),
                    }
                )
                tree.stop(process, limits["process_grace_seconds"])
                observations.append(
                    {
                        "at": utc(),
                        "phase": "stopped",
                        "root_exit": process.poll(),
                        "members": tree.members(),
                        "active": tree.active(),
                    }
                )
        finally:
            tree.close()
            child.json("native-service-lifetime.json", {"observations": observations})
