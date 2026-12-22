"""The log of a pg_dump or pg_restore run, without the server's DETAIL and CONTEXT lines.

When loading or reading fails, these programs print the server's whole error, and its DETAIL
and CONTEXT fields hold row values ("Key (email)=(...)", "COPY candidate, line 3, column ...:
"..."); the server's own log_error_verbosity=terse does not reach what a client prints. So the
program's stderr goes to a pipe that a thread reads into memory, never to a file, and
logs/<program>.log gets only what `cv_foundation.safe_logging.postgres_tool_log` keeps. Every
caller starts the program with `tool_environment`, as that reduction reads the untranslated
text.
"""

from __future__ import annotations

import os
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from cv_foundation.safe_logging import postgres_tool_log

from cv_api.standalone import cluster
from cv_api.standalone.ansi import ansi_safe
from cv_api.standalone.errors import StandaloneError
from cv_api.standalone.layout import Layout

# The programs translate their messages by the display language (gettext, with the catalogs of
# share/locale in the payload): a German or French Windows gets values quoted with » « or « »
# and "Detail:" for "detail:", which postgres_tool_log does not read. Measured on PostgreSQL 18:
# these three set to C give the English text whatever LANG, LANGUAGE or LC_ALL said before.
# LC_ALL is left alone, as it also sets the character type.
ENGLISH = {"LANGUAGE": "C", "LC_MESSAGES": "C", "LANG": "C"}
# More than any failing run prints; past it, the rest is read and dropped.
MAX_BYTES = 1024 * 1024
# The programs start no children of their own, so the pipe closes when they exit.
DRAIN_SECONDS = 10.0


def tool_environment(password: str | None = None) -> dict[str, str]:
    """The environment every one of these programs is started with. The administrator's
    password goes here and never on the command line, where other programs of this user could
    read it; a program that only reads an archive gets none."""
    environment = {**os.environ, **ENGLISH}
    if password is not None:
        environment.update(
            PGPASSWORD=password,
            PGREQUIREAUTH="scram-sha-256",
            PGCONNECT_TIMEOUT=str(cluster.CONNECT_SECONDS),
        )
    return environment


def _aliases(layout: Layout, name: str) -> dict[str, str]:
    """The name the program prints as its own when started as `ansi_safe(layout.tool(name))`,
    as every caller starts it: under a folder whose name is not ASCII that is the 8.3 short
    name (pg_restore.exe -> PG_RES~2.EXE prints `PG_RES~2: error: ...`)."""
    try:
        return {Path(ansi_safe(layout.tool(name))).stem: name}
    except StandaloneError:
        return {}


@contextmanager
def tool_log(layout: Layout, name: str) -> Iterator[int]:
    """A pipe to give the program as its stderr; logs/<name>.log once the block ends, which
    must be after the program has exited."""
    read_end, write_end = os.pipe()
    kept = bytearray()

    def drain() -> None:
        with os.fdopen(read_end, "rb", buffering=0) as stream:
            for block in iter(lambda: stream.read(65536), b""):
                kept.extend(block[: max(0, MAX_BYTES - len(kept))])

    reader = threading.Thread(target=drain, name=f"{name}-stderr", daemon=True)
    reader.start()
    try:
        yield write_end
    finally:
        os.close(write_end)
        reader.join(DRAIN_SECONDS)
        text = bytes(kept).decode("utf-8", "replace")
        try:
            (layout.logs / f"{name}.log").write_text(
                postgres_tool_log(text, _aliases(layout, name)), encoding="utf-8"
            )
        except OSError:
            pass
