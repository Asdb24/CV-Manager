"""One live repair coordinator; review/package and Git delivery remain separate steps."""

from __future__ import annotations

import argparse
import json
import os
import time
from pathlib import Path

from scripts.rubric_sql_acceptance import proof
from scripts.rubric_sql_tooling import preserved
from scripts.verification.completion import atomic_new
from scripts.verification.core import (
    EvidenceError,
    encoded,
    fail,
    private_path,
    read_json,
    sha,
    source,
)
from scripts.verification.runner import close, execute, main_checkpoint
from scripts.verification.storage import Coordinator, new_run_id


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--control-file", type=Path, required=True)
    args = parser.parse_args()
    root = Path.cwd()
    control = private_path(root, args.control_file)
    fail("RSQL_CONTROL_ALREADY_EXISTS", not control.exists())
    inputs = read_json(root / "infra/verification/rubric-sql-repair-inputs.json")
    preserved(root)
    run = Coordinator(
        root,
        "rubric-sql-repair",
        new_run_id(),
        "docs/verification-runs",
        root / inputs["baseline_settings"],
        "test",
        "infra/verification/rubric-sql-repair.json",
    )
    name = run.folder.relative_to(root).as_posix()
    print(
        json.dumps(
            {"allocated_run": name, "source_digest": run.source["digest"], "control": str(control)}
        ),
        flush=True,
    )
    # Conventional exclusive Git advisory lock prevents unrelated automatic
    # stat-cache refresh during this bounded preservation checkpoint. It is never
    # installed as an index, stolen or used to stage files. Reads keep working.
    lock = root / ".git/index.lock"
    lease = encoded({"owner": "rubric-sql-repair", "pid": os.getpid(), "run": name})
    with lock.open("xb") as stream:
        stream.write(lease)
        stream.flush()
        os.fsync(stream.fileno())
    try:
        run.write(
            "index-lease.json",
            {
                "purpose": "prevent stat-cache refresh; no staged/index mutation",
                "pid": os.getpid(),
                "sha256": sha(lease),
            },
        )
        preserved(root)
        for command in run.spec["commands"]:
            end = execute(run, command)
            print(
                json.dumps(
                    {"command": command["id"], "exit": end["exit_code"], "status": end["status"]}
                ),
                flush=True,
            )
            fail(
                "RSQL_CHECK_FAILED:" + command["id"],
                end["status"] == "completed" and end["exit_code"] == 0 and not end["source_drift"],
            )
        checked = main_checkpoint(run)
        observed = proof(root, name)
        print(
            json.dumps(
                {
                    "main_checks": checked,
                    "collections": observed["collections"],
                    "awaiting": "main self-review then exactly one read-only reviewer",
                }
            ),
            flush=True,
        )
        deadline = time.monotonic() + run.policy["review_timeout_seconds"]
        while not control.exists():
            fail("RSQL_REVIEW_TIMEOUT", time.monotonic() < deadline)
            time.sleep(run.policy["poll_seconds"])
        selected = read_json(control)
        path = private_path(root, Path(selected["path"]))
        fail("RSQL_REVIEW_PACKAGE_CHANGED", sha(path.read_bytes()) == selected["sha256"])
        package = read_json(path)
        fail(
            "RSQL_REVIEW_SOURCE_CHANGED",
            package["source_digest"] == run.source["digest"] == source(root)["digest"]
            and package["run"] == name,
        )
        attachments = {
            "review.json": encoded(package["review"]),
            "main-self-review.json": encoded(package["main_self_review"]),
        }
        for leaf, response in package["responses"].items():
            fail(
                "RSQL_REVIEW_RESPONSE_PATH_INVALID",
                leaf.startswith("review-response-") and "/" not in leaf and "\\" not in leaf,
            )
            attachments[leaf] = response.encode()
        result = close(run, package["report"].encode(), attachments=attachments)
        preserved(root)
        atomic_new(
            root
            / ".local/verification/completions"
            / run.folder.name
            / "engineering-complete.json",
            encoded(
                {
                    **result,
                    "engineering": "PASS",
                    "git_delivery": "NOT_YET_VERIFIED",
                    "fix_decision": "STOP",
                }
            ),
        )
        print(
            json.dumps(
                {
                    **result,
                    "engineering": "PASS",
                    "git_delivery": "NOT_YET_VERIFIED",
                    "fix_decision": "STOP",
                }
            ),
            flush=True,
        )
        return 0
    except (EvidenceError, OSError, KeyError, TypeError, ValueError) as error:
        if not (run.folder / "seal.json").exists():
            run.write(
                "failure.json",
                {
                    "code": str(error)
                    if isinstance(error, EvidenceError)
                    else "RSQL_INPUT_INVALID",
                    "fix_decision": "STOP",
                },
            )
        raise
    finally:
        fail("RSQL_GIT_LEASE_CHANGED", lock.read_bytes() == lease)
        lock.unlink()  # Only this creator's exact exclusive advisory lock.


if __name__ == "__main__":
    raise SystemExit(main())
