"""Run the isolated Phase 12 browser fixture or hold it for a native operator."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from collections.abc import Iterator
from contextlib import ExitStack, contextmanager
from pathlib import Path
from typing import Any

import httpx
from cv_foundation.settings import Component, Profile, client_projection, load_settings

from scripts.phase12_ui_fixture import (
    ASSIGNMENTS,
    ROOT,
    cluster,
    new_directory,
    publish,
    source_binding,
    ui_fixture,
    write_json,
)
from scripts.verification.command_process import OwnedTree
from scripts.verification.core import encoded, executable, sha, utc
from scripts.verification.storage import Child


@contextmanager
def owned_process(
    directory: Path,
    name: str,
    argv: list[str],
    env: dict[str, str],
    cwd: Path = ROOT,
) -> Iterator[subprocess.Popen[bytes]]:
    tree = OwnedTree()
    process: subprocess.Popen[bytes] | None = None
    observed: list[dict[str, Any]] = []
    try:
        with (
            (directory / f"{name}-stdout.log").open("xb") as out,
            (directory / f"{name}-stderr.log").open("xb") as error,
        ):
            process = subprocess.Popen(  # noqa: S603
                [sys.executable, "-B", str(ROOT / "scripts/verification/command_host.py")],
                cwd=cwd,
                env=env,
                stdin=subprocess.PIPE,
                stdout=out,
                stderr=error,
                creationflags=subprocess.CREATE_NO_WINDOW
                | subprocess.CREATE_NEW_PROCESS_GROUP
                | 0x4,
            )
            tree.bind(process)
            if process.stdin is None:
                raise RuntimeError("OWNED_UI_PROCESS_PIPE_MISSING")
            observed.append(
                {"event": "bound-before-release", "at": utc(), "members": tree.members()}
            )
            process.stdin.write(encoded(argv))
            process.stdin.close()
            yield process
    finally:
        if process is not None:
            tree.stop(process, 10)
            observed.append(
                {
                    "event": "stopped",
                    "at": utc(),
                    "active": tree.active(),
                    "members": tree.members(),
                }
            )
        tree.close()
        publish(directory, f"phase12-ui-{name}-lifetime.json", {"observations": observed})


def ready(origin: str, process: subprocess.Popen[bytes], seconds: float) -> None:
    deadline = time.monotonic() + seconds
    with httpx.Client(timeout=min(seconds, 5), trust_env=False) as client:
        while time.monotonic() < deadline and process.poll() is None:
            try:
                if client.get(origin).status_code == 200:
                    return
            except httpx.HTTPError:
                pass
            time.sleep(0.05)
    raise RuntimeError("OWNED_UI_SERVICE_NOT_READY")


def public_configuration(environment: dict[str, str], admitted: dict[str, Any]) -> dict[str, Any]:
    path, profile = environment.get("APP_CONFIG_FILE"), environment.get("APP_PROFILE")
    if not path or not profile:
        raise RuntimeError("PUBLIC_WORKSPACE_EXPLICIT_CONFIGURATION_REQUIRED")
    digest = sha(Path(path).read_bytes())
    if (
        digest != admitted["application_configuration_sha256"]
        or profile != admitted["application_profile"]
    ):
        raise RuntimeError("PUBLIC_WORKSPACE_CONFIGURATION_NOT_ADMITTED")
    client = client_projection(load_settings(Path(path), Profile(profile), Component.WEB))
    return {
        "configuration_sha256": digest,
        "application_profile": profile,
        "web_origin": client.web_origin,
        "web_host": client.web_host,
        "web_port": client.web_port,
        "public_api_origin": client.api_origin,
    }


def public_ready(
    child: Child, configuration: dict[str, Any], process: subprocess.Popen[bytes], seconds: int
) -> dict[str, Any]:
    """Require the current command's immutable real-server listener observation."""
    deadline = time.monotonic() + seconds
    root = child.folder / child.context["namespace"] / "workspaces"
    while process.poll() is None and time.monotonic() < deadline:
        candidates = list(root.glob("*/server-ready.json"))
        if len(candidates) > 1:
            raise RuntimeError("PUBLIC_WORKSPACE_SERVER_BINDING_AMBIGUOUS")
        if not candidates:
            time.sleep(0.05)
            continue
        ready_path = candidates[0]
        admission = json.loads((ready_path.parent / "admission.json").read_bytes())
        started = json.loads((ready_path.parent / "server-started.json").read_bytes())
        observed = json.loads(ready_path.read_bytes())
        run = json.loads((child.folder / "run.json").read_bytes())
        argv = started["argv"]
        host, port = argv[argv.index("--hostname") + 1], int(argv[argv.index("--port") + 1])
        listeners = observed["listeners"]
        if not (
            admission["id"] == ready_path.parent.name
            and admission["run"] == child.context["run_relative"]
            and admission["namespace"] == child.context["namespace"] == observed["namespace"]
            and admission["source_digest"] == run["source"]["digest"]
            and admission["configuration_sha256"] == configuration["configuration_sha256"]
            and admission["application_profile"] == configuration["application_profile"]
            and started["mode"] == observed["mode"] == "dev"
            and observed["status"] == 200
            and listeners
            and (host, port) == (configuration["web_host"], configuration["web_port"])
            and all(
                row.get("in_owned_job") is True
                and (row.get("identity") or {}).get("running") is True
                for row in listeners
            )
        ):
            raise RuntimeError("PUBLIC_WORKSPACE_OBSERVED_BINDING_INVALID")
        ready(configuration["web_origin"], process, seconds)
        return {
            **configuration,
            "workspace_id": admission["id"],
            "admission_sha256": sha((ready_path.parent / "admission.json").read_bytes()),
            "server_ready_sha256": sha(ready_path.read_bytes()),
            "server_status": observed["status"],
            "observed_host": host,
            "observed_port": port,
            "owned_listener_count": len(listeners),
        }
    raise RuntimeError("PUBLIC_WORKSPACE_SERVER_READY_EVIDENCE_MISSING")


def publish_browser(directory: Path, fixture: dict[str, Any]) -> None:
    """Keep original reports private; export reports with all owned bearer values redacted."""
    if not os.environ.get("CV_EVIDENCE_CONTEXT"):
        return
    child = Child.from_environment()
    secrets = {fixture[key] for key in ("password", "admin_token", "recruiter_token")}
    secrets.update(json.loads((directory / "credentials.json").read_bytes()).values())
    for session in directory.glob("browser-session-*.json"):
        secrets.add(json.loads(session.read_bytes())["token"])
    raw = directory / "playwright.json"
    if raw.is_file():
        content = raw.read_text(encoding="utf-8")
        redactions = 0
        for secret in sorted(secrets, key=len, reverse=True):
            redactions += content.count(secret)
            content = content.replace(secret, "[PRIVATE_OWNED_CREDENTIAL]")
        json.loads(content)
        child.publish("raw/playwright.json", content.encode("utf-8"))
        child.json("phase12-ui-report-sanitization.json", {"redactions": redactions})
    for readback in sorted(directory.glob("browser-readback-*.json")):
        child.publish(readback.name, readback.read_bytes())


def main() -> int:
    admitted_environment = {**os.environ, "GIT_OPTIONAL_LOCKS": "0"}
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "mode", choices=("browser", "serve", "native"), nargs="?", default="browser"
    )
    parser.add_argument("--db-port", type=int, choices=(65228, 65229), default=65228)
    parser.add_argument("--assignment", choices=tuple(ASSIGNMENTS), default="browser")
    parser.add_argument("--seconds", type=int, default=1800)
    parser.add_argument("--public-web", action="store_true")
    args, playwright_args = parser.parse_known_args()
    if not 1 <= args.seconds <= 7200:
        parser.error("seconds must be between 1 and 7200")
    if args.public_web and not os.environ.get("CV_EVIDENCE_CONTEXT"):
        parser.error("public-web requires the current Child context for the owned Next workspace")
    if (args.mode == "native") != (args.assignment == "main-native"):
        parser.error(
            "native mode requires main-native assignment; browser and serve require browser"
        )
    if args.db_port != ASSIGNMENTS[args.assignment][1]:
        parser.error("database port does not match the explicit assignment")
    child = Child.from_environment() if args.public_web else None
    public_config = None
    if child is not None:
        admitted = json.loads((child.folder / "run.json").read_bytes())["environment"]
        public_config = public_configuration(admitted_environment, admitted)
    directory = new_directory(args.assignment)
    with (
        source_binding(directory),
        cluster(directory, args.db_port) as config,
        ui_fixture(directory, config) as context,
    ):
        fixture = context["fixture"]
        environment = {
            **os.environ,
            "APP_CONFIG_FILE": str(context["configuration"]),
            "APP_PROFILE": "test",
            "PHASE12_UI_FIXTURE": str(directory / "fixture.json"),
            "PHASE12_UI_OUTPUT": str(directory),
            "GIT_OPTIONAL_LOCKS": "0",
            "PHASE12_PUBLIC_WEB": "1" if args.public_web else "0",
        }
        vite_config = directory / "vite.config.mjs"
        vite_config.write_text(
            f"import base from {json.dumps((ROOT / 'apps/desktop/vite.config.ts').as_posix())}\n"
            "export default {...base,"
            f"root:{json.dumps((ROOT / 'apps/desktop').as_posix())},"
            f"cacheDir:{json.dumps((directory / 'vite-cache').as_posix())}}}\n",
            encoding="utf-8",
        )
        with ExitStack() as services:
            vite = services.enter_context(
                owned_process(
                    directory,
                    "vite",
                    [
                        executable("node"),
                        str(ROOT / "node_modules/vite/bin/vite.js"),
                        "--config",
                        str(vite_config),
                        "--configLoader",
                        "runner",
                    ],
                    environment,
                )
            )
            ready(fixture["ui_origin"], vite, args.seconds)
            if args.public_web:
                web = services.enter_context(
                    owned_process(
                        directory,
                        "public-web",
                        [
                            sys.executable,
                            "-B",
                            "-m",
                            "scripts.verification.workspaces",
                            "next",
                            "dev",
                        ],
                        admitted_environment,
                    )
                )
                if child is None or public_config is None:
                    raise RuntimeError("PUBLIC_WORKSPACE_ADMISSION_REQUIRED")
                binding = public_ready(child, public_config, web, args.seconds)
                publish(directory, "phase12-ui-public-binding.json", binding)
                environment["PHASE12_PUBLIC_WEB_BINDING"] = str(
                    directory / "phase12-ui-public-binding.json"
                )
            write_json(
                directory / "ready.json",
                {
                    "fixture": str(directory / "fixture.json"),
                    "settings": str(context["configuration"]),
                    "ui_origin": fixture["ui_origin"],
                    "api_origin": fixture["api_origin"],
                    "public_web": args.public_web,
                    "public_web_origin": (
                        public_config["web_origin"] if args.public_web and public_config else None
                    ),
                    "operator": fixture["operator_directory"],
                },
            )
            print(f"PHASE12_UI_READY {directory}", flush=True)
            if args.mode == "native":
                from scripts.phase12_native import inspect

                return inspect(directory, context, environment, args.seconds)
            if args.mode == "serve":
                context["stop"].wait(args.seconds)
                return 0
            forwarded = playwright_args
            if forwarded[:1] == ["--"]:
                forwarded = forwarded[1:]
            with owned_process(
                directory,
                "browser",
                [
                    executable("node"),
                    str(ROOT / "node_modules/@playwright/test/cli.js"),
                    "test",
                    "--config",
                    str(ROOT / "tests/ui/playwright.phase12.config.ts"),
                    *forwarded,
                ],
                environment,
            ) as browser:
                result = browser.wait(timeout=args.seconds)
            publish_browser(directory, fixture)
            return result


if __name__ == "__main__":
    raise SystemExit(main())
