"""SupervisedEvaluator GPU-to-CPU redo (H4), fairness whole-batch redo, and device.json (H5)."""

from __future__ import annotations

import dataclasses
import logging
import time
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from cv_api.ai_assessments import AiJobRunner, EvaluationTask, SupervisedEvaluator
from cv_foundation.ai_proposal_contracts import AiJobStep, AiProposalDraft
from cv_worker.local_ai import supervisor as supervisor_module
from cv_worker.local_ai.ai1 import EvaluationInput
from cv_worker.local_ai.devices import DEVICE_FILE, Device, DeviceInUse, read_device_in_use
from cv_worker.local_ai.pipeline import Lease, Outcome
from cv_worker.local_ai.supervisor import (
    LocalAIError,
    LocalAIPaths,
    ModelClient,
    ModelRole,
    StopSignal,
)
from test_local_ai_devices import CPU, device, gpu, lister, model_paths, settings, started_on
from test_local_ai_pipeline import PYTHON_LINE, candidate
from test_local_ai_rubric_draft import wait_state
from test_local_ai_supervisor import FakeLauncher, chat, option


@pytest.fixture(autouse=True)
def room_for_a_model(monkeypatch: pytest.MonkeyPatch) -> None:
    """These tests are about devices: they must not depend on what else the machine runs."""
    monkeypatch.setattr(supervisor_module, "available_memory_bytes", lambda: 64 * 1024**3)


def cv_input(
    years: int,
    marker: str = "",
    *,
    position_title: str = "Lập trình viên Python",
    jd_text: str | None = None,
) -> EvaluationInput:
    """An EvaluationInput whose page 1 begins with `Vị trí: ...` so fake_llama_server's quote
    picker matches it verbatim and both AI 1 and AI 2 run."""
    base = candidate(years, marker=marker, jd=jd_text)
    header = f"Vị trí: {position_title}"
    line = f"{years} {PYTHON_LINE} {marker}".strip()
    return base.model_copy(
        update={"position_title": position_title, "pages": [f"{header}\n{line}"]}
    )


def _lease_of(inp: EvaluationInput) -> Lease:
    return lambda: inp


def fixed_leases(inputs: list[EvaluationInput]) -> list[Lease]:
    return [_lease_of(inp) for inp in inputs]


def backend_of(evaluator: SupervisedEvaluator) -> str | None:
    used = evaluator.provenance()
    return used.backend if used else None


def make_evaluator(
    tmp_path: Path,
    launcher: Any,
    *,
    gpus: list[Any],
    **setting_changes: Any,
) -> tuple[SupervisedEvaluator, LocalAIPaths]:
    cpu_paths = model_paths(tmp_path, "runtime-cpu")
    local_ai = settings(**{"device": "auto", "batch_max_jobs": 5, **setting_changes})
    evaluator = SupervisedEvaluator(
        local_ai,
        lambda: cpu_paths,
        launcher,
        gpus=lambda: gpus,
        provenance=CPU,
    )
    return evaluator, cpu_paths


def test_gpu_crash_on_second_cv_redoes_only_failed_cv_and_keeps_device_file(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger="cv_api")
    launcher = FakeLauncher(FAKE_LLAMA_GPU_CRASH_TEXT="CRASH-GPU-2")
    card = Device(id="Vulkan0", name="NVIDIA RTX 4060", total_mib=8192, free_mib=6000)
    vulkan = gpu(tmp_path, "vulkan", lister([card]))
    evaluator, cpu_paths = make_evaluator(tmp_path, launcher, gpus=[vulkan])

    seen: list[tuple[int, str, str | None]] = []

    def on_done(index: int, outcome: Outcome) -> None:
        prov = evaluator.provenance()
        backend = prov.backend if prov is not None else None
        status = "ok" if isinstance(outcome, AiProposalDraft) else outcome.code
        seen.append((index, status, backend))

    inputs = [cv_input(1, "FIRST"), cv_input(2, "CRASH-GPU-2"), cv_input(3, "THIRD")]
    outcomes = evaluator(fixed_leases(inputs), on_done)

    assert all(isinstance(o, AiProposalDraft) for o in outcomes)
    assert sorted(i for i, _, _ in seen) == [0, 1, 2]
    assert len(seen) == 3
    by_index = {i: (status, backend) for i, status, backend in seen}
    assert by_index[0] == ("ok", "vulkan")
    assert by_index[1] == ("ok", "cpu")
    assert by_index[2] == ("ok", "vulkan")
    # Redo must not overwrite device.json when the batch ran on the card.
    assert read_device_in_use(cpu_paths.log_root / DEVICE_FILE) == DeviceInUse(
        backend="vulkan", name="NVIDIA RTX 4060"
    )
    assert "AI_BATCH_REDONE_ON_CPU count=1" in caplog.text


def test_gpu_timeout_redoes_all_unfinished_cvs_on_cpu(tmp_path: Path) -> None:
    launcher = FakeLauncher(FAKE_LLAMA_DEVICE_CHAT_SLOW="Vulkan0", FAKE_LLAMA_CHAT_DELAY_MS="800")
    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0")]))
    evaluator, _ = make_evaluator(tmp_path, launcher, gpus=[vulkan], request_timeout_ms=350)

    seen: list[tuple[int, str, str | None]] = []

    def on_done(index: int, outcome: Outcome) -> None:
        prov = evaluator.provenance()
        seen.append(
            (
                index,
                "ok" if isinstance(outcome, AiProposalDraft) else outcome.code,
                prov.backend if prov is not None else None,
            )
        )

    outcomes = evaluator(fixed_leases([cv_input(1), cv_input(2)]), on_done)
    assert all(isinstance(o, AiProposalDraft) for o in outcomes)
    assert sorted(seen) == [(0, "ok", "cpu"), (1, "ok", "cpu")]
    # Only one AI 1 launch on Vulkan0: CV 1 got AI_DEVICE_UNAVAILABLE without a second GPU start.
    gpu_ai1 = [call for call in started_on(launcher) if call == ("ai1", "99", "Vulkan0")]
    assert len(gpu_ai1) == 1


def test_gpu_invalid_output_redoes_on_cpu_and_cpu_invalid_output_reports_once(
    tmp_path: Path,
) -> None:
    # GPU produces malformed JSON, CPU succeeds.
    ok_dir = tmp_path / "gpu-bad"
    ok_dir.mkdir()
    launcher_ok = FakeLauncher(FAKE_LLAMA_DEVICE_CHAT_MALFORMED="Vulkan0")
    vulkan_ok = gpu(ok_dir, "vulkan", lister([device("Vulkan0")]))
    evaluator_ok, _ = make_evaluator(ok_dir, launcher_ok, gpus=[vulkan_ok])
    done_ok: list[tuple[int, str, str | None]] = []

    def record_ok(index: int, outcome: Outcome) -> None:
        prov = evaluator_ok.provenance()
        done_ok.append(
            (
                index,
                "ok" if isinstance(outcome, AiProposalDraft) else outcome.code,
                prov.backend if prov is not None else None,
            )
        )

    outcomes_ok = evaluator_ok(fixed_leases([cv_input(1)]), record_ok)
    assert isinstance(outcomes_ok[0], AiProposalDraft)
    assert done_ok == [(0, "ok", "cpu")]

    # Both GPU and CPU produce malformed JSON -> AI_OUTPUT_INVALID reported exactly once.
    both_dir = tmp_path / "both-bad"
    both_dir.mkdir()
    launcher_bad = FakeLauncher("malformed_json")
    vulkan_bad = gpu(both_dir, "vulkan", lister([device("Vulkan0")]))
    evaluator_bad, _ = make_evaluator(both_dir, launcher_bad, gpus=[vulkan_bad])
    done_bad: list[tuple[int, str]] = []
    outcomes_bad = evaluator_bad(
        fixed_leases([cv_input(1)]),
        lambda i, o: done_bad.append((i, o.code if isinstance(o, LocalAIError) else "ok")),
    )
    assert isinstance(outcomes_bad[0], LocalAIError)
    assert outcomes_bad[0].code == "AI_OUTPUT_INVALID"
    assert done_bad == [(0, "AI_OUTPUT_INVALID")]


def test_fallback_before_first_start_does_not_redo_cpu_failures(tmp_path: Path) -> None:
    launcher = FakeLauncher("malformed_json")
    # Probe passes; at first AI 1 start VRAM is 0 -> GPU batch fails and redoes once on CPU.
    vulkan = gpu(
        tmp_path,
        "vulkan",
        lister([device("Vulkan0")], [device("Vulkan0")], [device("Vulkan0", free_mib=0)], []),
    )
    evaluator, _ = make_evaluator(tmp_path, launcher, gpus=[vulkan])
    done: list[tuple[int, str]] = []
    outcomes = evaluator(
        fixed_leases([cv_input(1)]),
        lambda i, o: done.append((i, o.code if isinstance(o, LocalAIError) else "ok")),
    )
    assert isinstance(outcomes[0], LocalAIError) and outcomes[0].code == "AI_OUTPUT_INVALID"
    assert done == [(0, "AI_OUTPUT_INVALID")]
    # One probe on Vulkan0, one AI 1 on CPU: never redone a second time.
    assert started_on(launcher) == [("ai2", "99", "Vulkan0"), ("ai1", "0", None)]


def test_withdrawn_input_is_not_redone_and_stop_between_batches_starts_no_model(
    tmp_path: Path,
) -> None:
    # Part A: withdrawn input is reported directly and not redone on CPU.
    a_dir = tmp_path / "withdrawn"
    a_dir.mkdir()
    launcher_a = FakeLauncher()
    vulkan_a = gpu(a_dir, "vulkan", lister([device("Vulkan0")]))
    evaluator_a, _ = make_evaluator(a_dir, launcher_a, gpus=[vulkan_a])

    def withdrawn() -> EvaluationInput:
        raise LocalAIError("AI_JOB_WITHDRAWN")

    done_a: list[tuple[int, str]] = []
    outcomes_a = evaluator_a(
        [withdrawn, lambda: cv_input(1)],
        lambda i, o: done_a.append((i, o.code if isinstance(o, LocalAIError) else "ok")),
    )
    assert isinstance(outcomes_a[0], LocalAIError) and outcomes_a[0].code == "AI_JOB_WITHDRAWN"
    assert isinstance(outcomes_a[1], AiProposalDraft)
    assert sorted(done_a) == [(0, "AI_JOB_WITHDRAWN"), (1, "ok")]
    assert all(ngl == "99" for _, ngl, _ in started_on(launcher_a))

    # Part B: stop() called before the redo batch starts -> zero CPU models launched.
    b_dir = tmp_path / "stopped"
    b_dir.mkdir()
    launcher_b = FakeLauncher(FAKE_LLAMA_GPU_CRASH_TEXT="CRASH-ME")
    vulkan_b = gpu(b_dir, "vulkan", lister([device("Vulkan0")]))
    evaluator_b, _ = make_evaluator(b_dir, launcher_b, gpus=[vulkan_b])
    done_b: list[tuple[int, str]] = []

    def stop_on_first(index: int, outcome: Outcome) -> None:
        done_b.append((index, outcome.code if isinstance(outcome, LocalAIError) else "ok"))
        if index == 0:
            evaluator_b.stop()

    outcomes_b = evaluator_b(
        fixed_leases([cv_input(1, "OK"), cv_input(2, "CRASH-ME")]), stop_on_first
    )
    assert isinstance(outcomes_b[0], AiProposalDraft)
    assert isinstance(outcomes_b[1], LocalAIError) and outcomes_b[1].code == "AI_INTERRUPTED"
    assert sorted(done_b) == [(0, "ok"), (1, "AI_INTERRUPTED")]
    assert [call for call in started_on(launcher_b) if call[1] == "0"] == []


def test_explicit_vulkan_never_redoes_on_cpu(tmp_path: Path) -> None:
    launcher = FakeLauncher(FAKE_LLAMA_GPU_CRASH_TEXT="CRASH-EXPLICIT")
    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0")]))
    evaluator, _ = make_evaluator(tmp_path, launcher, gpus=[vulkan], device="vulkan")
    done: list[tuple[int, str]] = []
    outcomes = evaluator(
        fixed_leases([cv_input(1, "CRASH-EXPLICIT")]),
        lambda i, o: done.append((i, o.code if isinstance(o, LocalAIError) else "ok")),
    )
    assert isinstance(outcomes[0], LocalAIError) and outcomes[0].code == "AI_CRASHED"
    assert done == [(0, "AI_CRASHED")]
    assert [call for call in started_on(launcher) if call[1] == "0"] == []


def test_two_rubrics_in_one_batch_report_original_index_for_on_done_and_on_step(
    tmp_path: Path,
) -> None:
    launcher = FakeLauncher(FAKE_LLAMA_GPU_CRASH_TEXT="RUBRIC-B-CRASH")
    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0")]))
    evaluator, _ = make_evaluator(tmp_path, launcher, gpus=[vulkan])

    steps: list[tuple[int, AiJobStep | None, str | None]] = []
    evaluator.listen(lambda idx, step: steps.append((idx, step, backend_of(evaluator))))
    done: list[tuple[int, str, str | None]] = []
    # Index 0 and 2 share rubric A; index 1 has rubric B so pipeline._grouped reorders to [0, 2, 1].
    inputs = [
        cv_input(1, "A1", position_title="Lập trình viên Python"),
        cv_input(2, "RUBRIC-B-CRASH", position_title="Kỹ sư dữ liệu Python"),
        cv_input(3, "A2", position_title="Lập trình viên Python"),
    ]
    outcomes = evaluator(
        fixed_leases(inputs),
        lambda i, o: done.append(
            (
                i,
                "ok" if isinstance(o, AiProposalDraft) else o.code,
                backend_of(evaluator),
            )
        ),
    )
    assert all(isinstance(o, AiProposalDraft) for o in outcomes)
    assert sorted(done) == [(0, "ok", "vulkan"), (1, "ok", "cpu"), (2, "ok", "vulkan")]
    cpu_steps = [(idx, step) for idx, step, backend in steps if backend == "cpu"]
    assert cpu_steps == [
        (1, "quotes"),
        (1, "quotes_done"),
        (1, "levels"),
        (1, "levels_done"),
    ]


def test_fairness_whole_batch_redoes_both_original_and_twin_on_cpu_once_each(
    tmp_path: Path,
) -> None:
    launcher = FakeLauncher(FAKE_LLAMA_GPU_CRASH_TEXT="TWIN-FAIL")
    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0")]))
    evaluator, cpu_paths = make_evaluator(tmp_path, launcher, gpus=[vulkan])
    done: list[tuple[int, str, str | None]] = []

    def on_done(index: int, outcome: Outcome) -> None:
        prov = evaluator.provenance()
        done.append(
            (
                index,
                "ok" if isinstance(outcome, AiProposalDraft) else outcome.code,
                prov.backend if prov is not None else None,
            )
        )

    inputs = [cv_input(2, "ORIGINAL"), cv_input(2, "TWIN-FAIL")]
    outcomes = evaluator(fixed_leases(inputs), on_done, whole=True)
    assert all(isinstance(o, AiProposalDraft) for o in outcomes)
    # Both original and twin were scored on the CPU, and on_done heard each once.
    assert sorted(done) == [(0, "ok", "cpu"), (1, "ok", "cpu")]
    assert read_device_in_use(cpu_paths.log_root / DEVICE_FILE) == DeviceInUse(
        backend="cpu", name=None
    )


@pytest.mark.parametrize(("batch_max_jobs", "loads"), [(5, 1), (1, 2)])
def test_a_twin_that_fails_on_the_card_moves_the_whole_task_to_the_cpu(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, batch_max_jobs: int, loads: int
) -> None:
    """Also when the CV and its twin are too many for one model load (batch_max_jobs=1): a
    difference between the two must never come from the device."""
    launcher = FakeLauncher(FAKE_LLAMA_GPU_CRASH_TEXT="TWIN-FAIL")
    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0")]))
    evaluator, _ = make_evaluator(tmp_path, launcher, gpus=[vulkan], batch_max_jobs=batch_max_jobs)
    runner = AiJobRunner(
        object(),  # type: ignore[arg-type]
        evaluator,
        runtime_tag="b11681",
        manifest_digest="0" * 64,
        batch_max_jobs=batch_max_jobs,
        idle_poll_s=0.02,
        task_ttl_s=60.0,
    )
    monkeypatch.setattr(
        runner, "_value", lambda statement, _params=(): "fairness_source_live_v2" in statement
    )
    owner = uuid4()
    inputs = (cv_input(2, "ORIGINAL"), cv_input(2, "TWIN-FAIL"))
    task_id = runner.submit_task(
        EvaluationTask(owner=owner, source=(uuid4(), uuid4(), uuid4()), inputs=inputs, context="fc")
    )
    runner.start()
    try:
        finished = wait_state(runner, task_id, owner, "completed")
    finally:
        runner.stop()
    assert isinstance(finished.result, list) and len(finished.result) == 2
    assert all(isinstance(item, AiProposalDraft) for item in finished.result)
    # The card was tried and failed on the twin, then the original and the twin both ran on the CPU.
    started = started_on(launcher)
    assert ("ai1", "99", "Vulkan0") in started
    assert started.count(("ai1", "0", None)) == loads
    assert started.count(("ai2", "0", None)) == loads


def test_more_cvs_than_one_load_takes_keep_their_own_index(tmp_path: Path) -> None:
    launcher = FakeLauncher(FAKE_LLAMA_GPU_CRASH_TEXT="CRASH-GPU-2")
    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0")]))
    evaluator, _ = make_evaluator(tmp_path, launcher, gpus=[vulkan], batch_max_jobs=1)
    told: list[tuple[int, str | None]] = []
    evaluator.listen(lambda index, step: told.append((index, backend_of(evaluator))))
    done: list[tuple[int, str | None]] = []
    inputs = [cv_input(1, "FIRST"), cv_input(2, "CRASH-GPU-2"), cv_input(3, "THIRD")]
    outcomes = evaluator(
        fixed_leases(inputs), lambda index, _: done.append((index, backend_of(evaluator)))
    )
    assert all(isinstance(outcome, AiProposalDraft) for outcome in outcomes)
    assert done == [(0, "vulkan"), (2, "vulkan"), (1, "cpu")]
    assert {index for index, backend in told if backend == "cpu"} == {1}
    assert {index for index, backend in told if backend == "vulkan"} == {0, 1, 2}


def test_memory_limit_on_card_redoes_cv_on_cpu_and_leaves_card_out(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    real_launcher = FakeLauncher()
    gpu_ai1_pids: set[int] = set()
    limit = 150 * 1024 * 1024

    def tracking_launcher(argv: list[str], env: dict[str, str]) -> Any:
        proc = real_launcher(argv, env)
        if "-dev" in argv and Path(option(argv, "-m")).stem == "ai1":
            gpu_ai1_pids.add(proc.pid)
        return proc

    probe_pids: dict[int, int] = {}
    real_init = supervisor_module._ChildProbe.__init__

    def fake_init(self: Any, pid: int, job: Any) -> None:
        probe_pids[id(self)] = pid
        real_init(self, pid, job)

    monkeypatch.setattr(supervisor_module._ChildProbe, "__init__", fake_init)
    monkeypatch.setattr(
        supervisor_module._ChildProbe,
        "peak_bytes",
        lambda self: limit + 1 if probe_pids.get(id(self)) in gpu_ai1_pids else 1,
    )
    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0")]))
    evaluator, _ = make_evaluator(
        tmp_path, tracking_launcher, gpus=[vulkan], peak_working_set_bytes=limit
    )

    done: list[tuple[int, str, str | None]] = []
    outcomes = evaluator(
        fixed_leases([cv_input(1)]),
        lambda i, o: done.append(
            (
                i,
                "ok" if isinstance(o, AiProposalDraft) else o.code,
                backend_of(evaluator),
            )
        ),
    )
    assert isinstance(outcomes[0], AiProposalDraft)
    assert done == [(0, "ok", "cpu")]

    # Next batch leaves the card out and runs straight on CPU.
    before = len(real_launcher.calls)
    done.clear()
    outcomes_next = evaluator(
        fixed_leases([cv_input(2)]),
        lambda i, o: done.append(
            (
                i,
                "ok" if isinstance(o, AiProposalDraft) else o.code,
                backend_of(evaluator),
            )
        ),
    )
    assert isinstance(outcomes_next[0], AiProposalDraft)
    assert done == [(0, "ok", "cpu")]
    assert all(ngl == "0" for _, ngl, _ in started_on(real_launcher)[before:])


def test_card_answering_every_request_with_http_error_is_dropped_by_two_strike_rule(
    tmp_path: Path,
) -> None:
    launcher = FakeLauncher(FAKE_LLAMA_DEVICE_CHAT_HTTP_ERROR="Vulkan0")
    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0")]))
    evaluator, _ = make_evaluator(tmp_path, launcher, gpus=[vulkan], gpu_retry_ms=0)

    # Batch 1 (strike 1) and Batch 2 (strike 2 -> retired): CVs finish on CPU each time.
    for _ in range(2):
        outcomes = evaluator(fixed_leases([cv_input(1), cv_input(2)]), lambda _i, _o: None)
        assert all(isinstance(o, AiProposalDraft) for o in outcomes)

    # Batch 3: card is retired, so no Vulkan probe or chat runs at all.
    before = len(launcher.calls)
    done: list[tuple[int, str | None]] = []
    outcomes = evaluator(
        fixed_leases([cv_input(3)]),
        lambda i, _o: done.append((i, backend_of(evaluator))),
    )
    assert isinstance(outcomes[0], AiProposalDraft)
    assert done == [(0, "cpu")]
    assert all(ngl == "0" for _, ngl, _ in started_on(launcher)[before:])


def test_vulkan_file_removed_between_ai1_and_ai2_finishes_cvs_on_cpu(tmp_path: Path) -> None:
    launcher = FakeLauncher()
    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0")]))
    removed = False

    def preflight(role: ModelRole, _stop: StopSignal) -> None:
        if removed and role is ModelRole.AI2:
            raise LocalAIError("AI_RUNTIME_MISSING")

    vulkan = dataclasses.replace(vulkan, preflight=preflight)
    evaluator, _ = make_evaluator(tmp_path, launcher, gpus=[vulkan])

    def remove_after_ai1(_index: int, step: AiJobStep | None) -> None:
        nonlocal removed
        if step == "quotes_done" and not removed:
            removed = True
            vulkan.paths.server.unlink()

    evaluator.listen(remove_after_ai1)
    done: list[tuple[int, str, str | None]] = []
    outcomes = evaluator(
        fixed_leases([cv_input(1), cv_input(2)]),
        lambda i, o: done.append(
            (
                i,
                "ok" if isinstance(o, AiProposalDraft) else o.code,
                backend_of(evaluator),
            )
        ),
    )
    assert all(isinstance(o, AiProposalDraft) for o in outcomes)
    assert sorted(done) == [(0, "ok", "cpu"), (1, "ok", "cpu")]


def test_single_cv_gpu_start_timeout_completes_on_cpu_with_full_budget(tmp_path: Path) -> None:
    # GPU passes the d1 probe, then hangs loading AI 1 for startup_timeout_ms (3.5 s).
    # CPU AI 1 takes 1.6 s to answer: 3.5 + 1.6 > 5.0 s budget, so the CV can complete only
    # because the redo batch starts on the CPU with a fresh 5.0 s budget.
    base = FakeLauncher()

    def launcher(argv: list[str], env: dict[str, str]) -> Any:
        is_ai1 = Path(option(argv, "-m")).stem == "ai1"
        extra: dict[str, str] = {}
        if is_ai1 and "-dev" in argv:
            extra["FAKE_LLAMA_DEVICE_SLOW_START"] = option(argv, "-dev")
        elif is_ai1:
            extra["FAKE_LLAMA_REPLY_DELAY_MS"] = "1600"
        return base(argv, {**env, **extra})

    card = Device(id="Vulkan0", name="NVIDIA RTX 4060", total_mib=8192, free_mib=6000)
    vulkan = gpu(tmp_path, "vulkan", lister([card]))
    evaluator, cpu_paths = make_evaluator(
        tmp_path,
        launcher,
        gpus=[vulkan],
        startup_timeout_ms=3500,
        task_base_ms=5000,
        task_per_request_ms=0,
        task_per_criterion_ms=0,
        request_timeout_ms=5000,
    )
    done: list[tuple[int, str, str | None]] = []

    def on_done(index: int, outcome: Outcome) -> None:
        done.append(
            (
                index,
                "ok" if isinstance(outcome, AiProposalDraft) else outcome.code,
                backend_of(evaluator),
            )
        )

    outcomes = evaluator(fixed_leases([cv_input(1)]), on_done)
    assert isinstance(outcomes[0], AiProposalDraft)
    assert done == [(0, "ok", "cpu")]
    assert started_on(base) == [
        ("ai2", "99", "Vulkan0"),
        ("ai1", "99", "Vulkan0"),
        ("ai1", "0", None),
        ("ai2", "0", None),
    ]
    assert read_device_in_use(cpu_paths.log_root / DEVICE_FILE) == DeviceInUse(
        backend="cpu", name=None
    )


def test_full_redo_on_cpu_updates_device_file_to_cpu(tmp_path: Path) -> None:
    launcher = FakeLauncher(FAKE_LLAMA_DEVICE_CHAT_HTTP_ERROR="Vulkan0")
    card = Device(id="Vulkan0", name="NVIDIA RTX 4060", total_mib=8192, free_mib=6000)
    vulkan = gpu(tmp_path, "vulkan", lister([card]))
    evaluator, cpu_paths = make_evaluator(tmp_path, launcher, gpus=[vulkan])

    seen: list[tuple[int, str | None]] = []
    outcomes = evaluator(
        fixed_leases([cv_input(1, "A"), cv_input(2, "B")]),
        lambda i, _o: seen.append((i, backend_of(evaluator))),
    )
    assert all(isinstance(o, AiProposalDraft) for o in outcomes)
    assert sorted(seen) == [(0, "cpu"), (1, "cpu")]
    # Every CV of the batch was redone on the CPU, so device.json must report the CPU.
    assert read_device_in_use(cpu_paths.log_root / DEVICE_FILE) == DeviceInUse(
        backend="cpu", name=None
    )


def test_two_cards_first_crashes_at_start_second_unusable_gets_strike(tmp_path: Path) -> None:
    base = FakeLauncher(FAKE_LLAMA_DEVICE_CHAT_HTTP_ERROR="Vulkan0")

    def launcher(argv: list[str], env: dict[str, str]) -> Any:
        extra: dict[str, str] = {}
        if (
            "-dev" in argv
            and option(argv, "-dev") == "CUDA0"
            and Path(option(argv, "-m")).stem == "ai1"
        ):
            extra["FAKE_LLAMA_DEVICE_FAIL"] = "CUDA0"
        return base(argv, {**env, **extra})

    cuda = gpu(tmp_path, "cuda", lister([device("CUDA0")]))
    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0")]))
    evaluator, cpu_paths = make_evaluator(
        tmp_path, launcher, gpus=[cuda, vulkan], gpu_retry_ms=600_000
    )

    # Batch 1: CUDA0 crashes at AI 1 start -> dropped, batch redone on CPU.
    outcomes1 = evaluator(fixed_leases([cv_input(1), cv_input(2)]), lambda _i, _o: None)
    assert all(isinstance(o, AiProposalDraft) for o in outcomes1)
    assert ("ai1", "99", "CUDA0") in started_on(base)
    assert read_device_in_use(cpu_paths.log_root / DEVICE_FILE) == DeviceInUse(
        backend="cpu", name=None
    )

    # Batch 2: CUDA0 is out, Vulkan0 runs and returns HTTP 500 for every CV -> strike recorded.
    before_b2 = len(base.calls)
    outcomes2 = evaluator(fixed_leases([cv_input(3), cv_input(4)]), lambda _i, _o: None)
    assert all(isinstance(o, AiProposalDraft) for o in outcomes2)
    b2_calls = started_on(base)[before_b2:]
    assert ("ai2", "99", "Vulkan0") in b2_calls
    assert ("ai1", "99", "Vulkan0") in b2_calls
    assert read_device_in_use(cpu_paths.log_root / DEVICE_FILE) == DeviceInUse(
        backend="cpu", name=None
    )

    # Batch 3: both cards are out, so Vulkan0 is not used again.
    before_b3 = len(base.calls)
    done3: list[tuple[int, str | None]] = []
    outcomes3 = evaluator(
        fixed_leases([cv_input(5)]),
        lambda i, _o: done3.append((i, backend_of(evaluator))),
    )
    assert isinstance(outcomes3[0], AiProposalDraft)
    assert done3 == [(0, "cpu")]
    assert all(ngl == "0" for _, ngl, _ in started_on(base)[before_b3:])


def test_run_clamps_work_to_budget_ms_and_supports_settle(tmp_path: Path) -> None:
    slow_dir = tmp_path / "slow"
    slow_dir.mkdir()
    slow_launcher = FakeLauncher(FAKE_LLAMA_LOAD_MS="400", FAKE_LLAMA_REPLY_DELAY_MS="1200")
    slow_evaluator, _ = make_evaluator(
        slow_dir,
        slow_launcher,
        gpus=[],
        device="cpu",
        startup_timeout_ms=5000,
        request_timeout_ms=5000,
    )

    def ask_and_settle(client: ModelClient) -> dict[str, object]:
        reply = client.post("/v1/chat/completions", chat("Python"), 5.0)
        client.settle()
        return reply

    started = time.monotonic()
    with pytest.raises(LocalAIError) as caught:
        slow_evaluator.run(ModelRole.AI1, ask_and_settle, budget_ms=900)
    elapsed = time.monotonic() - started
    assert caught.value.code == "AI_TIMEOUT"
    assert elapsed < 1.5

    ok_dir = tmp_path / "ok"
    ok_dir.mkdir()
    ok_launcher = FakeLauncher(FAKE_LLAMA_LOAD_MS="100", FAKE_LLAMA_REPLY_DELAY_MS="0")
    ok_evaluator, _ = make_evaluator(
        ok_dir,
        ok_launcher,
        gpus=[],
        device="cpu",
        startup_timeout_ms=5000,
        request_timeout_ms=5000,
    )
    reply = ok_evaluator.run(ModelRole.AI1, ask_and_settle, budget_ms=5000)
    assert isinstance(reply, dict) and "choices" in reply
