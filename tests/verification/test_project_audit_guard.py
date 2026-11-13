"""Current helper binding rejects the stale catalog and unreviewed-call regressions."""

from copy import deepcopy
from pathlib import Path
from typing import Any

import pytest

from scripts.verification.core import EvidenceError, read_json
from scripts.verification.guard import validate

ROOT = Path(__file__).resolve().parents[2]
CATALOG = "infra/verification/write-exceptions.json"
SELECTED = ["scripts/database_migration_check.py"]


def selected_catalog() -> dict[str, Any]:
    return deepcopy(read_json(ROOT / CATALOG))


def test_current_migration_writer_catalog_is_accepted() -> None:
    assert validate(ROOT, selected_catalog(), files=SELECTED)["guard"] == "PASS"


def test_stale_migration_dependency_cannot_be_accepted() -> None:
    catalog = selected_catalog()
    row = next(
        x
        for x in catalog["call_sites"]
        if x["path"] == SELECTED[0]
        and "packages/foundation/src/cv_foundation/migration_ledger.py" in x.get("dependencies", {})
    )
    row["dependencies"]["packages/foundation/src/cv_foundation/migration_ledger.py"] = "0" * 64
    with pytest.raises(EvidenceError, match="WRITE_HELPER_DEPENDENCY_CHANGED"):
        validate(ROOT, catalog, files=SELECTED)


def test_changed_call_cannot_hide_behind_current_helper_hash() -> None:
    catalog = selected_catalog()
    row = next(x for x in catalog["call_sites"] if x["path"] == SELECTED[0])
    row["call_sha256"] = "0" * 64
    with pytest.raises(EvidenceError, match="EVIDENCE_WRITE_BYPASS_OR_UNREVIEWED_CALL_SITE"):
        validate(ROOT, catalog, files=SELECTED)


def test_directory_exception_category_is_refused() -> None:
    catalog = selected_catalog()
    catalog["call_sites"][0]["category"] = "whole-directory"
    with pytest.raises(EvidenceError, match="WRITE_EXCEPTION_NOT_NARROW"):
        validate(ROOT, catalog, files=SELECTED)
