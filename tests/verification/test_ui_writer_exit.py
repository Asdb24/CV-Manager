"""UI closure must reobserve transient PID failures and keep failing closed."""

import subprocess
from collections.abc import Iterator
from typing import Any

import pytest

from scripts.verification import processes, runner
from scripts.verification.core import EvidenceError


def observations(monkeypatch: pytest.MonkeyPatch, values: list[Any]) -> list[float]:
    sequence: Iterator[Any] = iter(values)
    sleeps: list[float] = []

    def observe(_: dict[str, Any]) -> bool:
        value = next(sequence)
        if isinstance(value, Exception):
            raise value
        return bool(value)

    monkeypatch.setattr(runner, "writer_is_running", observe)
    monkeypatch.setattr(runner.time, "sleep", sleeps.append)
    return sleeps


def test_transient_query_failure_needs_a_later_exit_observation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sleeps = observations(
        monkeypatch, [EvidenceError("WRITER_PROCESS_STATE_UNAVAILABLE"), True, False]
    )
    monkeypatch.setattr(runner.time, "monotonic", lambda: 1.0)
    runner.wait_for_writer_exit({"pid": 12, "created": "original"}, 2.0, 0.1)
    assert sleeps == [0.1, 0.1]


def test_unavailable_state_at_deadline_is_not_treated_as_exit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sleeps = observations(monkeypatch, [EvidenceError("WRITER_PROCESS_STATE_UNAVAILABLE")])
    monkeypatch.setattr(runner.time, "monotonic", lambda: 2.0)
    with pytest.raises(EvidenceError, match="WRITER_PROCESS_STATE_UNAVAILABLE"):
        runner.wait_for_writer_exit({"pid": 12, "created": "original"}, 2.0, 0.1)
    assert not sleeps


def test_live_writer_at_deadline_still_refuses_closure(monkeypatch: pytest.MonkeyPatch) -> None:
    observations(monkeypatch, [True])
    monkeypatch.setattr(runner.time, "monotonic", lambda: 2.0)
    with pytest.raises(EvidenceError, match="WRITERS_STILL_ACTIVE"):
        runner.wait_for_writer_exit({"pid": 12, "created": "original"}, 2.0, 0.1)


def test_other_process_errors_are_never_retried(monkeypatch: pytest.MonkeyPatch) -> None:
    sleeps = observations(monkeypatch, [EvidenceError("IDENTITY_INVALID")])
    with pytest.raises(EvidenceError, match="IDENTITY_INVALID"):
        runner.wait_for_writer_exit({"pid": 12, "created": "original"}, 2.0, 0.1)
    assert not sleeps


@pytest.mark.parametrize(
    ("stdout", "code", "expected"),
    [
        ('{"pid":12,"created":"134383528759726730"}', 0, True),
        ('{"pid":12,"created":"134383524712421210"}', 0, False),
        ('{"pid":12,"created":"134383524722421210"}', 0, False),
        ('{"pid":13,"created":"134383528759726730"}', 0, False),
        ('{"pid":true,"created":"134383528759726730"}', 0, False),
        ('{"pid":12,"created":null}', 0, False),
        ('{"pid":12,"created":"unknown"}', 0, False),
        ('{"pid":12,"created":"134383528759726730","extra":1}', 0, False),
        ("[]", 0, False),
        ("not-json", 0, False),
        ('{"pid":12,"created":"134383528759726730"}', 2, False),
    ],
)
def test_cim_requires_actual_different_local_birth_time(
    monkeypatch: pytest.MonkeyPatch, stdout: str, code: int, expected: bool
) -> None:
    def run(argv: list[str], **options: Any) -> subprocess.CompletedProcess[str]:
        assert options["timeout"] == 1.0
        assert options.get("shell", False) is False
        assert "ProcessId = 12" in argv[-1]
        assert "Get-CimInstance Win32_Process" in argv[-1]
        return subprocess.CompletedProcess(argv, code, stdout, "")

    monkeypatch.setattr(processes.subprocess, "run", run)
    assert (
        processes.cim_proves_pid_reuse({"pid": 12, "created": "134383524712421215"}, 1.0)
        is expected
    )


@pytest.mark.parametrize("failure", [OSError("denied"), subprocess.TimeoutExpired("query", 1)])
def test_cim_query_failure_never_proves_exit(
    monkeypatch: pytest.MonkeyPatch, failure: Exception
) -> None:
    def unavailable(*args: Any, **kwargs: Any) -> None:
        raise failure

    monkeypatch.setattr(processes.subprocess, "run", unavailable)
    assert not processes.cim_proves_pid_reuse({"pid": 12, "created": "134383524712421215"}, 1)


def test_confirmed_reused_protected_pid_can_close_original_writer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def denied(_: dict[str, Any]) -> bool:
        raise processes.WindowsProcessUnavailable(5)

    calls = []

    def confirm(identity: dict[str, Any], timeout: float) -> bool:
        calls.append((identity, timeout))
        return True

    monkeypatch.setattr(processes, "cim_proves_pid_reuse", confirm)
    monkeypatch.setattr(processes.time, "monotonic", lambda: 1.0)
    identity = {"pid": 12, "created": "original"}
    processes.wait_for_writer_exit(identity, 2.0, 0.1, observe=denied)
    assert calls == [(identity, 1.0)]


def test_unproven_protected_pid_still_refuses_at_deadline(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def denied(_: dict[str, Any]) -> bool:
        raise processes.WindowsProcessUnavailable(5)

    clock = iter([1.0, 1.1, 2.0])
    monkeypatch.setattr(processes.time, "monotonic", lambda: next(clock))
    monkeypatch.setattr(processes.time, "sleep", lambda _: None)
    monkeypatch.setattr(processes, "cim_proves_pid_reuse", lambda *_: False)
    with pytest.raises(EvidenceError, match="WRITER_PROCESS_STATE_UNAVAILABLE"):
        processes.wait_for_writer_exit({"pid": 12, "created": "original"}, 2.0, 0.1, observe=denied)


def test_invalid_pid_never_enters_a_command(monkeypatch: pytest.MonkeyPatch) -> None:
    def forbidden(*args: Any, **kwargs: Any) -> None:
        pytest.fail("Invalid identity must not launch PowerShell")

    monkeypatch.setattr(processes.subprocess, "run", forbidden)
    for identity in [{"pid": "12;other", "created": "1"}, {"pid": True, "created": "1"}]:
        assert not processes.cim_proves_pid_reuse(identity, 1)
