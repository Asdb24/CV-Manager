"""Required operational bounds and separated staff/public DTO graphs."""

import json
from pathlib import Path

import pytest
from cv_api.app import create_app
from cv_foundation.position_contracts import JDCreate
from cv_foundation.settings import Settings
from pydantic import ValidationError


@pytest.mark.parametrize(
    "field",
    [
        "position_title_characters",
        "jd_content_characters",
        "jd_source_characters",
        "position_page_size",
        "position_max_page_size",
        "position_search_characters",
    ],
)
@pytest.mark.parametrize("mode", ["missing", "zero", "boolean"])
def test_required_position_bounds(field: str, mode: str) -> None:
    raw = json.loads(Path("infra/config/test.json").read_text(encoding="utf-8"))
    if mode == "missing":
        del raw["resources"][field]
    else:
        raw["resources"][field] = 0 if mode == "zero" else True
    with pytest.raises(ValidationError):
        Settings.model_validate(raw)


def test_position_page_policy_is_not_silently_repaired() -> None:
    raw = json.loads(Path("infra/config/test.json").read_text(encoding="utf-8"))
    raw["resources"].update(position_page_size=3, position_max_page_size=2)
    with pytest.raises(ValidationError, match="POSITION_PAGE_CONFIGURATION_INVALID"):
        Settings.model_validate(raw)


def test_actual_position_operations_and_public_schema_separation() -> None:
    from scripts.export_schema import partition

    settings = Settings.model_validate_json(
        Path("infra/config/test.json").read_text(encoding="utf-8")
    )
    schema = create_app(settings).openapi()
    staff = json.loads(Path("contracts/generated/staff.openapi.json").read_text(encoding="utf-8"))
    public = json.loads(Path("contracts/generated/public.openapi.json").read_text(encoding="utf-8"))
    ops = {
        "createPosition",
        "listPositions",
        "getPosition",
        "editPosition",
        "archivePosition",
        "createJDVersion",
        "listJDVersions",
        "getJDVersion",
    }
    for contract in [schema, staff]:
        actual = {
            op["operationId"]
            for path in contract["paths"].values()
            for op in path.values()
            if isinstance(op, dict) and "operationId" in op
        }
        assert ops <= actual
    live_ops = {
        op["operationId"]
        for path in schema["paths"].values()
        for op in path.values()
        if isinstance(op, dict) and "operationId" in op
    }
    assert "listAllPositions" in live_ops
    assert {"PositionListRecord", "PositionListPage"} <= set(schema["components"]["schemas"])
    assert not {"PositionListRecord", "PositionListPage"} & set(
        partition(schema, {"public"})["components"]["schemas"]
    )
    assert all("/staff/" not in path for path in public["paths"])
    private_dtos = {
        name for name in staff["components"]["schemas"] if name.startswith(("JD", "Position"))
    }
    assert private_dtos and not private_dtos.intersection(public["components"]["schemas"])
    assert "rubric" not in JDCreate.model_fields and "rating" not in JDCreate.model_fields
