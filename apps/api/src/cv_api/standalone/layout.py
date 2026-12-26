"""Where the installed copy keeps things.

Two roots that never mix: the payload the installer wrote (read-only, replaced on upgrade) and
the data of one Windows user (kept across upgrades and an ordinary uninstall).
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from cv_foundation.windows_privacy import private, protect_directory, protect_file

from cv_api.standalone.errors import StandaloneError


@dataclass(frozen=True)
class Layout:
    payload: Path
    data: Path
    postgres_bin: Path

    @classmethod
    def of(cls, payload: Path, data: Path, postgres_bin: Path | None = None) -> Layout:
        payload, data = payload.resolve(), data.resolve()
        layout = cls(payload, data, (postgres_bin or payload / "pgsql" / "bin").resolve())
        for required in [layout.release_manifest, layout.alembic, layout.base_configuration]:
            if not required.is_file():
                raise StandaloneError("PAYLOAD_INCOMPLETE")
        return layout

    # Payload.
    @property
    def release_manifest(self) -> Path:
        return self.payload / "release.json"

    @property
    def app(self) -> Path:
        return self.payload / "app"

    @property
    def alembic(self) -> Path:
        return self.app / "alembic.ini"

    @property
    def contracts(self) -> Path:
        return self.app / "contracts"

    @property
    def base_configuration(self) -> Path:
        return self.app / "config" / "standalone.json"

    @property
    def authentication_policy(self) -> Path:
        return self.app / "config" / "authentication-standalone.json"

    @property
    def cpu_runtime(self) -> Path:
        return self.payload / "llama-cpu"

    # Data.
    @property
    def secrets(self) -> Path:
        return self.data / "secrets"

    @property
    def cluster(self) -> Path:
        return self.data / "pg"

    @property
    def documents(self) -> Path:
        return self.data / "documents"

    @property
    def models(self) -> Path:
        return self.data / "models"

    @property
    def backups(self) -> Path:
        """The archive made before an upgrade (cv_api.standalone.upgrade)."""
        return self.data / "backups"

    @property
    def temporary(self) -> Path:
        return self.data / "tmp"

    @property
    def ai_inputs(self) -> Path:
        return self.temporary / "ai-inputs"

    @property
    def logs(self) -> Path:
        return self.data / "logs"

    @property
    def state(self) -> Path:
        return self.data / "state.json"

    @property
    def erasure_journal(self) -> Path:
        """The privacy fence journal (cv_api.standalone.journal)."""
        return self.data / "erasure-journal.jsonl"

    @property
    def journal_lock(self) -> Path:
        """Taken around every read-then-write of the journal, by any process."""
        return self.data / "erasure-journal.lock"

    @property
    def backup_lock(self) -> Path:
        """Held by `backup` and `restore`: one of them at a time (cv_api.standalone.backup)."""
        return self.data / "backup.lock"

    @property
    def restore_request(self) -> Path:
        """Written by `restore --request`, consumed by `restore --pending` at the next open."""
        return self.data / "restore-request.json"

    @property
    def restore_state(self) -> Path:
        """The phase of a restore under way (cv_api.standalone.restore). Outside
        `restore_work` on purpose: removing that folder must never lose the phase."""
        return self.data / "restore-state.json"

    @property
    def restore_work(self) -> Path:
        """Verified copies a restore works from; only while one runs or is recovered."""
        return self.data / "restore"

    @property
    def api_configuration(self) -> Path:
        return self.data / "config" / "api.json"

    def gpu_runtime(self, backend: str) -> Path:
        """Vulkan ships inside the program payload; CUDA is placed by hand in the data
        folder because NVIDIA's libraries are not distributed."""
        if backend == "vulkan":
            return self.payload / "llama-vulkan"
        return self.data / f"runtime-{backend}"

    def tool(self, name: str) -> Path:
        """A PostgreSQL program of this installation; never one found on PATH."""
        found = self.postgres_bin / f"{name}.exe"
        if not found.is_file():
            raise StandaloneError("POSTGRESQL_TOOL_MISSING")
        return found

    def ensure(self) -> None:
        """Create the data folders. Only this Windows user may open them: the root has a
        protected access list, and everything made below inherits it.

        Read from what is on disk at every start, not done once when the root is made: the
        shell makes the root for its web view before this runs, and an earlier version left
        such a root and its own folders with the list they inherited from the profile."""
        try:
            self.data.mkdir(parents=True, exist_ok=True)
            if not private(self.data):
                # The root alone. The web view's folder beside ours keeps its lists: WebView2
                # gives its sandboxed processes entries of their own in there.
                protect_directory(self.data)
            made = [
                self.documents,
                self.models,
                self.temporary,
                self.logs,
                self.api_configuration.parent,
                self.secrets,
            ]
            for folder in made:
                folder.mkdir(parents=True, exist_ok=True)
            for entry in self.data.iterdir():
                if entry.name.casefold() == "ebwebview":
                    continue
                try:
                    if entry.is_symlink() or entry.is_junction():
                        continue
                    if entry.is_dir():
                        if not private(entry):
                            protect_directory(entry, contents=True)
                    elif entry.is_file() and not private(entry):
                        protect_file(entry)
                except FileNotFoundError:
                    continue
        except OSError:
            raise StandaloneError("DATA_DIRECTORY_UNAVAILABLE") from None
