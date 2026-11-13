"""Trusted command host: stdin release happens only after OS ownership is established."""

from __future__ import annotations

import json
import subprocess
import sys


def main() -> int:
    argv = json.load(sys.stdin)
    # The coordinator supplies argv over a private pipe, never a persisted payload.
    return subprocess.call(argv)  # noqa: S603 - coordinator-validated argv, no shell


if __name__ == "__main__":
    raise SystemExit(main())
