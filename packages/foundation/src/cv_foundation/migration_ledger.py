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
    role_path = root / "contracts/migration-state-role-access-01.json"
    role = json.loads(role_path.read_bytes())
    added = {
        "apps/api/migrations/versions/0039_staff_role_access.py",
        "apps/api/migrations/versions/0039_staff_role_access.sql",
        "apps/api/migrations/versions/0039_staff_role_access_down.sql",
    }
    if (
        role.get("base_manifest") != search_path.relative_to(root).as_posix()
        or role.get("base_sha256") != hashlib.sha256(search_path.read_bytes()).hexdigest()
        or role.get("owner_phase") != "ui-role-access"
        or role.get("state") != "implemented"
        or role["expected_revisions"][:-1] != search["expected_revisions"]
        or role.get("head") != "0039_staff_role_access"
        or role["expected_revisions"][-1] != role["head"]
        or set(role["files_sha256"]) != set(search["files_sha256"]) | added
        or any(role["files_sha256"].get(n) != h for n, h in search["files_sha256"].items())
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    business_path = root / "contracts/migration-state-role-access-02.json"
    business = json.loads(business_path.read_bytes())
    added_business = {
        "apps/api/migrations/versions/0040_staff_role_business.py",
        "apps/api/migrations/versions/0040_staff_role_business.sql",
        "apps/api/migrations/versions/0040_staff_role_business_down.sql",
    }
    if (
        business.get("base_manifest") != role_path.relative_to(root).as_posix()
        or business.get("base_sha256") != hashlib.sha256(role_path.read_bytes()).hexdigest()
        or business.get("owner_phase") != "ui-role-access"
        or business.get("state") != "implemented"
        or business["expected_revisions"][:-1] != role["expected_revisions"]
        or business.get("head") != "0040_staff_role_business"
        or business["expected_revisions"][-1] != business["head"]
        or set(business["files_sha256"]) != set(role["files_sha256"]) | added_business
        or any(business["files_sha256"].get(n) != h for n, h in role["files_sha256"].items())
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    phase12_path = root / "contracts/migration-state-12.json"
    phase12 = json.loads(phase12_path.read_bytes())
    added_phase12 = {
        "apps/api/migrations/versions/0041_application_restore.py",
        "apps/api/migrations/versions/0041_application_restore.sql",
        "apps/api/migrations/versions/0041_application_restore_down.sql",
    }
    if (
        phase12.get("base_manifest") != business_path.relative_to(root).as_posix()
        or phase12.get("base_sha256") != hashlib.sha256(business_path.read_bytes()).hexdigest()
        or phase12.get("owner_phase") != "12"
        or phase12.get("state") != "implemented"
        or phase12.get("head") != "0041_application_restore"
        or phase12["expected_revisions"] != [*business["expected_revisions"], phase12["head"]]
        or set(phase12["files_sha256"]) != set(business["files_sha256"]) | added_phase12
        or any(phase12["files_sha256"].get(n) != h for n, h in business["files_sha256"].items())
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    intake_guard_path = root / "contracts/migration-state-12-intake-guard.json"
    intake_guard = json.loads(intake_guard_path.read_bytes())
    added_intake_guard = {
        "apps/api/migrations/versions/0042_guard_legacy_intake.py",
        "apps/api/migrations/versions/0042_guard_legacy_intake.sql",
        "apps/api/migrations/versions/0042_guard_legacy_intake_down.sql",
    }
    if (
        intake_guard.get("base_manifest") != phase12_path.relative_to(root).as_posix()
        or intake_guard.get("base_sha256") != hashlib.sha256(phase12_path.read_bytes()).hexdigest()
        or intake_guard.get("owner_phase") != "12"
        or intake_guard.get("state") != "implemented"
        or intake_guard.get("head") != "0042_guard_legacy_intake"
        or intake_guard["expected_revisions"]
        != [*phase12["expected_revisions"], intake_guard["head"]]
        or set(intake_guard["files_sha256"]) != set(phase12["files_sha256"]) | added_intake_guard
        or any(intake_guard["files_sha256"].get(n) != h for n, h in phase12["files_sha256"].items())
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    storage_path = root / "contracts/migration-state-13.json"
    storage = json.loads(storage_path.read_bytes())
    added_storage = {
        "apps/api/migrations/versions/0043_document_storage.py",
        "apps/api/migrations/versions/0043_document_storage.sql",
        "apps/api/migrations/versions/0043_document_storage_down.sql",
    }
    if (
        storage.get("base_manifest") != intake_guard_path.relative_to(root).as_posix()
        or storage.get("base_sha256") != hashlib.sha256(intake_guard_path.read_bytes()).hexdigest()
        or storage.get("owner_phase") != "13"
        or storage.get("state") != "implemented"
        or storage.get("head") != "0043_document_storage"
        or storage["expected_revisions"] != [*intake_guard["expected_revisions"], storage["head"]]
        or set(storage["files_sha256"]) != set(intake_guard["files_sha256"]) | added_storage
        or any(
            storage["files_sha256"].get(name) != digest
            for name, digest in intake_guard["files_sha256"].items()
        )
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    pdf_path = root / "contracts/migration-state-14.json"
    pdf = json.loads(pdf_path.read_bytes())
    added_pdf = {
        "apps/api/migrations/versions/0044_staff_pdf_upload.py",
        "apps/api/migrations/versions/0044_staff_pdf_upload.sql",
        "apps/api/migrations/versions/0044_staff_pdf_upload_down.sql",
    }
    if (
        pdf.get("base_manifest") != storage_path.relative_to(root).as_posix()
        or pdf.get("base_sha256") != hashlib.sha256(storage_path.read_bytes()).hexdigest()
        or pdf.get("owner_phase") != "14"
        or pdf.get("state") != "implemented"
        or pdf.get("head") != "0044_staff_pdf_upload"
        or pdf["expected_revisions"] != [*storage["expected_revisions"], pdf["head"]]
        or set(pdf["files_sha256"]) != set(storage["files_sha256"]) | added_pdf
        or any(
            pdf["files_sha256"].get(name) != digest
            for name, digest in storage["files_sha256"].items()
        )
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    extraction_path = root / "contracts/migration-state-15.json"
    extraction = json.loads(extraction_path.read_bytes())
    added_extraction = {
        "apps/api/migrations/versions/0045_pdf_extraction.py",
        "apps/api/migrations/versions/0045_pdf_extraction.sql",
        "apps/api/migrations/versions/0045_pdf_extraction_down.sql",
    }
    if (
        extraction.get("base_manifest") != pdf_path.relative_to(root).as_posix()
        or extraction.get("base_sha256") != hashlib.sha256(pdf_path.read_bytes()).hexdigest()
        or extraction.get("owner_phase") != "15"
        or extraction.get("state") != "implemented"
        or extraction.get("head") != "0045_pdf_extraction"
        or extraction["expected_revisions"] != [*pdf["expected_revisions"], extraction["head"]]
        or set(extraction["files_sha256"]) != set(pdf["files_sha256"]) | added_extraction
        or any(
            extraction["files_sha256"].get(name) != digest
            for name, digest in pdf["files_sha256"].items()
        )
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    return _follow_chain(root, extraction_path, extraction)


MIGRATION_CHAIN = "contracts/migration-chain.json"


def _follow_chain(root: Path, base_path: Path, base: dict[str, Any]) -> dict[str, Any]:
    """Apply later forward revisions listed in one chain file.

    Every step adds exactly one head revision and only that revision's own
    files, and never changes the bytes of an earlier applied migration.
    """
    chain_path = root / MIGRATION_CHAIN
    if not chain_path.exists():
        return dict(base)
    chain = json.loads(chain_path.read_bytes())
    if (
        chain.get("schema") != "cv-migration-chain/v1"
        or chain.get("base") != base_path.relative_to(root).as_posix()
    ):
        raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
    previous_path, previous = base_path, base
    for step_name in chain["steps"]:
        step_path = root / step_name
        step = json.loads(step_path.read_bytes())
        head = step.get("head")
        prefix = f"apps/api/migrations/versions/{head}"
        added = set(step["files_sha256"]) - set(previous["files_sha256"])
        if (
            step.get("base_manifest") != previous_path.relative_to(root).as_posix()
            or step.get("base_sha256") != hashlib.sha256(previous_path.read_bytes()).hexdigest()
            or step.get("state") != "implemented"
            or not isinstance(head, str)
            or step["expected_revisions"] != [*previous["expected_revisions"], head]
            or not added
            or any(not name.startswith(prefix) for name in added)
            or any(
                step["files_sha256"].get(name) != digest
                for name, digest in previous["files_sha256"].items()
            )
        ):
            raise ValueError("MIGRATION_LEDGER_LINEAGE_INVALID")
        previous_path, previous = step_path, step
    return dict(previous)
