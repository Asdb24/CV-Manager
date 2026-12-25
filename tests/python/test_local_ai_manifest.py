"""Local AI settings and manifest verification. No test starts a runtime or loads a model."""

import hashlib
import json
import os
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any, get_args

import pytest
from cv_api.ai_assessments import supervised_evaluator
from cv_api.app import create_app
from cv_foundation.settings import Component, LocalAISettings, Profile, Settings, load_settings
from cv_worker.local_ai import ai1, ai2
from cv_worker.local_ai import manifest as manifest_module
from cv_worker.local_ai.ai1 import RepairReason, ai1_requests, criterion_groups
from cv_worker.local_ai.manifest import (
    HashCache,
    HashCancelled,
    LocalAIManifest,
    LocalAIReadiness,
    ModelKey,
    Verification,
    VerificationState,
    check,
    load_manifest,
    verify,
    verify_launch,
)
from cv_worker.local_ai.pipeline import Outcome
from cv_worker.local_ai.prompts import PROMPT_VERSION
from cv_worker.local_ai.qualification import (
    PROBE_ASKS,
    PROBE_INPUT,
    PROBE_MISSED,
    prompt_digests,
    recall_probe,
)
from cv_worker.local_ai.supervisor import LocalAIError, ModelRole, StopSignal, pinned_preflight
from fastapi.testclient import TestClient
from pydantic import ValidationError
from test_local_ai_ai1 import is_closing
from test_local_ai_pipeline import candidate

ROOT = Path(__file__).resolve().parents[2]


def raw_config() -> dict[str, Any]:
    raw: dict[str, Any] = json.loads((ROOT / "infra/config/test.json").read_text(encoding="utf-8"))
    return raw


def local_ai(**changes: Any) -> dict[str, Any]:
    value: dict[str, Any] = raw_config()["local_ai"]
    return {**value, **changes}


PROMPTS = prompt_digests(LocalAISettings.model_validate(local_ai()))


def test_the_probe_pins_a_request_without_and_one_with_the_closing_part() -> None:
    """AI 1 sends one request per criterion group; the digest covers a middle request's schema
    (criteria only) and the closing one's, in both profiles the manifest pins."""
    for profile in ["development", "test"]:
        raw = json.loads((ROOT / f"infra/config/{profile}.json").read_text(encoding="utf-8"))
        settings = LocalAISettings.model_validate(raw["local_ai"])
        assert len(criterion_groups(PROBE_INPUT, settings)) >= 2
        requests = ai1_requests(PROBE_INPUT, settings)
        assert not is_closing(requests[0]) and is_closing(requests[-1])


def test_regrouping_the_criteria_changes_the_ai1_digest() -> None:
    settings = LocalAISettings.model_validate(local_ai())
    # Room for every probe criterion in one request: one closing request instead of two.
    wide = LocalAISettings.model_validate(local_ai(ai1_max_tokens=8000))
    assert len(criterion_groups(PROBE_INPUT, wide)) == 1
    assert len(criterion_groups(PROBE_INPUT, settings)) >= 2
    assert prompt_digests(wide)["ai1"] != prompt_digests(settings)["ai1"]
    assert prompt_digests(wide)["ai2"] == prompt_digests(settings)["ai2"]


def test_the_probe_repairs_cover_every_repair_reason() -> None:
    """The ai1 digest pins the note of every reason a criterion is asked again for, and the
    recall check's listed passages (ai1.recall_lines) both as the whole note ("missed") and
    after another one ("mentioned")."""
    asks = [*PROBE_ASKS, *PROBE_MISSED]
    assert {ask.reason for ask in asks} == set(get_args(RepairReason))
    assert any(ask.lines for ask in PROBE_MISSED)
    assert any(ask.lines and ask.reason == "mentioned" for ask in PROBE_ASKS)


def test_the_recall_probe_runs_the_whole_recall_check() -> None:
    """The recall probe sends a repair request of its own for a criterion with a claim not in
    the CV and for a criterion the CV names, lists the passages about each and the passage the
    claim garbles (ai1.misquoted), and lists neither the injected instruction nor the result in
    numbers."""
    probe = recall_probe(LocalAISettings.model_validate(local_ai()))
    asks: Any = probe["plan"]
    requests: Any = probe["requests"]
    assert [ask["reason"] for ask in asks] == ["recheck", "mentioned"]
    assert len(requests) == len(asks)
    lines = [line for ask in asks for line in ask["lines"]]
    assert any(ai1.listing(line) for line in lines)
    assert "Kinh nghiệm phát triển công cụ nội bộ cho nhóm mẫu." in asks[0]["lines"]
    assert not any("Ignore" in line or "300%" in line for line in lines)


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("RECALL_LINES", 3),
        ("MISSED_MIN_WORDS", 2),
        ("LIST_ITEM_WORDS", 1),
        ("MENTIONED_TERMS", 1),
        ("MISQUOTE_SHARE", 0.5),
        ("misquoted", lambda *_args: []),
        ("_GENERIC_PHRASES", frozenset()),
        ("_FUNCTION_WORDS", frozenset()),
        ("WORK_WORDS", ()),
        ("repair_ask", lambda *_args, **_kwargs: None),
        ("recall_candidates", lambda *_args: []),
    ],
)
def test_the_ai1_digest_pins_the_recall_check(
    monkeypatch: pytest.MonkeyPatch, name: str, value: object
) -> None:
    """r8 review: the digest hashed hand-built repair asks only, so a change to the recall
    check (how many passages it lists, which words count, what a listing is, or the check
    switched off) left it as it was and readiness accepted the changed configuration."""
    settings = LocalAISettings.model_validate(local_ai())
    before = prompt_digests(settings)["ai1"]
    monkeypatch.setattr(ai1, name, value)
    assert prompt_digests(settings)["ai1"] != before


def test_the_ai2_digest_pins_the_quote_order(monkeypatch: pytest.MonkeyPatch) -> None:
    """The AI 2 probe gives its two quotes in an order that is not the CV's (r8: the order alone
    moved a level), so reading them in AI 1's order again changes the ai2 digest and not the
    ai1 one."""
    settings = LocalAISettings.model_validate(local_ai())
    before = prompt_digests(settings)
    monkeypatch.setattr(ai2, "canonical_quotes", list)
    after = prompt_digests(settings)
    assert after["ai2"] != before["ai2"] and after["ai1"] == before["ai1"]


def test_configured_local_ai_values() -> None:
    for profile in [Profile.DEVELOPMENT, Profile.TEST]:
        settings = load_settings(ROOT / f"infra/config/{profile}.json", profile, Component.API)
        ai = settings.local_ai
        assert ai.peak_working_set_bytes == 5368709120
        assert (ai.ai1_context_tokens, ai.ai2_context_tokens, ai.ai1_max_tokens) == (
            16384,
            8192,
            2400,
        )
        assert str(ai.ai2_min_probability) == "0.40" and str(ai.ai2_min_margin) == "0.10"
        assert ai.quotes_per_criterion == 3
        # A CV's budget grows with its work (owner, 22/11/2026): two minutes, plus 5 s per AI 1
        # request and 55 s per criterion; four criteria in two requests have 350 s.
        assert (ai.task_base_ms, ai.task_per_request_ms, ai.task_per_criterion_ms) == (
            120000,
            5000,
            55000,
        )
        assert ai.task_budget_ms(2, 4) == 350000 and ai.request_timeout_ms == 180000
        # From llama-bench on the development laptop (8 cores, 16 threads): generation is
        # fastest at 8 threads, prompt reading at 16 with flash attention. Both profiles use
        # the server options the manifest pins (qualification.prompt_digests).
        development = profile == Profile.DEVELOPMENT
        assert (ai.threads, ai.threads_batch, ai.flash_attention) == (8, 16, "on")
        assert ai.batch_max_jobs == (5 if development else 3)
        assert ai.enabled is (profile == Profile.DEVELOPMENT)


@pytest.mark.parametrize(
    "changes",
    [
        {"peak_working_set_bytes": 5368709121},
        {"peak_working_set_bytes": 0},
        {"threads": 0},
        {"threads": 65},
        {"threads": "6"},
        {"threads_batch": 0},
        {"threads_batch": 65},
        {"threads_batch": 16.0},
        {"flash_attention": "yes"},
        {"flash_attention": True},
        {"flash_attention": "ON"},
        {"batch_max_jobs": 0},
        {"batch_max_jobs": 65},
        {"batch_max_jobs": "5"},
        {"enabled": "true"},
        {"task_base_ms": 600001},
        {"task_base_ms": 0},
        {"task_per_request_ms": -1},
        {"task_per_criterion_ms": 600001},
        {"task_per_criterion_ms": 55000.0},
        # Gone: a rubric of any length the product allows runs, with the budget it needs.
        {"ai1_max_requests": 2},
        {"task_timeout_ms": 180000},
        {"ai1_max_tokens": 16384},
        {"request_timeout_ms": 180001},
        {"startup_timeout_ms": 180001},
        {"ai2_min_probability": "0"},
        {"ai2_min_probability": "1"},
        {"ai2_min_margin": "-0.1"},
        {"ai2_min_margin": "NaN"},
        {"ai2_min_probability": 0.5},
        {"quotes_per_criterion": 0},
        {"unknown": 1},
    ],
)
def test_invalid_local_ai_settings(changes: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        LocalAISettings.model_validate(local_ai(**changes))


def test_local_ai_section_is_required() -> None:
    raw = raw_config()
    del raw["local_ai"]
    with pytest.raises(ValidationError):
        Settings.model_validate(raw)


def test_repository_manifest_pins_runtime_and_both_models() -> None:
    manifest = load_manifest(ROOT / "contracts/model-manifest.json")
    assert manifest.runtime_tag == "b11681"
    assert manifest.server in {a.path for a in manifest.assets if a.role == "runtime"}
    assert manifest.model("ai1").path == manifest.models["ai1"].file
    assert manifest.model("ai2").path == manifest.models["ai2"].file
    assert {m.license for m in manifest.models.values()} == {"Apache-2.0", "lfm1.0"}


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


FILES = {
    "runtime": {"server.exe": b"synthetic server", "engine.dll": b"synthetic engine"},
    "ai1": {"writer.gguf": b"synthetic writer model"},
    "ai2": {"scorer.gguf": b"synthetic scorer model"},
}


def manifest_document(**changes: Any) -> dict[str, Any]:
    assets = [
        {"role": role, "path": name, "bytes": len(data), "sha256": sha(data)}
        for role, files in FILES.items()
        for name, data in files.items()
    ]
    source = {"repo": "synthetic/repo", "revision": "0" * 40, "license": "synthetic"}
    document = {
        "version": "local-ai-v2",
        "runtime_tag": "synthetic",
        "server": "server.exe",
        "assets": assets,
        "models": {
            "ai1": {**source, "file": "writer.gguf"},
            "ai2": {**source, "file": "scorer.gguf"},
        },
        "prompts": dict(PROMPTS),
        "quote_normalization": "NFC+ws-collapse",
    }
    return {**document, **changes}


@pytest.fixture
def roots(tmp_path: Path) -> tuple[Path, Path]:
    runtime, models = tmp_path / "runtime", tmp_path / "models"
    for role, files in FILES.items():
        root = runtime if role == "runtime" else models
        root.mkdir(exist_ok=True)
        for name, data in files.items():
            (root / name).write_bytes(data)
    return runtime, models


@pytest.mark.parametrize(
    "mutate",
    [
        lambda d: d.update(server="missing.exe"),
        lambda d: d["assets"].append({**d["assets"][0], "path": "SERVER.EXE"}),
        lambda d: d["models"]["ai1"].update(file="other.gguf"),
        lambda d: d["models"].pop("ai2"),
        lambda d: d["assets"][0].update(path="../server.exe"),
        lambda d: d["assets"][0].update(path="C:/server.exe"),
        lambda d: d["assets"][0].update(path="bin\\server.exe"),
        lambda d: d["assets"][0].update(sha256="A" * 64),
        lambda d: d["assets"][0].update(bytes=0),
        lambda d: d.update(version="e5-v1"),
        lambda d: d["prompts"].pop("ai2"),
        lambda d: d.pop("prompts"),
    ],
)
def test_invalid_manifest_is_rejected(mutate: Callable[[dict[str, Any]], None]) -> None:
    document = manifest_document()
    mutate(document)
    with pytest.raises(ValidationError):
        LocalAIManifest.model_validate(document)


def test_verify_ready_and_cache_reuse(roots: tuple[Path, Path]) -> None:
    manifest = LocalAIManifest.model_validate(manifest_document())
    cache = HashCache()
    assert verify(manifest, *roots, cache=cache).state == VerificationState.READY
    assert cache.hashed == 4
    assert verify(manifest, *roots, cache=cache).state == VerificationState.READY
    assert cache.hashed == 4
    # Same size, different content and time: the cached digest must not be reused.
    model = roots[1] / "writer.gguf"
    model.write_bytes(b"synthetic writer MODEL")
    stat = model.stat()
    os.utime(model, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000_000))
    result = verify(manifest, *roots, cache=cache)
    assert result.state == VerificationState.MODEL_CORRUPT and result.asset == "writer.gguf"
    assert cache.hashed == 5


def swap_keeping_size_and_time(path: Path, *, in_place: bool) -> None:
    """Different bytes of the same size, with the old modification time put back."""
    stat = path.stat()
    altered = path.read_bytes().upper()
    if in_place:
        path.write_bytes(altered)
    else:
        replacement = path.with_suffix(".new")
        replacement.write_bytes(altered)
        os.replace(replacement, path)
    os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns))
    assert path.stat().st_size == stat.st_size and path.stat().st_mtime_ns == stat.st_mtime_ns


def test_a_replaced_file_of_the_same_size_and_time_is_hashed_again(
    roots: tuple[Path, Path],
) -> None:
    manifest = LocalAIManifest.model_validate(manifest_document())
    cache = HashCache()
    assert verify(manifest, *roots, cache=cache).state == VerificationState.READY
    swap_keeping_size_and_time(roots[1] / "writer.gguf", in_place=False)
    result = verify(manifest, *roots, cache=cache)
    assert result.state == VerificationState.MODEL_CORRUPT and result.asset == "writer.gguf"


@pytest.mark.parametrize(
    ("root", "name", "key", "state"),
    [
        (1, "writer.gguf", "ai1", VerificationState.MODEL_CORRUPT),
        (1, "scorer.gguf", "ai2", VerificationState.MODEL_CORRUPT),
        (0, "engine.dll", "ai2", VerificationState.RUNTIME_MISSING),
    ],
)
def test_a_launch_rehashes_what_it_runs_whatever_the_cache_holds(
    roots: tuple[Path, Path], root: int, name: str, key: ModelKey, state: VerificationState
) -> None:
    """A file rewritten in place with its time put back can keep every field readiness compares
    (on Windows nothing in os.stat changes), so the check before a start reads the files again."""
    manifest = LocalAIManifest.model_validate(manifest_document())
    cache = HashCache()
    assert verify(manifest, *roots, cache=cache).state == VerificationState.READY
    swap_keeping_size_and_time(roots[root] / name, in_place=True)
    result = verify_launch(manifest, *roots, key, cache=cache)
    assert result.state == state and result.asset == name
    # What the launch read is remembered: readiness reports the change from now on.
    assert verify(manifest, *roots, cache=cache).state == state


def test_a_launch_checks_only_the_model_it_starts(roots: tuple[Path, Path]) -> None:
    manifest = LocalAIManifest.model_validate(manifest_document())
    cache = HashCache()
    swap_keeping_size_and_time(roots[1] / "writer.gguf", in_place=True)
    assert verify_launch(manifest, *roots, "ai2", cache=cache).state == VerificationState.READY
    assert verify_launch(manifest, *roots, "ai1", cache=cache).state == (
        VerificationState.MODEL_CORRUPT
    )


def test_the_api_evaluator_never_starts_a_model_that_no_longer_matches(
    tmp_path: Path, roots: tuple[Path, Path]
) -> None:
    """Readiness said ready from its remembered digests; the job still fails before any start."""
    settings = enabled_settings(tmp_path, roots, enabled=True)
    raw = settings.model_dump(mode="json")
    raw["dependencies"]["temporary_root"] = str(tmp_path / "inputs")
    settings = Settings.model_validate(raw)
    manifest = LocalAIManifest.model_validate(manifest_document())
    readiness = LocalAIReadiness(settings, manifest, PROMPTS, cache=HashCache())
    assert wait_for(readiness).code == "LOCAL_AI_READY"
    swap_keeping_size_and_time(roots[1] / "writer.gguf", in_place=True)
    heard: list[Outcome] = []
    evaluator = supervised_evaluator(settings, manifest)
    [outcome] = evaluator([lambda: candidate(3)], lambda _index, done: heard.append(done))
    assert isinstance(outcome, LocalAIError) and outcome.code == "AI_MODEL_CORRUPT"
    assert [getattr(done, "code", None) for done in heard] == ["AI_MODEL_CORRUPT"]
    assert not (tmp_path / "inputs").exists()


@pytest.mark.parametrize(
    ("root", "name", "action", "state"),
    [
        (0, "server.exe", "delete", VerificationState.RUNTIME_MISSING),
        (0, "engine.dll", "delete", VerificationState.RUNTIME_MISSING),
        (0, "engine.dll", "alter", VerificationState.RUNTIME_MISSING),
        (1, "scorer.gguf", "delete", VerificationState.MODEL_MISSING),
        (1, "scorer.gguf", "truncate", VerificationState.MODEL_CORRUPT),
        (1, "writer.gguf", "alter", VerificationState.MODEL_CORRUPT),
    ],
)
def test_verify_reports_the_first_failing_asset(
    roots: tuple[Path, Path], root: int, name: str, action: str, state: VerificationState
) -> None:
    path = roots[root] / name
    if action == "delete":
        path.unlink()
    elif action == "truncate":
        path.write_bytes(path.read_bytes()[:-1])
    else:
        path.write_bytes(path.read_bytes().upper())
    manifest = LocalAIManifest.model_validate(manifest_document())
    result = verify(manifest, *roots, cache=HashCache())
    assert result.state == state and result.asset == name
    assert result.capability().state == "unavailable"


def test_missing_runtime_wins_over_missing_models(tmp_path: Path) -> None:
    manifest = LocalAIManifest.model_validate(manifest_document())
    result = verify(manifest, tmp_path / "runtime", tmp_path / "models", cache=HashCache())
    assert result.state == VerificationState.RUNTIME_MISSING
    assert result.capability().code == "LOCAL_AI_RUNTIME_MISSING"


def enabled_settings(tmp_path: Path, roots: tuple[Path, Path], enabled: bool) -> Settings:
    manifest = tmp_path / "manifest.json"
    manifest.write_text(json.dumps(manifest_document()), encoding="utf-8")
    raw = raw_config()
    raw["local_ai"]["enabled"] = enabled
    raw["dependencies"].update(
        model_manifest=str(manifest), runtime_root=str(roots[0]), model_root=str(roots[1])
    )
    return Settings.model_validate(raw)


def test_disabled_never_reads_assets(tmp_path: Path, roots: tuple[Path, Path]) -> None:
    settings = enabled_settings(tmp_path, roots, enabled=False)
    manifest = LocalAIManifest.model_validate(manifest_document())
    cache = HashCache()
    result = check(settings, manifest, prompts=PROMPTS, cache=cache)
    assert result.state == VerificationState.DISABLED and result.capability().code == "AI_DISABLED"
    assert cache.hashed == 0


def test_an_unqualified_prompt_configuration_is_refused(
    tmp_path: Path, roots: tuple[Path, Path]
) -> None:
    settings = enabled_settings(tmp_path, roots, enabled=True)
    manifest = LocalAIManifest.model_validate(manifest_document())
    cache = HashCache()
    assert check(settings, manifest, prompts=PROMPTS, cache=cache).code == "LOCAL_AI_READY"
    drifted = {**PROMPTS, "ai1": "f" * 64}
    result = check(settings, manifest, prompts=drifted, cache=HashCache())
    assert result.state == VerificationState.PROMPT_MISMATCH
    assert result.capability().code == "LOCAL_AI_PROMPT_MISMATCH"


@pytest.mark.parametrize("name", ["ggml-vulkan.dll", "GGML-CUDA.DLL"])
def test_an_unpinned_backend_library_invalidates_the_runtime(
    roots: tuple[Path, Path], name: str
) -> None:
    """ggml would load it from the server's folder although no hash covers it."""
    manifest = LocalAIManifest.model_validate(manifest_document())
    (roots[0] / "llama-bench-impl.dll").write_bytes(b"not a backend")
    assert verify(manifest, *roots, cache=HashCache()).state == VerificationState.READY
    (roots[0] / name).write_bytes(b"unpinned backend")
    result = verify(manifest, *roots, cache=HashCache())
    assert result.state == VerificationState.RUNTIME_MISSING and result.asset == name


class SlowCache(HashCache):
    def __init__(self) -> None:
        super().__init__()
        self.release = threading.Event()

    def sha256(
        self,
        path: Path,
        *,
        rehash: bool = False,
        cancelled: Callable[[], bool] | None = None,
    ) -> str | None:
        self.release.wait(30)
        return super().sha256(path, rehash=rehash, cancelled=cancelled)


def test_readiness_never_waits_for_hashing(tmp_path: Path, roots: tuple[Path, Path]) -> None:
    settings = enabled_settings(tmp_path, roots, enabled=True)
    manifest = LocalAIManifest.model_validate(manifest_document())
    cache = SlowCache()
    readiness = LocalAIReadiness(settings, manifest, PROMPTS, cache=cache)
    started = time.monotonic()
    assert readiness.current().code == "LOCAL_AI_CHECKING"
    assert readiness.current().code == "LOCAL_AI_CHECKING"
    assert time.monotonic() - started < 5
    # Cheap failures are reported at once, hashing or not.
    (roots[1] / "scorer.gguf").write_bytes(b"short")
    assert readiness.current().code == "LOCAL_AI_MODEL_CORRUPT"
    (roots[1] / "scorer.gguf").write_bytes(FILES["ai2"]["scorer.gguf"])
    cache.release.set()
    assert wait_for(readiness).code == "LOCAL_AI_READY"
    unqualified = LocalAIReadiness(settings, manifest, {**PROMPTS, "ai2": "f" * 64})
    assert unqualified.current().code == "LOCAL_AI_PROMPT_MISMATCH"


def wait_for(readiness: LocalAIReadiness) -> Verification:
    deadline = time.monotonic() + 30
    while True:
        result = readiness.current()
        if result.state != VerificationState.CHECKING or time.monotonic() > deadline:
            return result
        time.sleep(0.05)


def replace_file(path: Path, data: bytes) -> None:
    """Atomically replace `path` with `data` and a strictly newer timestamp."""
    mtime_ns = path.stat().st_mtime_ns if path.exists() else time.time_ns()
    replacement = path.with_suffix(".replacement")
    replacement.write_bytes(data)
    os.replace(replacement, path)
    stat = path.stat()
    os.utime(path, ns=(stat.st_atime_ns, max(stat.st_mtime_ns, mtime_ns) + 1_000_000_000))


def test_readiness_discards_stale_corrupt_result_when_model_is_replaced(
    tmp_path: Path, roots: tuple[Path, Path]
) -> None:
    """Replacing a same-size corrupt model with the valid file reports CHECKING right away
    rather than keeping the stale MODEL_CORRUPT result while the new file is hashed."""
    writer = roots[1] / "writer.gguf"
    valid = FILES["ai1"]["writer.gguf"]
    writer.write_bytes(valid.upper())
    settings = enabled_settings(tmp_path, roots, enabled=True)
    manifest = LocalAIManifest.model_validate(manifest_document())
    cache = SlowCache()
    cache.release.set()
    readiness = LocalAIReadiness(settings, manifest, PROMPTS, cache=cache)
    assert wait_for(readiness).code == "LOCAL_AI_MODEL_CORRUPT"

    cache.release.clear()
    replace_file(writer, valid)
    assert readiness.current().code == "LOCAL_AI_CHECKING"
    cache.release.set()
    assert wait_for(readiness).code == "LOCAL_AI_READY"


@pytest.mark.parametrize(
    ("action", "cheap_code"),
    [
        ("delete", "LOCAL_AI_MODEL_MISSING"),
        ("truncate", "LOCAL_AI_MODEL_CORRUPT"),
    ],
)
def test_readiness_clears_cached_hash_on_cheap_failure(
    tmp_path: Path, roots: tuple[Path, Path], action: str, cheap_code: str
) -> None:
    """A cheap failure (missing or wrong size) drops the earlier hash result so restoring the
    valid file reports CHECKING until the fresh hash completes."""
    writer = roots[1] / "writer.gguf"
    valid = FILES["ai1"]["writer.gguf"]
    writer.write_bytes(valid.upper())
    settings = enabled_settings(tmp_path, roots, enabled=True)
    manifest = LocalAIManifest.model_validate(manifest_document())
    cache = SlowCache()
    cache.release.set()
    readiness = LocalAIReadiness(settings, manifest, PROMPTS, cache=cache)
    assert wait_for(readiness).code == "LOCAL_AI_MODEL_CORRUPT"

    cache.release.clear()
    if action == "delete":
        writer.unlink()
    else:
        writer.write_bytes(b"short")
    assert readiness.current().code == cheap_code

    replace_file(writer, valid)
    assert readiness.current().code == "LOCAL_AI_CHECKING"
    cache.release.set()
    assert wait_for(readiness).code == "LOCAL_AI_READY"


class SwapDuringHashCache(HashCache):
    def __init__(self, target: Path, replacement: bytes) -> None:
        super().__init__()
        self._target = target.resolve()
        self._replacement = replacement
        self.swapped = threading.Event()

    def sha256(
        self,
        path: Path,
        *,
        rehash: bool = False,
        cancelled: Callable[[], bool] | None = None,
    ) -> str | None:
        digest = super().sha256(path, rehash=rehash, cancelled=cancelled)
        if not self.swapped.is_set() and path.resolve() == self._target:
            replace_file(self._target, self._replacement)
            self.swapped.set()
        return digest


def test_readiness_ignores_hash_result_when_file_changes_mid_hash(
    tmp_path: Path, roots: tuple[Path, Path]
) -> None:
    """If a corrupt model is replaced with the valid file while background hashing reads the old
    file, the old MODEL_CORRUPT result is not stored for the new file and readiness becomes
    READY."""
    writer = roots[1] / "writer.gguf"
    valid = FILES["ai1"]["writer.gguf"]
    writer.write_bytes(valid.upper())
    settings = enabled_settings(tmp_path, roots, enabled=True)
    manifest = LocalAIManifest.model_validate(manifest_document())
    cache = SwapDuringHashCache(writer, valid)
    readiness = LocalAIReadiness(settings, manifest, PROMPTS, cache=cache)

    assert readiness.current().code == "LOCAL_AI_CHECKING"
    assert cache.swapped.wait(10)
    assert wait_for(readiness).code == "LOCAL_AI_READY"


def test_readiness_reports_local_ai_outside_the_aggregate(
    tmp_path: Path, roots: tuple[Path, Path]
) -> None:
    settings = enabled_settings(tmp_path, roots, enabled=True)
    with TestClient(create_app(settings)) as client:
        body = client.get("/ready").json()
        deadline = time.monotonic() + 30
        while body["capabilities"]["local_ai"]["code"] == "LOCAL_AI_CHECKING":
            assert time.monotonic() < deadline
            time.sleep(0.05)
            body = client.get("/ready").json()
        assert body["capabilities"]["local_ai"] == {
            "state": "ready",
            "required_dependencies": ["local_ai_runtime", "local_ai_models"],
            "code": "LOCAL_AI_READY",
            "owner_phase": "M2",
        }
        # No database in this profile: the aggregate stays false although AI is ready.
        assert body["ready"] is False
        (roots[1] / "scorer.gguf").unlink()
        missing = client.get("/ready").json()["capabilities"]["local_ai"]
        assert missing["code"] == "LOCAL_AI_MODEL_MISSING"
        assert "scorer.gguf" not in json.dumps(missing)


def test_unreadable_manifest_stops_startup(tmp_path: Path, roots: tuple[Path, Path]) -> None:
    settings = enabled_settings(tmp_path, roots, enabled=True)
    Path(settings.dependencies.model_manifest).write_text("{}", encoding="utf-8")
    with pytest.raises(ValueError, match="LOCAL_AI_MANIFEST_INVALID"):
        create_app(settings)


def test_hashing_and_preflight_stop_mid_file_when_cancelled(
    roots: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(manifest_module, "HASH_CHUNK_BYTES", 4)
    cache = HashCache()
    checks = 0

    def cancel_mid_read() -> bool:
        nonlocal checks
        checks += 1
        return checks >= 4

    with pytest.raises(HashCancelled):
        cache.sha256(roots[1] / "writer.gguf", cancelled=cancel_mid_read)
    assert cache.hashed == 0

    manifest = LocalAIManifest.model_validate(manifest_document())

    class StopMidFile(StopSignal):
        checks = 0

        def asked(self) -> bool:
            self.checks += 1
            return self.checks >= 6

    with pytest.raises(LocalAIError) as caught:
        pinned_preflight(manifest, *roots, cache=HashCache())(ModelRole.AI1, StopMidFile())
    assert caught.value.code == "AI_INTERRUPTED"


def test_the_design_doc_names_the_pinned_prompt_version_and_digests() -> None:
    """Item 21 of docs/design/M2_LOCAL_AI.md, which records what each run measured, names the
    current PROMPT_VERSION and the digests the manifest pins, so a run's report can be matched
    to the doc text that describes it."""
    doc = (ROOT / "docs/design/M2_LOCAL_AI.md").read_text(encoding="utf-8")
    pinned = json.loads((ROOT / "contracts/model-manifest.json").read_text(encoding="utf-8"))
    item = next(line for line in doc.splitlines() if line.startswith("21. "))
    start = doc.index(item)
    head = doc[start : start + 400]
    assert f"`PROMPT_VERSION` {PROMPT_VERSION}" in item
    for role in ("ai1", "ai2"):
        assert f"`{pinned['prompts'][role][:8]}…`" in head
