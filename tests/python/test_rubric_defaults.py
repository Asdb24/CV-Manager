"""Default rubric policy/engine and client-server rule parity against the shared fixture."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any
from uuid import UUID

from cv_foundation.rubric_contracts import (
    DEFAULT_ENGINE,
    DEFAULT_POLICY,
    RubricDefinition,
    quality,
)
from cv_worker.local_ai.rubric_draft import criterion_keys, exact_weights

from scripts import demo_seed

ROOT = Path(__file__).resolve().parents[2]
RULES: dict[str, Any] = json.loads(
    (ROOT / "tests/fixtures/rubric-rules.json").read_text(encoding="utf-8")
)
JD_ID = UUID("00000000-0000-4000-8000-00000000b001")
SOURCE_ID = UUID("00000000-0000-4000-8000-00000000b002")


def test_default_policy_and_engine_equal_the_fixture() -> None:
    assert DEFAULT_POLICY.model_dump(mode="json") == RULES["default_policy"]
    assert DEFAULT_ENGINE.model_dump(mode="json") == RULES["default_engine"]


def test_exact_weights_and_criterion_keys_equal_the_fixture() -> None:
    for case in RULES["exact_weights"]:
        assert exact_weights(case["ratios"]) == case["weights"]
        assert sum(case["weights"]) == 100
    for case in RULES["criterion_keys"]:
        assert criterion_keys(case["titles"]) == case["keys"]


def test_definition_with_both_defaults_has_no_policy_or_engine_issues() -> None:
    definition = RubricDefinition.model_validate(
        {
            "title": "Bộ tiêu chí mẫu",
            "jd_id": JD_ID,
            "calculation": "ordinal-1-5-unknown-v1",
            "unknown": "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
            "rounding": "half_up_once_two_decimal_places",
            "criteria": [
                {
                    "key": "kinh_nghiem",
                    "title": "Kinh nghiệm thực hành",
                    "description": "Kinh nghiệm trực tiếp gắn với vị trí.",
                    "feature_kind": "job_requirement",
                    "weight": "100",
                    "levels": [
                        {
                            "level": level,
                            "description": f"Mức {level} mô tả năng lực riêng.",
                            "duration": None,
                        }
                        for level in range(1, 6)
                    ],
                    "evidence_requirement": "Dự án thực tế trong CV; thiếu thì để Chưa rõ.",
                    "source_ids": [SOURCE_ID],
                    "mandatory": None,
                }
            ],
            "policy": DEFAULT_POLICY.model_dump(mode="json"),
            "declared_engine": DEFAULT_ENGINE.model_dump(mode="json"),
        }
    )
    report = quality(definition, ["SEMANTIC_REVIEW:kinh_nghiem"])
    codes = {issue.code for issue in report.issues}
    assert not any(code.startswith("POLICY_") for code in codes)
    assert "ENGINE_REFERENCE_MISSING" not in codes
    assert report.approval_ready


def test_engine_reference_missing_explains_how_to_fill_it() -> None:
    definition = RubricDefinition.model_validate(
        {
            "title": "Bộ tiêu chí mẫu",
            "jd_id": JD_ID,
            "calculation": "ordinal-1-5-unknown-v1",
            "unknown": "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
            "rounding": "half_up_once_two_decimal_places",
            "criteria": [],
            "policy": DEFAULT_POLICY.model_dump(mode="json"),
            "declared_engine": None,
        }
    )
    messages = {issue.code: issue.message for issue in quality(definition, []).issues}
    assert (
        messages["ENGINE_REFERENCE_MISSING"]
        == "Bộ tiêu chí chưa ghi cách chấm điểm. Soạn bản mới trong ứng dụng; ứng dụng tự điền."
    )


def test_demo_seed_builds_from_defaults_and_keeps_mandatory_fail_loai() -> None:
    path = ROOT / "tests/fixtures/ai/backend_python.json"
    backend = json.loads(path.read_text(encoding="utf-8"))
    definition = demo_seed.rubric_definition(backend, str(JD_ID), str(SOURCE_ID))
    assert definition["policy"] == {**RULES["default_policy"], "mandatory_fail": "loai"}
    assert definition["declared_engine"] == RULES["default_engine"]
