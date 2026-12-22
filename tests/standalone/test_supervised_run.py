"""`run`, the one process the desktop shell starts: events, commands, a crashed API started
again, and shutdown when its owner goes away."""

from __future__ import annotations

import json
import os
import queue
import secrets
import subprocess
import threading
from collections.abc import Iterator
from pathlib import Path
from typing import IO, Any

import pytest
from standalone_fixture import Installation, call, installed


@pytest.fixture
def installation() -> Iterator[Installation]:
    with installed() as result:
        yield result


class Supervised:
    def __init__(
        self,
        installation: Installation,
        environment: dict[str, str] | None = None,
        options: tuple[str, ...] = (),
    ) -> None:
        self.installation = installation
        self.events: queue.Queue[dict[str, Any] | None] = queue.Queue()
        arguments = [*installation.arguments("run"), *options]
        if environment is not None:
            # Started the way the desktop shell starts it.
            arguments.insert(1, "-I")
        self.process = subprocess.Popen(  # noqa: S603 - this interpreter and module
            arguments,
            env=environment,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=(installation.data.parent / "run.err").open("ab"),
        )
        assert self.process.stdout is not None and self.process.stdin is not None
        self.stdin: IO[bytes] = self.process.stdin
        threading.Thread(target=self._read, args=(self.process.stdout,), daemon=True).start()

    def _read(self, stream: IO[bytes]) -> None:
        for line in iter(stream.readline, b""):
            self.events.put(json.loads(line))
        self.events.put(None)

    def next(self, seconds: float = 300) -> dict[str, Any] | None:
        return self.events.get(timeout=seconds)

    def expect(self, name: str) -> dict[str, Any]:
        event = self.next()
        assert event is not None and event["event"] == name, (event, self.why())
        return event

    def why(self) -> str:
        err = self.installation.data.parent / "run.err"
        text = err.read_text(encoding="utf-8", errors="replace") if err.is_file() else ""
        return text + "\n" + self.installation.logs()

    def send(self, command: str) -> None:
        self.stdin.write(command.encode() + b"\n")
        self.stdin.flush()


def listener_pid(port: int) -> int:
    rows = subprocess.run(  # noqa: S603 - a Windows tool, no shell
        [windows_tool("netstat"), "-ano", "-p", "TCP"], capture_output=True, text=True, check=True
    ).stdout.splitlines()
    for row in rows:
        parts = row.split()
        if len(parts) == 5 and parts[1] == f"127.0.0.1:{port}" and parts[3] == "LISTENING":
            return int(parts[4])
    raise AssertionError(f"nothing listens on {port}")


def windows_tool(name: str) -> str:
    return str(Path(os.environ["SystemRoot"]) / "System32" / f"{name}.exe")


def test_events_commands_restart_and_shutdown(installation: Installation) -> None:
    run = Supervised(installation)
    try:
        prepared = run.expect("prepared")
        origin = prepared["api_origin"]
        assert prepared["state"] == "new"
        run.expect("ready")
        assert call(origin, "/ready")[0] == 200

        # A second launch is refused and leaves this one, database included, running.
        second = installation.run("run")
        assert (second.code, second.error) == (3, "ALREADY_RUNNING")
        assert call(origin, "/ready")[0] == 200

        run.send("PROOF")
        startup = run.expect("proof")["startup"]
        status, instance = call(origin, "/auth/v1/instance")
        assert status == 200
        account = {
            "instance_id": instance["instance_id"],
            "login_name": "quantri",
            "password": secrets.token_urlsafe(24),
        }
        status, created = call(
            origin,
            "/auth/v1/bootstrap",
            {**account, "agency_name": "Cơ quan thử nghiệm (dữ liệu tổng hợp)"},
            X_Bootstrap_Authority=startup,
        )
        assert status == 200, created
        run.send("PROOF")
        assert run.expect("refused")["code"] == "INSTALLATION_INITIALIZED"

        # The API dies under it: it is started again on the same origin.
        subprocess.run(  # noqa: S603 - a Windows tool, no shell
            [
                windows_tool("taskkill"),
                "/F",
                "/PID",
                str(listener_pid(int(origin.rsplit(":", 1)[1]))),
            ],
            capture_output=True,
            check=True,
        )
        assert run.expect("restarting")["reason"] == "API_EXITED"
        run.expect("ready")
        assert call(origin, "/auth/v1/login", account)[0] == 200

        run.send("STOP")
        run.expect("stopped")
        assert run.next() is None
        assert run.process.wait(timeout=60) == 0
    finally:
        if run.process.poll() is None:
            run.process.kill()
    assert not (installation.data / "pg" / "postmaster.pid").exists()


def test_the_owner_going_away_stops_everything(installation: Installation) -> None:
    run = Supervised(installation)
    try:
        run.expect("prepared")
        run.expect("ready")
        # A shell that dies closes this pipe.
        run.stdin.close()
        run.expect("stopped")
        assert run.process.wait(timeout=60) == 0
    finally:
        if run.process.poll() is None:
            run.process.kill()
    assert not (installation.data / "pg" / "postmaster.pid").exists()


def test_foreign_settings_of_the_windows_account_do_not_reach_the_runtime(
    installation: Installation,
) -> None:
    # A school PC with a proxy, and an account whose Python settings point at other packages and
    # whose PostgreSQL settings describe another server.
    foreign = installation.data.parent / "foreign"
    (foreign / "pydantic").mkdir(parents=True)
    (foreign / "pydantic" / "__init__.py").write_text(
        "raise ImportError('foreign pydantic')\n", encoding="utf-8"
    )
    environment = {key: value for key, value in os.environ.items() if key.upper() != "NO_PROXY"}
    environment.update(
        HTTP_PROXY="http://127.0.0.1:9",
        HTTPS_PROXY="http://127.0.0.1:9",
        http_proxy="http://127.0.0.1:9",
        PYTHONPATH=str(foreign),
        PGSSLMODE="require",
        PGSERVICE="mydb",
        PGOPTIONS="-c search_path=other",
        PGCLIENTENCODING="WIN1258",
    )
    run = Supervised(installation, environment)
    try:
        run.expect("prepared")
        run.expect("ready")
        run.send("STOP")
        run.expect("stopped")
        assert run.process.wait(timeout=60) == 0
    finally:
        if run.process.poll() is None:
            run.process.kill()
