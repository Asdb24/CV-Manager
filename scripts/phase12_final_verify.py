"""Read-only final-run verification with Phase 12 runtime-evidence reconciliation."""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

from scripts.phase12_completion_verify import reconcile
from scripts.verification.core import EvidenceError, contained, fail, project_root, sha
from scripts.verification.verify import verify


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--run")
    parser.add_argument("--settings", type=Path)
    parser.add_argument("--plan", required=True)
    parser.add_argument("--plan-sha256", required=True)
    parser.add_argument("--sealed", action="store_true")
    args = parser.parse_args()
    if bool(args.run) != bool(args.settings) or (args.sealed and not args.run):
        parser.error("Final verification requires --run and --settings together")
    try:
        root = project_root(args.root)
        plan_bytes = contained(root, args.plan).read_bytes()
        fail("P12_FINAL_PLAN_CHANGED", sha(plan_bytes) == args.plan_sha256)
        plan = json.loads(plan_bytes)
        fail("P12_FINAL_PLAN_OBJECT_REQUIRED", isinstance(plan, dict))
        observations = reconcile(root, plan)
        result = {
            **observations,
            "plan_sha256": args.plan_sha256,
        }
        if args.run and args.settings is not None:
            settings = (
                args.settings
                if args.settings.is_absolute()
                else contained(root, args.settings.as_posix())
            )
            final = verify(root, args.run, settings, sealed=args.sealed)
            fail(
                "P12_FINAL_SOURCE_MISMATCH",
                observations["verified"] is True
                and observations["current_source_digest"] == final["source_digest"],
            )
            result = {
                **final,
                "plan_sha256": args.plan_sha256,
                "phase12_runtime_proof": observations,
                "limit": (
                    "Scoped evidence and source consistency; visual behavior requires recorded "
                    "main and distinct-reviewer inspection. Private native rows stay private."
                ),
            }
    except (
        EvidenceError,
        OSError,
        KeyError,
        IndexError,
        StopIteration,
        TypeError,
        ValueError,
        subprocess.SubprocessError,
    ):
        print(json.dumps({"verified": False, "code": "P12_FINAL_VERIFICATION_REJECTED"}))
        return 1
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
