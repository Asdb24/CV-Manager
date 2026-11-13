"""Disposable populated database for unchanged persistence regression under Phase09 ownership."""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from uuid import uuid4

import psycopg
from cv_foundation.settings import DatabaseTestSettings
from psycopg import sql

from scripts.database_migrate import migrate
from scripts.verification.core import private_path
from scripts.verification.storage import Child


def database_tests(child: Child, config: Path, run: Callable[[list[str]], int]) -> int:
    settings = DatabaseTestSettings.model_validate_json(config.read_text(encoding="utf-8"))
    credentials = json.loads(Path(settings.credential_file).read_text(encoding="utf-8"))
    suffix = uuid4().hex.translate(str.maketrans("0123456789", "ghijklmnop"))
    name = "cv_phase03_position_regression_" + suffix
    selected = settings.model_copy(update={"database": name})
    target = private_path(child.root, Path(settings.cluster_directory).parent / (name + ".json"))
    with psycopg.connect(
        host=settings.host,
        port=settings.port,
        dbname="postgres",
        user="cv_cluster_admin",
        password=credentials["cv_cluster_admin"],
        connect_timeout=settings.connect_timeout_seconds,
        autocommit=True,
    ) as admin:
        admin.execute(sql.SQL("CREATE DATABASE {} OWNER cv_migrator").format(sql.Identifier(name)))
        try:
            target.write_text(selected.model_dump_json(), encoding="utf-8")
            migrate(target, "upgrade", "head")
            return run(
                [
                    "-m",
                    "pytest",
                    "tests/database",
                    "--database-config",
                    target.as_posix(),
                    "-p",
                    "scripts.evidence_pytest",
                    "-q",
                    "--tb=short",
                ]
            )
        finally:
            # Exact name allocated above, never an existing workspace database.
            admin.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name)))
            target.unlink(missing_ok=True)
