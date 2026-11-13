"""Synthetic rejection probes for actual clipped-table contrast adjudication."""

from copy import deepcopy
from pathlib import Path
from typing import Any

import pytest

from scripts.verification.core import EvidenceError
from scripts.verify_ui_audit_repair import read_array, verify_scrolled_contrast


def example() -> tuple[dict[str, Any], dict[str, Any]]:
    target = ["td > button"]
    cause = {
        "id": "color-contrast",
        "data": {"messageKey": "elmPartiallyObscured", "expectedContrastRatio": "4.5:1"},
    }
    original = {"target": target, "any": [cause], "all": [], "none": []}
    url = "http://127.0.0.1:12345/#settings"
    initial = {"url": url, "incomplete": [{"id": "color-contrast", "nodes": [original]}]}
    before = dict(
        left=280,
        right=380,
        clipLeft=0,
        clipRight=320,
        scrollLeft=0,
        scrollWidth=600,
        clientWidth=320,
        regionRole="region",
        regionTabIndex=0,
        overflowX="auto",
        url=url,
        origin="http://127.0.0.1:12345",
    )
    after = dict(
        left=150,
        right=250,
        top=100,
        bottom=144,
        clipLeft=0,
        clipRight=320,
        clipTop=0,
        clipBottom=600,
        url=url,
        origin=before["origin"],
    )
    passed = dict(
        target=target,
        any=[
            {
                "id": "color-contrast",
                "data": dict(
                    fgColor="#000000",
                    bgColor="#ffffff",
                    contrastRatio=21.0,
                    expectedContrastRatio="4.5:1",
                ),
            }
        ],
        all=[],
        none=[],
    )
    result = dict(
        url=url, violations=[], incomplete=[], passes=[{"id": "color-contrast", "nodes": [passed]}]
    )
    observation = dict(
        rule="color-contrast",
        target=target,
        messageKey="elmPartiallyObscured",
        before=before,
        after=after,
        keyboard=dict(key="ArrowRight", focused=True, before=0, after=40),
        result=result,
    )
    return initial, {"schema": "cv-ui-contrast-scroll/v1", "observations": [observation]}


def test_actual_matching_keyboard_recheck_is_admissible() -> None:
    initial, supplemental = example()
    assert verify_scrolled_contrast(initial, supplemental) == 1


@pytest.mark.parametrize("raw", ["{}", "null", "42", '"array"', "not-json"])
def test_array_artifacts_refuse_other_json_shapes(
    monkeypatch: pytest.MonkeyPatch, raw: str
) -> None:
    monkeypatch.setattr(Path, "read_text", lambda *args, **kwargs: raw)
    with pytest.raises(EvidenceError):
        read_array(Path("synthetic-array.json"))


def test_declared_array_artifact_is_read_without_object_coercion(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(Path, "read_text", lambda *args, **kwargs: '[{"text":"Đánh giá"}]')
    assert read_array(Path("synthetic-array.json")) == [{"text": "Đánh giá"}]


@pytest.mark.parametrize(
    "fault",
    [
        "missing",
        "duplicate",
        "other-rule",
        "other-cause",
        "wrong-target",
        "unfocused",
        "no-scroll",
        "still-clipped",
        "different-url",
        "no-pass",
        "unresolved",
        "fake-ratio",
        "nonfinite",
        "no-overflow",
    ],
)
def test_incomplete_or_inconsistent_rechecks_are_rejected(fault: str) -> None:
    initial, supplemental = example()
    observation = supplemental["observations"][0]
    if fault == "missing":
        supplemental["observations"] = []
    elif fault == "duplicate":
        supplemental["observations"].append(deepcopy(observation))
    elif fault == "other-rule":
        initial["incomplete"][0]["id"] = "label"
    elif fault == "other-cause":
        initial["incomplete"][0]["nodes"][0]["any"][0]["data"]["messageKey"] = "bgImage"
    elif fault == "wrong-target":
        observation["target"] = ["other"]
    elif fault == "unfocused":
        observation["keyboard"]["focused"] = False
    elif fault == "no-scroll":
        observation["keyboard"]["after"] = 0
    elif fault == "still-clipped":
        observation["after"]["right"] = 380
    elif fault == "different-url":
        observation["result"]["url"] += "other"
    elif fault == "no-pass":
        observation["result"]["passes"] = []
    elif fault == "unresolved":
        observation["result"]["incomplete"] = initial["incomplete"]
    elif fault == "fake-ratio":
        observation["result"]["passes"][0]["nodes"][0]["any"][0]["data"]["fgColor"] = "#eeeeee"
    elif fault == "nonfinite":
        observation["keyboard"]["after"] = float("nan")
    elif fault == "no-overflow":
        observation["before"]["scrollWidth"] = 320
    with pytest.raises(EvidenceError):
        verify_scrolled_contrast(initial, supplemental)
