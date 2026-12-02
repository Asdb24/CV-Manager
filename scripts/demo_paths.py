"""Paths shared by the midterm demo scripts, and the folders they must never touch."""

from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# The labelling set of the AI work. The demo scripts never read or write below these.
FORBIDDEN = (".local/ai-corpus", "tests/fixtures/ai/corpus/dev")


def repository_root() -> Path:
    return ROOT


def guard(path: Path, root: Path = ROOT) -> Path:
    """Resolve `path` and refuse it when it is (or is below) a labelling-set folder."""
    resolved = path.resolve()
    for folder in FORBIDDEN:
        blocked = (root / folder).resolve()
        if resolved == blocked or blocked in resolved.parents:
            raise SystemExit(f"DEMO_PATH_FORBIDDEN: {folder}")
    return resolved
