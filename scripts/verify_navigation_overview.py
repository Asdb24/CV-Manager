"""Read-only checks for the dated navigation, overview and refresh repair."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from scripts.verification.core import contained, fail, read_json, source


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("run")
    parser.add_argument("--sealed", action="store_true")
    args = parser.parse_args()
    root = Path.cwd()
    folder = contained(root, args.run)
    run = read_json(folder / "run.json")
    fail("NAV_SOURCE_CHANGED", source(root) == run["source"])
    observed = []
    for name, width in [("browser", None), ("native-large", 1280), ("native-small", 1024)]:
        artifacts = folder / "commands" / name / "attempt-1" / "artifacts"
        result = read_json(artifacts / "results.json")
        fail("NAV_RUNTIME_ERRORS", result["errors"] == [])
        rows = result["checks"]
        by_id = {row["id"]: row for row in rows}
        fail("NAV_DUPLICATE_CHECK_ID", len(rows) == len(by_id))
        for viewport in [1280, 1024, 1440] if width is None else [width]:
            fail("NAV_VIEWPORT_MISSING", any(key.startswith(f"{viewport}x") for key in by_id))
        motion = by_id["gray-indicator-intermediate-frame"]
        fail(
            "NAV_MOTION_NOT_OBSERVED",
            motion["duration"] == "0.25s"
            and motion["running"] is True
            and motion["start"] != motion["intermediate"]
            and motion["background"] == "rgb(236, 238, 242)",
        )
        fail("NAV_REDUCED_MOTION", by_id["reduced-motion"]["duration"] == "0s")
        refresh = by_id["live-authority-refresh-stable-history"]
        fail(
            "NAV_HISTORY_SHIFT",
            all(
                abs(refresh["before"]["top"] - refresh[part]["top"]) <= 1
                for part in ["during", "after"]
            )
            and refresh["headingGap"] >= 15,
        )
        fail("NAV_PICTURES_MISSING", len(list((artifacts / "screenshots").glob("*.png"))) >= 5)
        observed.append(
            {"command": name, "checks": len(rows), "environment": result["environment"]}
        )
    print(
        json.dumps(
            {
                "verified": True,
                "source_digest": run["source"]["digest"],
                "observations": observed,
                "scope": "Stored runtime observations; not a WCAG certificate",
            }
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
