"""Keep the owned PostgreSQL lifecycle and all test children in one bounded command tree."""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

from scripts.verification.storage import Child


def main() -> int:
    child = Child.from_environment()
    parser = argparse.ArgumentParser()
    parser.add_argument("--database-config", type=Path, required=True)
    parser.add_argument("--database-regression", action="store_true")
    parser.add_argument("--migration-lifecycle", action="store_true")
    parser.add_argument("pytest_args", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    config = args.database_config.as_posix()
    receipts = []

    def run(arguments: list[str]) -> int:
        result = subprocess.run(  # noqa: S603 - locked interpreter, explicit argument vectors
            [sys.executable, "-X", "utf8", "-B", *arguments], check=False, shell=False
        )
        receipts.append({"argv": ["<locked-python>", *arguments], "exit_code": result.returncode})
        return result.returncode

    try:
        start = run(["-m", "scripts.database_cluster", "start", "--config", config])
        if start:
            return start
        if args.migration_lifecycle:
            for module in [
                "scripts.database_migration_check",
                "scripts.database_legacy_precision_check",
            ]:
                result = run(["-m", module, "--config", config])
                if result:
                    return result
            return 0
        if args.database_regression:
            from scripts.position_database_acceptance import database_tests

            return database_tests(child, args.database_config, run)
        selected = args.pytest_args
        if selected[:1] == ["--"]:
            selected = selected[1:]
        return run(
            [
                "-m",
                "pytest",
                *selected,
                "--database-config",
                config,
                "--evidence-export",
                "-p",
                "scripts.evidence_pytest",
                "-q",
                "--tb=short",
            ]
        )
    finally:
        # This config points exclusively to the separate Phase09-owned test cluster.
        stop = run(["-m", "scripts.database_cluster", "stop", "--config", config])
        child.json("position-processes.json", {"commands": receipts, "cleanup_exit_code": stop})
        if stop:
            raise RuntimeError("OWNED_POSTGRES_CLEANUP_FAILED")


if __name__ == "__main__":
    raise SystemExit(main())
