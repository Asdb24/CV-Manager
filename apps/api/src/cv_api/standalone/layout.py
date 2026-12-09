"""Where the installed copy keeps things.

Two roots that never mix: the payload the installer wrote (read-only, replaced on upgrade) and
the data of one Windows user (kept across upgrades and an ordinary uninstall).
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from cv_foundation.windows_privacy import protect_directory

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
    def logs(self) -> Path:
        return self.data / "logs"

    @property
    def state(self) -> Path:
        return self.data / "state.json"

    @property
    def api_configuration(self) -> Path:
        return self.data / "config" / "api.json"

    def gpu_runtime(self, backend: str) -> Path:
        return self.data / f"runtime-{backend}"

    def tool(self, name: str) -> Path:
        """A PostgreSQL program of this installation; never one found on PATH."""
        found = self.postgres_bin / f"{name}.exe"
        if not found.is_file():
            raise StandaloneError("POSTGRESQL_TOOL_MISSING")
        return found

    def ensure(self) -> None:
        """Create the data folders. Only this Windows user may open them: the root gets a
        protected access list when it is made, and everything below inherits it."""
        try:
            if not self.data.is_dir():
                self.data.mkdir(parents=True)
                protect_directory(self.data)
            for folder in [
                self.documents,
                self.models,
                self.temporary,
                self.logs,
                self.api_configuration.parent,
            ]:
                folder.mkdir(parents=True, exist_ok=True)
            if not self.secrets.is_dir():
                self.secrets.mkdir()
                # Also when the root was made by an older version or by hand.
                protect_directory(self.secrets)
        except OSError:
            raise StandaloneError("DATA_DIRECTORY_UNAVAILABLE") from None
