"""Progress lines of the long commands, and the points where a test stops them.

Progress is printed as JSON lines before the command's result line, as the model commands do:
{"event": "progress", "stage": ..., "done": ..., "total": ...}; `done` and `total` only where
there is something to count.
"""

from __future__ import annotations

import json
import os
import sys

# Set by the command line from --fail-at (tests only): the process ends at once, with code 9,
# when it reaches this point, as a power cut would end it.
FAIL_AT: str | None = None


def report(stage: str, done: int | None = None, total: int | None = None) -> None:
    value: dict[str, object] = {"event": "progress", "stage": stage}
    if done is not None and total is not None:
        value.update(done=done, total=total)
    sys.stdout.write(json.dumps(value) + "\n")
    sys.stdout.flush()


def checkpoint(point: str) -> None:
    if FAIL_AT == point:
        sys.stdout.flush()
        sys.stderr.flush()
        os._exit(9)
