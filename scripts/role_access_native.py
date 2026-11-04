"""Current role-access native proof on exclusively owned synthetic fixtures."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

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
    """Identify only the owned executable, including members with incomplete metadata."""
    return [
        member
        for member in members
        if isinstance(member.get("image_path"), str)
        and Path(member["image_path"]).name == "agency-cv-shell.exe"
    ]


def capture_extension(raw: bytes) -> str:
    """Preserve the actual screenshot encoding returned by the inspection tool."""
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
    fixture: Any,
    recruiter: str,
    pause_api: Callable[[], None],
    resume_api: Callable[[], None],
) -> int:
    sizes = {"1280x800": (1280, 800), "1024x768": (1024, 768)}
    fail("CANDIDATE_NATIVE_VIEWPORT_INVALID", viewport in sizes)
    limits = policy(child.root)
    run_name = child.folder.relative_to(child.root).as_posix()
    declaration = read_json(child.root / read_json(child.folder / "run.json")["requirements_path"])
    plan = declaration["native_plan"]
    expiry_seconds = plan["synthetic_expiry_seconds"]
    fail(
        "CANDIDATE_NATIVE_EXPIRY_PLAN_INVALID",
        type(expiry_seconds) is int and 0 < expiry_seconds < limits["command_timeout_seconds"],
    )
    session = fixture.admin
    identity = session["identity"]

    def authority_headers() -> dict[str, str]:
        return {"Authorization": "Bearer " + session["token"], "Idempotency-Key": str(uuid4())}

    company_reply = workspace.client.post(
        "/staff/v1/companies",
        headers=authority_headers(),
        json={"name": "SYNTHETIC Windows role company " + viewport},
    )
    fail("ROLE_NATIVE_COMPANY_SETUP_FAILED", company_reply.status_code == 201)
    company = company_reply.json()["company"]
    positions_route = "/staff/v1/companies/" + company["id"] + "/positions"
    position_reply = workspace.client.post(
        positions_route,
        headers=authority_headers(),
        json={"title": "SYNTHETIC Windows role position " + viewport},
    )
    fail("ROLE_NATIVE_POSITION_SETUP_FAILED", position_reply.status_code == 201)
    position = position_reply.json()["position"]
    jd_reply = workspace.client.post(
        positions_route + "/" + position["id"] + "/jd-versions",
        headers=authority_headers(),
        json={
            "expected_revision": position["revision"],
            "previous_jd_id": None,
            "content": "SYNTHETIC mô tả công việc kiểm tra bàn phím Windows. "
            "Không phải năng lực ứng viên đã xác minh.",
            "source": "SYNTHETIC owned native setup",
            "reference_date": None,
            "status": "approved",
        },
    )
    fail("ROLE_NATIVE_JD_SETUP_FAILED", jd_reply.status_code == 201)
    child.json(
        "native-position-setup.json",
        {
            "company": company,
            "position": jd_reply.json()["position"],
            "jd": jd_reply.json()["jd"],
            "scope": "API-seeded synthetic setup only; native workflow remains required",
        },
    )
    common_email = "native-" + str(uuid4()) + "@synthetic.example.invalid"
    seed = {}
    for key, label in [
        ("first", "SYNTHETIC Windows người một"),
        ("second", "SYNTHETIC Windows người hai"),
        ("expiring", "SYNTHETIC Windows hết hạn"),
    ]:
        body = {**fixture.body, "display_name": label + " " + viewport, "email": common_email}
        if key == "expiring":
            with workspace.connect() as db:
                row = db.execute(
                    "SELECT clock_timestamp()+make_interval(secs=>%s)", (expiry_seconds,)
                ).fetchone()
            fail("CANDIDATE_NATIVE_CLOCK_MISSING", row is not None)
            body["consent_expires_at"] = row[0].isoformat()
        response = workspace.client.post(
            "/staff/v1/candidates", headers=authority_headers(), json=body
        )
        fail("CANDIDATE_NATIVE_SEED_FAILED", response.status_code == 201)
        seed[key] = response.json()["candidate"]
    child.json(
        "native-seed-setup.json",
        {
            "records": seed,
            "scope": "API-seeded synthetic setup only; native writes/readback still required",
        },
    )
    child.json(
        "native-authority.json",
        {
            "recruiter_id": recruiter,
            "seed_actor_id": identity["user_id"],
            "seed_candidate_ids": {label: record["id"] for label, record in seed.items()},
            "synthetic_only": True,
        },
    )
    native = read_json(child.root / "apps/desktop/src-tauri/tauri.conf.json")
    settings = read_json(configuration)
    width, height = sizes[viewport]
    native["build"].update(devUrl=settings["network"]["desktop_origin"], beforeDevCommand=None)
    native["app"]["windows"][0].update(width=width, height=height, center=True)
    native["app"]["security"]["csp"] += "; connect-src 'self' " + settings["network"]["api_origin"]
    overlay = directory / "tauri.dev.json"
    with overlay.open("xb") as stream:
        stream.write(encoded(native))
    controls = directory / "native-controls"
    captures = directory / "native-captures"
    controls.mkdir(exist_ok=False)
    captures.mkdir(exist_ok=False)
    with (directory / "native-fixture.json").open("xb") as stream:
        stream.write(
            encoded(
                {
                    "records": seed,
                    "recruiter": recruiter,
                    "login": fixture.recruiter["identity"]["login_name"],
                    "password": workspace.password,
                    "origin": settings["network"]["desktop_origin"],
                    "controls": str(controls),
                    "captures": str(captures),
                    "run": run_name,
                    "viewport": viewport,
                }
            )
        )
    tree = OwnedTree()
    process = None
    observations: list[dict[str, Any]] = []
    handled = set()
    captured = set()
    capture_bytes = 0
    started = time.monotonic()
    ready = False
    geometry_verified = False
    readback_captured = False
    try:
        with (
            child.scratch("native-stdout.log").open("xb") as stdout,
            child.scratch("native-stderr.log").open("xb") as stderr,
        ):
            process = subprocess.Popen(  # noqa: S603 - fixed host, bound before locked Tauri release
                [sys.executable, "-B", str(child.root / "scripts/verification/command_host.py")],
                cwd=child.root / "apps/desktop",
                env={**os.environ, "APP_CONFIG_FILE": str(configuration), "APP_PROFILE": "test"},
                stdin=subprocess.PIPE,
                stdout=stdout,
                stderr=stderr,
                creationflags=subprocess.CREATE_NO_WINDOW
                | subprocess.CREATE_NEW_PROCESS_GROUP
                | 0x4,
            )
            tree.bind(process)
            observations.append(
                {
                    "at": utc(),
                    "phase": "bound-before-release",
                    "root": process_identity(process.pid),
                }
            )
            if process.stdin is None:
                raise ValueError("CANDIDATE_NATIVE_RELEASE_PIPE_MISSING")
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
                        *(["--", "--inspection-small-window"] if viewport == "1024x768" else []),
                    ]
                )
            )
            process.stdin.close()
            while True:
                fail(
                    "CANDIDATE_NATIVE_INSPECTION_DEADLINE",
                    time.monotonic() - started < limits["command_timeout_seconds"],
                )
                fail("CANDIDATE_NATIVE_LAUNCHER_EXITED", process.poll() is None)
                shells = shell_members(tree.members())
                if not ready and len(shells) == 1:
                    binary = Path(shells[0]["image_path"])
                    fail(
                        "CANDIDATE_NATIVE_BINARY_OUTSIDE_BUILD",
                        binary.resolve()
                        == (
                            child.root / "apps/desktop/src-tauri/target/debug/agency-cv-shell.exe"
                        ).resolve(),
                    )
                    ready_record = {
                        "run": run_name,
                        "viewport_requested": viewport,
                        "shell": shells[0],
                        "binary_sha256": sha(binary.read_bytes()),
                        "binary_copy": str(directory / "inspected-shell.exe"),
                        "configuration": str(configuration),
                        "configuration_sha256": sha(configuration.read_bytes()),
                        "overlay_sha256": sha(overlay.read_bytes()),
                        "fixture": str(directory / "native-fixture.json"),
                        "controls": str(controls),
                        "captures": str(captures),
                        "scope": "Owned shell observed; native business/geometry proof pending",
                    }
                    with (directory / "inspected-shell.exe").open("xb") as stream:
                        stream.write(binary.read_bytes())
                    with (directory / "native-ready.json").open("xb") as stream:
                        stream.write(encoded(ready_record))
                    child.json("native-process-ready.json", ready_record)
                    print(
                        json.dumps({"native_ready": str(directory / "native-ready.json")}),
                        flush=True,
                    )
                    ready = True
                for record_path in sorted(captures.glob("*.json")):
                    if record_path.stem in captured:
                        continue
                    UUID(record_path.stem)
                    no_links(record_path)
                    item = read_json(record_path)
                    fail(
                        "CANDIDATE_NATIVE_CAPTURE_KEYS",
                        set(item) == {"window", "screenshot_id", "action", "image_file", "at"},
                    )
                    fail(
                        "CANDIDATE_NATIVE_CAPTURE_NAME",
                        item["image_file"]
                        in {record_path.stem + ".png", record_path.stem + ".jpg"},
                    )
                    image = captures / item["image_file"]
                    no_links(image)
                    raw = image.read_bytes()
                    fail("CANDIDATE_NATIVE_CAPTURE_FORMAT", image.suffix == capture_extension(raw))
                    capture_bytes += len(raw)
                    fail(
                        "CANDIDATE_NATIVE_CAPTURE_LIMIT",
                        capture_bytes <= limits["max_artifact_bytes"],
                    )
                    child.publish("native-captures/" + item["image_file"], raw)
                    child.json(
                        "native-captures/" + record_path.name,
                        {**item, "image_sha256": sha(raw), "owned_shell": shells},
                    )
                    captured.add(record_path.stem)
                for control in sorted(controls.glob("*.json")):
                    if control.stem in handled:
                        continue
                    UUID(control.stem)
                    no_links(control)
                    command = read_json(control)
                    fail(
                        "CANDIDATE_NATIVE_CONTROL_KEYS",
                        set(command) == {"op", "run"} and command["run"] == run_name,
                    )
                    op = command["op"]
                    result = {"op": op, "at": utc(), "control_id": control.stem}
                    if op == "geometry":
                        fail("CANDIDATE_NATIVE_ONE_SHELL_REQUIRED", len(shells) == 1)
                        measured = subprocess.run(  # noqa: S603 - fixed read-only own-PID geometry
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
                        fail("CANDIDATE_NATIVE_GEOMETRY_FAILED", measured.returncode == 0)
                        result["geometry"] = json.loads(measured.stdout)
                        fail(
                            "ROLE_NATIVE_VIEWPORT_MISMATCH",
                            result["geometry"]["client_logical_pixels"] == [width, height],
                        )
                        geometry_verified = True
                    elif op == "readback":
                        records = {}
                        for label, record in seed.items():
                            response = workspace.client.get(
                                "/staff/v1/candidates/" + record["id"],
                                headers=authority_headers(),
                            )
                            fail("CANDIDATE_NATIVE_READBACK_FAILED", response.status_code == 200)
                            records[label] = response.json()
                        with workspace.connect() as db:
                            rows = db.execute(
                                "SELECT candidate_id,revision,action,actor_id,record "
                                "FROM cv.candidate_change_v2 WHERE tenant_id=%s "
                                "ORDER BY candidate_id,revision",
                                (identity["tenant_id"],),
                            ).fetchall()
                        result.update(
                            records=records,
                            sql_history=[
                                {
                                    "candidate_id": str(r[0]),
                                    "revision": r[1],
                                    "action": r[2],
                                    "actor_id": str(r[3]),
                                    "record": r[4],
                                }
                                for r in rows
                            ],
                        )
                        readback_captured = True
                    elif op == "concurrent-correction":
                        current = workspace.client.get(
                            "/staff/v1/candidates/" + seed["first"]["id"],
                            headers=authority_headers(),
                        )
                        fail("CANDIDATE_NATIVE_CURRENT_REQUIRED", current.status_code == 200)
                        correction = workspace.client.post(
                            "/staff/v1/candidates/" + seed["first"]["id"],
                            headers=authority_headers(),
                            json={
                                **fixture.body,
                                "expected_revision": current.json()["revision"],
                                "display_name": seed["first"]["display_name"],
                                "email": "concurrent-"
                                + str(uuid4())
                                + "@synthetic.example.invalid",
                                "correction_reason": "SYNTHETIC concurrent fixture correction",
                            },
                        )
                        fail(
                            "CANDIDATE_NATIVE_CONCURRENT_WRITE_FAILED",
                            correction.status_code == 200,
                        )
                        result["candidate"] = correction.json()["candidate"]
                    elif op == "pause-api":
                        pause_api()
                        result["actual_api_stopped"] = True
                    elif op == "resume-api":
                        resume_api()
                        result["actual_api_resumed"] = True
                    elif op == "abort-inspection":
                        child.json(
                            "native-controls/" + control.name,
                            {**result, "inspection_unavailable": True},
                        )
                        fail("CANDIDATE_NATIVE_INSPECTION_UNAVAILABLE", False)
                    elif op == "finish":
                        fail(
                            "ROLE_NATIVE_FINISH_REQUIRES_PRIOR_PROOF",
                            geometry_verified and readback_captured and len(captured) > 0,
                        )
                        child.json("native-controls/" + control.name, result)
                        child.json(
                            "native-observations.json",
                            {
                                "viewport_requested": viewport,
                                "captures": sorted(captured),
                                "inspection_finish_requested": True,
                                "business_gate": "NOT_DECIDED; workflow/review/verifiers required",
                            },
                        )
                        return 0
                    else:
                        raise ValueError("CANDIDATE_NATIVE_CONTROL_UNKNOWN")
                    child.json("native-controls/" + control.name, result)
                    handled.add(control.stem)
                time.sleep(limits["poll_seconds"])
    finally:
        try:
            if process is not None:
                tree.stop(process, limits["process_grace_seconds"])
                observations.append(
                    {
                        "at": utc(),
                        "phase": "stopped",
                        "members": tree.members(),
                        "active": tree.active(),
                    }
                )
        finally:
            tree.close()
            child.json(
                "native-process-lifetime.json",
                {
                    "observations": observations,
                    "synthetic_only": True,
                    "captures": len(captured),
                    "seconds": time.monotonic() - started,
                },
            )
