"""Read back closed prerequisite records; do not reinterpret old runs as current tests."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from scripts.verification.core import encoded, fail, sha
from scripts.verification.storage import Child
from scripts.verification.verify import inventory


def closed(root: Path, relative: str, expected_manifest: str) -> dict[str, Any]:
    folder = root / relative
    manifest_bytes = (folder / "manifest.json").read_bytes()
    fail("PREREQUISITE_MANIFEST_CHANGED", sha(manifest_bytes) == expected_manifest)
    manifest = json.loads(manifest_bytes)
    fail("PREREQUISITE_INVENTORY_CHANGED", inventory(folder) == manifest["files"])
    for name, identity in manifest["files"].items():
        content = (folder / name).read_bytes()
        fail(
            "PREREQUISITE_BYTES_CHANGED", identity == {"sha256": sha(content), "size": len(content)}
        )
    seal = json.loads((folder / "seal.json").read_bytes())
    payload = {key: value for key, value in seal.items() if key != "payload_sha256"}
    fail("PREREQUISITE_SEAL_INVALID", sha(encoded(payload)) == seal["payload_sha256"])
    fail("PREREQUISITE_NOT_SEALED", seal["manifest_sha256"] == expected_manifest)
    fail("PREREQUISITE_RECORD_FAILED", seal["outcome"] == "PASS")
    review = json.loads((folder / "attachments/review.json").read_bytes())
    run = json.loads((folder / "run.json").read_bytes())
    fail("PREREQUISITE_REVIEW_SOURCE", review["source_digest"] == run["source"]["digest"])
    fail("PREREQUISITE_REVIEW_OPEN", review["outcome"] == "CLOSED")
    fail("PREREQUISITE_REVIEW_COUNT", len(review["reviewer_ids"]) == 1)
    completion = root / ".local/verification/completions" / folder.name
    pre = json.loads((completion / "preseal.json").read_bytes())
    post = json.loads((completion / "sealed.json").read_bytes())
    fail("PREREQUISITE_VERIFIER", pre["verified"] is True and post["verified"] is True)
    for receipt in [pre, post]:
        fail(
            "PREREQUISITE_RECEIPT_REDIRECTED",
            receipt["manifest_sha256"] == expected_manifest
            and receipt["source_digest"] == run["source"]["digest"]
            and receipt["run"] == relative,
        )
    return {
        "run": relative,
        "manifest_sha256": expected_manifest,
        "seal_sha256": sha((folder / "seal.json").read_bytes()),
        "files_read_back": len(manifest["files"]),
        "reviewer_ids": review["reviewer_ids"],
        "original_source": run["source"]["digest"],
        "interpretation": "closed-record applicability; not current-source runtime acceptance",
    }


def main() -> None:
    child = Child.from_environment()
    root = child.root
    specs = [
        (
            "fix-before-phase-09/20261015T154302902825Z-73730dd09e8f49a9",
            "cbde74d834f7259949ddd68a45335bda7b6716580165a9f9ac3bfb60d9c266f1",
        ),
        (
            "product-contract-amendment/20261016T003744395142Z-c17a838afff6fff4",
            "d8a0d08746162730ede02351a1a8ac5d9c9ea913e2b2b8d92f0f946a367d9b3d",
        ),
        (
            "local-ai-requalification-v2/20261017T092840482886Z-d948b517d47acb7d",
            "7e51084c0e420cb2f3815021c64c9ef3070c6bf281e77c004744526c34618b58",
        ),
        (
            "core-development-readiness/20261017T110712251184Z-636629891ecbae22",
            "14378099c897a55b6db1d9e856fc4e3a7283c040f36ee3a5b3c6e80c67e6eeee",
        ),
    ]
    records = [closed(root, "docs/verification-runs/" + name, digest) for name, digest in specs]
    v2 = root / "docs/verification-runs" / specs[2][0]
    adjudication = json.loads(
        (
            v2 / "commands/independent-adjudication/attempt-1/artifacts/v2-adjudication.json"
        ).read_bytes()
    )
    fail("V2_DOCUMENTARY_NOT_ACCEPTED", adjudication["documentary_main_checks"] == "PASS")
    fail("V2_MODEL_STOP_CHANGED", adjudication["v2_decision"] == "STOP")
    for name in ["PHASE_08_STATUS.md", "PHASE_08_VERIFICATION.md"]:
        fail(
            "PHASE08_NOT_PASS",
            "Gate decision: PASS" in (root / "docs/phases" / name).read_text(encoding="utf-8"),
        )
    for name in [
        "local-ai-feasibility",
        "local-ai-feasibility-repair",
        "local-ai-requalification-v2",
    ]:
        fail(
            "HISTORICAL_AI_STOP_CHANGED",
            "decision: STOP"
            in (root / "docs/verification" / name / "STATUS.md").read_text(encoding="utf-8"),
        )
    child.json(
        "prerequisites.json",
        {
            "records": records,
            "bounded08": "PASS",
            "ai_qualification": "STOP",
            "core_entry": "ELIGIBLE",
            "original07_bytes_restored": False,
        },
    )
    print(
        json.dumps(
            {"closed_records_revalidated": len(records), "phase09_entry": "ELIGIBLE", "ai": "STOP"}
        )
    )


if __name__ == "__main__":
    main()
