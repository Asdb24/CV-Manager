"""Explicit-context entry points. Historical directories are never output targets."""

from __future__ import annotations

import argparse
import json
import queue
import sys
import threading
from pathlib import Path

from .baselines import create
from .core import EvidenceError, baseline, contained, fail, private_path, project_root
from .runner import close, execute, main_checkpoint
from .storage import Child, Coordinator, new_run_id


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    for action in ["baseline-create", "baseline-check", "checkpoint"]:
        command = sub.add_parser(action)
        command.add_argument("--root", type=Path, required=True)
        command.add_argument("--settings", type=Path, required=True)
        if action == "baseline-create":
            command.add_argument("--external-root", type=Path, required=True)
            command.add_argument("--snapshot-id")
        if action == "checkpoint":
            command.add_argument("--owner", required=True)
            command.add_argument("--evidence-root", required=True)
            command.add_argument("--run-id")
            command.add_argument("--profile", required=True)
            command.add_argument("--requirements", required=True)
            command.add_argument("--report", required=True)
            command.add_argument("--await-review", action="store_true")
    for action in ["publish", "scratch-path", "private-path", "child-context"]:
        command = sub.add_parser(action)
        if action != "child-context":
            command.add_argument("--name", required=True)
        if action == "publish":
            command.add_argument("--identical", action="store_true")
    args = parser.parse_args()
    run: Coordinator | None = None
    try:
        if args.action in {"publish", "scratch-path", "private-path", "child-context"}:
            child = Child.from_environment()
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
        else:
            root = project_root(args.root)
            settings = (
                args.settings
                if args.settings.is_absolute()
                else contained(root, args.settings.as_posix())
            )
            if args.action == "baseline-create":
                result = create(root, args.external_root, settings, args.snapshot_id)
            elif args.action == "baseline-check":
                result = baseline(root, settings)
            else:
                fail(
                    "EVIDENCE_CONTEXT_MISSING",
                    bool(args.owner and args.evidence_root and args.profile),
                )
                run = Coordinator(
                    root,
                    args.owner,
                    args.run_id or new_run_id(),
                    args.evidence_root,
                    settings,
                    args.profile,
                    args.requirements,
                )
                print(
                    json.dumps({"started_run": run.folder.relative_to(root).as_posix()}), flush=True
                )
                try:
                    for spec in run.spec["commands"]:
                        end = execute(run, spec)
                        print(
                            json.dumps(
                                {
                                    "command": spec["id"],
                                    "exit_code": end["exit_code"],
                                    "status": end["status"],
                                }
                            ),
                            flush=True,
                        )
                    report = contained(root, args.report).read_bytes()
                    attachments = {}
                    if args.await_review:
                        fail("REVIEW_DECLARATION_REQUIRED", run.spec.get("review_required") is True)
                        checked = main_checkpoint(run)
                        print(
                            json.dumps({"ready_for_main_self_review_then_one_reviewer": checked}),
                            flush=True,
                        )
                        incoming: queue.Queue[str] = queue.Queue()

                        def read_control() -> None:
                            incoming.put(sys.stdin.readline())

                        threading.Thread(target=read_control, daemon=True).start()
                        try:
                            control = json.loads(
                                incoming.get(timeout=run.policy["review_timeout_seconds"])
                            )
                        except (queue.Empty, ValueError) as error:
                            raise EvidenceError("REVIEW_COORDINATOR_INCOMPLETE") from error
                        fail("REVIEW_COORDINATOR_ABANDONED", control.get("action") == "finalize")
                        review_file = private_path(root, Path(control["review_file"]))
                        report_file = private_path(root, Path(control["report_file"]))
                        attachments["review.json"] = review_file.read_bytes()
                        report = report_file.read_bytes()
                        for name, path in control.get("attachments", {}).items():
                            attachments[name] = private_path(root, Path(path)).read_bytes()
                    result = close(run, report, attachments=attachments)
                finally:
                    baseline(root, settings)
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except (EvidenceError, OSError, KeyError, TypeError, ValueError) as error:
        code = str(error) if isinstance(error, EvidenceError) else "EVIDENCE_INPUT_INVALID"
        if run is not None and not (run.folder / "seal.json").exists():
            run.write(
                "failure.json",
                {
                    "schema": "cv-run-failure/v1",
                    "code": code,
                    "outcome": "INCOMPLETE_OR_FAILED",
                    "successful_seal": False,
                },
            )
        print(json.dumps({"verified": False, "code": code}), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
