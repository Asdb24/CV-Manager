"""Install a GPU build of the pinned llama.cpp release and write its manifest
(docs/design/GPU_DEVICE.md).

    uv run python -m scripts.gpu_backend install cuda --zip <llama zip> --zip <cudart zip>
    uv run python -m scripts.gpu_backend install vulkan --zip <llama zip>
    uv run python -m scripts.gpu_backend manifest cuda --config infra/config/development.json
    uv run python -m scripts.gpu_backend compare --base ".local/ai-check/cpu-*.json" \
        --other ".local/ai-check/cuda-*.json"

`install` takes the release archives of the pinned tag, refuses any whose SHA-256 is not the
release's (OFFICIAL, from the GitHub release of the tag), and copies into the runtime folder
only the files the server loads (the CPU build's runtime files plus the backend's own,
BACKEND_FILES), so no unpinned backend library sits beside it.

`manifest` writes contracts/model-manifest-<backend>.json: the CPU manifest's models, the
installed runtime files with their sizes and SHA-256, the qualification digests of the
configuration on that backend, and the probe answer d1 gives on the first device of the
backend with the VRAM for it (Supervisor.probe_answer), measured now. `auto_select` is always
written false: `local_ai.device` "auto" may pick the backend only once its results on the
development CVs were accepted against the CPU and the manifest was edited by hand.

`compare` reads two sets of ai_check reports of the same fixtures, one per backend (or two runs
of one backend), and states how far the second agrees with the first, CV by CV and criterion by
criterion: the proposed level ("Chưa rõ" included), AI 1's status, the set of validated quotes
(page, offsets, evidence kind), and the time per CV. It is the measure of a GPU backend before
the holdout: the development CVs have no labels yet, so agreement with the CPU is what can be
measured (docs/design/GPU_DEVICE.md, "Kiểm định").
"""

from __future__ import annotations

import argparse
import glob
import hashlib
import json
import statistics
import sys
import urllib.request
from collections.abc import Sequence
from pathlib import Path, PurePosixPath

from cv_foundation.ai_proposal_contracts import AiProposalDraft
from cv_foundation.settings import ClosedModel, Settings
from cv_worker.local_ai.devices import GpuKind, ProbeAnswer, Provenance
from cv_worker.local_ai.manifest import AssetRole, load_manifest
from cv_worker.local_ai.qualification import device_probe, prompt_digests
from cv_worker.local_ai.supervisor import (
    MIB,
    GpuBackend,
    LocalAIError,
    LocalAIPaths,
    ModelRole,
    StopSignal,
    Supervisor,
    pinned_preflight,
)

from scripts import ai_check, llama_archive

ROOT = Path(__file__).resolve().parents[1]
LEDGER = ROOT / "contracts/release-payload.json"


def _vulkan_official() -> dict[str, str]:
    pin = json.loads(LEDGER.read_text(encoding="utf-8"))["downloads"]["llama_vulkan"]
    name = PurePosixPath(urllib.request.url2pathname(pin["url"].rsplit("/", 1)[1])).name
    return {name: str(pin["sha256"])}


# The archives of llama.cpp b11681 for Windows x64, with the SHA-256 the release states.
# Vulkan is pinned once in contracts/release-payload.json; CUDA stays here because NVIDIA's
# files are not distributed with the installer.
OFFICIAL: dict[GpuKind, dict[str, str]] = {
    "cuda": {
        "llama-b11681-bin-win-cuda-13.4-x64.zip": (
            "56e2f75b9ce69952b613ea95c6d54f4bf30c7261f4cda1ae954c7bcad3a114e5"
        ),
        "cudart-llama-bin-win-cuda-13.4-x64.zip": (
            "738f8c251ac22b70c3ae6f83a10cf222725df0395246a2cf58f32bdb85fbe668"
        ),
    },
    "vulkan": _vulkan_official(),
}
# What each GPU build loads beyond the CPU build's runtime files.
BACKEND_FILES: dict[GpuKind, tuple[str, ...]] = {
    "cuda": ("ggml-cuda.dll", "cudart64_13.dll", "cublas64_13.dll", "cublasLt64_13.dll"),
    "vulkan": ("ggml-vulkan.dll",),
}
CPU_MANIFEST = ROOT / "contracts/model-manifest.json"
QUESTION = "level"


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def runtime_files(kind: GpuKind) -> list[str]:
    """The files of the backend's runtime folder: the CPU build's, then its own."""
    cpu = load_manifest(CPU_MANIFEST)
    names = [a.path for a in cpu.assets if a.role == AssetRole.RUNTIME]
    return [*names, *BACKEND_FILES[kind]]


def install(kind: GpuKind, archives: Sequence[Path], runtime_root: Path) -> list[Path]:
    """Copy the backend's runtime files out of its official archives into `runtime_root`."""
    expected = OFFICIAL[kind]
    given = {archive.name: archive for archive in archives}
    if set(given) != set(expected):
        raise SystemExit(f"Cần đúng các tệp: {', '.join(sorted(expected))}")
    for name, archive in given.items():
        if _sha256(archive) != expected[name]:
            raise SystemExit(f"{name}: SHA-256 không khớp bản phát hành chính thức")
    wanted = set(runtime_files(kind))
    runtime_root.mkdir(parents=True, exist_ok=True)
    found: set[str] = set()
    for archive in given.values():
        found |= llama_archive.extract(archive, wanted, runtime_root)
    missing = wanted - found
    if missing:
        raise SystemExit(f"Thiếu trong gói: {', '.join(sorted(missing))}")
    return [runtime_root / name for name in sorted(found)]


def manifest_document(
    kind: GpuKind, settings: Settings, runtime_root: Path, probe: ProbeAnswer
) -> dict[str, object]:
    cpu = json.loads(CPU_MANIFEST.read_text(encoding="utf-8"))
    runtime = []
    for name in runtime_files(kind):
        path = runtime_root / name
        runtime.append(
            {"role": "runtime", "path": name, "bytes": path.stat().st_size, "sha256": _sha256(path)}
        )
    models = [asset for asset in cpu["assets"] if asset["role"] != "runtime"]
    return {
        **cpu,
        "runtime_tag": f"{cpu['runtime_tag']}-{kind}",
        "assets": [*runtime, *models],
        "prompts": prompt_digests(settings.local_ai, kind),
        "backend": kind,
        "probe": probe.model_dump(mode="json"),
        "auto_select": False,
    }


def measure_probe(kind: GpuKind, settings: Settings, runtime_root: Path) -> ProbeAnswer:
    """d1's answer to the probe on the fastest device of `kind` with the VRAM for it: the one
    `auto` should admit (a Vulkan build also lists an integrated GPU, often first)."""
    dependencies = settings.dependencies
    cpu = load_manifest(Path(dependencies.model_manifest))
    model_root = Path(dependencies.model_root)
    log_root = Path(dependencies.temporary_root) / ai_check.LOG_FOLDER
    cpu_paths = LocalAIPaths.resolve(cpu, Path(dependencies.runtime_root), model_root, log_root)
    paths = LocalAIPaths(
        server=runtime_root / cpu.server, models=cpu_paths.models, log_root=log_root
    )
    placeholder = ProbeAnswer(question=QUESTION, choice="?", probabilities={"?": 1.0})
    gpu = GpuBackend(
        kind=kind,
        paths=paths,
        probe_request=device_probe(),
        probe=placeholder,
        provenance=Provenance(
            runtime_tag=f"{cpu.runtime_tag}-{kind}",
            manifest_digest="0" * 64,
            backend=kind,
            device=None,
        ),
        # The models are the CPU manifest's; the runtime files are hashed into the manifest.
        preflight=pinned_preflight(cpu, Path(dependencies.runtime_root), model_root),
    )
    local_ai = settings.local_ai.model_copy(update={"device": kind})
    supervisor = Supervisor(local_ai, paths, gpus=[gpu])
    need = paths.models[ModelRole.AI2].bytes + local_ai.vram_headroom_bytes
    answers: list[tuple[int, ProbeAnswer]] = []
    for device in gpu.list_devices(paths.server, StopSignal()):
        if device.free_mib * MIB < need:
            print(f"{device.id}: thiếu VRAM ({device.free_mib} MiB trống)", file=sys.stderr)
            continue
        try:
            body, probe_ms, repeated = supervisor.probe_answer(gpu, device)
        except LocalAIError as error:
            print(f"{device.id}: {error.code}", file=sys.stderr)
            continue
        answer = body["answers"][QUESTION]  # type: ignore[index]
        print(f"{device.id} ({device.name}): {probe_ms} ms, lặp lại y hệt: {repeated}, {answer}")
        if not repeated:
            continue
        measured = ProbeAnswer(
            question=QUESTION,
            choice=str(answer["choice"]),
            probabilities={str(k): float(v) for k, v in answer["probabilities"].items()},
        )
        answers.append((probe_ms, measured))
    if not answers:
        raise SystemExit(f"Không có thiết bị {kind} nào trả lời được phép thử")
    return min(answers, key=lambda found: found[0])[1]


class CriterionDiff(ClosedModel):
    cv: str
    criterion: str
    base_level: int | None
    other_level: int | None
    base_status: str
    other_status: str
    same_quotes: bool


class Comparison(ClosedModel):
    """How far `other` agrees with `base` over the CVs both have a proposal for."""

    cvs: int
    # CVs one side has no proposal for, with its error code.
    failed: list[str]
    criteria: int
    same_level: int
    # A level on one side, "Chưa rõ" on the other.
    unknown_flips: int
    same_status: int
    same_quotes: int
    differences: list[CriterionDiff]
    base_seconds_per_cv: float | None
    other_seconds_per_cv: float | None


def _quotes(draft: AiProposalDraft, key: str) -> set[tuple[int, int, int, str]]:
    criterion = next(c for c in draft.criteria if c.criterion_key == key)
    return {(q.page, q.start, q.end, q.kind) for q in criterion.quotes}


def _records(pattern: str) -> dict[tuple[str, str], ai_check.CvRecord]:
    """The CVs of every report matching `pattern`, by (fixture SHA-256, CV id)."""
    found: dict[tuple[str, str], ai_check.CvRecord] = {}
    for name in sorted(glob.glob(pattern)):
        report = ai_check.Report.model_validate_json(Path(name).read_bytes())
        for cv in report.cvs:
            found[(report.context.fixture_sha256, cv.id)] = cv
    return found


def compare(base_pattern: str, other_pattern: str) -> Comparison:
    base, other = _records(base_pattern), _records(other_pattern)
    shared = sorted(set(base) & set(other))
    failed = [
        f"{cv}: {side.error_code}"
        for key in shared
        for cv, side in ((key[1], base[key]), (key[1], other[key]))
        if side.proposal is None
    ]
    criteria = same_level = flips = same_status = same_quotes = 0
    differences: list[CriterionDiff] = []
    for key in shared:
        left, right = base[key].proposal, other[key].proposal
        if left is None or right is None:
            continue
        theirs = {c.criterion_key: c for c in right.criteria}
        for mine in left.criteria:
            match = theirs.get(mine.criterion_key)
            if match is None:
                continue
            criteria += 1
            level = mine.level == match.level
            status = mine.status == match.status
            quotes = _quotes(left, mine.criterion_key) == _quotes(right, mine.criterion_key)
            same_level += level
            flips += (mine.level is None) != (match.level is None)
            same_status += status
            same_quotes += quotes
            if not (level and status and quotes):
                differences.append(
                    CriterionDiff(
                        cv=key[1],
                        criterion=mine.criterion_key,
                        base_level=mine.level,
                        other_level=match.level,
                        base_status=mine.status,
                        other_status=match.status,
                        same_quotes=quotes,
                    )
                )

    def seconds(records: dict[tuple[str, str], ai_check.CvRecord]) -> float | None:
        times = [records[key].wall_ms / 1000 for key in shared if records[key].proposal]
        return round(statistics.mean(times), 1) if times else None

    return Comparison(
        cvs=len(shared),
        failed=failed,
        criteria=criteria,
        same_level=same_level,
        unknown_flips=flips,
        same_status=same_status,
        same_quotes=same_quotes,
        differences=differences,
        base_seconds_per_cv=seconds(base),
        other_seconds_per_cv=seconds(other),
    )


def summary(result: Comparison) -> str:
    def share(count: int) -> str:
        return f"{count}/{result.criteria} ({100 * count / max(result.criteria, 1):.1f}%)"

    lines = [
        f"CV so được: {result.cvs}; CV không có kết quả: {len(result.failed)} "
        + (f"({'; '.join(result.failed)})" if result.failed else ""),
        f"Tiêu chí: {result.criteria}",
        f"  cùng mức (kể cả 'Chưa rõ'): {share(result.same_level)}",
        f"  một bên có mức, bên kia 'Chưa rõ': {result.unknown_flips}",
        f"  cùng trạng thái AI 1: {share(result.same_status)}",
        f"  cùng tập trích dẫn: {share(result.same_quotes)}",
        f"Thời gian mỗi CV (s): gốc {result.base_seconds_per_cv}, so sánh "
        f"{result.other_seconds_per_cv}",
    ]
    for diff in result.differences:
        lines.append(
            f"  - {diff.cv} / {diff.criterion}: mức {diff.base_level} → {diff.other_level}, "
            f"trạng thái {diff.base_status} → {diff.other_status}, "
            f"trích dẫn {'giống' if diff.same_quotes else 'khác'}"
        )
    return "\n".join(lines)


def arguments() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    commands = parser.add_subparsers(dest="command", required=True)
    put = commands.add_parser("install", help="giải nén runtime GPU từ gói chính thức")
    put.add_argument("backend", choices=list(OFFICIAL))
    put.add_argument("--zip", type=Path, action="append", required=True, dest="archives")
    put.add_argument("--runtime-root", type=Path, help="mặc định .local/runtime-<backend>")
    write = commands.add_parser("manifest", help="ghi contracts/model-manifest-<backend>.json")
    write.add_argument("backend", choices=list(OFFICIAL))
    write.add_argument("--config", type=Path, default=ai_check.DEFAULT_CONFIG)
    write.add_argument("--runtime-root", type=Path, help="mặc định .local/runtime-<backend>")
    write.add_argument("--out", type=Path, help="mặc định contracts/model-manifest-<backend>.json")
    versus = commands.add_parser("compare", help="so hai bộ báo cáo ai_check")
    versus.add_argument("--base", required=True, help="mẫu tên báo cáo gốc (CPU)")
    versus.add_argument("--other", required=True, help="mẫu tên báo cáo cần so (GPU)")
    versus.add_argument("--json", type=Path, help="ghi kết quả JSON vào tệp này")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = arguments().parse_args(argv)
    if args.command == "compare":
        result = compare(args.base, args.other)
        print(summary(result))
        if args.json is not None:
            args.json.write_text(result.model_dump_json(indent=2) + "\n", encoding="utf-8")
        return 0
    kind: GpuKind = args.backend
    runtime_root = (args.runtime_root or ROOT / f".local/runtime-{kind}").resolve()
    if args.command == "install":
        for path in install(kind, args.archives, runtime_root):
            print(path)
        return 0
    settings = ai_check.load_config(args.config.resolve())
    probe = measure_probe(kind, settings, runtime_root)
    out = (args.out or ROOT / f"contracts/model-manifest-{kind}.json").resolve()
    document = manifest_document(kind, settings, runtime_root, probe)
    with out.open("w", encoding="utf-8", newline="\n") as stream:
        stream.write(json.dumps(document, indent=2, ensure_ascii=False) + "\n")
    print(out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
