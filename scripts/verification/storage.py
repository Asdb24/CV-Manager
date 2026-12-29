"""Exclusive publication and command-owned child contexts."""

from __future__ import annotations

import os
import secrets
import time
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from .core import (
    SCHEMA,
    SECRET,
    EvidenceError,
    contained,
    encoded,
    fail,
    no_links,
    policy,
    read_json,
    relative,
    sha,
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
