"""Assemble the application part of the installed payload from this repository.

    payload/release.json
    payload/app/alembic.ini, migrations/
    payload/app/contracts/      the AI manifests the API reads
    payload/app/config/         standalone.json, authentication-standalone.json

Used by the standalone runtime tests and by the release recipe. The private runtimes (Python,
PostgreSQL, llama.cpp) are added by the recipe; `cv_api.standalone` reads only what is here.
"""

from __future__ import annotations

import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CONTRACTS = [
    "model-manifest.json",
    "model-manifest-cuda.json",
    "model-manifest-vulkan.json",
    "rubric-assistant-manifest.json",
]
CONFIGURATION = ["standalone.json", "authentication-standalone.json"]


def write_app(payload: Path) -> Path:
    """Copy the files byte for byte; migrations are checked against their frozen hashes."""
    app = payload / "app"
    (app / "contracts").mkdir(parents=True)
    (app / "config").mkdir()
    shutil.copyfile(ROOT / "apps/api/alembic.ini", app / "alembic.ini")
    shutil.copytree(
        ROOT / "apps/api/migrations",
        app / "migrations",
        ignore=shutil.ignore_patterns("__pycache__"),
    )
    for name in CONTRACTS:
        shutil.copyfile(ROOT / "contracts" / name, app / "contracts" / name)
    for name in CONFIGURATION:
        shutil.copyfile(ROOT / "infra/config" / name, app / "config" / name)
    shutil.copyfile(ROOT / "infra/config/release-installed.json", payload / "release.json")
    (payload / "llama-cpu").mkdir()
    (payload / "llama-vulkan").mkdir()
    return payload
