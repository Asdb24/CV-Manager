"""Separate read-only acceptance of the audit repair's raw observations."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from scripts.project_audit_checks import INPUTS, preserved
from scripts.verification.core import EvidenceError, contained, fail, read_json, sha
from scripts.verification.results import normalize
from scripts.verification.verify import verify


def native_captures(artifacts: Path) -> int:
    """Reject missing, stale-state or cross-window captures before any final seal."""
    captures = [read_json(p) for p in (artifacts / "native-captures").glob("*.json")]
    required = ["pending-before-escape", "pending-after-escape", "saved"]
    selected = {action: [x for x in captures if x["action"] == action] for action in required}
    fail("AUD_NATIVE_CAPTURE_MISSING", all(len(selected[action]) == 1 for action in required))
    ordered = [selected[action][0] for action in required]
    for capture in captures:
        fail(
            "AUD_NATIVE_CAPTURE_CHANGED",
            sha((artifacts / "native-captures" / capture["image_file"]).read_bytes())
            == capture["image_sha256"],
        )
    fail(
        "AUD_NATIVE_CAPTURE_STALE_STATE",
        ordered[2]["image_sha256"] not in {ordered[0]["image_sha256"], ordered[1]["image_sha256"]},
    )
    fail(
        "AUD_NATIVE_CAPTURE_CONTEXT_INVALID",
        ordered[0]["at"] <= ordered[1]["at"] <= ordered[2]["at"]
        and len({x["window"]["id"] for x in ordered}) == 1,
    )
    return len(captures)


def proof(root: Path, name: str, *, sealed: bool) -> dict[str, Any]:
    folder = contained(root, name)
    run = read_json(folder / "run.json")
    fail("AUD_WRONG_OWNER", run["owner"] == "project-audit-repair")
    inputs = read_json(root / INPUTS)
    verified = verify(root, name, root / inputs["baseline_settings"], sealed=sealed)
    spec = read_json(root / run["requirements_path"])
    fail("AUD_REVIEW_NOT_REQUIRED", spec["review_required"] is True)
    fail(
        "AUD_REQUIREMENTS_MISSING",
        {x["id"] for x in spec["acceptance"]}
        == {"AUD-01", "AUD-02", "AUD-03", "AUD-04-ENGINEERING", "AUD-05", "AUD-06"},
    )
    collections = {}
    for command, expected in spec["required_collections"].items():
        declaration = next(x for x in spec["commands"] if x["id"] == command)
        raw = read_json(
            folder / f"commands/{command}/attempt-1/artifacts" / declaration["raw_report"]
        )
        rows = normalize(declaration["framework"], raw)
        fail("AUD_COLLECTION_CHANGED:" + command, sorted({x["test_id"] for x in rows}) == expected)
        fail("AUD_TEST_NOT_PASSED:" + command, all(x["status"] == "passed" for x in rows))
        collections[command] = len(expected)
    native = []
    for command, size in [("native-1280", [1280, 800]), ("native-1024", [1024, 768])]:
        artifacts = folder / f"commands/{command}/attempt-1/artifacts"
        observation = read_json(artifacts / "native-company-readback.json")
        held = read_json(artifacts / "native-company-held.json")
        fail(
            "AUD_NATIVE_COMPANY_READBACK_INVALID",
            held["run"] == name
            and held["status"] == 201
            and len(observation["sql_rows"]) == 1
            and observation["sql_rows"][0][0] == held["company"]["id"]
            and observation["released"] is True
            and observation["post_observations"]
            == [{"status": 201, "key_sha256": held["key_sha256"]}]
            and observation["native_http_read"]["status"] == 200,
        )
        geometries = [
            x["geometry"]
            for path in (artifacts / "native-controls").glob("*.json")
            if (x := read_json(path))["op"] == "geometry"
        ]
        fail(
            "AUD_NATIVE_GEOMETRY_INVALID",
            bool(geometries)
            and all(
                x["client_logical_pixels"] == size and x["display_scale"] > 0 for x in geometries
            ),
        )
        captures = native_captures(artifacts)
        lifetime = read_json(artifacts / "native-service-lifetime.json")["observations"]
        fail(
            "AUD_NATIVE_PROCESS_LEAK", lifetime[-1]["members"] == [] and not lifetime[-1]["active"]
        )
        native.append({"command": command, "geometry": geometries, "captures": captures})
    review = read_json(folder / "attachments/review.json")
    self_review = read_json(folder / "attachments/main-self-review.json")
    fail(
        "AUD_REVIEW_BINDING_INVALID",
        review["run"] == self_review["run"] == name
        and self_review["source_digest"] == verified["source_digest"]
        and self_review["finished_at"] <= review["started_at"]
        and self_review["mandatory_open"] == []
        and review["other_actionable_findings_open"] == [],
    )
    return {
        "verified": True,
        "run": name,
        "sealed": sealed,
        "source_digest": verified["source_digest"],
        "collections": collections,
        "native": native,
        "preservation": preserved(root),
        "audit04_delivery": "NOT_CERTIFIED_BY_ENGINEERING_SEAL; committed-tree proof required",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", required=True)
    parser.add_argument("--sealed", action="store_true")
    args = parser.parse_args()
    try:
        print(json.dumps(proof(Path.cwd(), args.run, sealed=args.sealed)))
        return 0
    except (EvidenceError, OSError, KeyError, TypeError, ValueError) as error:
        print(json.dumps({"verified": False, "code": str(error)}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
