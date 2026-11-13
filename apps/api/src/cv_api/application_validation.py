"""Only named application fields can appear in validation feedback."""

from cv_foundation.application_contracts import (
    ApplicationCreate,
    ApplicationErrorRecord,
    ApplicationHistoryQuery,
    ApplicationMove,
    ApplicationQuery,
    ApplicationRead,
)
from cv_foundation.settings import ClosedModel
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute

INPUT_MODELS: dict[str, tuple[str, type[ClosedModel]]] = {
    "listApplications": ("query", ApplicationQuery),
    "createApplication": ("body", ApplicationCreate),
    "getApplication": ("query", ApplicationRead),
    "listApplicationHistory": ("query", ApplicationHistoryQuery),
    "moveApplicationStage": ("body", ApplicationMove),
}


def project_validation(route: object, exc: RequestValidationError) -> ApplicationErrorRecord | None:
    if not isinstance(route, APIRoute) or route.operation_id not in INPUT_MODELS:
        return None
    location, model = INPUT_MODELS[route.operation_id]
    field = None
    for item in exc.errors():
        loc = item.get("loc", ())
        if len(loc) != 2 or item.get("type") in {"extra_forbidden", "json_invalid"}:
            continue
        origin, name = loc
        if origin == location and isinstance(name, str) and name in model.model_fields:
            field = name
        elif origin == "path" and name == "application_id":
            field = "application_id"
        elif origin == "header" and name == "Idempotency-Key":
            field = "idempotency_key"
        if field is not None:
            break
    return ApplicationErrorRecord(
        code="APPLICATION_INPUT_INVALID",
        message="Kiểm tra trường bắt buộc và định dạng dữ liệu.",
        field=field,
    )
