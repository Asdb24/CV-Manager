"""`run`: one long-lived process that the desktop shell starts and stops.

It prepares the installation, runs the API as its child, watches both the API and the
database server, issues the first-administrator proof on request, and shuts everything down
in order. The shell only starts this process (inside a Job Object), reads its events and
writes commands, so the whole lifecycle is Python that the tests drive for real.

Events, one JSON object per line on stdout:
    {"event": "prepared", "state": ..., "schema": ..., "api_origin": ..., "client": {...}}
    {"event": "ready"}                       the API answers /ready with 200
    {"event": "restarting", "reason": CODE}  the API stopped by itself and is started again
    {"event": "proof", "startup": ...}       answer to PROOF
    {"event": "refused", "code": CODE}       a command that could not be done (PROOF only)
    {"event": "warning", "code": CODE}       the privacy fence journal was repaired, or could
                                             not be written (tried again a minute later)
    {"event": "stopped"}                     last line of a clean shutdown
Commands, one per line on stdin: PROOF, STOP. End of input means STOP, so a shell that dies
takes everything down with it. A failure that ends the run prints its code on stderr.
"""

from __future__ import annotations

import json
import queue
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import IO, Any

from cv_api.standalone import cluster, installation, journal, runtime, secrets, upgrade
from cv_api.standalone.cli import OPTIONS, prepare
from cv_api.standalone.errors import StandaloneError
from cv_api.standalone.layout import Layout
from cv_api.standalone.startup import owning_to_run

BOUND_SECONDS = 120
READY_SECONDS = 120
# The API's own graceful stop is bounded by shutdown_timeout_ms plus the AI runner's stop.
STOP_MARGIN_SECONDS = 20
# How long an API that did not stop in time may take to be gone once it is killed.
KILL_SECONDS = 10
WATCH_SECONDS = 5.0
# How often, while the application is open, the copy made before an upgrade is checked and
# the privacy fence journal is completed (the latter also at once on each notification).
RETIRE_SECONDS = 60.0
# The listener's wait before it connects again, doubled up to the second value.
LISTEN_RETRY_SECONDS = (1.0, 30.0)
RESTARTS = 2


@dataclass
class _Output:
    lock: threading.Lock = field(default_factory=threading.Lock)

    def event(self, name: str, **values: Any) -> None:
        with self.lock:
            sys.stdout.write(json.dumps({"event": name, **values}, ensure_ascii=False) + "\n")
            sys.stdout.flush()


def _forward(stream: IO[bytes], into: queue.Queue[tuple[str, str]], source: str) -> None:
    for raw in iter(stream.readline, b""):
        into.put((source, raw.decode("utf-8", "replace").strip()))
    into.put((source, ""))


class _Api:
    """The serve child. Its stdout carries only the bound line; its stderr goes to a log."""

    def __init__(self, layout: Layout, events: queue.Queue[tuple[str, str]], tag: str) -> None:
        self.layout = layout
        self.tag = tag
        # Appended to across starts; past LOG_BYTES at a start it becomes api.log.1, so a long
        # session can still grow it.
        cluster.rotate(layout.logs / "api.log")
        try:
            log = (layout.logs / "api.log").open("ab")
        except OSError:
            raise StandaloneError("DATA_DIRECTORY_UNAVAILABLE") from None
        try:
            self.process = subprocess.Popen(  # noqa: S603 - this interpreter and package
                [
                    sys.executable,
                    # Isolated like `run` itself: no PYTHON* variables, no user site-packages
                    # ahead of the pinned ones, no current folder on sys.path.
                    "-I",
                    "-m",
                    "cv_api.standalone",
                    "serve",
                    "--payload",
                    str(layout.payload),
                    "--data",
                    str(layout.data),
                    "--postgres-bin",
                    str(layout.postgres_bin),
                ],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=log,
                cwd=layout.payload,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
        finally:
            log.close()
        if self.process.stdin is None or self.process.stdout is None:
            raise StandaloneError("API_EXITED")
        self.stdin = self.process.stdin
        threading.Thread(
            target=_forward, args=(self.process.stdout, events, tag), daemon=True
        ).start()

    def stop(self, seconds: float) -> None:
        if self.process.poll() is None:
            try:
                self.stdin.write(b"STOP\n")
                self.stdin.flush()
            except OSError:
                pass
            try:
                self.process.wait(timeout=seconds)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=KILL_SECONDS)


# Never route a loopback call through a proxy taken from the environment or the Windows
# registry: Python's bypass for "<local>" does not cover 127.0.0.1, and a proxy cannot reach
# this machine's loopback, so the API would never look ready.
_LOOPBACK = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class _Listener:
    """Waits on the database for the privacy fence's notifications, sent when an erasure, a
    withdrawal, a policy revocation or an administrator's delete of a message or announcement
    commits, and asks the main loop to write the journal.

    One thread with one connection of its own. A lost connection is opened again after a
    pause; whatever committed meanwhile is caught by the sync asked for on each new
    connection, and by the main loop's pass once a minute in any case."""

    def __init__(self, layout: Layout, password: str, events: queue.Queue[tuple[str, str]]) -> None:
        self.layout = layout
        self.password = password
        self.events = events
        self.stopping = threading.Event()
        # Set while a request is queued: a burst of notifications asks for one sync.
        self.asked = threading.Event()
        threading.Thread(target=self._listen, daemon=True).start()

    def _ask(self) -> None:
        if not self.asked.is_set():
            self.asked.set()
            self.events.put(("fence", ""))

    def _listen(self) -> None:
        pause, longest = LISTEN_RETRY_SECONDS
        while not self.stopping.is_set():
            try:
                port = cluster.running_port(self.layout)
                if port is not None:
                    with cluster.connect(port, cluster.SUPERUSER, self.password) as connection:
                        connection.execute("LISTEN " + journal.CHANNEL)
                        pause = LISTEN_RETRY_SECONDS[0]
                        self._ask()
                        while not self.stopping.is_set():
                            for _ in connection.notifies(timeout=1.0):
                                self._ask()
            except Exception:  # noqa: BLE001, S110 - connect again after a pause
                pass
            self.stopping.wait(pause)
            pause = min(pause * 2, longest)

    def stop(self) -> None:
        self.stopping.set()


def _ready(origin: str) -> tuple[bool, str | None]:
    try:
        with _LOOPBACK.open(origin + "/ready", timeout=5) as response:
            return response.status == 200, None
    except urllib.error.HTTPError as error:
        try:
            body = json.loads(error.read() or b"null")
            code = body["capabilities"]["database"]["code"]
        except (ValueError, KeyError, TypeError):
            code = None
        return False, code if isinstance(code, str) else None
    except OSError:
        return False, None


class Run:
    def __init__(self, layout: Layout) -> None:
        self.layout = layout
        self.out = _Output()
        self.events: queue.Queue[tuple[str, str]] = queue.Queue()
        self.api: _Api | None = None
        self.origin = ""
        self.stop_seconds = float(STOP_MARGIN_SECONDS)
        self.generation = 0
        # Unsealed once, after `prepare`, for the passes made while the application is open.
        self.owner: secrets.OwnerPasswords | None = None
        self.listener: _Listener | None = None
        seconds = OPTIONS.get("retire_seconds")
        self.pass_seconds = float(seconds) if isinstance(seconds, float) else RETIRE_SECONDS

    def _start_api(self) -> _Api:
        """Start the API and wait until it holds its port and answers ready."""
        self.generation += 1
        # Lines of an API that already exited must not be read as this one's.
        self.api = _Api(self.layout, self.events, f"api{self.generation}")
        deadline = time.monotonic() + BOUND_SECONDS
        bound = False
        while not bound:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise StandaloneError("API_START_TIMEOUT")
            try:
                source, line = self.events.get(timeout=min(remaining, 1.0))
            except queue.Empty:
                if self.api.process.poll() is not None:
                    raise StandaloneError("API_EXITED") from None
                continue
            if source == "stdin":
                self._command(line)
            elif source == "fence":
                # The listener asks once and waits for a sync: never drop the request.
                self._sync_journal()
            elif source == self.api.tag:
                if line == "":
                    self.api.process.wait()
                    raise StandaloneError("API_EXITED")
                # Only this child can print it, and only once it holds the port.
                bound = line.startswith('{"bound"')
        deadline = time.monotonic() + READY_SECONDS
        code: str | None = None
        while time.monotonic() < deadline:
            if self.api.process.poll() is not None:
                raise StandaloneError("API_EXITED")
            ready, code = _ready(self.origin)
            if ready:
                return self.api
            self._drain_commands(0.5)
        raise StandaloneError(code or "API_NOT_READY")

    def _drain_commands(self, seconds: float) -> bool:
        """Handle what arrives within `seconds`; True when the owner asked to stop."""
        try:
            source, line = self.events.get(timeout=seconds)
        except queue.Empty:
            return False
        if source == "stdin":
            return self._command(line)
        if source == "fence":
            self._sync_journal()
        return False

    def _command(self, line: str) -> bool:
        if line in {"STOP", ""}:
            raise _Stop
        if line == "PROOF":
            try:
                owner = secrets.owner(self.layout.secrets)
                port = cluster.running_port(self.layout)
                if port is None:
                    raise StandaloneError("DATABASE_STOPPED")
                settings = runtime.settings_of(self.layout)
                startup = installation.proof(self.layout, port, owner, settings)
            except StandaloneError as error:
                self.out.event("refused", code=error.code)
            except Exception:  # noqa: BLE001 - a failed proof must not end the running copy
                self.out.event("refused", code="PROOF_UNAVAILABLE")
            else:
                self.out.event("proof", startup=startup)
        return False

    def run(self) -> None:
        self.layout.ensure()
        # Refused here, nothing has been touched: the cleanup below belongs to the owner only.
        with owning_to_run(self.layout):
            self._own()

    def _own(self) -> None:
        threading.Thread(
            target=_forward, args=(sys.stdin.buffer, self.events, "stdin"), daemon=True
        ).start()
        try:
            prepared = prepare(self.layout)
            self.origin = prepared["api_origin"]
            network = runtime.settings_of(self.layout).network
            self.stop_seconds = network.shutdown_timeout_ms / 1000 + STOP_MARGIN_SECONDS
            self.out.event("prepared", **prepared)
            for code in prepared["warnings"]:
                self._warn(code)
            self.owner = secrets.owner(self.layout.secrets)
            self.listener = _Listener(self.layout, self.owner.cluster_admin, self.events)
            api = self._start_api()
            self.out.event("ready")
            restarts = 0
            last_watch = last_retire = time.monotonic()
            while True:
                self._drain_commands(1.0)
                if api.process.poll() is not None:
                    if restarts >= RESTARTS:
                        raise StandaloneError("API_FAILED")
                    restarts += 1
                    self.out.event("restarting", reason="API_EXITED")
                    api = self._start_api()
                    self.out.event("ready")
                if time.monotonic() - last_watch >= WATCH_SECONDS:
                    last_watch = time.monotonic()
                    if cluster.running_port(self.layout) is None:
                        raise StandaloneError("DATABASE_STOPPED")
                if time.monotonic() - last_retire >= self.pass_seconds:
                    last_retire = time.monotonic()
                    self._retire_copy()
                    # Not inside _retire_copy, which returns at once without a copy: this is
                    # the journal's fallback for a notification that was lost.
                    self._sync_journal()
        except _Stop:
            self._shutdown()
            self.out.event("stopped")
        except BaseException:
            self._shutdown()
            raise

    def _retire_copy(self) -> None:
        """The copy made before an upgrade must not outlive its week, nor a candidate erased
        while the application is open: `prepare` alone would leave it until the next start."""
        folder = self.layout.backups
        if not (folder / upgrade.ARCHIVE).exists() and not (folder / upgrade.RECORD).exists():
            return
        try:
            port = cluster.running_port(self.layout)
            if port is not None:
                upgrade.retire(self.layout, port, self.owner or secrets.owner(self.layout.secrets))
        except Exception:  # noqa: BLE001, S110 - tried again at the next pass and the next start
            pass

    def _warn(self, code: str) -> None:
        """A warning goes to the journal's log first: the shell may not show it."""
        journal.note(self.layout, event="warning", code=code)
        self.out.event("warning", code=code)

    def _sync_journal(self) -> None:
        """Append the fence rows the journal lacks. A failure is reported and tried again at
        the next notification or pass; the next start tries too, and stops if it fails."""
        if self.owner is None:
            return
        if self.listener is not None:
            # A notification from now on asks again.
            self.listener.asked.clear()
        try:
            port = cluster.running_port(self.layout)
            if port is None:
                return
            outcome = journal.reconcile(self.layout, port, self.owner.cluster_admin, full=False)
        except StandaloneError as error:
            code = error.code
            if not code.startswith("ERASURE_JOURNAL_"):
                code = "ERASURE_JOURNAL_UNWRITABLE"
            self._warn(code)
        except Exception:  # noqa: BLE001 - reported, and tried again
            self._warn("ERASURE_JOURNAL_UNWRITABLE")
        else:
            if outcome.repaired:
                self._warn(journal.REPAIRED)

    def _shutdown(self) -> None:
        if self.listener is not None:
            self.listener.stop()
        if self.api is not None:
            self.api.stop(self.stop_seconds)
        if self.origin:
            # Prepared, so the database is this version's: an erasure made just before
            # closing is seen now, not at the next start.
            self._retire_copy()
            self._sync_journal()
        try:
            cluster.stop(self.layout)
        except StandaloneError:
            pass


class _Stop(Exception):
    """The owner asked to stop, or went away."""


def run(layout: Layout) -> None:
    # Every event, the last one included, is printed as it happens.
    Run(layout).run()
