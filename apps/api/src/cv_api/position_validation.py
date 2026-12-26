"""Allowlisted position validation projection; raw input/context never enters an error."""

from typing import Literal, cast

from cv_foundation.position_contracts import (
    JDCreate,
    JDPageQuery,
    PositionCreate,
    PositionEdit,
    PositionErrorRecord,
    PositionField,
    PositionFieldError,
    PositionGuard,
    PositionQuery,
    PositionRead,
)
from cv_foundation.settings import ClosedModel
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute

GENERIC_MESSAGE = "Kiểm tra các trường bắt buộc và định dạng dữ liệu."
DATE_MESSAGE = "Nhập ngày theo định dạng YYYY-MM-DD hoặc để trống."

# Fixed operation/DTO definitions, not caller-selected location strings.
INPUT_MODELS: dict[str, tuple[str, type[ClosedModel]]] = {
    "createPosition": ("body", PositionCreate),
    "editPosition": ("body", PositionEdit),
    "archivePosition": ("body", PositionGuard),
    "restorePosition": ("body", PositionGuard),
    "createJDVersion": ("body", JDCreate),
    "listAllPositions": ("query", PositionQuery),
    "listPositions": ("query", PositionQuery),
    "getPosition": ("query", PositionRead),
    "listJDVersions": ("query", JDPageQuery),
    "getJDVersion": ("query", PositionRead),
}
PATH_FIELDS = {"company_id": "company_id", "position_id": "position_id", "jd_id": "jd_id"}
ErrorCode = Literal[
    "DATE_FORMAT_INVALID",
    "FIELD_REQUIRED",
    "VALUE_INVALID",
    "TYPE_INVALID",
    "EXTRA_INPUT_FORBIDDEN",
    "REQUEST_INVALID",
]


def project_validation(
    route: object, exc: RequestValidationError, limit: int
) -> PositionErrorRecord | None:
    if not isinstance(route, APIRoute) or route.operation_id not in INPUT_MODELS:
        return None
    location, model = INPUT_MODELS[route.operation_id]
    errors: dict[tuple[str | None, str], PositionFieldError] = {}
    for item in exc.errors():
        field: PositionField | None = None
        category = item.get("type")
        loc = item.get("loc", ())
        # Extra keys and JSON/parser locations are always request-level, even if a key
        # happens to match another operation's known field.
        if (
            category not in {"extra_forbidden", "json_invalid"}
            and len(loc) == 2
            and isinstance(loc[1], str)
        ):
            origin, name = loc
            if origin == location and name in model.model_fields:
                field = cast(PositionField, name)
            elif origin == "path" and name in PATH_FIELDS:
                field = cast(PositionField, PATH_FIELDS[name])
            elif origin == "header" and name == "Idempotency-Key":
                field = "idempotency_key"
        code: ErrorCode
        if category == "extra_forbidden":
            code, message = "EXTRA_INPUT_FORBIDDEN", "Yêu cầu chứa trường không được phép."
        elif category == "json_invalid" or field is None:
            code, message = "REQUEST_INVALID", "Kiểm tra cấu trúc yêu cầu."
        elif category == "missing":
            code, message = "FIELD_REQUIRED", "Trường này là bắt buộc."
        elif field == "reference_date":
            code, message = "DATE_FORMAT_INVALID", DATE_MESSAGE
        elif category in {
            "string_type",
            "int_type",
            "int_parsing",
            "int_from_float",
            "bool_type",
            "bool_parsing",
            "uuid_type",
            "model_type",
            "list_type",
            "dict_type",
        }:
            code, message = "TYPE_INVALID", "Kiểm tra kiểu dữ liệu của trường."
        else:
            code, message = "VALUE_INVALID", "Kiểm tra giá trị và giới hạn của trường."
        if field == "reference_date":
            message = DATE_MESSAGE
        errors[field, code] = PositionFieldError(field=field, code=code, message=message)
    ordered = sorted(errors.values(), key=lambda e: (e.field is None, e.field or "", e.code))
    if not ordered:
        ordered = [
            PositionFieldError(
                field=None, code="REQUEST_INVALID", message="Kiểm tra cấu trúc yêu cầu."
            )
        ]
    selected = ordered[:limit]
    return PositionErrorRecord(
        code="INPUT_INVALID",
        message=GENERIC_MESSAGE,
        field=next((e.field for e in selected if e.field is not None), None),
        errors=selected,
    )
