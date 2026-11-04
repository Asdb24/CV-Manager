"""Exact authoring boundaries. These are not model or scoring observations."""

from copy import deepcopy
from typing import Any
from uuid import uuid4

import pytest
from cv_foundation.rubric_contracts import (
    RubricDefinition,
    RubricQuality,
    RubricQuery,
    RubricWrite,
    quality,
)
from pydantic import ValidationError


def definition_data(jd: str | None = None, source: str | None = None) -> dict[str, Any]:
    return {
        "title": "SYNTHETIC rubric authored by staff",
        "jd_id": jd or str(uuid4()),
        "calculation": "ordinal-1-5-unknown-v1",
        "unknown": "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
        "rounding": "half_up_once_two_decimal_places",
        "criteria": [
            {
                "key": "practice",
                "title": "Kinh nghiệm thực hành",
                "description": "Thời lượng thực hành có bằng chứng gắn với yêu cầu JD.",
                "feature_kind": "job_requirement",
                "weight": "100",
                "levels": [
                    {
                        "level": level,
                        "description": f"Mức {level}: yêu cầu minh chứng do tác giả mô tả {level}.",
                        "duration": None,
                    }
                    for level in range(1, 6)
                ],
                "evidence_requirement": "Trích nguồn công việc và thời lượng; "
                "thiếu dữ liệu là Unknown.",
                "source_ids": [source or str(uuid4())],
                "mandatory": {"kind": "minimum_level", "level": 2},
            }
        ],
        "policy": {
            "intervals": [
                {
                    "lower": "1",
                    "upper": "2.25",
                    "lower_closed": True,
                    "upper_closed": False,
                    "recommendation": "loai",
                },
                {
                    "lower": "2.25",
                    "upper": "3.75",
                    "lower_closed": True,
                    "upper_closed": False,
                    "recommendation": "xem_xet",
                },
                {
                    "lower": "3.75",
                    "upper": "5",
                    "lower_closed": True,
                    "upper_closed": True,
                    "recommendation": "tot",
                },
            ],
            "mandatory_fail": "loai",
            "mandatory_unknown": "pending",
            "weighted_unknown": "pending",
            "missing_policy": "pending",
            "precedence": "missing_policy_then_unknown_then_mandatory_fail_then_exact_interval",
        },
        "declared_engine": {
            "profile_reference": "SYNTHETIC authored intended profile; UNQUALIFIED",
            "rating_contract": "ordinal-1-5-unknown-v1",
            "execution_state": "unqualified",
        },
    }


def report(data: dict[str, Any], reviewed: list[str] | None = None) -> RubricQuality:
    return quality(RubricDefinition.model_validate(data), reviewed or ["SEMANTIC_REVIEW:practice"])


def test_complete_definition_is_approved_but_never_execution_ready() -> None:
    result = report(definition_data())
    assert result.approval_ready and result.weight_total == "100"
    assert result.execution_ready is False


@pytest.mark.parametrize(
    "value",
    [True, False, 1, 1.5, None, "", " 1", "1e2", "NaN", "Infinity", "-1", "01", "١", "1\n"],
)
def test_weight_transport_is_exact_string_before_coercion(value: object) -> None:
    data = definition_data()
    data["criteria"][0]["weight"] = value
    with pytest.raises(ValidationError):
        RubricDefinition.model_validate(data)


@pytest.mark.parametrize("value", [0, 6, True, 1.0, "1", None])
def test_anchor_level_requires_integer_one_to_five(value: object) -> None:
    data = definition_data()
    data["criteria"][0]["levels"][0]["level"] = value
    with pytest.raises(ValidationError):
        RubricDefinition.model_validate(data)


@pytest.mark.parametrize(
    "change,code",
    [
        ("weight", "WEIGHT_TOTAL_INVALID"),
        ("duplicate_key", "DUPLICATE_CRITERION"),
        ("levels", "LEVELS_INCOMPLETE"),
        ("description", "LEVEL_DESCRIPTION_MISSING"),
        ("duplicate_description", "DUPLICATE_LEVEL_DESCRIPTION"),
        ("evidence", "EVIDENCE_UNDEFINED"),
        ("sources", "SOURCE_REFERENCE_REQUIRED"),
        ("policy", "POLICY_MISSING"),
        ("engine", "ENGINE_REFERENCE_MISSING"),
        ("protected", "PROTECTED_FEATURE"),
        ("precedence", "POLICY_PRECEDENCE_MISSING"),
    ],
)
def test_incomplete_authoring_never_becomes_approvable(change: str, code: str) -> None:
    data = definition_data()
    c = data["criteria"][0]
    if change == "weight":
        c["weight"] = "99.999999"
    if change == "duplicate_key":
        data["criteria"].append(deepcopy(c))
    if change == "levels":
        c["levels"].pop()
    if change == "description":
        c["levels"][0]["description"] = " "
    if change == "duplicate_description":
        c["levels"][1]["description"] = c["levels"][0]["description"]
    if change == "evidence":
        c["evidence_requirement"] = ""
    if change == "sources":
        c["source_ids"] = []
    if change == "policy":
        data["policy"] = None
    if change == "engine":
        data["declared_engine"] = None
    if change == "protected":
        c["description"] = "Chọn theo giới tính"
    if change == "precedence":
        data["policy"].pop("precedence")
    result = report(data)
    assert not result.approval_ready
    assert code in {issue.code for issue in result.issues}


@pytest.mark.parametrize(
    "change", ["overlap", "gap", "double_boundary", "missing_boundary", "outside", "missing_label"]
)
def test_exact_policy_complete_coverage(change: str) -> None:
    data = definition_data()
    intervals = data["policy"]["intervals"]
    if change == "overlap":
        intervals[1]["lower"] = "2.249999"
    if change == "gap":
        intervals[1]["lower"] = "2.250001"
    if change == "double_boundary":
        intervals[0]["upper_closed"] = True
    if change == "missing_boundary":
        intervals[1]["lower_closed"] = False
    if change == "outside":
        intervals[0]["lower"] = "0"
    if change == "missing_label":
        intervals[0]["recommendation"] = "xem_xet"
    assert not report(data).approval_ready


def test_exact_decimal_weights_and_zero_weight_unknown_contract() -> None:
    data = definition_data()
    a = data["criteria"][0]
    a["weight"] = "33.333333"
    b = deepcopy(a)
    b.update(key="evidence", weight="66.666667")
    zero = deepcopy(a)
    zero.update(key="optional", weight="0")
    data["criteria"].extend([b, zero])
    d = RubricDefinition.model_validate(data)
    result = quality(d, ["SEMANTIC_REVIEW:" + c.key for c in d.criteria])
    assert result.approval_ready and result.weight_total == "100"
    assert d.unknown == "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate"
    assert d.criteria[2].mandatory is not None  # Zero weight does not erase mandatory rules.
    assert [a.level for a in d.criteria[0].levels] == [1, 2, 3, 4, 5]


def test_unacknowledged_or_stale_warnings_prevent_approval() -> None:
    d = RubricDefinition.model_validate(definition_data())
    for warnings in [[], ["SEMANTIC_REVIEW:other"], ["SEMANTIC_REVIEW:practice"] * 2]:
        assert not quality(d, warnings).approval_ready


@pytest.mark.parametrize(
    "description",
    ["Select by gender", "Select by race", "Chọn theo tuổi ứng viên", "Chọn theo ngày sinh"],
)
def test_obvious_protected_feature_declarations_are_not_approvable(description: str) -> None:
    data = definition_data()
    data["criteria"][0]["description"] = description
    result = report(data)
    assert not result.approval_ready
    assert "PROTECTED_FEATURE" in {issue.code for issue in result.issues}


def test_job_topic_race_conditions_is_not_misclassified_as_candidate_race() -> None:
    data = definition_data()
    data["criteria"][0]["description"] = "Trace race conditions in concurrent software."
    assert report(data).approval_ready


def test_decimal_duration_boundaries_and_overlap() -> None:
    data = definition_data()
    for index, anchor in enumerate(data["criteria"][0]["levels"]):
        anchor["duration"] = {
            "unit": "months",
            "lower": str(index) + ".5",
            "upper": str(index + 1) + ".5" if index < 4 else None,
            "lower_closed": True,
            "upper_closed": False,
        }
    assert report(data).approval_ready
    data["criteria"][0]["levels"][0]["duration"]["upper_closed"] = True
    assert "DURATION_OVERLAP" in {i.code for i in report(data).issues}
    assert not report(data).approval_ready


@pytest.mark.parametrize(
    "field",
    ["expected_revision", "status", "previous_id", "definition", "reviewed_warnings"],
)
def test_write_missing_and_null_are_explicit(field: str) -> None:
    data = {
        "expected_revision": 1,
        "status": "draft",
        "previous_id": None,
        "definition": definition_data(),
        "reviewed_warnings": [],
    }
    missing = dict(data)
    missing.pop(field)
    with pytest.raises(ValidationError):
        RubricWrite.model_validate(missing)
    if field != "previous_id":
        data[field] = None
        with pytest.raises(ValidationError):
            RubricWrite.model_validate(data)


def test_rubric_write_rejects_retired_purpose_authority() -> None:
    data = {
        "expected_revision": 1,
        "status": "draft",
        "previous_id": None,
        "definition": definition_data(),
        "reviewed_warnings": [],
    }
    RubricWrite.model_validate(data)
    with pytest.raises(ValidationError) as caught:
        RubricWrite.model_validate({**data, "purpose_id": str(uuid4())})
    assert any(error["type"] == "extra_forbidden" for error in caught.value.errors())


@pytest.mark.parametrize("cap", [1, 2])
def test_authored_text_cap_does_not_reject_fixed_protocol_or_reference_ids(cap: int) -> None:
    import json
    from pathlib import Path

    from cv_api.rubrics import validate_authoring
    from cv_foundation.settings import Resources

    resources = json.loads(Path("infra/config/test.json").read_bytes())["resources"]
    resources["rubric_text_characters"] = cap
    data = definition_data()
    data["title"] = "X"
    data["declared_engine"]["profile_reference"] = "X"
    criterion = data["criteria"][0]
    criterion.update(title="X", description="Y", evidence_requirement="Z")
    for index, anchor in enumerate(criterion["levels"]):
        anchor["description"] = "ABCDE"[index]
    body = RubricWrite.model_validate(
        {
            "expected_revision": 1,
            "previous_id": None,
            "status": "approved",
            "definition": data,
            "reviewed_warnings": ["SEMANTIC_REVIEW:practice"],
        }
    )
    result = validate_authoring(body, Resources.model_validate(resources))
    assert result is not None and result.approval_ready


@pytest.mark.parametrize("field", ["after_version", "limit"])
@pytest.mark.parametrize("raw", [1.5, 1.0, True, False, "1.0", "1e0", " 1", "01", "١"])
def test_authoring_paging_rejects_raw_lossy_query_types(field: str, raw: object) -> None:
    with pytest.raises(ValidationError):
        RubricQuery.model_validate({field: raw})


@pytest.mark.parametrize("raw", [1, "1", None])
def test_authoring_paging_accepts_explicit_integer_or_missing(raw: object) -> None:
    query = RubricQuery.model_validate({"after_version": raw, "limit": raw})
    assert query.after_version == (None if raw is None else 1)


def test_long_exact_weights_preserve_digits_and_do_not_round_the_sum() -> None:
    from decimal import localcontext

    data = definition_data()
    first = data["criteria"][0]
    first["weight"] = "33." + "3" * 60
    second = deepcopy(first)
    second.update(key="second", weight="66." + "6" * 59 + "7")
    data["criteria"].append(second)
    with localcontext() as context:
        context.prec = 3  # The ambient process context cannot alter an authored value.
        definition = RubricDefinition.model_validate(data)
        result = quality(definition, ["SEMANTIC_REVIEW:practice", "SEMANTIC_REVIEW:second"])
    assert definition.criteria[0].weight == first["weight"]
    assert definition.criteria[1].weight == second["weight"]
    assert result.approval_ready and result.weight_total == "100"
    second["weight"] = "66." + "6" * 60
    assert report(data).weight_total == "99." + "9" * 60
    assert not report(data).approval_ready


@pytest.mark.parametrize("cap", [16, 128])
def test_selected_exact_representation_cap_never_truncates(cap: int) -> None:
    import json
    from pathlib import Path

    from cv_api.rubrics import RubricError, validate_authoring
    from cv_foundation.settings import Resources

    resources = json.loads(Path("infra/config/test.json").read_bytes())["resources"]
    resources["rubric_decimal_characters"] = cap
    data = definition_data()
    data["criteria"][0]["weight"] = "0." + "1" * (cap - 2)
    body = RubricWrite.model_validate(
        {
            "expected_revision": 1,
            "previous_id": None,
            "status": "draft",
            "definition": data,
            "reviewed_warnings": [],
        }
    )
    result = validate_authoring(body, Resources.model_validate(resources))
    assert result is not None and result.weight_total == data["criteria"][0]["weight"]
    data["criteria"][0]["weight"] += "1"
    if cap == 128:
        with pytest.raises(ValidationError):
            RubricWrite.model_validate(body.model_dump() | {"definition": data})
    else:
        over = RubricWrite.model_validate(body.model_dump() | {"definition": data})
        with pytest.raises(RubricError, match="RUBRIC_LIMIT_EXCEEDED"):
            validate_authoring(over, Resources.model_validate(resources))


@pytest.mark.parametrize("raw", [None, False, 2, 129, 16.5, "64", "missing"])
def test_decimal_resource_setting_is_required_and_strict(raw: object) -> None:
    import json
    from pathlib import Path

    from cv_foundation.settings import Resources

    resources = json.loads(Path("infra/config/test.json").read_bytes())["resources"]
    if raw == "missing":
        resources.pop("rubric_decimal_characters")
    else:
        resources["rubric_decimal_characters"] = raw
    with pytest.raises(ValidationError):
        Resources.model_validate(resources)
