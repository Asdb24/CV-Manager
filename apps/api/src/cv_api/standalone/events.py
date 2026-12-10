"""Progress lines of the long commands, and the points where a test stops them.

Progress is printed as JSON lines before the command's result line, as the model commands do:
{"event": "progress", "stage": ..., "done": ..., "total": ...}; `done` and `total` only where
there is something to count.
"""

from __future__ import annotations

import json
import os
import sys

# Set by the command line from --fail-at (tests only), a comma-separated list of points. At a
# point named as it is, the process ends at once with code 9, as a power cut would end it; at
# one named "raise:<point>", the step fails there with an unexpected error.
FAIL_AT: str | None = None


class InjectedFailure(RuntimeError):
    """The failure --fail-at raise:<point> asks for (tests only)."""


def report(stage: str, done: int | None = None, total: int | None = None) -> None:
    value: dict[str, object] = {"event": "progress", "stage": stage}
    if done is not None and total is not None:
        value.update(done=done, total=total)
    sys.stdout.write(json.dumps(value) + "\n")
    sys.stdout.flush()


def checkpoint(point: str) -> None:
    points = (FAIL_AT or "").split(",")
    if point in points:
        sys.stdout.flush()
        sys.stderr.flush()
        os._exit(9)
    if "raise:" + point in points:
        raise InjectedFailure(point)
