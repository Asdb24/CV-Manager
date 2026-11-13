"""Read-only adjudication of the UI repair's actual command-owned results."""

from __future__ import annotations

import argparse
import json
import math
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, cast

from scripts.verification.core import EvidenceError, contained, fail, read_json, sha
from scripts.verification.results import normalize


def read_array(path: Path) -> list[Any]:
    """These declared artifacts are arrays; keep object-only receipts strict."""
    try:
        value = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as error:
        raise EvidenceError("UI_REPAIR_ARRAY_MISSING_OR_INVALID") from error
    fail("UI_REPAIR_ARRAY_REQUIRED", isinstance(value, list))
    return cast(list[Any], value)


def verify_scrolled_contrast(initial: dict[str, Any], supplemental: dict[str, Any]) -> int:
    """Accept only observed keyboard-reachable contrast rechecks of clipped cells."""
    expected = {}
    for rule in initial["incomplete"]:
        fail("UI_REPAIR_AXE_UNEXPECTED_INCOMPLETE", rule["id"] == "color-contrast")
        for node in rule["nodes"]:
            target = tuple(node["target"])
            reasons = node["any"] + node["all"] + node["none"]
            fail(
                "UI_REPAIR_AXE_UNSUPPORTED_CAUSE",
                len(target) == 1
                and target not in expected
                and bool(reasons)
                and all(
                    reason["id"] == "color-contrast"
                    and reason["data"].get("messageKey") == "elmPartiallyObscured"
                    and reason["data"].get("expectedContrastRatio") == "4.5:1"
                    for reason in reasons
                ),
            )
            expected[target] = node
    fail("UI_REPAIR_AXE_SCROLL_SCHEMA", supplemental["schema"] == "cv-ui-contrast-scroll/v1")
    seen = set()
    for observed in supplemental["observations"]:
        target = tuple(observed["target"])
        fail("UI_REPAIR_AXE_SCROLL_TARGET", target in expected and target not in seen)
        seen.add(target)
        before, after, keyboard = observed["before"], observed["after"], observed["keyboard"]
        numeric = [
            before[key]
            for key in [
                "left",
                "right",
                "clipLeft",
                "clipRight",
                "scrollLeft",
                "scrollWidth",
                "clientWidth",
            ]
        ] + [
            after[key]
            for key in [
                "left",
                "right",
                "top",
                "bottom",
                "clipLeft",
                "clipRight",
                "clipTop",
                "clipBottom",
            ]
        ]
        numeric += [keyboard["before"], keyboard["after"]]
        fail(
            "UI_REPAIR_AXE_SCROLL_NONFINITE",
            all(type(v) in {float, int} and math.isfinite(v) for v in numeric),
        )
        fail(
            "UI_REPAIR_AXE_SCROLL_UNPROVEN",
            observed["rule"] == "color-contrast"
            and observed["messageKey"] == "elmPartiallyObscured"
            and before["regionRole"] == "region"
            and before["regionTabIndex"] == 0
            and before["overflowX"] in {"auto", "scroll"}
            and before["scrollWidth"] > before["clientWidth"] + 1
            and (
                before["left"] < before["clipLeft"] - 0.5
                or before["right"] > before["clipRight"] + 0.5
            )
            and before["url"] == initial["url"] == after["url"]
            and before["origin"] == after["origin"]
            and before["url"].startswith(before["origin"] + "/")
            and keyboard["key"] == "ArrowRight"
            and keyboard["focused"] is True
            and keyboard["after"] > keyboard["before"] + 1
            and after["left"] >= after["clipLeft"] - 0.5
            and after["right"] <= after["clipRight"] + 0.5
            and after["top"] >= after["clipTop"] - 0.5
            and after["bottom"] <= after["clipBottom"] + 0.5,
        )
        result = observed["result"]
        fail(
            "UI_REPAIR_AXE_SCROLL_FAILED",
            result["url"] == initial["url"]
            and not result["violations"]
            and not result["incomplete"],
        )
        passes = [
            node
            for rule in result["passes"]
            if rule["id"] == "color-contrast"
            for node in rule["nodes"]
            if tuple(node["target"]) == target
        ]
        fail("UI_REPAIR_AXE_SCROLL_PASS_MISSING", bool(passes))
        contrast = [
            check["data"]
            for node in passes
            for check in node["any"] + node["all"] + node["none"]
            if check["id"] == "color-contrast"
        ]
        fail("UI_REPAIR_AXE_SCROLL_PASS_MISSING", bool(contrast))
        for data in contrast:
            colors = [data.get("fgColor", ""), data.get("bgColor", "")]
            fail(
                "UI_REPAIR_AXE_SCROLL_COLORS",
                all(re.fullmatch(r"#[0-9a-fA-F]{6}", color) for color in colors),
            )
            luminances = []
            for color in colors:
                channels = [int(color[index : index + 2], 16) / 255 for index in [1, 3, 5]]
                linear = [
                    value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4
                    for value in channels
                ]
                luminances.append(
                    sum(
                        v * weight
                        for v, weight in zip(linear, [0.2126, 0.7152, 0.0722], strict=True)
                    )
                )
            ratio = (max(luminances) + 0.05) / (min(luminances) + 0.05)
            fail(
                "UI_REPAIR_AXE_SCROLL_CONTRAST",
                ratio >= 4.5
                and data["contrastRatio"] >= 4.5
                and abs(ratio - data["contrastRatio"]) < 0.1
                and data["expectedContrastRatio"] == "4.5:1",
            )
    fail("UI_REPAIR_AXE_SCROLL_INCOMPLETE", seen == set(expected))
    return len(seen)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run")
    parser.add_argument("--sealed", action="store_true")
    args = parser.parse_args()
    root = Path.cwd().resolve()
    folder = contained(root, args.run)
    run = read_json(folder / "run.json")
    fail("WRONG_UI_REPAIR_OWNER", run["owner"] == "ui-audit-repair-20261104")
    definition = read_json(contained(root, run["requirements_path"]))
    for name, digest in definition["selected_private_runners"].items():
        fail("UI_REPAIR_PRIVATE_RUNNER_CHANGED", sha(contained(root, name).read_bytes()) == digest)
    counts: dict[str, int] = {}
    for command, expected in [
        ("desktop-browser", 32),
        ("accessibility", 43),
        ("native", 30),
        ("visual-polish", 26),
    ]:
        attempt = folder / "commands" / command / "attempt-1"
        end = read_json(attempt / "end.json")
        fail("UI_REPAIR_COMMAND_FAILED", end["exit_code"] == 0 and end["status"] == "completed")
        result = read_json(attempt / "artifacts/results.json")
        checks = result["checks"]
        printed = json.loads((attempt / "stdout.log").read_text(encoding="utf-8-sig"))
        fail(
            "UI_REPAIR_RESULT_STDOUT_MISMATCH",
            (printed["checks"] if isinstance(printed, dict) else printed) == checks,
        )
        fail("UI_REPAIR_MISSING_CHECKS", len(checks) == expected)
        fail("UI_REPAIR_DUPLICATE_CHECK", len({item["name"] for item in checks}) == expected)
        fail("UI_REPAIR_FAILED_CHECK", all(item["status"] == "passed" for item in checks))
        fail("UI_REPAIR_RUNTIME_ERRORS", result.get("errors", []) == [])
        for artifact in (attempt / "artifacts").glob("*-axe.json"):
            axe = read_json(artifact)
            fail("UI_REPAIR_AXE_VIOLATIONS", not axe["violations"])
            if command == "accessibility" and axe["incomplete"]:
                supplement = read_json(
                    artifact.with_name(
                        artifact.name.removesuffix("-axe.json") + "-scroll-contrast.json"
                    )
                )
                verify_scrolled_contrast(axe, supplement)
                for observation in supplement["observations"]:
                    screenshot = contained(artifact.parent, observation["screenshot"])
                    fail(
                        "UI_REPAIR_AXE_SCROLL_SCREENSHOT",
                        screenshot.is_file()
                        and screenshot.read_bytes().startswith(b"\x89PNG\r\n\x1a\n"),
                    )
                    actual = read_json(screenshot.with_name(screenshot.stem + "-axe.json"))
                    fail("UI_REPAIR_AXE_SCROLL_RAW_MISMATCH", actual == observation["result"])
        counts[command] = expected
    polish = folder / "commands/visual-polish/attempt-1/artifacts"
    for width in [1280, 1024]:
        alignment = read_array(polish / f"workspace-top-alignment-{width}.json")
        fail(
            "UI_REPAIR_WORKSPACE_ALIGNMENT_UNPROVEN",
            [item["route"] for item in alignment] == ["overview", "compare", "reports", "settings"]
            and all(
                item["viewport"]["width"] == width
                and all(
                    type(item[key]) in {int, float} and math.isfinite(item[key])
                    for key in ["top", "parentTop", "height"]
                )
                and item["height"] > 0
                and abs(item["top"] - item["parentTop"]) <= 1
                for item in alignment
            ),
        )
        email = read_json(polish / f"profile-contact-layout-{width}.json")
        fail(
            "UI_REPAIR_CONTACT_LAYOUT_UNPROVEN",
            bool(email["text"])
            and len(email["lineRects"]) == 1
            and email["scrollWidth"] <= email["clientWidth"] + 1
            and float(email["fontSize"].removesuffix("px")) >= 14,
        )
        tabs = read_array(polish / f"review-tab-layout-{width}.json")
        fail(
            "UI_REPAIR_TAB_LAYOUT_UNPROVEN",
            [tab["text"] for tab in tabs] == ["Đánh giá", "Câu hỏi", "Lịch sử"]
            and all(
                len(tab["lineRects"]) == 1 and float(tab["fontSize"].removesuffix("px")) >= 14
                for tab in tabs
            ),
        )
        roles = read_json(polish / f"profile-policy-roles-{width}.json")
        role_labels = {
            "workspace-admin": "Quản trị viên không gian làm việc",
            "agency-admin": "Quản trị viên đơn vị tuyển dụng",
        }
        fail(
            "UI_REPAIR_POLICY_OWNER_ROLE_MISLABELED",
            bool(roles["sourceRoles"])
            and sorted(roles["renderedLines"])
            == sorted("Vai trò phụ trách: " + role_labels[role] for role in roles["sourceRoles"]),
        )
        controls = read_array(polish / f"disabled-controls-{width}.json")
        fail(
            "UI_REPAIR_DISABLED_STYLE_UNPROVEN",
            len(controls) == 2
            and all(
                c["disabled"] is True and c["background"] != c["enabledBackground"]
                for c in controls
            ),
        )
        dates = read_array(polish / f"profile-dates-{width}.json")
        fail("UI_REPAIR_PROFILE_DATES_MISSING", bool(dates))
        for value in dates:
            offset = re.search(r"GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?", value["text"])
            if offset is None:
                raise EvidenceError("UI_REPAIR_PROFILE_OFFSET_MISSING")
            minutes = int(offset[2] or 0) * 60 + int(offset[3] or 0)
            if offset[1] == "-":
                minutes = -minutes
            displayed = datetime.fromisoformat(value["source"]).astimezone(
                timezone(timedelta(minutes=minutes))
            )
            fail(
                "UI_REPAIR_PROFILE_DATE_SHIFTED",
                displayed.strftime("%d/%m/%Y") in value["text"]
                and displayed.strftime("%H:%M:%S") in value["text"],
            )
    for width in [1280, 390, 360, 320]:
        notice = read_json(polish / f"public-notices-{width}.json")
        fail(
            "UI_REPAIR_PUBLIC_NOTICE_HIDDEN",
            notice["width"] == width
            and notice["headerVisible"]
            and notice["guideVisible"]
            and notice["pageWidth"] <= notice["viewportWidth"] + 1,
        )
        file = read_json(polish / f"public-file-{width}.json")
        fail(
            "UI_REPAIR_PUBLIC_FILE_STATE_INVALID",
            file["width"] == width
            and all(
                file[key]
                for key in ["inputDisabled", "submitDisabled", "labelVisible", "statusVisible"]
            ),
        )
    for command in [
        "candidate-regression",
        "rubric-regression",
        "accounts-regression",
        "component-regression",
    ]:
        attempt = folder / "commands" / command / "attempt-1"
        end = read_json(attempt / "end.json")
        fail(
            "UI_REPAIR_REGRESSION_COMMAND_FAILED", end["exit_code"] == 0 and not end["source_drift"]
        )
        rows = normalize("playwright", read_json(attempt / "artifacts/raw/playwright.json"))
        fail("UI_REPAIR_EMPTY_REGRESSION", bool(rows))
        fail("UI_REPAIR_REGRESSION_NOT_PASSED", all(row["status"] == "passed" for row in rows))
        counts[command] = len({row["test_id"] for row in rows})
    print(
        json.dumps(
            {
                "verified": True,
                "source_digest": run["source"]["digest"],
                "run": args.run,
                "sealed": args.sealed,
                "separate_check_counts": counts,
                "scope": "Declared UI repair cases; not full WCAG or release certification",
            }
        )
    )


if __name__ == "__main__":
    main()
