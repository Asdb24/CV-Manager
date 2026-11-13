"""Exclusive publication and command-owned child contexts."""

from __future__ import annotations

import os
import re
import secrets
import time
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from .core import (
    IDENTIFIER,
    OWNER,
    RUN_ID,
    SCHEMA,
    SECRET,
    EvidenceError,
    baseline,
    contained,
    encoded,
    environment,
    fail,
    git,
    git_head,
    no_links,
    policy,
    read_json,
    relative,
    sha,
    source,
    utc,
)
from .processes import process_identity


def new_run_id() -> str:
    return datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ") + "-" + secrets.token_hex(8)


def publish_file(
    root: Path, name: str, content: bytes, *, identical: bool = False, limit: int
) -> dict[str, Any]:
    """A hard-link publishes all bytes atomically and refuses an occupied name."""
    fail("ARTIFACT_RESOURCE_LIMIT", len(content) <= limit)
    full = (root / relative(name)).absolute().as_posix()
    fail(
        "CLOSED_LEGACY_EVIDENCE",
        not re.search(r"/docs/phases/(?:evidence-0[1-8](?:/|$)|PHASE_0[1-8]_)", full),
    )
    fail("SENSITIVE_EVIDENCE_CONTENT", not SECRET.search(content))
    fail("RUN_ALREADY_SEALED", not (root / "seal.json").exists())
    for parent in root.parents:
        fail(
            "RUN_ALREADY_SEALED",
            not ((parent / "run.json").exists() and (parent / "seal.json").exists()),
        )
    target = contained(root, name)
    if target.exists():
        fail("ARTIFACT_OCCUPIED", identical and target.read_bytes() == content)
        return {
            "path": name,
            "size": len(content),
            "sha256": sha(content),
            "identical_verified": True,
        }
    target.parent.mkdir(parents=True, exist_ok=True)
    no_links(target.parent)
    pending = target.parent / (".incomplete-" + secrets.token_hex(16))
    with pending.open("xb") as stream:
        stream.write(content)
        stream.flush()
        os.fsync(stream.fileno())
    try:
        contained(root, name)
        fail("RUN_ALREADY_SEALED", not (root / "seal.json").exists())
        os.link(pending, target)
    except FileExistsError as error:
        # The incomplete bytes are retained. No replacement or cleanup of the winner.
        raise EvidenceError("ARTIFACT_OCCUPIED") from error
    except OSError as error:
        raise EvidenceError("EXCLUSIVE_PUBLICATION_FAILED") from error
    pending.unlink()
    return {"path": name, "size": len(content), "sha256": sha(content)}


@contextmanager
def publication_lock(scratch: Path, seconds: float) -> Iterator[None]:
    lock = scratch / ".publication.lock"
    no_links(lock)
    deadline = time.monotonic() + seconds
    while True:
        try:
            with lock.open("xb") as stream:
                stream.write(encoded({"pid": os.getpid(), "at": utc()}))
                stream.flush()
                os.fsync(stream.fileno())
            break
        except FileExistsError as error:
            if time.monotonic() >= deadline:
                raise EvidenceError("WRITER_LOCK_BUSY_INCOMPLETE") from error
            time.sleep(min(0.05, seconds))
    try:
        yield
    finally:
        lock.unlink()  # Only our exclusive lock; never steal an older/active lock.


class Coordinator:
    """Exactly one creator process; no reopen, lock stealing or child finalization."""

    def __init__(
        self,
        root: Path,
        owner: str,
        run_id: str,
        evidence_root: str,
        settings: Path,
        profile: str,
        requirements: str,
    ):
        fail("OWNER_REQUIRED", bool(OWNER.fullmatch(owner)))
        fail("RUN_ID_INVALID", bool(RUN_ID.fullmatch(run_id)))
        fail(
            "EVIDENCE_ROOT_INVALID", relative(evidence_root).as_posix() == "docs/verification-runs"
        )
        self.root = root
        self.policy = policy(root)
        self.baseline = baseline(root, settings)
        self.settings = settings
        self.source = source(root)
        self.environment = environment(profile)
        self.folder = contained(root, f"{evidence_root}/{owner}/{run_id}")
        self.folder.parent.mkdir(parents=True, exist_ok=True)
        no_links(self.folder.parent)
        try:
            self.folder.mkdir(exist_ok=False)
        except FileExistsError as error:
            raise EvidenceError("RUN_ID_OCCUPIED") from error
        self.pid = os.getpid()
        self.children: set[int] = set()
        self.active_commands: set[str] = set()
        self.spec = read_json(contained(root, requirements))
        self.write(
            "coordinator.json",
            {
                "schema": SCHEMA,
                "pid": self.pid,
                "owner": owner,
                "run_id": run_id,
                "created_at": utc(),
                "close_policy": "creator-process-only; no lock recovery",
            },
        )
        self.write(
            "run.json",
            {
                "schema": SCHEMA,
                "owner": owner,
                "run_id": run_id,
                "source": self.source,
                "environment": self.environment,
                "baseline": self.baseline,
                "settings_reference": settings.relative_to(root).as_posix(),
                "requirements_path": requirements,
                "requirements_sha256": sha(contained(root, requirements).read_bytes()),
                "git_head": git_head(root),
                "git_dirty_metadata": git(
                    root, "status", "--porcelain=v1", "--untracked-files=normal"
                ),
                "git_index_entries_sha256": sha(git(root, "ls-files", "--stage").encode()),
            },
        )

    def assert_owner(self) -> None:
        fail(
            "COORDINATOR_OWNERSHIP_REQUIRED",
            os.getpid() == self.pid
            and read_json(self.folder / "coordinator.json")["pid"] == self.pid,
        )
        fail("RUN_ALREADY_SEALED", not (self.folder / "seal.json").exists())

    def write(self, name: str, value: Any) -> dict[str, Any]:
        fail("COORDINATOR_OWNERSHIP_REQUIRED", os.getpid() == self.pid)
        return publish_file(
            self.folder, name, encoded(value), limit=self.policy["max_artifact_bytes"]
        )

    def bytes(self, name: str, content: bytes) -> dict[str, Any]:
        self.assert_owner()
        return publish_file(self.folder, name, content, limit=self.policy["max_artifact_bytes"])

    def finish_command(self, name: str, value: Any) -> None:
        context = read_json(self.folder / name / "child-context.json")
        scratch = contained(self.root, context["scratch_relative"])
        with publication_lock(scratch, self.policy["process_grace_seconds"]):
            self.write(name + "/end.json", value)

    def command_context(self, command: str, attempt: int) -> tuple[str, Path, Path]:
        self.assert_owner()
        fail("COMMAND_IDENTIFIER_INVALID", bool(IDENTIFIER.fullmatch(command)))
        fail("COMMAND_ATTEMPT_INVALID", type(attempt) is int and attempt > 0)
        name = f"commands/{command}/attempt-{attempt}"
        self.write(
            name + "/registration.json",
            {
                "role": "child",
                "namespace": name + "/artifacts/",
                "command": command,
                "attempt": attempt,
                "registered_at": utc(),
            },
        )
        run = read_json(self.folder / "run.json")
        scratch_name = (
            f".local/evidence-scratch/{run['owner']}/{run['run_id']}/{command}/attempt-{attempt}"
        )
        scratch = contained(self.root, scratch_name)
        scratch.mkdir(parents=True, exist_ok=False)
        self.write(
            name + "/child-context.json",
            {
                "schema": SCHEMA,
                "role": "child",
                "project_root": str(self.root),
                "run_relative": self.folder.relative_to(self.root).as_posix(),
                "namespace": name + "/artifacts/",
                "scratch_relative": scratch_name,
                "coordinator_pid": self.pid,
                "registration": name + "/registration.json",
            },
        )
        self.active_commands.add(name)
        return name, self.folder / name / "child-context.json", scratch


class Child:
    """A registered writer can publish only within its command attempt namespace."""

    def __init__(self, context: Path):
        self.context_path = context
        self.context = read_json(context)
        fail(
            "CHILD_CONTEXT_INVALID",
            self.context.get("schema") == SCHEMA and self.context.get("role") == "child",
        )
        self.root = Path(self.context["project_root"])
        no_links(self.root)
        run_relative = relative(self.context["run_relative"])
        fail(
            "CHILD_RUN_INVALID",
            run_relative.parts[:2] == ("docs", "verification-runs")
            and len(run_relative.parts) == 4,
        )
        self.folder = contained(self.root, run_relative.as_posix())
        fail(
            "CHILD_CONTEXT_ESCAPE",
            context.resolve()
            == contained(self.folder, self.context["registration"])
            .with_name("child-context.json")
            .resolve(),
        )
        registration = read_json(contained(self.folder, self.context["registration"]))
        fail(
            "CHILD_NAMESPACE_INVALID",
            registration["namespace"] == self.context["namespace"]
            and self.context["namespace"]
            == f"commands/{registration['command']}/attempt-{registration['attempt']}/artifacts/",
        )
        fail("RUN_ALREADY_SEALED", not (self.folder / "seal.json").exists())
        fail(
            "COMMAND_ALREADY_FINISHED",
            not contained(self.folder, self.context["registration"]).with_name("end.json").exists(),
        )
        self.policy = policy(self.root)

    @classmethod
    def from_environment(cls) -> Child:
        value = os.environ.get("CV_EVIDENCE_CONTEXT")
        fail("EVIDENCE_CONTEXT_REQUIRED", bool(value))
        return cls(Path(value or ""))

    def scratch(self, name: str) -> Path:
        scratch = contained(self.root, self.context["scratch_relative"])
        fail(
            "SCRATCH_CONTEXT_INVALID", scratch.is_relative_to(self.root / ".local/evidence-scratch")
        )
        return contained(scratch, name)

    def publish(self, name: str, content: bytes, *, identical: bool = False) -> dict[str, Any]:
        scratch = contained(self.root, self.context["scratch_relative"])
        with publication_lock(scratch, self.policy["process_grace_seconds"]):
            Child(self.context_path)
            target_name = self.context["namespace"] + relative(name).as_posix()
            target = contained(self.folder, target_name)
            if identical and target.exists():
                return publish_file(
                    self.folder,
                    target_name,
                    content,
                    identical=True,
                    limit=self.policy["max_artifact_bytes"],
                )
            identity = process_identity(os.getpid())
            fail("WRITER_PROCESS_STATE_UNAVAILABLE", identity is not None)
            writer = self.context["namespace"] + ".writers/" + secrets.token_hex(16)
            publish_file(
                self.folder,
                writer + "/start.json",
                encoded({"identity": identity, "at": utc()}),
                limit=self.policy["max_artifact_bytes"],
            )
            completed = False
            try:
                result = publish_file(
                    self.folder, target_name, content, limit=self.policy["max_artifact_bytes"]
                )
                completed = True
                return result
            finally:
                publish_file(
                    self.folder,
                    writer + "/done.json",
                    encoded({"identity": identity, "at": utc(), "completed": completed}),
                    limit=self.policy["max_artifact_bytes"],
                )

    def json(self, name: str, value: Any) -> dict[str, Any]:
        return self.publish(name, encoded(value))

    def finalize(self) -> None:
        raise EvidenceError("CHILD_CANNOT_FINALIZE")
