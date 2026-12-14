"""Log text that holds no data: type names, codes and code locations, never a message.

The logs of the installed application (data/logs) are files a user may be asked to send, so
they must not hold CV text, a candidate's details, a password, a token or a value of a SQL
statement. An exception's message can hold any of these: a pydantic or FastAPI validation error
quotes its input, a psycopg error its DETAIL line, an OSError its file name. So nothing here
writes `str(exception)` or its `args`. An exception is rendered as, for each link of its chain:

- its type name and the facts that are codes by construction: a project code (`code` attribute,
  or a sole argument that is an uppercase code), a SQLSTATE, an errno or Windows error number, an
  HTTP status, and for a validation error the model's name, the number of errors, their types
  and their field locations;
- its frames: file (relative to its package), line, function and the source line.

A log line keeps its message only from this project's loggers (`cv_api`, `cv_worker`,
`cv_foundation`), whose messages are codes, ids and counts by rule; an exception passed as an
argument is rendered by its code or type name. Another library's line keeps only the first line
of its message template, without arguments and with quoted text replaced.

`postgres_tool_log` reduces what pg_dump or pg_restore printed (see there).
"""

from __future__ import annotations

import logging
import re
import sys
import threading
import traceback
import warnings
from collections.abc import Iterator, Mapping
from datetime import UTC, datetime
from types import TracebackType
from typing import Any, TextIO

CODE = re.compile(r"[A-Z][A-Z0-9_]{2,63}")
SQLSTATE = re.compile(r"[0-9A-Z]{5}")
# A field name in a validation error's location; any other part is shown as "?". The contracts
# key their dicts by fixed names (criterion keys, capabilities), never by text from a CV.
FIELD = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,63}")
PROJECT_LOGGERS = ("cv_api", "cv_worker", "cv_foundation")
# An apostrophe between two letters ("can't", "the server's") is part of a word, so it neither
# opens nor closes a single-quoted span.
QUOTED = re.compile(r"\"[^\"]*\"|(?<![^\W\d_])'[^']*'(?![^\W\d_])|`[^`]*`")
# A quote mark still in the text after QUOTED: its closing mark is elsewhere, or missing.
UNCLOSED = re.compile(r"[\"`]|(?<![^\W\d_])'|'(?![^\W\d_])")
UUID_TEXT = re.compile(
    r"[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}"
)
PACKAGE_ROOTS = ("site-packages", "src", "Lib", "lib")
MAX_FRAMES, MAX_SOURCE, MAX_LINE, MAX_CHAIN = 60, 160, 300, 10
MAX_ERRORS = 10


# Exceptions.


def type_name(error: BaseException) -> str:
    kind = type(error)
    return (
        kind.__qualname__
        if kind.__module__ == "builtins"
        else f"{kind.__module__}.{kind.__qualname__}"
    )


def _location(filename: str) -> str:
    """The file below its package root: no user name or install folder in the log."""
    parts = filename.replace("\\", "/").split("/")
    for index in range(len(parts) - 1, -1, -1):
        if parts[index] in PACKAGE_ROOTS and index + 1 < len(parts):
            return "/".join(parts[index + 1 :])
    return "/".join(parts[-2:])


def _frames(tb: TracebackType | None) -> list[str]:
    summary = traceback.extract_tb(tb)
    lines: list[str] = []
    if len(summary) > MAX_FRAMES:
        lines.append(f"  ... {len(summary) - MAX_FRAMES} earlier frames left out")
        summary = traceback.StackSummary.from_list(list(summary)[-MAX_FRAMES:])
    for frame in summary:
        lines.append(f'  File "{_location(frame.filename)}", line {frame.lineno}, in {frame.name}')
        source = (frame.line or "").strip()
        if source:
            lines.append(f"    {source[:MAX_SOURCE]}")
    return lines


def _loc(parts: object) -> str:
    if not isinstance(parts, tuple | list):
        return "?"
    shown = [
        str(part)
        if isinstance(part, int) or (isinstance(part, str) and FIELD.fullmatch(part))
        else "?"
        for part in parts
    ]
    return ".".join(shown) or "-"


def _validation_facts(errors: object) -> list[str]:
    if not isinstance(errors, list | tuple):
        return []
    items = [item for item in errors if isinstance(item, dict)]
    kinds = sorted(
        {str(item.get("type")) for item in items if FIELD.fullmatch(str(item.get("type")))}
    )
    facts = [f"errors={len(items)}"]
    if kinds:
        facts.append("types=" + ",".join(kinds))
    if items:
        facts.append("at=" + ",".join(_loc(item.get("loc")) for item in items[:MAX_ERRORS]))
    return facts


def _facts(error: BaseException) -> list[str]:
    facts: list[str] = []
    code = getattr(error, "code", None)
    if not (isinstance(code, str) and CODE.fullmatch(code)):
        sole = error.args[0] if len(error.args) == 1 else None
        code = sole if isinstance(sole, str) and CODE.fullmatch(sole) else None
    if code is not None:
        facts.append(f"code={code}")
    sqlstate = getattr(error, "sqlstate", None)
    if isinstance(sqlstate, str) and SQLSTATE.fullmatch(sqlstate):
        facts.append(f"sqlstate={sqlstate}")
    if isinstance(error, OSError):
        for name in ("errno", "winerror"):
            number = getattr(error, name, None)
            if isinstance(number, int):
                facts.append(f"{name}={number}")
    status = getattr(error, "status_code", None)
    if isinstance(status, int):
        facts.append(f"status={status}")
    try:
        from pydantic_core import ValidationError

        if isinstance(error, ValidationError):
            if FIELD.fullmatch(error.title):
                facts.append(f"model={error.title}")
            facts += _validation_facts(
                error.errors(include_url=False, include_context=False, include_input=False)
            )
        from fastapi.exceptions import ValidationException

        if isinstance(error, ValidationException):
            facts += _validation_facts(
                [{"type": e.get("type"), "loc": e.get("loc")} for e in error.errors()]
            )
    except Exception:  # noqa: S110 - a fact less, never the message
        pass
    return facts


def _chain(error: BaseException) -> Iterator[tuple[BaseException, str | None]]:
    """The chain from the oldest link to `error`, each with how it led to the next one."""
    links: list[tuple[BaseException, str | None]] = []
    seen: set[int] = set()
    current: BaseException | None = error
    how: str | None = None
    while current is not None and id(current) not in seen and len(links) < MAX_CHAIN:
        seen.add(id(current))
        links.append((current, how))
        if current.__cause__ is not None:
            current, how = current.__cause__, "cause"
        elif current.__context__ is not None and not current.__suppress_context__:
            current, how = current.__context__, "context"
        else:
            current = None
    yield from reversed(links)


def describe(error: BaseException, depth: int = 0) -> str:
    """The exception chain as type names, safe facts and frames; never a message."""
    lines: list[str] = []
    for link, leads in _chain(error):
        facts = _facts(link)
        lines.append(type_name(link) + (" (" + " ".join(facts) + ")" if facts else ""))
        if link.__traceback__ is not None:
            lines.append("Traceback (most recent call last):")
            lines += _frames(link.__traceback__)
        if isinstance(link, BaseExceptionGroup) and depth < 2:
            for index, member in enumerate(link.exceptions[:MAX_ERRORS], start=1):
                lines.append(f"  sub-exception {index} of {len(link.exceptions)}:")
                lines += ["    " + line for line in describe(member, depth + 1).splitlines()]
        if leads == "cause":
            lines.append("The above exception was the direct cause of the following exception:")
        elif leads == "context":
            lines.append("During handling of the above exception, another exception occurred:")
    return "\n".join(lines)


# Log records.


def _unclosed(text: str) -> str:
    """Cut a line at a quote mark left open once complete quotes are masked: what follows it
    may be the start of a value whose closing quote is on a later line, or was never written."""
    start = 0
    for pair in [*QUOTED.finditer(text), None]:
        # Complete pairs ("?" and a kept SQL name) are fine; a mark between them is not.
        stray = UNCLOSED.search(text, start, len(text) if pair is None else pair.start())
        if stray is not None:
            return text[: stray.start()] + '"?'
        if pair is not None:
            start = pair.end()
    return text


def _redact(text: str) -> str:
    return UUID_TEXT.sub("<uuid>", _unclosed(QUOTED.sub('"?"', text)))


def _argument(value: object) -> object:
    if isinstance(value, BaseException):
        facts = [fact for fact in _facts(value) if fact.startswith("code=")]
        return facts[0].removeprefix("code=") if facts else type_name(value)
    return value


def safe_message(record: logging.LogRecord) -> str:
    """The record's message as this module allows it (see the module's docstring)."""
    template = record.msg
    if not isinstance(template, str):
        # logger.error(exception) and the like: the type, never the text.
        return f"<{type_name(template)}>" if isinstance(template, BaseException) else "<message>"
    if record.name.split(".")[0] not in PROJECT_LOGGERS:
        first = template.strip().splitlines()
        return _redact(first[0])[:MAX_LINE] if first else ""
    args: Any = record.args
    if isinstance(args, tuple):
        args = tuple(_argument(value) for value in args)
    elif isinstance(args, dict):
        args = {key: _argument(value) for key, value in args.items()}
    try:
        return template % args if args else template
    except (TypeError, ValueError, KeyError):
        return template


class SafeFormatter(logging.Formatter):
    """`time level logger: message`, then the exception as `describe` renders it."""

    def format(self, record: logging.LogRecord) -> str:
        # Never record.exc_text: another formatter may have cached the full traceback there.
        at = datetime.fromtimestamp(record.created, UTC).isoformat(timespec="seconds")
        text = f"{at} {record.levelname} {record.name}: {safe_message(record)}"
        exc_info = record.exc_info
        if exc_info and exc_info[1] is not None:
            text += "\n" + describe(exc_info[1])
        if record.stack_info:
            # Frames only, as traceback.print_stack writes them.
            text += "\n" + record.stack_info
        return text


class SafeHandler(logging.StreamHandler[TextIO]):
    def __init__(self, stream: TextIO | None = None) -> None:
        super().__init__(stream if stream is not None else sys.stderr)
        self.setFormatter(SafeFormatter())
        self.setLevel(logging.WARNING)


_hooks = logging.getLogger("cv_foundation.safe_logging")


def _thread_crashed(args: threading.ExceptHookArgs) -> None:
    if args.exc_type is SystemExit:
        return
    name = args.thread.name if args.thread is not None else None
    exc = (args.exc_type, args.exc_value, args.exc_traceback)
    _hooks.error("THREAD_CRASHED thread=%s", name, exc_info=exc)  # type: ignore[arg-type]


def _uncaught(kind: type[BaseException], value: BaseException, tb: TracebackType | None) -> None:
    _hooks.error("UNCAUGHT_EXCEPTION", exc_info=(kind, value, tb))


def _unraisable(args: Any) -> None:
    # Never args.object or args.err_msg: either may describe the value it was about.
    value = args.exc_value
    if value is None:
        _hooks.error("UNRAISABLE_EXCEPTION type=%s", getattr(args.exc_type, "__qualname__", "?"))
    else:
        _hooks.error("UNRAISABLE_EXCEPTION", exc_info=(args.exc_type, value, args.exc_traceback))


def _warning(
    message: Warning | str,
    category: type[Warning],
    filename: str,
    lineno: int,
    file: TextIO | None = None,
    line: str | None = None,
) -> None:
    # A pydantic serializer warning quotes the value it could not serialize: never its text.
    _hooks.warning(
        "PYTHON_WARNING category=%s at=%s:%s", category.__qualname__, _location(filename), lineno
    )


def install(stream: TextIO | None = None) -> SafeHandler:
    """Route every log line, uncaught exception and warning of this process through
    `SafeFormatter`, to `stream` (stderr by default). Idempotent."""
    root = logging.getLogger()
    handler = next((h for h in root.handlers if isinstance(h, SafeHandler)), None)
    if handler is None:
        handler = SafeHandler(stream)
        root.addHandler(handler)
    elif stream is not None:
        handler.setStream(stream)
    if root.level == logging.NOTSET or root.level > logging.WARNING:
        root.setLevel(logging.WARNING)
    logging.lastResort = handler
    threading.excepthook = _thread_crashed
    sys.excepthook = _uncaught
    sys.unraisablehook = _unraisable
    warnings.showwarning = _warning
    return handler


# PostgreSQL programs.

_TOOL_LINE = re.compile(r"(pg_dump|pg_restore|pg_dumpall): (?:(\w+): )?")
# A quoted SQL name is kept where PostgreSQL names an object: right after one of these words.
# A value is quoted after a colon ('invalid input syntax for type uuid: "..."'), never there.
_OBJECT_WORD = re.compile(
    r"\b(?:table|constraint|relation|column|index|schema|function|type|role|database|sequence"
    r"|view|extension|trigger|policy) $"
)
_SQL_NAME = re.compile(r"[a-z_][a-z0-9_$]{0,62}(?:\.[a-z_][a-z0-9_$]{0,62})?")
MAX_TOOL_LINES = 40


def _masked(output: str) -> str:
    """Every quoted span of the whole output becomes "?", before it is split into lines: a
    value may hold a newline (a multiline CV passage in a damaged archive), so its quotes can
    sit on different lines. A lowercase SQL name right after an object word is kept."""

    def quoted(match: re.Match[str]) -> str:
        text = match.group(0)
        name = text[0] == '"' and _SQL_NAME.fullmatch(text[1:-1]) is not None
        if name and _OBJECT_WORD.search(output, 0, match.start()) is not None:
            return text
        return '"?"'

    return QUOTED.sub(quoted, output)


def _tool_line(line: str) -> str:
    return UUID_TEXT.sub("<uuid>", _unclosed(line))[:MAX_LINE]


def postgres_tool_log(output: str, aliases: Mapping[str, str] | None = None) -> str:
    """What may be kept of pg_dump's or pg_restore's stderr.

    A program names itself by the file it was started as. Started through a folder's 8.3 short
    path (see cv_api.standalone.ansi), pg_restore.exe is PG_RES~2.EXE and prints
    `PG_RES~2: error: ...`. `aliases` maps such a name to the program's own; a line that starts
    with it gets the program's name back and is then kept or left out as below.

    Kept: the program's own lines (`pg_restore: error: ...`, `pg_restore: from TOC entry ...;
    ... TABLE DATA candidate ...`, `pg_restore: warning: ...`), which name the step that failed
    and the class of the error. Quoted text becomes "?" (a value in 'invalid input syntax for
    type uuid: "..."', a file path), except a lowercase SQL name right after table, constraint,
    relation, column and the like; this runs on the whole output before it is split, so a
    value that spans lines goes as one. A line is cut at a quote mark still open after that,
    a UUID becomes <uuid>, a line is cut at 300 characters and at most 40 lines are kept.
    Left out: the program's `detail:` and `hint:` lines, and every line without the program's
    prefix: the server's DETAIL (`Key (email)=(...)`), CONTEXT (`COPY candidate, line 3, column
    ...: "..."`), HINT, LINE and caret lines, and `Command was: ...`. The last line says how
    many lines were left out."""
    kept: list[str] = []
    dropped = 0
    for raw in _masked(output).splitlines():
        line = raw.rstrip()
        if not line:
            continue
        for alias, program in (aliases or {}).items():
            if alias != program and line.startswith(alias + ": "):
                line = program + line[len(alias) :]
                break
        match = _TOOL_LINE.match(line)
        if match is None or match.group(2) in {"detail", "hint"} or len(kept) >= MAX_TOOL_LINES:
            dropped += 1
            continue
        kept.append(_tool_line(line))
    if dropped:
        kept.append(f"({dropped} line(s) of detail, context or statement text left out)")
    return "\n".join(kept) + ("\n" if kept else "")
