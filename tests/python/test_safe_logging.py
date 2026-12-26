"""Logs hold no data: an exception's message (a validation error quotes its input, a psycopg
error its DETAIL, an OSError its file name) never reaches the log text, while its type name, its
codes and its frames do. Covers the API's stderr (api.log) through a real uvicorn, the AI
runner's crash lines, standalone-error.log, and what is kept of pg_dump's and pg_restore's
stderr."""

from __future__ import annotations

import io
import logging
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import warnings
from collections.abc import Callable, Iterator, Sequence
from pathlib import Path
from typing import Any
from uuid import uuid4

import psycopg
import pytest
import uvicorn
from cv_api.ai_assessments import RUNNER_FAILED, AiJobRunner, ModelTask
from cv_api.standalone import cli
from cv_api.standalone import tool_log as tool_log_module
from cv_api.standalone.errors import StandaloneError
from cv_api.standalone.layout import Layout
from cv_api.standalone.tool_log import tool_log
from cv_foundation import safe_logging
from cv_foundation.server import uvicorn_config
from cv_foundation.settings import ClosedModel, Component, Profile, load_settings
from cv_worker.local_ai.pipeline import Done, Lease, Outcome
from cv_worker.local_ai.supervisor import ModelClient, ModelRole
from fastapi import FastAPI
from pydantic import BaseModel, ValidationError

ROOT = Path(__file__).resolve().parents[2]
# Built at run time, so no source line shown in a frame holds it.
MARKER = "".join(["cv-marker-", "5e1f", " Nguyễn Thị Mẫu"])
# A value a SQL name could look like.
NAME_LIKE = "".join(["nguyen_", "marker"])
WAIT_S = 30.0


class Open(BaseModel):
    """A model without hide_input_in_errors: the formatter alone keeps its input out."""

    phone: int


class Closed(ClosedModel):
    phone: int


class Out(BaseModel):
    phone: int


def invalid_contract() -> None:
    Open.model_validate({"phone": MARKER})


def chained() -> None:
    try:
        invalid_contract()
    except ValidationError as error:
        raise RuntimeError(f"while reading {MARKER}") from error


def database_failure() -> None:
    try:
        raise OSError(2, f"missing {MARKER}", f"C:/documents/{MARKER}.pdf")
    except OSError as error:
        raise psycopg.errors.UniqueViolation(f"Key (email)=({MARKER}) already exists") from error


def caught(action: Callable[[], object]) -> BaseException:
    try:
        action()
    except BaseException as error:  # noqa: BLE001 - the test inspects whatever was raised
        return error
    raise AssertionError("nothing raised")


@pytest.fixture
def restored() -> Iterator[None]:
    """`install` changes process-wide hooks; each test gets them back as they were."""
    root = logging.getLogger()
    saved = (
        list(root.handlers),
        root.level,
        logging.lastResort,
        threading.excepthook,
        sys.excepthook,
        sys.unraisablehook,
        warnings.showwarning,
    )
    try:
        yield
    finally:
        root.handlers[:] = saved[0]
        root.setLevel(saved[1])
        logging.lastResort = saved[2]
        threading.excepthook = saved[3]
        sys.excepthook = saved[4]
        sys.unraisablehook = saved[5]
        warnings.showwarning = saved[6]


def formatted(
    logger: str, error: BaseException, message: str = "Exception in ASGI application\n"
) -> str:
    record = logging.getLogger(logger).makeRecord(
        logger, logging.ERROR, __file__, 1, message, (), (type(error), error, error.__traceback__)
    )
    return safe_logging.SafeFormatter().format(record)


@pytest.mark.parametrize(
    ("action", "names"),
    [
        (invalid_contract, ["pydantic_core._pydantic_core.ValidationError", "types=int_parsing"]),
        (chained, ["ValidationError", "direct cause", "RuntimeError", "in chained"]),
        (database_failure, ["FileNotFoundError", "errno=2", "UniqueViolation", "sqlstate=23505"]),
    ],
)
def test_an_exception_is_logged_by_type_and_frames_never_by_message(
    action: Callable[[], None], names: list[str]
) -> None:
    error = caught(action)
    assert MARKER in "".join(str(link) for link in [error, error.__cause__, error.__context__])
    text = formatted("uvicorn.error", error)
    assert MARKER not in text
    assert "Exception in ASGI application" in text and "Traceback (most recent call last):" in text
    assert 'File "python/test_safe_logging.py", line ' in text and f"in {action.__name__}" in text
    for name in names:
        assert name in text, name


def test_a_validation_error_shows_where_and_what_kind_not_the_value() -> None:
    error = caught(lambda: Closed.model_validate({"phone": MARKER, MARKER: 1, "x" * 80: 2}))
    text = safe_logging.describe(error)
    assert "model=Closed errors=3" in text and "types=extra_forbidden,int_parsing" in text
    # A key that is data could look like a field name; one that cannot be one is not shown.
    assert "at=phone,?,?" in text and MARKER not in text and "x" * 80 not in text


def test_closed_models_hide_their_input_even_in_their_own_text() -> None:
    error = caught(lambda: Closed.model_validate({"phone": MARKER}))
    assert MARKER not in str(error) and MARKER not in repr(error)
    # Handlers still read it: hiding it changes the message only.
    assert isinstance(error, ValidationError) and error.errors()[0]["input"] == MARKER


def test_messages_of_other_libraries_keep_their_template_line_only() -> None:
    logger = logging.getLogger("asyncio")
    record = logger.makeRecord(
        "asyncio",
        logging.ERROR,
        __file__,
        1,
        f"Task failed: {MARKER!r}\nfuture: %r",
        (MARKER,),
        None,
    )
    text = safe_logging.SafeFormatter().format(record)
    assert MARKER not in text and "Task failed:" in text and "future" not in text
    # logger.error(exception): the type, never the text.
    record = logger.makeRecord(
        "uvicorn.error", logging.ERROR, __file__, 1, ValueError(MARKER), (), None
    )
    assert safe_logging.SafeFormatter().format(record).endswith("uvicorn.error: <ValueError>")


def test_project_messages_render_an_exception_argument_by_its_code_or_type() -> None:
    logger = logging.getLogger("cv_api.test")

    def line(*args: object) -> str:
        record = logger.makeRecord(
            "cv_api.test", logging.WARNING, __file__, 1, "AI_CHECK job=%s code=%s", args, None
        )
        return safe_logging.SafeFormatter().format(record)

    job = uuid4()
    assert line(job, RuntimeError("AI_QUEUE_FAILED")).endswith(
        f"AI_CHECK job={job} code=AI_QUEUE_FAILED"
    )
    assert line(job, KeyError(MARKER)).endswith(f"AI_CHECK job={job} code=KeyError")


def test_install_covers_crashed_threads_warnings_and_last_resort(restored: None) -> None:
    stream = io.StringIO()
    safe_logging.install(stream)
    assert logging.lastResort is not None
    assert isinstance(logging.lastResort.formatter, safe_logging.SafeFormatter)

    def crash() -> None:
        raise ValueError(MARKER)

    thread = threading.Thread(target=crash, name="crashing")
    thread.start()
    thread.join(WAIT_S)
    with warnings.catch_warnings():
        warnings.simplefilter("always")
        safe_logging.install(stream)
        warnings.warn(f"serializer saw {MARKER}", UserWarning, stacklevel=1)
    logging.getLogger("cv_worker.test").info("NOT_SHOWN")
    text = stream.getvalue()
    assert MARKER not in text and "NOT_SHOWN" not in text
    assert "THREAD_CRASHED thread=crashing" in text and "ValueError" in text and "in crash" in text
    assert "PYTHON_WARNING category=UserWarning at=python/test_safe_logging.py:" in text


def test_uvicorn_as_the_api_runs_it_logs_a_crashed_request_without_its_data(
    restored: None,
) -> None:
    """The configuration `serve` gives uvicorn, a real socket and a real request: a handler
    whose contract does not match, and a response that does not fit its model."""
    stream = io.StringIO()
    safe_logging.install(stream)
    app = FastAPI()

    @app.get("/contract")
    def contract() -> None:
        invalid_contract()

    @app.get("/response", response_model=Out)
    def response() -> dict[str, str]:
        return {"phone": MARKER}

    settings = load_settings(ROOT / "infra/config/test.json", Profile.TEST, Component.API)
    server = uvicorn.Server(uvicorn_config(app, settings, settings.network.api_binding))
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
    thread.start()
    try:
        deadline = time.monotonic() + WAIT_S
        while not server.started:
            assert time.monotonic() < deadline and thread.is_alive()
            time.sleep(0.02)
        for path in ("/contract", "/response"):
            with pytest.raises(urllib.error.HTTPError) as failed:
                urllib.request.urlopen(f"http://127.0.0.1:{port}{path}", timeout=WAIT_S)  # noqa: S310
            assert failed.value.code == 500
            assert MARKER not in failed.value.read().decode("utf-8", "replace")
    finally:
        server.should_exit = True
        thread.join(WAIT_S)
        sock.close()
    text = stream.getvalue()
    assert MARKER not in text
    assert text.count("ERROR uvicorn.error: Exception in ASGI application") == 2
    assert "ValidationError (model=Open" in text and "in contract" in text
    assert "fastapi.exceptions.ResponseValidationError (errors=1 types=int_parsing" in text


class Crashing:
    """An evaluator whose batch and model task raise an error that quotes the CV text they
    were given."""

    def __call__(
        self, leases: Sequence[Lease], on_done: Done, *, whole: bool = False
    ) -> list[Outcome]:
        chained()
        return []

    def run(self, role: ModelRole, work: Callable[[ModelClient], object], budget_ms: int) -> object:
        chained()
        return None

    def stop(self) -> None:
        pass


def runner() -> AiJobRunner:
    made = AiJobRunner(
        object(),  # type: ignore[arg-type]  # never used: the database answer is stubbed
        Crashing(),
        runtime_tag="synthetic",
        manifest_digest="d" * 64,
        batch_max_jobs=1,
        idle_poll_s=0.05,
        task_ttl_s=60.0,
    )
    made._value = lambda *_: 0  # type: ignore[method-assign]
    return made


def test_the_ai_runner_logs_a_crash_without_the_cv_text(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.WARNING, logger="cv_api")
    owner, made = uuid4(), runner()
    task = made.submit_task(ModelTask(owner, ModelRole.AI1, 1000, lambda _: None))
    made.start()
    try:
        deadline = time.monotonic() + WAIT_S
        while (state := made.task_state(task, owner)) is None or state.state != "failed":
            assert time.monotonic() < deadline, state
            time.sleep(0.01)
        assert state.code == RUNNER_FAILED
    finally:
        made.stop()
    # caplog formats with logging's default formatter: the line itself holds no message.
    assert MARKER not in caplog.text
    crashed = [r for r in caplog.records if r.getMessage().startswith("AI_TASK_CRASHED")]
    assert len(crashed) == 1 and crashed[0].exc_info is None
    assert "RuntimeError" in crashed[0].getMessage() and "in chained" in crashed[0].getMessage()


def test_a_crashed_ai_batch_logs_types_only(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.WARNING, logger="cv_api")
    made = runner()
    # As _run hands over a claimed job: the evaluator raises, the job fails RUNNER_FAILED.
    made._evaluate([(uuid4(), b"s" * 32)])
    assert MARKER not in caplog.text
    crashed = [r for r in caplog.records if r.getMessage().startswith("AI_BATCH_CRASHED jobs=1\n")]
    assert len(crashed) == 1 and crashed[0].exc_info is None
    assert "RuntimeError" in crashed[0].getMessage() and "in chained" in crashed[0].getMessage()
    assert [outcome.code for outcome in made._pending] == [RUNNER_FAILED]


def test_a_crashed_ai_runner_thread_logs_types_only(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.WARNING, logger="cv_api")
    made = runner()

    def settle() -> bool:
        chained()
        return True

    made._settle = settle  # type: ignore[method-assign]
    made.start()
    made._thread.join(WAIT_S)  # type: ignore[union-attr]
    assert not made._thread.is_alive()  # type: ignore[union-attr]
    assert MARKER not in caplog.text
    assert any(r.getMessage().startswith("AI_RUNNER_CRASHED\n") for r in caplog.records)


def test_a_keyword_queue_seal_logs_counts_only(caplog: pytest.LogCaptureFixture) -> None:
    """Ordering a cohort (screening.ai_queue_order = "keyword") logs counts and a duration;
    never a CV text, a keyword, a group key or a score."""
    from test_ai_queue_order import MARKER, MIDDLE, STRONG, WEAK, runner, submit

    caplog.set_level(logging.DEBUG)
    made, run = runner(batch=2), uuid4()
    submit(made, [f"{MARKER} {STRONG}", WEAK, MIDDLE], run)
    submit(made, [STRONG], None)
    made._next()
    sealed = [r.getMessage() for r in caplog.records if r.getMessage().startswith("AI_QUEUE")]
    assert len(sealed) == 1
    head, _, ms = sealed[0].rpartition(" ms=")
    assert head == "AI_QUEUE_ORDERED jobs=4 groups=2 ranked=3" and ms.isdigit()
    for record in caplog.records:
        text = record.getMessage()
        for leaked in ("7F3A", "MISA", "thuế", "BCTC", "tax_accounting", "score"):
            assert leaked not in text


def test_standalone_error_log_holds_types_codes_and_frames(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    def failing(_: Layout) -> dict[str, Any]:
        database_failure()
        return {}

    def layout_of(cls: type[Layout], payload: Path, data: Path, _: Path | None = None) -> Layout:
        return Layout(payload, data, payload)

    monkeypatch.setattr(Layout, "of", classmethod(layout_of))
    monkeypatch.setitem(cli.COMMANDS, "stop", failing)
    data = tmp_path / "data"
    assert cli.main(["stop", "--payload", str(tmp_path), "--data", str(data)]) == cli.FAILED
    assert capsys.readouterr().err.strip() == "INTERNAL_ERROR"
    text = (data / "logs" / "standalone-error.log").read_text(encoding="utf-8")
    # The file name and the DETAIL text were in the messages; the source lines are code.
    assert MARKER not in text
    assert " stop\nFileNotFoundError (errno=2)\n" in text
    assert "psycopg.errors.UniqueViolation (sqlstate=23505)" in text and "in failing" in text


# What pg_restore prints when a damaged archive fails to load (PostgreSQL 18, libpq's default
# verbosity): its own lines, then the server's DETAIL, CONTEXT, LINE and the statement.
PG_RESTORE_STDERR = "".join(
    line + "\n"
    for line in [
        "pg_restore: while PROCESSING TOC:",
        "pg_restore: from TOC entry 4321; 0 16500 TABLE DATA candidate cv_migrator",
        'pg_restore: error: COPY failed for table "candidate": ERROR:  duplicate key value'
        ' violates unique constraint "candidate_email_key"',
        f"DETAIL:  Key (email)=({MARKER}@example.test) already exists.",
        f'CONTEXT:  COPY candidate, line 3, column full_name: "{MARKER}"',
        "pg_restore: error: could not execute query: ERROR:  invalid input syntax for type uuid:"
        f' "{MARKER}"',
        f"LINE 1: SELECT '{MARKER}'::uuid",
        "               ^",
        f"Command was: SELECT '{MARKER}'::uuid;",
        f"pg_restore: detail: Error message from server: ERROR: value {MARKER}",
        f"pg_restore: hint: {MARKER}",
        # A value shaped like a SQL name, but after a colon: still a value.
        f'pg_restore: error: invalid input value for enum cv.stage: "{NAME_LIKE}"',
        f'pg_restore: error: could not open input file "C:\\Users\\{MARKER}\\database.dump":'
        " No such file",
        "pg_restore: warning: errors ignored on restore: 2",
    ]
)


def test_pg_restore_stderr_keeps_the_failing_step_and_error_class_only() -> None:
    assert safe_logging.postgres_tool_log(PG_RESTORE_STDERR) == (
        "pg_restore: while PROCESSING TOC:\n"
        "pg_restore: from TOC entry 4321; 0 16500 TABLE DATA candidate cv_migrator\n"
        'pg_restore: error: COPY failed for table "candidate": ERROR:  duplicate key value'
        ' violates unique constraint "candidate_email_key"\n'
        # After the DETAIL row nothing but fixed text is kept: it may have opened a value.
        "pg_restore: warning: errors ignored on restore: 2\n"
        "(10 line(s) of detail, context or statement text left out)\n"
    )
    # Each line on its own: cut at the value, and the value never comes back.
    for line, expected in [
        (
            "pg_restore: error: could not execute query: ERROR:  invalid input syntax for type"
            f' uuid: "{MARKER}"',
            "pg_restore: error: could not execute query: ERROR:  invalid input syntax for type"
            ' uuid: "?"',
        ),
        # A value shaped like a SQL name, but after a colon: still a value.
        (
            f'pg_restore: error: invalid input value for enum cv.stage: "{NAME_LIKE}"',
            'pg_restore: error: invalid input value for enum cv.stage: "?"',
        ),
        (
            f'pg_restore: error: could not open input file "C:\\Users\\{MARKER}\\x.dump":'
            " No such file",
            'pg_restore: error: could not open input file "?"',
        ),
        # A value with quote marks of its own: none of them is taken for its end.
        (
            f'pg_restore: error: invalid input syntax for type uuid: "a "{MARKER}" b"',
            'pg_restore: error: invalid input syntax for type uuid: "?"',
        ),
        (
            f'pg_restore: error: COPY failed for table "candidate": ERROR:  bad "{MARKER}"',
            'pg_restore: error: COPY failed for table "candidate": ERROR:  bad "?"',
        ),
    ]:
        assert safe_logging.postgres_tool_log(line + "\n") == expected + "\n"
    assert safe_logging.postgres_tool_log("") == ""
    # As PostgreSQL 18's pg_restore printed it for a duplicate row (--single-transaction).
    real = (
        'pg_restore: error: COPY failed for table "t": ERROR:  duplicate key value violates unique'
        ' constraint "t_email_key"\n'
        f"DETAIL:  Key (email)=({MARKER}) already exists.\n"
        "CONTEXT:  COPY t, line 2\n"
    )
    assert safe_logging.postgres_tool_log(real) == (
        real.splitlines()[0] + "\n(2 line(s) of detail, context or statement text left out)\n"
    )
    # Started through an 8.3 short path (a folder whose name is not ASCII), pg_restore.exe is
    # PG_RES~2.EXE and names itself so; the alias gives its lines back their program's name.
    short = (
        "PG_RES~2: while PROCESSING TOC:\n"
        "PG_RES~2: from TOC entry 4321; 0 16500 TABLE DATA candidate cv_migrator\n"
        'PG_RES~2: error: could not open input file "x": No such file\n'
        f"DETAIL:  Key (email)=({MARKER}) already exists.\n"
        "PG_RES~2: warning: errors ignored on restore: 1\n"
    )
    assert safe_logging.postgres_tool_log(short, {"PG_RES~2": "pg_restore"}) == (
        "pg_restore: while PROCESSING TOC:\n"
        "pg_restore: from TOC entry 4321; 0 16500 TABLE DATA candidate cv_migrator\n"
        'pg_restore: error: could not open input file "?"\n'
        "pg_restore: warning: errors ignored on restore: 1\n"
        "(1 line(s) of detail, context or statement text left out)\n"
    )
    # Without the alias, nothing says those lines are the program's.
    assert safe_logging.postgres_tool_log(short) == (
        "(5 line(s) of detail, context or statement text left out)\n"
    )
    many = "".join(f"pg_dump: error: {index} {uuid4()}\n" for index in range(100))
    kept = safe_logging.postgres_tool_log(many).splitlines()
    assert len(kept) == safe_logging.MAX_TOOL_LINES + 1 and "<uuid>" in kept[0]


def test_a_quoted_value_that_spans_lines_never_reaches_the_tool_log() -> None:
    # A rejected value with newlines in it (a multiline CV passage in a damaged archive): its
    # quotes sit on different lines, and one of its lines even looks like the program's own.
    multiline = (
        "pg_restore: error: could not execute query: ERROR:  invalid input syntax for type"
        f' uuid: "{MARKER} first line\n'
        f"pg_restore: error: {MARKER} a line of the value\n"
        f'{MARKER} last line"\n'
        "pg_restore: warning: errors ignored on restore: 1\n"
    )
    assert safe_logging.postgres_tool_log(multiline) == (
        "pg_restore: error: could not execute query: ERROR:  invalid input syntax for type"
        ' uuid: "?"\n'
        "pg_restore: warning: errors ignored on restore: 1\n"
        "(2 line(s) of detail, context or statement text left out)\n"
    )
    # A value whose closing quote never came: the line is cut at the open quote.
    unclosed = f"pg_restore: error: invalid input syntax for type uuid: '{MARKER}\n"
    assert safe_logging.postgres_tool_log(unclosed) == (
        'pg_restore: error: invalid input syntax for type uuid: "?"\n'
    )
    # A SQL name after an object word is kept.
    named = 'pg_restore: error: COPY failed for table "candidate": ERROR:  x\n'
    assert safe_logging.postgres_tool_log(named) == named
    # The same rule for the first line of another library's log message.
    for text in (f'cannot parse "{MARKER}', f'bad "a "{MARKER}" b": end', f"x '{MARKER}' y"):
        assert MARKER not in safe_logging._redact(text)
    assert safe_logging._redact(f'bad "a "{MARKER}" b": end') == 'bad "?"'
    # An apostrophe inside a word is not a quote: the line is kept whole.
    assert safe_logging._redact("can't reach the server's socket") == (
        "can't reach the server's socket"
    )


def test_translated_quote_marks_cut_the_line_too() -> None:
    # A German or French pg_restore quotes with » « or « »; read in the wrong code page they
    # are U+FFFD. Each one cuts the line, as a straight quote does.
    for mark in ("\u00bb", "\u00ab", "\u201c", "\u2018", "\u2039", "\ufffd"):
        line = f"pg_restore: error: could not open input file {mark}C:\\{MARKER}{mark}: x\n"
        assert safe_logging.postgres_tool_log(line) == (
            'pg_restore: error: could not open input file "?"\n'
        )
        assert MARKER not in safe_logging._redact(f"bad {mark}{MARKER}{mark}")
    # Only a newline ends a line: a form feed or U+2028 inside a value starts no new one.
    for separator in ("\x0c", "\u2028", "\x1c"):
        joined = f"pg_restore: error: a{separator}pg_restore: error: {MARKER} b\n"
        assert safe_logging.postgres_tool_log(joined) == joined


def test_every_caller_starts_the_programs_in_english(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from cv_api.standalone import backup, restore, upgrade
    from cv_api.standalone.tool_log import ENGLISH

    # What a German Windows user may have set; the programs must print English all the same.
    for name in ("LANG", "LANGUAGE", "LC_MESSAGES"):
        monkeypatch.setenv(name, "de")
    layout = Layout(tmp_path / "payload", tmp_path / "data", tmp_path / "pgsql")
    layout.logs.mkdir(parents=True)
    layout.postgres_bin.mkdir(parents=True)
    for name in ("pg_dump", "pg_restore"):
        (layout.postgres_bin / f"{name}.exe").write_bytes(b"")
    seen: list[dict[str, str]] = []

    def run(arguments: list[str], **options: Any) -> subprocess.CompletedProcess[bytes]:
        seen.append(options["env"])
        return subprocess.CompletedProcess(arguments, 0, b"", b"")

    class Ended:
        """A program that has printed nothing and exited with 0."""

        def __init__(self) -> None:
            self.stdin, self.stdout = io.BytesIO(), io.BytesIO()

        def wait(self) -> int:
            return 0

    def popen(arguments: list[str], **options: Any) -> Ended:
        seen.append(options["env"])
        return Ended()

    monkeypatch.setattr(subprocess, "run", run)
    restore._tool(layout, "pg_restore", ["--list"], "x")
    upgrade._tool(layout, "pg_restore", ["--list"], "x")
    upgrade._tool(layout, "pg_restore", ["--list"])
    monkeypatch.setattr(subprocess, "Popen", popen)
    archive = tmp_path / "database.dump"
    archive.write_bytes(b"")
    assert backup.listable(layout, archive)
    with pytest.raises(StandaloneError, match="^BACKUP_DUMP_FAILED$"):
        backup._dump(layout, 1, "x", "snapshot", tmp_path / "copy.dump")
    assert len(seen) == 5
    for environment in seen:
        assert (
            {name: environment[name] for name in ENGLISH}
            == ENGLISH
            == {
                "LANGUAGE": "C",
                "LC_MESSAGES": "C",
                "LANG": "C",
            }
        )


def test_tool_log_writes_the_reduced_stderr_and_keeps_no_raw_copy(tmp_path: Path) -> None:
    layout = Layout(tmp_path / "payload", tmp_path / "data", tmp_path / "pgsql")
    layout.logs.mkdir(parents=True)
    # More than a pipe holds, so the program would block if nobody read while it ran.
    script = f"import sys; sys.stderr.buffer.write({PG_RESTORE_STDERR.encode('utf-8')!r} * 500)"
    with tool_log(layout, "pg_restore") as log:
        result = subprocess.run(  # noqa: S603 - this interpreter
            [sys.executable, "-c", script], check=False, stdout=subprocess.DEVNULL, stderr=log
        )
    assert result.returncode == 0
    text = (layout.logs / "pg_restore.log").read_text(encoding="utf-8")
    assert text == safe_logging.postgres_tool_log(PG_RESTORE_STDERR * 500)
    assert MARKER not in text and NAME_LIKE not in text
    # The raw output was never a file: the log is all the data folder holds.
    assert [p.relative_to(layout.data).as_posix() for p in layout.data.rglob("*")] == [
        "logs",
        "logs/pg_restore.log",
    ]
    # The log is replaced at each run, as before.
    with tool_log(layout, "pg_restore"):
        pass
    assert (layout.logs / "pg_restore.log").read_text(encoding="utf-8") == ""


def test_tool_log_knows_the_short_name_the_program_was_started_as(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    layout = Layout(tmp_path / "payload", tmp_path / "data", tmp_path / "pgsql")
    layout.logs.mkdir(parents=True)
    layout.postgres_bin.mkdir(parents=True)
    (layout.postgres_bin / "pg_restore.exe").write_bytes(b"")
    # What ansi_safe gives under a folder whose name is not ASCII (measured on PostgreSQL 18).
    monkeypatch.setattr(
        tool_log_module, "ansi_safe", lambda _: "C:\\PROGRA~1\\QUNLHS~1\\pgsql\\bin\\PG_RES~2.EXE"
    )
    stderr = 'PG_RES~2: error: could not open input file "x": No such file\n'
    script = f"import sys; sys.stderr.write({stderr!r})"
    with tool_log(layout, "pg_restore") as log:
        subprocess.run(  # noqa: S603 - this interpreter
            [sys.executable, "-c", script], check=True, stdout=subprocess.DEVNULL, stderr=log
        )
    assert (layout.logs / "pg_restore.log").read_text(encoding="utf-8") == (
        'pg_restore: error: could not open input file "?"\n'
    )
