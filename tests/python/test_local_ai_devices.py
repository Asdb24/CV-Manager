"""GPU devices for the local models: what a runtime lists, the probe that admits a device, and
how the supervisor picks one per batch and falls back (docs/design/GPU_DEVICE.md). No test
loads a real model: the stand-in llama-server plays every device."""

from __future__ import annotations

import dataclasses
import json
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
    Device,
    GpuKind,
    ProbeAnswer,
    Provenance,
    parse_devices,
    probe_matches,
)
from cv_worker.local_ai.manifest import LocalAIManifest
from cv_worker.local_ai.supervisor import (
    GpuBackend,
    LocalAIError,
    LocalAIPaths,
    ModelFile,
    ModelRole,
    Supervisor,
    server_options,
)
from pydantic import ValidationError
from test_ai_check import draft_of
from test_local_ai_manifest import PROMPTS, local_ai, manifest_document, raw_config
from test_local_ai_manifest import roots as roots  # noqa: F401 - a pytest fixture
from test_local_ai_supervisor import SYSTEMONE, FakeLauncher, chat, option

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


def lister(*rounds: list[Device]) -> Callable[[Path], list[Device]]:
    """Each call returns the next round of devices; the last round repeats."""
    calls: list[int] = []

    def devices(server: Path) -> list[Device]:
        calls.append(1)
        return list(rounds[min(len(calls), len(rounds)) - 1])

    devices.calls = calls  # type: ignore[attr-defined]
    return devices


def gpu(tmp_path: Path, kind: GpuKind, devices: Callable[[Path], list[Device]]) -> GpuBackend:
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
    supervisor = Supervisor(
        settings(device="auto", gpu_retry_ms=3000),
        cpu_paths,
        launcher,
        gpus=[cuda],
        provenance=CPU,
    )
    for _ in range(2):
        with supervisor.batch(), supervisor.model(ModelRole.AI1):
            pass
    # Within the retry time the CPU is kept without asking the GPU build again.
    assert started_on(launcher) == [("ai1", "0", None), ("ai1", "0", None)]
    assert len(devices.calls) == 1  # type: ignore[attr-defined]
    time.sleep(3.2)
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
    supervisor = Supervisor(
        settings(device="auto", gpu_retry_ms=3000), cpu_paths, launcher, gpus=[cuda, vulkan]
    )
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-1] == ("ai1", "99", "Vulkan0")
    time.sleep(3.2)
    with supervisor.batch(), supervisor.model(ModelRole.AI1):
        pass
    assert started_on(launcher)[-1] == ("ai1", "99", "CUDA0")
    # On the strongest backend with every device admitted, nothing is probed again.
    count = len(launcher.calls)
    time.sleep(3.2)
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


def test_a_fallback_never_tries_a_backend_twice_even_without_a_retry_time(
    tmp_path: Path, cpu_paths: LocalAIPaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    # d1 fits the GPU and passes the probe, AI 1 does not fit; with gpu_retry_ms 0 the failure
    # expires at once, yet the fallback must go on to the CPU (Codex review of PR #31).
    # The 3 GiB model's CPU start checks free RAM; the machine running the tests may be busy.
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
    with supervisor.batch(), supervisor.model(ModelRole.AI1, deadline=time.monotonic() + 60):
        pass
    assert started_on(launcher) == [("ai2", "99", "CUDA0"), ("ai1", "0", None)]
    assert supervisor.provenance == CPU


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


def test_a_failed_first_start_falls_back_before_the_batch_has_run(
    tmp_path: Path, cpu_paths: LocalAIPaths
) -> None:
    # The probe sees enough VRAM; by the batch's first start another program has taken it.
    launcher = FakeLauncher()
    devices = lister([device("CUDA0")], [device("CUDA0")], [device("CUDA0", free_mib=0)])
    cuda = gpu(tmp_path, "cuda", devices)
    supervisor = Supervisor(
        settings(device="auto"), cpu_paths, launcher, gpus=[cuda], provenance=CPU
    )
    with supervisor.batch():
        with supervisor.model(ModelRole.AI1):
            pass
    assert started_on(launcher) == [("ai2", "99", "CUDA0"), ("ai1", "0", None)]
    assert supervisor.provenance == CPU
    # CUDA is left out from now on: no probe in the next batch.
    with supervisor.batch(), supervisor.model(ModelRole.AI2):
        pass
    assert started_on(launcher)[-1] == ("ai2", "0", None) and len(launcher.calls) == 3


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
    assert caught.value.code == "AI_MEMORY_UNAVAILABLE"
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
