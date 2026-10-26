"""Current forward ledger extends the immutable Phase08 migration inventory."""

import hashlib
import json
from pathlib import Path
from typing import Any


def current_migrations(root: Path) -> dict[str, Any]:
    current = json.loads((root / "contracts/migration-state-09.json").read_text(encoding="utf-8"))
    base_bytes = (root / "contracts/migration-state.json").read_bytes()
    base = json.loads(base_bytes)
    if (
        current.get("base_manifest") != "contracts/migration-state.json"
        or current.get("base_sha256") != hashlib.sha256(base_bytes).hexdigest()
        or current.get("owner_phase") != "09"
        or current.get("state") != "implemented"
        or current["expected_revisions"][: len(base["expected_revisions"])]
        != base["expected_revisions"]
        or any(current["files_sha256"].get(n) != h for n, h in base["files_sha256"].items())
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    next_bytes = (root / "contracts/migration-state-10.json").read_bytes()
    next_state = json.loads(next_bytes)
    if (
        next_state.get("base_manifest") != "contracts/migration-state-09.json"
        or next_state.get("base_sha256")
        != hashlib.sha256((root / "contracts/migration-state-09.json").read_bytes()).hexdigest()
        or next_state.get("owner_phase") != "10"
        or next_state.get("state") != "implemented"
        or next_state["expected_revisions"][:-1] != current["expected_revisions"]
        or any(next_state["files_sha256"].get(n) != h for n, h in current["files_sha256"].items())
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    repair_path = root / "contracts/migration-state-10-repair-01.json"
    repair = json.loads(repair_path.read_bytes())
    if (
        repair.get("base_manifest") != "contracts/migration-state-10.json"
        or repair.get("base_sha256") != hashlib.sha256(next_bytes).hexdigest()
        or repair.get("owner_phase") != "10"
        or repair.get("state") != "implemented"
        or repair["expected_revisions"][:-1] != next_state["expected_revisions"]
        or any(repair["files_sha256"].get(n) != h for n, h in next_state["files_sha256"].items())
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    reference = json.loads((root / "contracts/migration-state-10-repair-02.json").read_bytes())
    if (
        reference.get("base_manifest") != "contracts/migration-state-10-repair-01.json"
        or reference.get("base_sha256") != hashlib.sha256(repair_path.read_bytes()).hexdigest()
        or reference.get("owner_phase") != "10"
        or reference.get("state") != "implemented"
        or reference["expected_revisions"][:-1] != repair["expected_revisions"]
        or any(reference["files_sha256"].get(n) != h for n, h in repair["files_sha256"].items())
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    exact_path = root / "contracts/migration-state-10-repair-03.json"
    exact = json.loads(exact_path.read_bytes())
    if (
        exact.get("base_manifest") != "contracts/migration-state-10-repair-02.json"
        or exact.get("base_sha256")
        != hashlib.sha256(
            (root / "contracts/migration-state-10-repair-02.json").read_bytes()
        ).hexdigest()
        or exact.get("owner_phase") != "10"
        or exact.get("state") != "implemented"
        or exact["expected_revisions"][:-1] != reference["expected_revisions"]
        or any(exact["files_sha256"].get(n) != h for n, h in reference["files_sha256"].items())
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    protected = json.loads((root / "contracts/migration-state-10-repair-04.json").read_bytes())
    if (
        protected.get("base_manifest") != "contracts/migration-state-10-repair-03.json"
        or protected.get("base_sha256") != hashlib.sha256(exact_path.read_bytes()).hexdigest()
        or protected.get("owner_phase") != "10"
        or protected.get("state") != "implemented"
        or protected["expected_revisions"][:-1] != exact["expected_revisions"]
        or any(protected["files_sha256"].get(n) != h for n, h in exact["files_sha256"].items())
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    strict = json.loads((root / "contracts/migration-state-rubric-sql-repair.json").read_bytes())
    if (
        strict.get("base_manifest") != "contracts/migration-state-10-repair-04.json"
        or strict.get("base_sha256")
        != hashlib.sha256(
            (root / "contracts/migration-state-10-repair-04.json").read_bytes()
        ).hexdigest()
        or strict.get("owner_phase") != "rubric-sql-repair"
        or strict.get("state") != "implemented"
        or strict["expected_revisions"][:-1] != protected["expected_revisions"]
        or any(strict["files_sha256"].get(n) != h for n, h in protected["files_sha256"].items())
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    text = json.loads((root / "contracts/migration-state-rubric-sql-text-repair.json").read_bytes())
    if (
        text.get("base_manifest") != "contracts/migration-state-rubric-sql-repair.json"
        or text.get("base_sha256")
        != hashlib.sha256(
            (root / "contracts/migration-state-rubric-sql-repair.json").read_bytes()
        ).hexdigest()
        or text.get("owner_phase") != "rubric-sql-repair"
        or text.get("state") != "implemented"
        or text["expected_revisions"][:-1] != strict["expected_revisions"]
        or any(text["files_sha256"].get(n) != h for n, h in strict["files_sha256"].items())
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    current = text
    prior = root / "contracts/migration-state-rubric-sql-text-repair.json"
    for filename in [
        "migration-state-project-audit-jd.json",
        "migration-state-project-audit-rubric.json",
        "migration-state-project-audit-utf8.json",
    ]:
        path = root / "contracts" / filename
        following = json.loads(path.read_bytes())
        if (
            following.get("base_manifest") != prior.relative_to(root).as_posix()
            or following.get("base_sha256") != hashlib.sha256(prior.read_bytes()).hexdigest()
            or following.get("owner_phase") != "project-audit-repair"
            or following.get("state") != "implemented"
            or following["expected_revisions"][:-1] != current["expected_revisions"]
            or any(
                following["files_sha256"].get(n) != h for n, h in current["files_sha256"].items()
            )
        ):
            raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
        current, prior = following, path
    phase11_path = root / "contracts/migration-state-11.json"
    phase11 = json.loads(phase11_path.read_bytes())
    if (
        phase11.get("base_manifest") != prior.relative_to(root).as_posix()
        or phase11.get("base_sha256") != hashlib.sha256(prior.read_bytes()).hexdigest()
        or phase11.get("owner_phase") != "11"
        or phase11.get("state") != "implemented"
        or phase11["expected_revisions"][:-1] != current["expected_revisions"]
        or phase11.get("head") != "0036_candidate_consent"
        or phase11["expected_revisions"][-1] != phase11["head"]
        or any(phase11["files_sha256"].get(n) != h for n, h in current["files_sha256"].items())
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    limits_path = root / "contracts/migration-state-11-limits.json"
    limits = json.loads(limits_path.read_bytes())
    if (
        limits.get("base_manifest") != phase11_path.relative_to(root).as_posix()
        or limits.get("base_sha256") != hashlib.sha256(phase11_path.read_bytes()).hexdigest()
        or limits.get("owner_phase") != "11"
        or limits.get("state") != "implemented"
        or limits["expected_revisions"][:-1] != phase11["expected_revisions"]
        or limits.get("head") != "0037_candidate_limits"
        or limits["expected_revisions"][-1] != limits["head"]
        or any(limits["files_sha256"].get(n) != h for n, h in phase11["files_sha256"].items())
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    search_path = root / "contracts/migration-state-11-search.json"
    search = json.loads(search_path.read_bytes())
    if (
        search.get("base_manifest") != limits_path.relative_to(root).as_posix()
        or search.get("base_sha256") != hashlib.sha256(limits_path.read_bytes()).hexdigest()
        or search.get("owner_phase") != "11"
        or search.get("state") != "implemented"
        or search["expected_revisions"][:-1] != limits["expected_revisions"]
        or search.get("head") != "0038_candidate_search"
        or search["expected_revisions"][-1] != search["head"]
        or any(search["files_sha256"].get(n) != h for n, h in limits["files_sha256"].items())
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    return dict(search)
