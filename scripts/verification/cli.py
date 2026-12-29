"""Explicit-context child entry points for evidence helpers."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from .core import EvidenceError, private_path
from .storage import Child


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    for action in ["publish", "scratch-path", "private-path", "child-context"]:
        command = sub.add_parser(action)
        if action != "child-context":
            command.add_argument("--name", required=True)
        if action == "publish":
            command.add_argument("--identical", action="store_true")
    args = parser.parse_args()
    try:
        child = Child.from_environment()
        result: dict[str, Any]
        if args.action == "publish":
            content = sys.stdin.buffer.read(child.policy["max_artifact_bytes"] + 1)
            result = child.publish(args.name, content, identical=args.identical)
        elif args.action == "scratch-path":
            result = {"path": str(child.scratch(args.name))}
        elif args.action == "private-path":
            result = {"path": str(private_path(child.root, Path(args.name)))}
        else:
            result = {
                "valid": True,
                "run": child.context["run_relative"],
                "namespace": child.context["namespace"],
            }
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except (EvidenceError, OSError, KeyError, TypeError, ValueError) as error:
        code = str(error) if isinstance(error, EvidenceError) else "EVIDENCE_INPUT_INVALID"
        print(json.dumps({"verified": False, "code": code}), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
