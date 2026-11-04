"""Raw transport regressions for the supplemental Phase09 repair."""

import json
from datetime import date, datetime
from pathlib import Path
from uuid import uuid4

import pytest
from cv_api.app import create_app
from cv_foundation.position_contracts import JDCreate
from cv_foundation.settings import Component, Profile, Resources, load_settings
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from httpx2 import Response
from pydantic import ValidationError

INVALID_DATES = [
    0,
    86400,
    -86400,
    0.5,
    10**30,
    True,
    False,
    "0",
    "86400",
    "",
    " ",
    "2026-10-18T00:00:00",
    "2026-10-18T12:00:00",
    "2026-10-18T00:00:00Z",
    "2026-10-18T00:00:00+07:00",
    "2026-10-18Z",
    " 2026-10-18",
    "2026-10-18 ",
    "2026-1-01",
    "2026-01-1",
    "2026/01/01",
    "2026-01",
    "today",
    "2023-02-29",
    "2024-02-30",
    "2026-13-01",
    "2026-00-01",
    "2026-01-00",
    "0000-01-01",
    "10000-01-01",
    "２０２６-１０-１８",
    [],
    {},
    ["2026-10-18"],
]
VALID_DATES = [None, "2026-10-18", "2024-02-29", "0001-01-01", "9999-12-31"]


@pytest.fixture
def client() -> TestClient:
    settings = load_settings(Path("infra/config/test.json"), Profile.TEST, Component.API)
    return TestClient(create_app(settings))


def post(client: TestClient, payload: object) -> Response:
    return client.post(
        f"/staff/v1/companies/{uuid4()}/positions/{uuid4()}/jd-versions",
        headers={
            "Authorization": "Bearer synthetic-validation-only-not-authenticated",
            "Idempotency-Key": str(uuid4()),
        },
        json=payload,
    )


def body(value: object = None) -> dict[str, object]:
    return {
        "expected_revision": 1,
        "content": "SYNTHETIC authored requirements",
        "source": "SYNTHETIC staff",
        "status": "draft",
        "reference_date": value,
        "previous_jd_id": None,
    }


def test_raw_numeric_reference_date_is_rejected() -> None:
    with pytest.raises(ValidationError):
        JDCreate.model_validate_json(json.dumps(body(0)))


def test_http_invalid_date_has_safe_field_error() -> None:
    settings = load_settings(Path("infra/config/test.json"), Profile.TEST, Component.API)
    with TestClient(create_app(settings)) as client:
        response = client.post(
            f"/staff/v1/companies/{uuid4()}/positions/{uuid4()}/jd-versions",
            headers={
                "Authorization": "Bearer synthetic-validation-only-not-authenticated",
                "Idempotency-Key": str(uuid4()),
            },
            json=body("today"),
        )
    assert response.status_code == 422
    assert response.json()["errors"] == [
        {
            "field": "reference_date",
            "code": "DATE_FORMAT_INVALID",
            "message": "Nhập ngày theo định dạng YYYY-MM-DD hoặc để trống.",
        }
    ]


@pytest.mark.parametrize(
    "value", INVALID_DATES, ids=[f"invalid-{i}" for i in range(len(INVALID_DATES))]
)
def test_raw_json_rejects_date_alternatives(value: object, client: TestClient) -> None:
    with pytest.raises(ValidationError):
        JDCreate.model_validate_json(json.dumps(body(value)))
    response = post(client, body(value))
    assert response.status_code == 422
    result = response.json()
    assert result["code"] == "INPUT_INVALID" and result["field"] == "reference_date"
    assert result["errors"] == [
        {
            "field": "reference_date",
            "code": "DATE_FORMAT_INVALID",
            "message": "Nhập ngày theo định dạng YYYY-MM-DD hoặc để trống.",
        }
    ]
    assert "no-store" in response.headers["cache-control"]
    assert response.headers["x-content-type-options"] == "nosniff"


@pytest.mark.parametrize("value", VALID_DATES)
def test_raw_json_accepts_canonical_date_or_null(value: object) -> None:
    actual = JDCreate.model_validate_json(json.dumps(body(value)))
    assert actual.model_dump(mode="json")["reference_date"] == value


def test_required_date_is_distinct_from_null(client: TestClient) -> None:
    missing = body()
    del missing["reference_date"]
    with pytest.raises(ValidationError):
        JDCreate.model_validate_json(json.dumps(missing))
    response = post(client, missing)
    assert response.status_code == 422
    assert response.json()["field"] == "reference_date"
    assert response.json()["errors"][0]["code"] == "FIELD_REQUIRED"
    assert JDCreate.model_validate_json(json.dumps(body(None))).reference_date is None


def test_native_date_is_valid_but_datetime_is_not() -> None:
    assert JDCreate.model_validate(body(date(2024, 2, 29))).reference_date == date(2024, 2, 29)
    for value in [datetime(2024, 2, 29), datetime(2024, 2, 29, 12)]:
        with pytest.raises(ValidationError):
            JDCreate.model_validate(body(value))


@pytest.mark.parametrize("value", [None, 0, -1, True, 65, 1.5, "3"])
def test_required_error_cap_rejects_invalid_values(value: object) -> None:
    raw = json.loads(Path("infra/config/test.json").read_bytes())["resources"]
    raw["validation_error_limit"] = value
    with pytest.raises(ValidationError):
        Resources.model_validate(raw)


def test_required_error_cap_rejects_missing() -> None:
    raw = json.loads(Path("infra/config/test.json").read_bytes())["resources"]
    del raw["validation_error_limit"]
    with pytest.raises(ValidationError):
        Resources.model_validate(raw)


@pytest.mark.parametrize("limit", [1, 3])
def test_deterministic_error_order_and_effective_cap(limit: int) -> None:
    raw = json.loads(Path("infra/config/test.json").read_bytes())
    raw["resources"]["validation_error_limit"] = limit
    from cv_foundation.settings import Settings

    with TestClient(create_app(Settings.model_validate(raw))) as configured:
        payload = body("today")
        payload.update(content=" ", source=" ", expected_revision=False)
        first = post(configured, payload)
        second = post(configured, dict(reversed(list(payload.items()))))
    assert first.status_code == second.status_code == 422
    assert first.json() == second.json()
    errors = first.json()["errors"]
    assert len(errors) == limit and first.json()["field"] == errors[0]["field"]
    assert [(e["field"], e["code"]) for e in errors] == sorted(
        (e["field"], e["code"]) for e in errors
    )


@pytest.mark.parametrize(
    "change,field,code",
    [
        ({"status": "unexpected"}, "status", "VALUE_INVALID"),
        ({"expected_revision": 1.5}, "expected_revision", "TYPE_INVALID"),
        ({"previous_jd_id": "bad"}, "previous_jd_id", "VALUE_INVALID"),
        ({"content": " "}, "content", "VALUE_INVALID"),
        ({"source": " "}, "source", "VALUE_INVALID"),
    ],
)
def test_safe_body_field_categories(
    change: dict[str, object], field: str, code: str, client: TestClient
) -> None:
    response = post(client, {**body(), **change})
    assert response.status_code == 422
    assert response.json()["errors"][0]["field"] == field
    assert response.json()["errors"][0]["code"] == code


def test_extra_and_malformed_inputs_never_echo_sentinels(
    client: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    sentinel = "SYNTHETIC_PRIVATE_CONTENT_834bc51"
    extra = post(client, {**body(), sentinel: sentinel})
    malformed = client.post(
        f"/staff/v1/companies/{uuid4()}/positions/{uuid4()}/jd-versions",
        headers={
            "Authorization": "Bearer synthetic-validation-only-not-authenticated",
            "Idempotency-Key": str(uuid4()),
            "Content-Type": "application/json",
        },
        content='{"' + sentinel + '":',
    )
    for response, code in [(extra, "EXTRA_INPUT_FORBIDDEN"), (malformed, "REQUEST_INVALID")]:
        assert response.status_code == 422 and response.json()["field"] is None
        assert response.json()["errors"] == [
            {
                "field": None,
                "code": code,
                "message": "Yêu cầu chứa trường không được phép."
                if code == "EXTRA_INPUT_FORBIDDEN"
                else "Kiểm tra cấu trúc yêu cầu.",
            }
        ]
        assert sentinel not in response.text
        assert all(
            value not in response.text
            for value in ['"input"', '"ctx"', '"loc"', "Traceback", "pydantic.dev", "SELECT "]
        )
    assert sentinel not in caplog.text


def test_other_route_errors_and_unknown_paths_keep_safe_handler(client: TestClient) -> None:
    response = client.post("/auth/v1/login", json={"password": "SYNTHETIC_PRIVATE"})
    assert response.status_code == 422
    assert response.json() == {
        "code": "INPUT_INVALID",
        "message": "Kiểm tra các trường bắt buộc và định dạng dữ liệu.",
    }
    assert "SYNTHETIC_PRIVATE" not in response.text
    unknown = client.post("/staff/v1/unknown", json={"x": "SYNTHETIC_PRIVATE"})
    assert unknown.status_code == 404 and "SYNTHETIC_PRIVATE" not in unknown.text


def test_untrusted_locations_context_and_unknown_categories_are_safely_projected() -> None:
    from cv_api.position_validation import project_validation

    def endpoint() -> None:
        return None

    # A narrow projection unit. Actual registered routing is covered by HTTP cases.
    route = APIRoute("/unit-validation", endpoint=endpoint, operation_id="createJDVersion")
    sentinel = "SYNTHETIC_UNSAFE_LOCATION_a82b"
    error = RequestValidationError(
        [
            {
                "type": "custom-unrecognized",
                "loc": ("body", "content"),
                "msg": sentinel,
                "input": sentinel,
                "ctx": {"secret": sentinel},
            },
            {"type": "value_error", "loc": ("body", sentinel), "msg": sentinel},
            {"type": "value_error", "loc": ("body", "content", sentinel), "msg": sentinel},
            {"type": "extra_forbidden", "loc": ("body", "reference_date"), "msg": sentinel},
        ]
    )
    result = project_validation(route, error, 3)
    assert result is not None and result.field == "content"
    assert result.errors[0].code == "VALUE_INVALID"
    assert len(result.errors) == 3
    assert all(e.field in {"content", None} for e in result.errors)
    assert sentinel not in result.model_dump_json()


def test_openapi_date_nullability_and_public_graph(client: TestClient) -> None:
    from cv_api.app import create_app

    from scripts.export_schema import partition

    settings = load_settings(Path("infra/config/test.json"), Profile.TEST, Component.API)
    document = create_app(settings).openapi()
    jd = document["components"]["schemas"]["JDCreate"]
    assert "reference_date" in jd["required"]
    assert jd["properties"]["reference_date"]["anyOf"] == [
        {"type": "string", "format": "date"},
        {"type": "null"},
    ]
    public = partition(document, {"public"})
    assert not {"JDCreate", "PositionErrorRecord", "PositionFieldError"} & set(
        public["components"]["schemas"]
    )
