"""The API configuration of one run, written from the installed template.

The template (`app/config/standalone.json`) holds every policy value. What only this machine
knows is filled in here: the port chosen for this run and absolute paths, because the API
resolves relative ones against its working directory. `cv_foundation.settings` validates the
result; nothing here decides what a valid configuration is.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from cv_foundation.document_storage import LocalFileStorage, StorageError
from cv_foundation.settings import Component, Profile, Settings, load_settings

from cv_api.standalone.errors import StandaloneError
from cv_api.standalone.layout import Layout

DATABASE_SECRET_ENV = "CV_STANDALONE_DATABASE"  # noqa: S105 - the variable's name, not a secret
CONNECTION_LIMIT = 8


def _template(layout: Layout) -> dict[str, Any]:
    """This version's configuration with this machine's paths, and no port of a run yet."""
    try:
        raw: dict[str, Any] = json.loads(layout.base_configuration.read_text(encoding="utf-8"))
        raw["release_manifest"] = str(layout.release_manifest)
        dependencies = raw["dependencies"]
        dependencies["database_secret_env"] = DATABASE_SECRET_ENV
        dependencies["document_root"] = str(layout.documents)
        dependencies["temporary_root"] = str(layout.temporary / "ai-inputs")
        dependencies["authentication_policy_file"] = str(layout.authentication_policy)
        dependencies["model_manifest"] = str(layout.contracts / "model-manifest.json")
        dependencies["model_root"] = str(layout.models)
        dependencies["runtime_root"] = str(layout.cpu_runtime)
        for backend, value in dependencies.get("gpu_backends", {}).items():
            value["model_manifest"] = str(layout.contracts / f"model-manifest-{backend}.json")
            value["runtime_root"] = str(layout.gpu_runtime(backend))
        raw["rubric_assistant"]["manifest"] = str(
            layout.contracts / "rubric-assistant-manifest.json"
        )
        return raw
    except (OSError, ValueError, KeyError, TypeError):
        raise StandaloneError("CONFIGURATION_INVALID") from None


def installed(layout: Layout) -> Settings:
    """The configuration this version runs with, whatever the last run left in the data
    folder: after an upgrade that file is still the old version's until the next `prepare`."""
    try:
        return Settings.model_validate(_template(layout))
    except ValueError:
        raise StandaloneError("CONFIGURATION_INVALID") from None


def write(layout: Layout, api_port: int) -> Settings:
    raw = _template(layout)
    try:
        raw["network"]["api_origin"] = f"http://127.0.0.1:{api_port}"
        raw["network"]["api_binding"] = {"host": "127.0.0.1", "port": api_port}
        Settings.model_validate(raw)
        rendered = json.dumps(raw, ensure_ascii=False, indent=2) + "\n"
    except (ValueError, KeyError, TypeError):
        raise StandaloneError("CONFIGURATION_INVALID") from None
    pending = layout.api_configuration.with_name("api.json.new")
    try:
        pending.write_text(rendered, encoding="utf-8")
        os.replace(pending, layout.api_configuration)
        return load_settings(layout.api_configuration, Profile.STANDALONE, Component.API)
    except OSError:
        try:
            pending.unlink(missing_ok=True)
        except OSError:
            pass
        raise StandaloneError("DATA_DIRECTORY_UNAVAILABLE") from None
    except ValueError:
        raise StandaloneError("CONFIGURATION_INVALID") from None


def settings_of(layout: Layout) -> Settings:
    """The configuration the last `prepare` wrote."""
    try:
        return load_settings(layout.api_configuration, Profile.STANDALONE, Component.API)
    except (OSError, ValueError):
        raise StandaloneError("NOT_PREPARED") from None


def check_documents(settings: Settings) -> LocalFileStorage:
    """Open the document store the way the API will. A data folder it cannot accept (not a
    fixed NTFS drive, reached through a junction, writable by another account) is reported
    here, as its own code, instead of by an API that fails to start."""
    policy, root = settings.dependencies.document_storage, settings.dependencies.document_root
    if policy is None or root is None:
        raise StandaloneError("CONFIGURATION_INVALID")
    try:
        return LocalFileStorage(
            Path(root),
            settings.realm_key,
            max_bytes=settings.resources.max_pdf_bytes,
            staging_capacity_bytes=policy.staging_capacity_bytes,
            free_reserve_bytes=policy.free_reserve_bytes,
        )
    except StorageError:
        raise StandaloneError("DOCUMENT_STORAGE_ROOT_UNAVAILABLE") from None


def database_secret(settings: Settings, port: int, password: str) -> str:
    """What the API reads from its environment to reach the database as cv_runtime."""
    from cv_api.standalone import cluster

    return json.dumps(
        {
            "host": "127.0.0.1",
            "port": port,
            "database": cluster.DATABASE,
            "user": "cv_runtime",
            "password": password,
            "sslmode": "disable",
            "sslrootcert": None,
            "connect_timeout_seconds": 10,
            "statement_timeout_ms": settings.network.request_timeout_ms,
            "lock_timeout_ms": settings.network.request_timeout_ms,
            "connection_limit": CONNECTION_LIMIT,
        }
    )
