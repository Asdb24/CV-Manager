"""Read-only compatibility for old checksum receipts. New writes require Child context."""

from pathlib import Path
from typing import Any

from scripts.verification.core import EvidenceError, encoded


def verify_json_evidence(target: Path, value: dict[str, Any]) -> None:
    if target.read_bytes() != encoded(value):
        raise EvidenceError("EVIDENCE_CONTENT_MISMATCH")


def write_json_evidence(target: Path, value: dict[str, Any]) -> None:
    raise EvidenceError("LEGACY_EVIDENCE_PATH_RETIRED: use Child.from_environment().json")
