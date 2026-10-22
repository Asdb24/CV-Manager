"""Keep synthetic SQL observations private; publish only exact output identities."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import psycopg

from scripts.verification.completion import atomic_new
from scripts.verification.core import encoded, fail, private_path, sha
from scripts.verification.storage import Child


def catalog(connection: psycopg.Connection[Any]) -> dict[str, Any]:
    present = connection.execute("SELECT to_regclass('public.alembic_version')").fetchone()
    versions = (
        []
        if present == (None,)
        else [
            row[0]
            for row in connection.execute(
                "SELECT version_num FROM public.alembic_version ORDER BY version_num"
            ).fetchall()
        ]
    )
    tables = [
        row[0]
        for row in connection.execute(
            "SELECT tablename FROM pg_tables WHERE schemaname='cv' ORDER BY tablename"
        ).fetchall()
    ]
    return {"versions": versions, "tables": tables}


def retain(child: Child, data: dict[str, Any]) -> None:
    relative = (
        Path(".local/phase10")
        / child.folder.name
        / child.context["namespace"]
        / "raw-migration-observations.json"
    )
    target = private_path(child.root, relative)
    target.parent.mkdir(parents=True, exist_ok=True)
    raw = encoded(
        {
            "schema": "cv-phase10-migration-raw/v1",
            "run": child.folder.relative_to(child.root).as_posix(),
            "namespace": child.context["namespace"],
            **data,
        }
    )
    fail("P10_PRIVATE_MIGRATION_BUDGET", len(raw) <= child.policy["max_artifact_bytes"])
    atomic_new(target, raw)
    fail("P10_PRIVATE_MIGRATION_READBACK", target.read_bytes() == raw)
    child.json(
        "migration-raw-receipt.json",
        {
            "path": relative.as_posix(),
            "sha256": sha(raw),
            "size": len(raw),
            "scope": "Raw synthetic SQL observations; private output, no credentials published.",
        },
    )
