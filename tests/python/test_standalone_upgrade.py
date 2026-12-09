"""When the copy made before an upgrade must go, and what counts as a usable copy."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from cv_api.standalone import upgrade
from cv_api.standalone.layout import Layout

from scripts.standalone_payload import write_app

MADE = datetime(2026, 12, 8, 9, 0, tzinfo=UTC)


def record(**changes: Any) -> dict[str, Any]:
    return {
        "from": "0057_fairness_check",
        "to": "0058_candidate_erasure",
        "created": MADE.isoformat(),
        "bytes": 4,
        "sha256": "0" * 64,
        **changes,
    }


def test_the_copy_goes_after_a_week_or_after_an_erasure() -> None:
    facts = record()
    assert not upgrade.outdated(facts, MADE + timedelta(days=6, hours=23), None)
    assert upgrade.outdated(facts, MADE + upgrade.KEEP, None)
    # A candidate erased before the copy was made is not in it.
    assert not upgrade.outdated(facts, MADE + timedelta(hours=1), MADE - timedelta(seconds=1))
    # One erased afterwards is: the copy could bring that person back.
    assert upgrade.outdated(facts, MADE + timedelta(hours=1), MADE + timedelta(minutes=5))
    assert upgrade.outdated(facts, MADE + timedelta(hours=1), MADE)
    assert upgrade.outdated(None, MADE, None)


def test_only_a_record_that_matches_its_archive_is_read(tmp_path: Path) -> None:
    layout = Layout.of(write_app(tmp_path / "payload"), tmp_path / "data")
    layout.ensure()
    assert upgrade.read(layout) is None
    layout.backups.mkdir()
    archive, facts = layout.backups / upgrade.ARCHIVE, layout.backups / upgrade.RECORD
    archive.write_bytes(b"dump")
    assert upgrade.read(layout) is None  # an archive without its record
    facts.write_text(json.dumps(record()), encoding="utf-8")
    assert upgrade.read(layout) == record()
    for damaged in [
        "not json",
        json.dumps([1]),
        json.dumps(record(bytes=5)),  # another archive's record
        json.dumps(record(created="2026-12-08T09:00:00")),  # no time zone: cannot be compared
        json.dumps({key: value for key, value in record().items() if key != "from"}),
    ]:
        facts.write_text(damaged, encoding="utf-8")
        assert upgrade.read(layout) is None
    facts.write_text(json.dumps(record()), encoding="utf-8")
    archive.unlink()
    assert upgrade.read(layout) is None
