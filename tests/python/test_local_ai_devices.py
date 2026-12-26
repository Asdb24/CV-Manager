"""GPU devices for the local models: what a runtime lists, the probe that admits a device, and
how the supervisor picks one per batch and falls back (docs/design/GPU_DEVICE.md). No test
loads a real model: the stand-in llama-server plays every device."""

from __future__ import annotations

import dataclasses
import json
import subprocess
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from cv_api.ai_assessments import AiJobRunner
from cv_foundation.settings import LocalAISettings, Settings
from cv_worker.local_ai import qualification
from cv_worker.local_ai import supervisor as supervisor_module
from cv_worker.local_ai.backends import gpu_backends
from cv_worker.local_ai.devices import (
    DEVICE_FILE,
    Device,
    DeviceInUse,
    GpuKind,
    ProbeAnswer,
    Provenance,
    parse_devices,
    probe_matches,
    read_device_in_use,
)
from cv_worker.local_ai.manifest import LocalAIManifest
from cv_worker.local_ai.supervisor import (
    GpuBackend,
    LocalAIError,
    LocalAIPaths,
    ModelFile,
    ModelRole,
    StopSignal,
    Supervisor,
    popen_launcher,
    runtime_devices,
    server_options,
)
from pydantic import ValidationError
from test_ai_check import draft_of
from test_local_ai_manifest import PROMPTS, local_ai, manifest_document, raw_config
from test_local_ai_manifest import roots as roots  # noqa: F401 - a pytest fixture
from test_local_ai_supervisor import PYTHON, SYSTEMONE, FakeLauncher, chat, option

ROOT = Path(__file__).resolve().parents[2]
MIB = 1024 * 1024
# What the stand-in answers to SYSTEMONE ("good" scenario).
EXPECTED = ProbeAnswer(
    question="level",
    choice="4",
    probabilities={"1": 0.05, "2": 0.05, "3": 0.10, "4": 0.75, "5": 0.05},
)
CPU = Provenance(runtime_tag="b11681", manifest_digest="0" * 64, backend="cpu", device=None)


def settings(**changes: Any) -> LocalAISettings:
    raw = json.loads((ROOT / "infra/config/test.json").read_text(encoding="utf-8"))["local_ai"]
    return LocalAISettings.model_validate(
        {**raw, "startup_timeout_ms": 20000, "vram_headroom_bytes": MIB, **changes}
    )


def model_paths(root: Path, name: str) -> LocalAIPaths:
    runtime = root / name
    runtime.mkdir()
    (runtime / "server.exe").write_bytes(b"never started")
    models: dict[ModelRole, ModelFile] = {}
    for role in ModelRole:
        path = root / f"{role.value}.gguf"
        if not path.exists():
            path.write_bytes(b"synthetic model")
        models[role] = ModelFile(path=path, bytes=16)
    logs = root / f"{name}-logs"
    return LocalAIPaths(server=runtime / "server.exe", models=models, log_root=logs)


def lister(*rounds: list[Device]) -> Callable[[Path, StopSignal], list[Device]]:
    """Each call returns the next round of devices; the last round repeats."""
    calls: list[int] = []

    def devices(_server: Path, _stop: StopSignal) -> list[Device]:
        calls.append(1)
        return list(rounds[min(len(calls), len(rounds)) - 1])

    devices.calls = calls  # type: ignore[attr-defined]
    return devices


def gpu(
    tmp_path: Path, kind: GpuKind, devices: Callable[[Path, StopSignal], list[Device]]
) -> GpuBackend:
    return GpuBackend(
        kind=kind,
        paths=model_paths(tmp_path, f"runtime-{kind}"),
        probe_request=SYSTEMONE,
        probe=EXPECTED,
        provenance=Provenance(
            runtime_tag=f"b11681-{kind}", manifest_digest="1" * 64, backend=kind, device=None
        ),
        list_devices=devices,
    )


def device(name: str, free_mib: int = 4096) -> Device:
    return Device(id=name, name=f"GPU {name}", total_mib=8192, free_mib=free_mib)


@pytest.fixture
def cpu_paths(tmp_path: Path) -> LocalAIPaths:
    return model_paths(tmp_path, "runtime-cpu")


def started_on(launcher: FakeLauncher) -> list[tuple[str, str, str | None]]:
    """(model file stem, -ngl, -dev) of every process started, in order."""
    return [
        (
            Path(option(argv, "-m")).stem,
            option(argv, "-ngl"),
            option(argv, "-dev") if "-dev" in argv else None,
        )
        for argv, _ in launcher.calls
    ]


# --- What a runtime lists, and the probe answer ---


def test_parse_devices_reads_cuda_and_vulkan_listings() -> None:
    listing = (
        "Available devices:\n"
        "  Vulkan0: AMD Radeon 780M Graphics (8086 MiB, 7681 MiB free)\n"
        "  Vulkan1: NVIDIA GeForce RTX 4060 Laptop GPU (7956 MiB, 7188 MiB free)\n"
    )
    assert parse_devices(listing) == [
        Device(id="Vulkan0", name="AMD Radeon 780M Graphics", total_mib=8086, free_mib=7681),
        Device(
            id="Vulkan1", name="NVIDIA GeForce RTX 4060 Laptop GPU", total_mib=7956, free_mib=7188
        ),
    ]
    cuda = "  CUDA0: NVIDIA GeForce RTX 4060 Laptop GPU (8187 MiB, 7106 MiB free)"
    assert [d.id for d in parse_devices(cuda)] == ["CUDA0"]
    # A CPU build, or a CUDA build without its cudart libraries, lists none.
    assert parse_devices("Available devices:\n  (none)\n") == []
    assert parse_devices("error: something else") == []


def test_probe_matches_needs_the_same_choice_within_the_tolerance() -> None:
    def body(choice: str, **moved: float) -> dict[str, object]:
        probabilities = {**EXPECTED.probabilities, **moved}
        return {"answers": {"level": {"choice": choice, "probabilities": probabilities}}}

    assert probe_matches(EXPECTED, body("4"), 0.01)
    assert probe_matches(EXPECTED, body("4", **{"4": 0.745, "3": 0.105}), 0.01)
    assert not probe_matches(EXPECTED, body("4", **{"4": 0.70, "3": 0.15}), 0.01)
    assert not probe_matches(EXPECTED, body("3"), 0.01)
    assert not probe_matches(EXPECTED, {"answers": {}}, 0.01)
    assert not probe_matches(EXPECTED, {"answers": {"level": {"choice": "4"}}}, 0.01)


# --- Server options and the qualification digest of each backend ---


def test_cpu_options_are_unchanged_and_a_gpu_offloads_every_layer() -> None:
    s = settings()
    backends: tuple[GpuKind, ...] = ("cuda", "vulkan")
    for role in ModelRole:
        cpu = server_options(s, role)
        assert cpu == server_options(s, role, "cpu")
        assert cpu[cpu.index("-ngl") + 1] == "0" and "-dev" not in cpu
        for backend in backends:
            offloaded = server_options(s, role, backend)
            layers = offloaded.index("-ngl") + 1
            assert offloaded[layers] == "99"
            assert offloaded[:layers] + offloaded[layers + 1 :] == cpu[:layers] + cpu[layers + 1 :]


def test_each_backend_has_its_own_qualification_digests() -> None:
    s = settings()
    cpu = qualification.prompt_digests(s)
    assert qualification.prompt_digests(s, "cpu") == cpu
    cuda, vulkan = (qualification.prompt_digests(s, b) for b in ("cuda", "vulkan"))
    assert cuda != cpu and vulkan != cpu
    # The device name (-dev CUDA0) belongs to one machine and is not part of the digest.
    assert cuda == vulkan


def test_settings_default_to_cpu() -> None:
    s = settings()
    assert s.device == "cpu"
    with pytest.raises(ValueError):
        settings(device="npu")


# --- Picking a device per batch ---


def test_auto_picks_the_first_gpu_that_passes_the_probe(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    launcher = FakeLauncher()
    cuda = gpu(tmp_path, "cuda", lister([device("CUDA0")]))
    supervisor = Supervisor(
        settings(device="auto"), cpu_paths, launcher, gpus=[cuda], provenance=CPU
    )
    with supervisor.batch():
        with supervisor.model(ModelRole.AI1):
            pass
        with supervisor.model(ModelRole.AI2):
            pass
    # The probe runs d1 on the device, then the batch runs both models there.
    assert started_on(launcher) == [
        ("ai2", "99", "CUDA0"),
        ("ai1", "99", "CUDA0"),
        ("ai2", "99", "CUDA0"),
    ]
    assert all(Path(argv[0]).parent.name == "runtime-cuda" for argv, _ in launcher.calls)
    assert supervisor.provenance == cuda.provenance.model_copy(update={"device": "CUDA0"})
    # A report written after the batch states the options it ran with.
    after = supervisor.current_argv(ModelRole.AI1)
    assert option(after, "-ngl") == "99" and option(after, "-dev") == "CUDA0"
    assert supervisor.last_run is not None and supervisor.last_run.backend == "cuda"
    # The choice is remembered: the next batch probes nothing.
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-1] == ("ai1", "99", "CUDA0") and len(launcher.calls) == 4
    assert launcher.all_exited()


def test_a_device_slower_than_the_bar_is_not_admitted(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    # Vulkan0 answers like an integrated GPU (1.5 s); Vulkan1 like a discrete one.
    launcher = FakeLauncher(FAKE_LLAMA_DEVICE_SLOW="Vulkan0")
    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0"), device("Vulkan1")]))
    supervisor = Supervisor(
        settings(device="auto", probe_max_ms=800), cpu_paths, launcher, gpus=[vulkan]
    )
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher) == [
        ("ai2", "99", "Vulkan0"),
        ("ai2", "99", "Vulkan1"),
        ("ai1", "99", "Vulkan1"),
    ]
    assert supervisor.provenance is not None and supervisor.provenance.device == "Vulkan1"


def test_the_fastest_admitted_device_of_a_backend_is_picked(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    # A Vulkan build lists the integrated GPU first; both pass, the discrete one is faster.
    launcher = FakeLauncher(FAKE_LLAMA_DEVICE_SLOW="Vulkan0", FAKE_LLAMA_SLOW_MS="300")
    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0"), device("Vulkan1")]))
    supervisor = Supervisor(settings(device="auto"), cpu_paths, launcher, gpus=[vulkan])
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-1] == ("ai1", "99", "Vulkan1")
    assert [(a.device, a.admitted) for a in supervisor.admissions] == [
        ("Vulkan0", True),
        ("Vulkan1", True),
    ]
    # Alone, the integrated GPU is used: any GPU that passes beats the CPU (owner, 05/12/2026).
    alone = FakeLauncher(FAKE_LLAMA_DEVICE_SLOW="Vulkan0", FAKE_LLAMA_SLOW_MS="300")
    (tmp_path / "alone").mkdir()
    integrated = gpu(tmp_path / "alone", "vulkan", lister([device("Vulkan0")]))
    only = Supervisor(settings(device="auto"), cpu_paths, alone, gpus=[integrated])
    with only.batch(), only.model(ModelRole.AI1):
        pass
    assert started_on(alone)[-1] == ("ai1", "99", "Vulkan0")


def test_a_device_whose_answer_changes_from_one_ask_to_the_next_is_not_admitted(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    # Within the tolerance of the measured answer, but not the same twice in a row: a CV scored
    # twice there would not get the same result (owner, 05/12/2026).
    launcher = FakeLauncher(FAKE_LLAMA_DEVICE_JITTER="Vulkan0")
    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0")]))
    supervisor = Supervisor(
        settings(device="auto"), cpu_paths, launcher, gpus=[vulkan], provenance=CPU
    )
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher) == [("ai2", "99", "Vulkan0"), ("ai1", "0", None)]
    [admission] = supervisor.admissions
    assert (admission.matched, admission.repeated, admission.admitted) == (True, False, False)
    assert supervisor.provenance == CPU


def test_a_device_with_another_answer_falls_back_to_cpu(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    launcher = FakeLauncher(FAKE_LLAMA_DEVICE_SKEW="CUDA0")
    cuda = gpu(tmp_path, "cuda", lister([device("CUDA0")]))
    supervisor = Supervisor(
        settings(device="auto"), cpu_paths, launcher, gpus=[cuda], provenance=CPU
    )
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher) == [("ai2", "99", "CUDA0"), ("ai1", "0", None)]
    assert Path(launcher.calls[-1][0][0]).parent.name == "runtime-cpu"
    assert supervisor.provenance == CPU


def test_a_device_that_cannot_start_or_has_too_little_vram_is_skipped(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    launcher = FakeLauncher(FAKE_LLAMA_DEVICE_FAIL="CUDA0")
    cuda = gpu(tmp_path, "cuda", lister([device("CUDA0")]))
    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0", free_mib=0)]))
    supervisor = Supervisor(
        settings(device="auto"), cpu_paths, launcher, gpus=[cuda, vulkan], provenance=CPU
    )
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    # CUDA0 exits at start; Vulkan0 is never started without the VRAM for d1.
    assert started_on(launcher) == [("ai2", "99", "CUDA0"), ("ai1", "0", None)]
    assert supervisor.provenance == CPU


def test_auto_tries_the_gpus_again_after_the_retry_time(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    # Without its charger the laptop has turned its GPU off; plugged in again, it is back.
    launcher = FakeLauncher()
    devices = lister([], [device("CUDA0")])
    cuda = gpu(tmp_path, "cuda", devices)
    now = [0.0]
    supervisor = Supervisor(
        settings(device="auto", gpu_retry_ms=600_000),
        cpu_paths,
        launcher,
        gpus=[cuda],
        provenance=CPU,
        clock=lambda: now[0],
    )
    for _ in range(2):
        with supervisor.batch(), supervisor.model(ModelRole.AI1):
            pass
    # Within the retry time the CPU is kept without asking the GPU build again.
    assert started_on(launcher) == [("ai1", "0", None), ("ai1", "0", None)]
    assert len(devices.calls) == 1  # type: ignore[attr-defined]
    now[0] += 601.0
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-2:] == [("ai2", "99", "CUDA0"), ("ai1", "99", "CUDA0")]
    assert supervisor.provenance is not None and supervisor.provenance.backend == "cuda"


def test_auto_moves_back_to_a_stronger_gpu_after_the_retry_time(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    # Unplugged, the laptop shows only its integrated GPU: Vulkan is picked. Plugged in again,
    # CUDA must win back once its retry time is over (Codex review of PR #31).
    launcher = FakeLauncher()
    cuda = gpu(tmp_path, "cuda", lister([], [device("CUDA0")]))
    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0")]))
    now = [0.0]
    supervisor = Supervisor(
        settings(device="auto", gpu_retry_ms=600_000),
        cpu_paths,
        launcher,
        gpus=[cuda, vulkan],
        clock=lambda: now[0],
    )
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-1] == ("ai1", "99", "Vulkan0")
    now[0] += 601.0
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-1] == ("ai1", "99", "CUDA0")
    # On the strongest backend with every device admitted, nothing is probed again.
    count = len(launcher.calls)
    now[0] += 601.0
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert len(launcher.calls) == count + 1


def test_a_gpu_that_crashed_during_a_request_is_left_out_by_the_next_batch(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    # The pipeline catches a crash to give the next CVs a new process (pipeline._turn), so the
    # crash never leaves the model block; the supervisor must still hear of it (Codex review of
    # PR #31).
    launcher = FakeLauncher(FAKE_LLAMA_CRASH_TEXT="crash-here")
    cuda = gpu(tmp_path, "cuda", lister([device("CUDA0")]))
    supervisor = Supervisor(
        settings(device="auto"), cpu_paths, launcher, gpus=[cuda], provenance=CPU
    )
    with supervisor.batch():
        with supervisor.model(ModelRole.AI1) as client:
            with pytest.raises(LocalAIError) as caught:
                client.post("/v1/chat/completions", chat("crash-here"), 30)
            assert caught.value.code == "AI_CRASHED"
        # The batch has run on CUDA0, so its next start stays there.
        with supervisor.model(ModelRole.AI1):
            pass
    assert started_on(launcher)[-2:] == [("ai1", "99", "CUDA0"), ("ai1", "99", "CUDA0")]
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-1] == ("ai1", "0", None) and supervisor.provenance == CPU


def test_a_first_start_vram_failure_raises_without_switching_batch(
    tmp_path: Path, cpu_paths: LocalAIPaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    # d1 fits the GPU and passes the probe, AI 1 does not fit: a batch never switches backend
    # inside model(), so the error goes up for SupervisedEvaluator to redo on the CPU.
    monkeypatch.setattr(supervisor_module, "available_memory_bytes", lambda: 64 * 1024**3)
    large = {
        ModelRole.AI1: cpu_paths.models[ModelRole.AI1].model_copy(update={"bytes": 3 * 1024**3}),
        ModelRole.AI2: cpu_paths.models[ModelRole.AI2],
    }
    launcher = FakeLauncher()
    cuda = gpu(tmp_path, "cuda", lister([device("CUDA0", free_mib=2048)]))
    cuda = dataclasses.replace(cuda, paths=cuda.paths.model_copy(update={"models": large}))
    supervisor = Supervisor(
        settings(device="auto", gpu_retry_ms=0, memory_headroom_bytes=0),
        cpu_paths.model_copy(update={"models": large}),
        launcher,
        gpus=[cuda],
        provenance=CPU,
    )
    with (
        pytest.raises(LocalAIError) as caught,
        supervisor.batch(),
        supervisor.model(ModelRole.AI1, deadline=time.monotonic() + 60),
    ):
        pass
    assert caught.value.code == "AI_DEVICE_UNAVAILABLE"
    assert started_on(launcher) == [("ai2", "99", "CUDA0")]
    assert supervisor.provenance == cuda.provenance.model_copy(update={"device": "CUDA0"})


def test_a_machine_short_of_ram_blames_no_card(
    tmp_path: Path, cpu_paths: LocalAIPaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    free = [0]
    monkeypatch.setattr(supervisor_module, "available_memory_bytes", lambda: free[0])
    launcher = FakeLauncher()
    cuda = gpu(tmp_path, "cuda", lister([device("CUDA0")]))
    supervisor = Supervisor(
        settings(device="auto", gpu_retry_ms=600_000),
        cpu_paths,
        launcher,
        gpus=[cuda],
        provenance=CPU,
        clock=lambda: 0.0,
    )
    # Too little RAM while the card is tried: the batch stops and the CPU is not settled on.
    with pytest.raises(LocalAIError) as caught, supervisor.batch():
        pass
    assert caught.value.code == "AI_MEMORY_UNAVAILABLE" and launcher.calls == []
    # RAM freed: the card runs at once. RAM gone again before AI 2: the card keeps its place.
    free[0] = 64 * 1024**3
    with supervisor.batch():
        with supervisor.model(ModelRole.AI1):
            pass
        free[0] = 0
        with pytest.raises(LocalAIError) as caught, supervisor.model(ModelRole.AI2):
            pass
    assert caught.value.code == "AI_MEMORY_UNAVAILABLE"
    free[0] = 64 * 1024**3
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher) == [
        ("ai2", "99", "CUDA0"),
        ("ai1", "99", "CUDA0"),
        ("ai1", "99", "CUDA0"),
    ]


def test_an_explicit_device_never_falls_back(tmp_path: Path, cpu_paths: LocalAIPaths) -> None:
    launcher = FakeLauncher()
    cuda = gpu(tmp_path, "cuda", lister([]))
    supervisor = Supervisor(settings(device="cuda"), cpu_paths, launcher, gpus=[cuda])
    with pytest.raises(LocalAIError) as caught, supervisor.batch():
        pass
    assert caught.value.code == "AI_DEVICE_UNAVAILABLE" and launcher.calls == []
    # Without a CUDA backend configured at all, the same.
    with (
        pytest.raises(LocalAIError) as caught,
        Supervisor(settings(device="cuda"), cpu_paths, launcher).batch(),
    ):
        pass
    assert caught.value.code == "AI_DEVICE_UNAVAILABLE"


def test_a_failed_first_start_raises_and_next_batch_picks_next_backend(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    # The probe sees enough VRAM; by the batch's first start another program has taken it.
    launcher = FakeLauncher()
    devices = lister([device("CUDA0")], [device("CUDA0")], [device("CUDA0", free_mib=0)])
    cuda = gpu(tmp_path, "cuda", devices)
    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0")]))
    now = [0.0]
    supervisor = Supervisor(
        settings(device="auto", gpu_retry_ms=600_000),
        cpu_paths,
        launcher,
        gpus=[cuda, vulkan],
        provenance=CPU,
        clock=lambda: now[0],
    )
    with pytest.raises(LocalAIError) as caught, supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert caught.value.code == "AI_DEVICE_UNAVAILABLE"
    assert started_on(launcher) == [("ai2", "99", "CUDA0")]
    # CUDA0 is left out from now on: the next batch picks Vulkan0 without probing CUDA0 again.
    with supervisor.batch(), supervisor.model(ModelRole.AI2):
        pass
    assert started_on(launcher) == [
        ("ai2", "99", "CUDA0"),
        ("ai2", "99", "Vulkan0"),
        ("ai2", "99", "Vulkan0"),
    ]
    assert supervisor.provenance == vulkan.provenance.model_copy(update={"device": "Vulkan0"})


def test_a_batch_that_has_run_on_a_gpu_never_switches(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    launcher = FakeLauncher()
    devices = lister(
        [device("CUDA0")], [device("CUDA0")], [device("CUDA0")], [device("CUDA0", free_mib=0)]
    )
    cuda = gpu(tmp_path, "cuda", devices)
    supervisor = Supervisor(
        settings(device="auto"), cpu_paths, launcher, gpus=[cuda], provenance=CPU
    )
    with supervisor.batch():
        with supervisor.model(ModelRole.AI1):
            pass
        # AI 1 ran on CUDA0: its proposals say so, so AI 2 must not run anywhere else.
        with pytest.raises(LocalAIError) as caught, supervisor.model(ModelRole.AI2):
            pass
    assert caught.value.code == "AI_DEVICE_UNAVAILABLE"
    assert started_on(launcher) == [("ai2", "99", "CUDA0"), ("ai1", "99", "CUDA0")]
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-1] == ("ai1", "0", None)


def test_outside_a_batch_and_with_device_cpu_models_run_on_the_cpu(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    launcher = FakeLauncher()
    devices = lister([device("CUDA0")])
    cuda = gpu(tmp_path, "cuda", devices)
    # The rubric assistant runs a model outside any batch: its digest pins the CPU options.
    auto = Supervisor(settings(device="auto"), cpu_paths, launcher, gpus=[cuda])
    with auto.model(ModelRole.AI1):
        pass
    cpu = Supervisor(settings(), cpu_paths, launcher, gpus=[cuda], provenance=CPU)
    with cpu.batch(), cpu.model(ModelRole.AI1):
        pass
    assert started_on(launcher) == [("ai1", "0", None), ("ai1", "0", None)]
    assert devices.calls == [] and cpu.provenance == CPU  # type: ignore[attr-defined]


# --- GPU manifests and the backends a configuration may use ---


def gpu_manifest(kind: str, **changes: Any) -> dict[str, Any]:
    s = LocalAISettings.model_validate(local_ai())
    return manifest_document(
        backend=kind,
        runtime_tag=f"b11681-{kind}",
        prompts=qualification.prompt_digests(s, kind),  # type: ignore[arg-type]
        probe=EXPECTED.model_dump(),
        **changes,
    )


@pytest.mark.parametrize(
    "document",
    [
        manifest_document(probe=EXPECTED.model_dump()),
        manifest_document(auto_select=True),
        manifest_document(backend="cuda"),
    ],
)
def test_a_cpu_manifest_has_no_probe_and_a_gpu_manifest_has_one(document: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        LocalAIManifest.model_validate(document)
    assert LocalAIManifest.model_validate(manifest_document()).backend == "cpu"
    assert LocalAIManifest.model_validate(gpu_manifest("cuda")).probe == EXPECTED


def configured(
    tmp_path: Path, roots: tuple[Path, Path], device: str, **manifests: dict[str, Any]
) -> Settings:
    raw = raw_config()
    raw["local_ai"]["device"] = device
    raw["dependencies"].update(runtime_root=str(roots[0]), model_root=str(roots[1]))
    backends: dict[str, dict[str, str]] = {}
    for kind, document in manifests.items():
        file = tmp_path / f"manifest-{kind}.json"
        file.write_text(json.dumps(document), encoding="utf-8")
        backends[kind] = {"model_manifest": str(file), "runtime_root": str(roots[0])}
    raw["dependencies"]["gpu_backends"] = backends
    return Settings.model_validate(raw)


def test_gpu_backends_keep_only_what_the_device_and_the_manifests_allow(
    tmp_path: Path, roots: tuple[Path, Path]
) -> None:
    log_root = tmp_path / "logs"
    cuda, vulkan = gpu_manifest("cuda"), gpu_manifest("vulkan", auto_select=True)

    def kinds(device: str, **manifests: dict[str, Any]) -> list[str]:
        found = gpu_backends(configured(tmp_path, roots, device, **manifests), log_root)
        return [backend.kind for backend in found]

    assert kinds("cpu", cuda=cuda, vulkan=vulkan) == []
    # Named outright, a backend runs whether or not "auto" may pick it.
    assert kinds("cuda", cuda=cuda, vulkan=vulkan) == ["cuda"]
    # "auto" takes only what its manifest allows, strongest first.
    assert kinds("auto", cuda=cuda, vulkan=vulkan) == ["vulkan"]
    assert kinds("auto", vulkan=vulkan, cuda={**cuda, "auto_select": True}) == ["cuda", "vulkan"]
    # Measured with other settings, of another backend, or unreadable: left out.
    stale = {**cuda, "prompts": dict(PROMPTS)}
    assert kinds("cuda", cuda=stale) == []
    assert kinds("cuda", cuda=gpu_manifest("vulkan")) == []
    assert kinds("cuda", cuda={"version": "other"}) == []
    found = gpu_backends(configured(tmp_path, roots, "cuda", cuda=cuda), log_root)
    assert found[0].provenance.runtime_tag == "b11681-cuda"
    assert found[0].probe == EXPECTED and found[0].probe_request == qualification.device_probe()


def test_a_proposal_records_the_build_its_batch_ran_on() -> None:
    made_on = Provenance(
        runtime_tag="b11681-cuda", manifest_digest="2" * 64, backend="cuda", device="CUDA0"
    )

    class Evaluator:
        def provenance(self) -> Provenance:
            return made_on

    runner = AiJobRunner.__new__(AiJobRunner)
    runner._evaluator = Evaluator()  # type: ignore[assignment]
    runner._runtime_tag, runner._manifest_digest = "b11681", "0" * 64
    outcome = runner._outcome(
        UUID(int=1), b"secret", draft_of({"python": (3, "MATCH", "SUPPORTED")})
    )
    assert outcome.proposal is not None
    assert (outcome.proposal["runtime_tag"], outcome.proposal["manifest_digest"]) == (
        "b11681-cuda",
        "2" * 64,
    )


# --- H3: bounded hangs, per-card memory, two-strike retirement ---


def test_listing_timeout_falls_back_to_cpu_and_retires_after_two_strikes(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    calls: list[int] = []

    def hanging_list(_server: Path, _stop: StopSignal) -> list[Device]:
        calls.append(1)
        raise LocalAIError("AI_START_TIMEOUT")

    launcher = FakeLauncher()
    vulkan = gpu(tmp_path, "vulkan", hanging_list)
    supervisor = Supervisor(
        settings(device="auto", gpu_retry_ms=0),
        cpu_paths,
        launcher,
        gpus=[vulkan],
        provenance=CPU,
    )
    # Strike 1 (retry_ms=0 expires immediately), strike 2 retires listing, batch 3 skips listing.
    for _ in range(3):
        with supervisor.batch(), supervisor.model(ModelRole.AI1):
            pass
    assert started_on(launcher) == [("ai1", "0", None)] * 3
    assert len(calls) == 2
    assert supervisor.provenance == CPU


def test_probe_timeout_is_bounded_and_retires_card_on_second_strike(
    tmp_path: Path, cpu_paths: LocalAIPaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(supervisor_module, "PROBE_ANSWERS_S", 0.2)
    launcher = FakeLauncher(FAKE_LLAMA_DEVICE_SLOW="Vulkan0", FAKE_LLAMA_SLOW_MS="600")
    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0")]))
    now = [0.0]
    supervisor = Supervisor(
        settings(device="auto", gpu_retry_ms=600_000),
        cpu_paths,
        launcher,
        gpus=[vulkan],
        provenance=CPU,
        clock=lambda: now[0],
    )
    started = time.monotonic()
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert time.monotonic() - started < 3.0
    assert started_on(launcher) == [("ai2", "99", "Vulkan0"), ("ai1", "0", None)]

    # Within retry time: CPU without re-probing.
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert len(launcher.calls) == 3

    # After retry time: tried a second time, times out again -> retired until a new Supervisor.
    now[0] += 601.0
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-2:] == [("ai2", "99", "Vulkan0"), ("ai1", "0", None)]

    now[0] += 601.0
    before = len(launcher.calls)
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert len(launcher.calls) == before + 1
    assert started_on(launcher)[-1] == ("ai1", "0", None)

    # A fresh Supervisor tries the card again.
    fresh = Supervisor(
        settings(device="auto", gpu_retry_ms=600_000),
        cpu_paths,
        launcher,
        gpus=[vulkan],
        provenance=CPU,
    )
    with fresh.batch(), fresh.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-2:] == [("ai2", "99", "Vulkan0"), ("ai1", "0", None)]


def test_gpu_server_that_never_becomes_healthy_falls_back_to_cpu(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    launcher = FakeLauncher(FAKE_LLAMA_DEVICE_SLOW_START="Vulkan0")
    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0")]))
    supervisor = Supervisor(
        settings(device="auto", startup_timeout_ms=900),
        cpu_paths,
        launcher,
        gpus=[vulkan],
        provenance=CPU,
    )
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    # Probe timed out once on Vulkan0, fell back to CPU, and batch 2 did not retry Vulkan0.
    assert started_on(launcher) == [
        ("ai2", "99", "Vulkan0"),
        ("ai1", "0", None),
        ("ai1", "0", None),
    ]
    assert supervisor.provenance == CPU


def test_request_timeout_stops_gpu_for_rest_of_batch_and_moves_next_batch_to_cpu(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    launcher = FakeLauncher(FAKE_LLAMA_DEVICE_CHAT_SLOW="CUDA0", FAKE_LLAMA_CHAT_DELAY_MS="700")
    cuda = gpu(tmp_path, "cuda", lister([device("CUDA0")]))
    supervisor = Supervisor(
        settings(device="auto"), cpu_paths, launcher, gpus=[cuda], provenance=CPU
    )
    with supervisor.batch():
        with supervisor.model(ModelRole.AI1) as client:
            with pytest.raises(LocalAIError) as caught:
                client.post("/v1/chat/completions", chat("Python"), 0.25)
            assert caught.value.code == "AI_TIMEOUT"
        calls_before = len(launcher.calls)
        with pytest.raises(LocalAIError) as blocked, supervisor.model(ModelRole.AI1):
            pass
        assert blocked.value.code == "AI_DEVICE_UNAVAILABLE"
        assert len(launcher.calls) == calls_before
    # Next batch runs on the CPU (card is on cooldown after strike 1).
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-1] == ("ai1", "0", None)


def test_a_crash_still_returns_to_the_gpu_after_retry_time(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    launcher = FakeLauncher(FAKE_LLAMA_CRASH_TEXT="crash-once")
    cuda = gpu(tmp_path, "cuda", lister([device("CUDA0")]))
    now = [0.0]
    supervisor = Supervisor(
        settings(device="auto", gpu_retry_ms=600_000),
        cpu_paths,
        launcher,
        gpus=[cuda],
        provenance=CPU,
        clock=lambda: now[0],
    )
    with supervisor.batch(), supervisor.model(ModelRole.AI1) as client:
        with pytest.raises(LocalAIError) as caught:
            client.post("/v1/chat/completions", chat("crash-once"), 10)
        assert caught.value.code == "AI_CRASHED"
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-1] == ("ai1", "0", None)
    now[0] += 601.0
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-1] == ("ai1", "99", "CUDA0")


def test_explicit_cuda_timeout_raises_and_next_batch_tries_again(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    launcher = FakeLauncher(FAKE_LLAMA_DEVICE_CHAT_SLOW="CUDA0", FAKE_LLAMA_CHAT_DELAY_MS="700")
    cuda = gpu(tmp_path, "cuda", lister([device("CUDA0")]))
    supervisor = Supervisor(settings(device="cuda"), cpu_paths, launcher, gpus=[cuda])
    with supervisor.batch(), supervisor.model(ModelRole.AI1) as client:
        with pytest.raises(LocalAIError) as caught:
            client.post("/v1/chat/completions", chat("Python"), 0.25)
        assert caught.value.code == "AI_TIMEOUT"
    # Explicit devices never enter cooldown or retirement: the next batch tries CUDA0 again.
    with supervisor.batch(), supervisor.model(ModelRole.AI2):
        pass
    assert started_on(launcher)[-1] == ("ai2", "99", "CUDA0")


def test_two_vulkan_cards_integrated_probe_timeout_keeps_discrete_card(
    tmp_path: Path, cpu_paths: LocalAIPaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(supervisor_module, "PROBE_ANSWERS_S", 0.15)
    launcher = FakeLauncher(FAKE_LLAMA_DEVICE_SLOW="Vulkan0", FAKE_LLAMA_SLOW_MS="600")
    cards = [
        Device(id="Vulkan0", name="AMD Radeon 780M", total_mib=8192, free_mib=4096),
        Device(id="Vulkan1", name="NVIDIA RTX 4060", total_mib=8192, free_mib=6000),
    ]
    vulkan = gpu(tmp_path, "vulkan", lister(cards))
    supervisor = Supervisor(
        settings(device="auto"), cpu_paths, launcher, gpus=[vulkan], provenance=CPU
    )
    for _ in range(2):
        with supervisor.batch():
            with supervisor.model(ModelRole.AI1):
                pass
            with supervisor.model(ModelRole.AI2):
                pass
    assert started_on(launcher) == [
        ("ai2", "99", "Vulkan0"),
        ("ai2", "99", "Vulkan1"),
        ("ai1", "99", "Vulkan1"),
        ("ai2", "99", "Vulkan1"),
        ("ai1", "99", "Vulkan1"),
        ("ai2", "99", "Vulkan1"),
    ]


def test_two_vulkan_cards_integrated_probe_crash_keeps_discrete_card(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    launcher = FakeLauncher(FAKE_LLAMA_DEVICE_CRASH="Vulkan0")
    cards = [
        Device(id="Vulkan0", name="AMD Radeon 780M", total_mib=8192, free_mib=4096),
        Device(id="Vulkan1", name="NVIDIA RTX 4060", total_mib=8192, free_mib=6000),
    ]
    vulkan = gpu(tmp_path, "vulkan", lister(cards))
    supervisor = Supervisor(
        settings(device="auto"), cpu_paths, launcher, gpus=[vulkan], provenance=CPU
    )
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-1] == ("ai1", "99", "Vulkan1")
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-1] == ("ai1", "99", "Vulkan1")


def test_card_id_belonging_to_different_card_at_start_raises_and_drops_card(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    launcher = FakeLauncher()
    discrete = Device(id="Vulkan0", name="NVIDIA RTX 4060", total_mib=8192, free_mib=6000)
    integrated = Device(id="Vulkan0", name="AMD Radeon 780M", total_mib=8192, free_mib=6000)
    # Round 1: _admit listing; round 2: probe VRAM check; round 3: batch AI 1 VRAM check sees
    # same id Vulkan0 but now pointing at a different card; round 4: next batch listing sees none.
    vulkan = gpu(tmp_path, "vulkan", lister([discrete], [discrete], [integrated], []))
    supervisor = Supervisor(
        settings(device="auto"), cpu_paths, launcher, gpus=[vulkan], provenance=CPU
    )
    with pytest.raises(LocalAIError) as caught, supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert caught.value.code == "AI_DEVICE_UNAVAILABLE"
    # Only the probe started on Vulkan0 (discrete); AI 1 never started on the unprobed card.
    assert started_on(launcher) == [("ai2", "99", "Vulkan0")]
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher) == [("ai2", "99", "Vulkan0"), ("ai1", "0", None)]
    assert supervisor.provenance == CPU


@pytest.mark.parametrize("refused_first", [True, False])
def test_two_cards_with_equal_name_one_refused_keeps_working_twin_across_batches(
    tmp_path: Path, cpu_paths: LocalAIPaths, refused_first: bool
) -> None:
    launcher = FakeLauncher()
    low_id, free_id = ("Vulkan0", "Vulkan1") if refused_first else ("Vulkan1", "Vulkan0")
    low = Device(id=low_id, name="NVIDIA RTX 4060", total_mib=8192, free_mib=0)
    free = Device(id=free_id, name="NVIDIA RTX 4060", total_mib=8192, free_mib=6000)
    cards = [low, free] if refused_first else [free, low]
    now = [0.0]
    vulkan = gpu(tmp_path, "vulkan", lister(cards))
    supervisor = Supervisor(
        settings(device="auto", gpu_retry_ms=600_000),
        cpu_paths,
        launcher,
        gpus=[vulkan],
        provenance=CPU,
        clock=lambda: now[0],
    )

    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher) == [("ai2", "99", free_id), ("ai1", "99", free_id)]
    assert supervisor.provenance == vulkan.provenance.model_copy(update={"device": free_id})

    # Following batch (within retry time): keeps the working twin without falling back to CPU.
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-1] == ("ai1", "99", free_id)
    assert len(launcher.calls) == 3

    # After retry time: re-probed, same working twin still admitted and kept.
    now[0] += 601.0
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-2:] == [("ai2", "99", free_id), ("ai1", "99", free_id)]
    assert supervisor.provenance == vulkan.provenance.model_copy(update={"device": free_id})


@pytest.mark.parametrize("refused_first", [True, False])
def test_two_cards_with_equal_name_one_probe_timeout_keeps_working_twin(
    tmp_path: Path,
    cpu_paths: LocalAIPaths,
    monkeypatch: pytest.MonkeyPatch,
    refused_first: bool,
) -> None:
    monkeypatch.setattr(supervisor_module, "PROBE_ANSWERS_S", 0.15)
    slow_id, fast_id = ("Vulkan0", "Vulkan1") if refused_first else ("Vulkan1", "Vulkan0")
    launcher = FakeLauncher(FAKE_LLAMA_DEVICE_SLOW=slow_id, FAKE_LLAMA_SLOW_MS="600")
    slow = Device(id=slow_id, name="NVIDIA RTX 4060", total_mib=8192, free_mib=6000)
    fast = Device(id=fast_id, name="NVIDIA RTX 4060", total_mib=8192, free_mib=6000)
    cards = [slow, fast] if refused_first else [fast, slow]
    now = [0.0]
    vulkan = gpu(tmp_path, "vulkan", lister(cards))
    supervisor = Supervisor(
        settings(device="auto", gpu_retry_ms=600_000),
        cpu_paths,
        launcher,
        gpus=[vulkan],
        provenance=CPU,
        clock=lambda: now[0],
    )

    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-1] == ("ai1", "99", fast_id)

    before = len(launcher.calls)
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[before:] == [("ai1", "99", fast_id)]


def test_process_ignoring_kill_returns_within_grace_and_next_batch_runs_on_cpu(
    tmp_path: Path, cpu_paths: LocalAIPaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(supervisor_module, "TERMINATE_GRACE_S", 0.1)
    real_launcher = FakeLauncher()
    stuck_children: list[subprocess.Popen[bytes]] = []
    stubborn_pids: set[int] = set()
    real_owner = supervisor_module.listener_owned_by
    monkeypatch.setattr(
        supervisor_module,
        "listener_owned_by",
        lambda pid, port: False if pid in stubborn_pids else real_owner(pid, port),
    )

    class StubbornProcess:
        def __init__(self, inner: subprocess.Popen[bytes]) -> None:
            self._inner = inner
            self.pid = inner.pid
            self.killed = False
            self.waits: list[float | None] = []

        def poll(self) -> int | None:
            return None

        def terminate(self) -> None:
            return None

        def kill(self) -> None:
            self.killed = True

        def wait(self, timeout: float | None = None) -> int:
            self.waits.append(timeout)
            assert timeout is not None and timeout <= 0.15
            raise subprocess.TimeoutExpired("stubborn", timeout)

    stubborn: list[StubbornProcess] = []

    def launcher(argv: list[str], env: dict[str, str]) -> subprocess.Popen[bytes]:
        if "-dev" in argv and Path(option(argv, "-m")).stem == "ai1":
            inner = popen_launcher(
                [PYTHON, "-I", str(ROOT / "tests/fakes/fake_llama_server.py"), *argv[1:]],
                {**env, "FAKE_LLAMA_SCENARIO": "good"},
            )
            stuck_children.append(inner)
            stubborn_pids.add(inner.pid)
            wrapped = StubbornProcess(inner)
            stubborn.append(wrapped)
            return wrapped  # type: ignore[return-value]
        return real_launcher(argv, env)

    vulkan = gpu(tmp_path, "vulkan", lister([device("Vulkan0")]))
    supervisor = Supervisor(
        settings(device="auto"),
        cpu_paths,
        launcher,
        gpus=[vulkan],
        provenance=CPU,
    )
    try:
        started = time.monotonic()
        with (
            pytest.raises(LocalAIError) as caught,
            supervisor.batch(),
            supervisor.model(ModelRole.AI1),
        ):
            pass
        elapsed = time.monotonic() - started
        assert caught.value.code == "AI_CRASHED"
        assert stubborn and stubborn[0].killed
        assert len(stubborn[0].waits) == 2
        assert elapsed < 5.0
        with supervisor.batch(), supervisor.model(ModelRole.AI1) as client:
            client.post("/tokenize", {"content": "ok"}, 5)
        assert supervisor.provenance == CPU
        assert started_on(real_launcher)[-1] == ("ai1", "0", None)
    finally:
        for child in stuck_children:
            child.kill()
            child.wait(5)


def test_listing_process_ignoring_kill_returns_within_limit(
    cpu_paths: LocalAIPaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(supervisor_module, "LIST_DEVICES_TIMEOUT_S", 0.1)
    monkeypatch.setattr(supervisor_module, "TERMINATE_GRACE_S", 0.1)
    real_popen = subprocess.Popen
    created: list[tuple[subprocess.Popen[bytes], Callable[[], None]]] = []
    kills: list[int] = []

    def fake_popen(_argv: Any, **kwargs: Any) -> subprocess.Popen[bytes]:
        kwargs["cwd"] = Path(PYTHON).parent
        proc: subprocess.Popen[bytes] = real_popen(
            [PYTHON, "-I", "-c", "import time; time.sleep(15)"], **kwargs
        )
        real_kill = proc.kill

        def ignore_kill() -> None:
            kills.append(proc.pid)

        monkeypatch.setattr(proc, "kill", ignore_kill)
        created.append((proc, real_kill))
        return proc

    monkeypatch.setattr(subprocess, "Popen", fake_popen)
    started = time.monotonic()
    try:
        with pytest.raises(LocalAIError) as caught:
            runtime_devices(cpu_paths.server, StopSignal())
        elapsed = time.monotonic() - started
        assert caught.value.code == "AI_START_TIMEOUT"
        assert elapsed < 3.0
        assert created and kills == [created[0][0].pid]
        assert created[0][0].poll() is None
    finally:
        for proc, real_kill in created:
            real_kill()
            proc.communicate(timeout=5)


def test_stop_interrupts_device_listing_during_admit_without_blaming_card(
    tmp_path: Path, cpu_paths: LocalAIPaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    real_popen = subprocess.Popen
    created: list[subprocess.Popen[bytes]] = []

    def fake_popen(_argv: Any, **kwargs: Any) -> subprocess.Popen[bytes]:
        kwargs["cwd"] = Path(PYTHON).parent
        proc: subprocess.Popen[bytes] = real_popen(
            [PYTHON, "-I", "-c", "import time; time.sleep(15)"], **kwargs
        )
        created.append(proc)
        return proc

    monkeypatch.setattr(subprocess, "Popen", fake_popen)
    vulkan_preflight: list[ModelRole] = []

    def record_vulkan_preflight(role: ModelRole, _stop: StopSignal) -> None:
        vulkan_preflight.append(role)

    vulkan_listed = lister([device("Vulkan0")])
    cuda = gpu(tmp_path, "cuda", runtime_devices)
    vulkan = dataclasses.replace(
        gpu(tmp_path, "vulkan", vulkan_listed),
        preflight=record_vulkan_preflight,
    )
    supervisor = Supervisor(
        settings(device="auto"),
        cpu_paths,
        FakeLauncher(),
        gpus=[cuda, vulkan],
        provenance=CPU,
    )
    timer = threading.Timer(0.2, supervisor.stop)
    timer.start()
    started = time.monotonic()
    try:
        with pytest.raises(LocalAIError) as caught, supervisor.batch():
            pass
        elapsed = time.monotonic() - started
        assert caught.value.code == "AI_INTERRUPTED"
        assert elapsed < 2.0
        assert created and created[0].poll() is not None
        assert vulkan_preflight == []
        assert vulkan_listed.calls == []  # type: ignore[attr-defined]
        assert not supervisor._devices.is_out("cuda", None)
        assert not supervisor._devices.is_out("vulkan", None)
    finally:
        timer.cancel()
        for proc in created:
            if proc.poll() is None:
                proc.kill()
                proc.wait(5)


def test_stop_interrupts_device_listing_during_model_start_without_launching(
    tmp_path: Path, cpu_paths: LocalAIPaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    real_popen = subprocess.Popen
    listing_calls = 0
    sleeping: list[subprocess.Popen[bytes]] = []
    timers: list[threading.Timer] = []
    cuda = gpu(tmp_path, "cuda", runtime_devices)
    launcher = FakeLauncher()
    supervisor = Supervisor(
        settings(device="auto"),
        cpu_paths,
        launcher,
        gpus=[cuda],
        provenance=CPU,
    )
    output = "Available devices:\\n  CUDA0: GPU CUDA0 (8192 MiB, 4096 MiB free)\\n"

    def fake_popen(argv: Any, **kwargs: Any) -> subprocess.Popen[bytes]:
        if "--list-devices" not in argv:
            launched: subprocess.Popen[bytes] = real_popen(argv, **kwargs)
            return launched
        nonlocal listing_calls
        listing_calls += 1
        kwargs["cwd"] = Path(PYTHON).parent
        if listing_calls <= 2:
            listed: subprocess.Popen[bytes] = real_popen(
                [PYTHON, "-I", "-c", f"print('{output}', end='')"], **kwargs
            )
            return listed
        proc: subprocess.Popen[bytes] = real_popen(
            [PYTHON, "-I", "-c", "import time; time.sleep(15)"], **kwargs
        )
        sleeping.append(proc)
        timer = threading.Timer(0.15, supervisor.stop)
        timers.append(timer)
        timer.start()
        return proc

    monkeypatch.setattr(subprocess, "Popen", fake_popen)
    try:
        with supervisor.batch():
            calls_before = len(launcher.calls)
            started = time.monotonic()
            with pytest.raises(LocalAIError) as caught, supervisor.model(ModelRole.AI1):
                pass
            elapsed = time.monotonic() - started
        assert caught.value.code == "AI_INTERRUPTED"
        assert elapsed < 2.0
        assert len(launcher.calls) == calls_before
        assert sleeping and sleeping[0].poll() is not None
        assert not supervisor._devices.is_out("cuda", "CUDA0")
        assert not supervisor._devices.is_out("cuda", None)
    finally:
        for timer in timers:
            timer.cancel()
        for proc in sleeping:
            if proc.poll() is None:
                proc.kill()
                proc.wait(5)


def test_long_hash_before_probe_load_is_not_counted_as_card_hang(
    tmp_path: Path, cpu_paths: LocalAIPaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(supervisor_module, "PROBE_ANSWERS_S", 0.35)
    launcher = FakeLauncher()
    hashed: list[ModelRole] = []

    def slow_hash(role: ModelRole, _stop: StopSignal) -> None:
        hashed.append(role)
        # Sleep once inside probe_answer's `_run` (call #2, after `_admit`'s preflight):
        # longer than PROBE_ANSWERS_S, yet must not eat into the probe load or answer budget.
        if len(hashed) == 2:
            time.sleep(0.45)

    vulkan = dataclasses.replace(
        gpu(tmp_path, "vulkan", lister([device("Vulkan0")])), preflight=slow_hash
    )
    supervisor = Supervisor(
        settings(device="auto"),
        cpu_paths,
        launcher,
        gpus=[vulkan],
        provenance=CPU,
    )
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert supervisor.provenance is not None and supervisor.provenance.backend == "vulkan"
    assert started_on(launcher) == [("ai2", "99", "Vulkan0"), ("ai1", "99", "Vulkan0")]
    assert hashed.count(ModelRole.AI2) >= 2


# --- H5: device.json recording ---


def test_supervisor_writes_device_file_for_gpu_redo_and_ignores_unwritable_folder(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    launcher = FakeLauncher()
    card = Device(id="Vulkan0", name="NVIDIA RTX 4060", total_mib=8192, free_mib=6000)
    vulkan = gpu(tmp_path, "vulkan", lister([card]))
    supervisor = Supervisor(
        settings(device="auto"), cpu_paths, launcher, gpus=[vulkan], provenance=CPU
    )
    device_file = cpu_paths.log_root / DEVICE_FILE

    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert read_device_in_use(device_file) == DeviceInUse(backend="vulkan", name="NVIDIA RTX 4060")

    # Partial redo on CPU leaves device.json pointing at the GPU.
    with supervisor.batch(cpu=True), supervisor.model(ModelRole.AI1):
        pass
    assert read_device_in_use(device_file) == DeviceInUse(backend="vulkan", name="NVIDIA RTX 4060")

    # Full redo on CPU (`replaces=True`) updates device.json to CPU.
    with supervisor.batch(cpu=True, replaces=True), supervisor.model(ModelRole.AI1):
        pass
    assert read_device_in_use(device_file) == DeviceInUse(backend="cpu", name=None)

    # A device.json path that cannot be written (replaced by a directory) never fails a batch.
    device_file.unlink()
    device_file.mkdir()
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert read_device_in_use(device_file) is None
