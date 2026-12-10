"""The installed runtime on a real PostgreSQL of its own.

Needs `initdb`, `pg_ctl` and `postgres` of PostgreSQL 18 on PATH, like tests/database. It
starts its own cluster in a temporary folder and never touches the shared test cluster.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from uuid import uuid4

from scripts.standalone_payload import write_app

NATIVE_ORIGIN = "http://tauri.localhost"


@dataclass
class Completed:
    code: int
    value: dict[str, Any]
    error: str
    # The progress lines printed before the result.
    events: list[dict[str, Any]] = field(default_factory=list)
    output: str = ""


@dataclass
class Installation:
    payload: Path
    data: Path
    postgres_bin: Path
    python: Path
    calls: int = 0

    def arguments(self, command: str) -> list[str]:
        return [
            str(self.python),
            "-m",
            "cv_api.standalone",
            command,
            "--payload",
            str(self.payload),
            "--data",
            str(self.data),
            "--postgres-bin",
            str(self.postgres_bin),
        ]

    def run(self, command: str, *options: str, stdin: bytes | None = None) -> Completed:
        """Run one command to its end. The last line of its output is the result; the lines
        before it are progress events."""
        # Output goes to files: the database server started by `prepare` inherits the
        # handles, and a pipe would keep this reader waiting for it.
        # One pair of files per call, kept, so that a test can scan every output.
        self.calls += 1
        name = f"{command}-{self.calls}"
        out, err = self.data.parent / f"{name}.out", self.data.parent / f"{name}.err"
        with out.open("wb") as stdout, err.open("wb") as stderr:
            code = subprocess.run(  # noqa: S603 - this interpreter and module
                [*self.arguments(command), *options],
                input=stdin,
                stdin=subprocess.DEVNULL if stdin is None else None,
                stdout=stdout,
                stderr=stderr,
                timeout=900,
                check=False,
            ).returncode
        text = out.read_text(encoding="utf-8")
        lines = [json.loads(line) for line in text.splitlines() if line.strip()]
        value = lines.pop() if code == 0 and lines else {}
        return Completed(
            code, value, err.read_text(encoding="utf-8").strip(), events=lines, output=text
        )

    def done(self, command: str, *options: str) -> dict[str, Any]:
        result = self.run(command, *options)
        assert result.code == 0, (command, result.error, self.logs())
        return result.value

    def logs(self) -> str:
        """The end of each log of the installation, for a failure message."""
        folder = self.data / "logs"
        if not folder.is_dir():
            return "no logs"
        parts = []
        for log in sorted(folder.glob("*.log")):
            lines = log.read_text(encoding="utf-8", errors="replace").splitlines()[-25:]
            parts.append(f"--- {log.name}\n" + "\n".join(lines))
        return "\n".join(parts)

    def serve(self) -> subprocess.Popen[bytes]:
        log = (self.data.parent / "serve.log").open("ab")
        return subprocess.Popen(  # noqa: S603
            self.arguments("serve"), stdin=subprocess.PIPE, stdout=log, stderr=subprocess.STDOUT
        )


def call(
    origin: str,
    path: str,
    body: dict[str, Any] | None = None,
    *,
    page_origin: str = NATIVE_ORIGIN,
    **headers: str,
) -> tuple[int, Any]:
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(  # noqa: S310 - the loopback origin `prepare` reported
        origin + path, data=data, method="POST" if data is not None else "GET"
    )
    request.add_header("Content-Type", "application/json")
    request.add_header("Origin", page_origin)
    for name, value in headers.items():
        request.add_header(name.replace("_", "-"), value)
    try:
        with urllib.request.urlopen(request, timeout=30) as response:  # noqa: S310
            return response.status, json.loads(response.read() or b"null")
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read() or b"null")


def wait_ready(origin: str, process: subprocess.Popen[bytes], seconds: int = 120) -> None:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        assert process.poll() is None, f"API exited with {process.returncode}"
        try:
            if call(origin, "/ready")[0] == 200:
                return
        except OSError:
            pass
        time.sleep(0.5)
    raise AssertionError("API not ready")


def stop_api(process: subprocess.Popen[bytes]) -> int:
    assert process.stdin is not None
    process.stdin.write(b"STOP\n")
    process.stdin.flush()
    return process.wait(timeout=60)


def make_installation(root: Path) -> Installation:
    """By default the repository's own Python and the PostgreSQL on PATH. With
    CV_STANDALONE_PAYLOAD set to a built payload (scripts/release_payload.py), the payload's
    own Python, with the wheel installed in it, and its own PostgreSQL: the release workflow's
    smoke test. Its app files are copied, since tests change them."""
    # A Windows user and a data folder named in Vietnamese, with spaces.
    data = root / "Người dùng thử" / "dữ liệu ứng dụng"
    data.parent.mkdir()
    built = os.environ.get("CV_STANDALONE_PAYLOAD")
    if built:
        source = Path(built)
        payload = root / "payload"
        shutil.copytree(source / "app", payload / "app")
        shutil.copyfile(source / "release.json", payload / "release.json")
        return Installation(
            payload, data, source / "pgsql" / "bin", source / "python" / "python.exe"
        )
    tool = shutil.which("pg_ctl")
    assert tool is not None, "PostgreSQL 18 programs must be on PATH for tests/standalone"
    return Installation(write_app(root / "payload"), data, Path(tool).parent, Path(sys.executable))


@contextmanager
def installed() -> Iterator[Installation]:
    """An installation in a folder made with ordinary permissions.

    Not pytest's tmp_path: Python 3.13 makes those folders readable only by the current user
    and Administrators. On a runner whose account is an elevated administrator, initdb drops
    Administrators from its token and can then no longer open that folder's parents (it
    fails with "could not create directory ...: File exists"). The data folder of a real
    installation grants the user by name, which initdb keeps.
    """
    # Resolved: on a runner whose TEMP is an 8.3 short name, the commands report long names.
    root = Path(tempfile.gettempdir()).resolve() / f"cv-standalone-{uuid4().hex}"
    root.mkdir()
    result = make_installation(root)
    try:
        yield result
    finally:
        # Whatever a failed test left running must not outlive it.
        result.run("stop")
        shutil.rmtree(root, ignore_errors=True)
