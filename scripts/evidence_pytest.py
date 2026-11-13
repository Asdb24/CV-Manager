"""Opt-in raw pytest report in the current command's private scratch directory."""

from __future__ import annotations

from typing import Any

import pytest

from scripts.verification.core import encoded, sha
from scripts.verification.storage import Child

_collection: list[str] = []
_reports: list[dict[str, Any]] = []
_child: Child | None = None


def pytest_configure(config: pytest.Config) -> None:
    global _child
    _child = Child.from_environment()
    _collection.clear()
    _reports.clear()


def pytest_collection_finish(session: pytest.Session) -> None:
    _collection.extend(item.nodeid for item in session.items)


def pytest_runtest_logreport(report: pytest.TestReport) -> None:
    _reports.append(
        {
            "nodeid": report.nodeid,
            "when": report.when,
            "outcome": report.outcome,
            "wasxfail": bool(getattr(report, "wasxfail", False)),
        }
    )


def pytest_sessionfinish(session: pytest.Session, exitstatus: int) -> None:
    if _child is None:
        raise RuntimeError("EVIDENCE_CONTEXT_REQUIRED")
    raw = {
        "schema": "cv-pytest/v1",
        "suite": "project-pytest",
        "collection": _collection,
        "collection_id": sha(encoded(sorted(_collection))),
        "reports": _reports,
        "exitstatus": int(exitstatus),
    }
    _child.json("raw/pytest.json", raw)
