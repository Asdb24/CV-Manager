"""Stable typed candidate errors without values, validator contexts or attacker field names."""

from typing import Literal, cast, get_args

from cv_foundation.candidate_contracts import (
    CandidateConsentRenew,
    CandidateCreate,
    CandidateEdit,
    CandidateErrorRecord,
    CandidateField,
    CandidateFieldError,
    CandidateGuard,
    CandidateHistoryQuery,
    CandidateMetadataQuery,
    CandidateQuery,
    CandidateRead,
)
from cv_foundation.settings import ClosedModel
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute

INPUT_MODELS: dict[str, tuple[str, type[ClosedModel]]] = {
    "listCandidates": ("query", CandidateQuery),
    "candidateMetadata": ("query", CandidateMetadataQuery),
    "getCandidate": ("query", CandidateRead),
    "candidateDuplicates": ("query", CandidateRead),
    "candidateHistory": ("query", CandidateHistoryQuery),
    "createCandidate": ("body", CandidateCreate),
    "editCandidate": ("body", CandidateEdit),
    "archiveCandidate": ("body", CandidateGuard),
    "restoreCandidate": ("body", CandidateGuard),
    "withdrawCandidate": ("body", CandidateGuard),
    "renewCandidateConsent": ("body", CandidateConsentRenew),
}


def project_validation(
    route: object, exc: RequestValidationError, limit: int
) -> CandidateErrorRecord | None:
    if not isinstance(route, APIRoute) or route.operation_id not in INPUT_MODELS:
        return None
    origin, model = INPUT_MODELS[route.operation_id]
    errors: dict[tuple[str | None, str], CandidateFieldError] = {}
    for error in exc.errors():
        loc, category = error.get("loc", ()), error.get("type", "")
        field: CandidateField | None = None
        if category not in {"extra_forbidden", "json_invalid"} and len(loc) == 2:
            location, name = loc
            if (
                location == origin
                and name in model.model_fields
                and name in get_args(CandidateField)
            ):
                field = cast(CandidateField, name)
            elif location == "path" and name == "candidate_id":
                field = "candidate_id"
            elif location == "header" and name == "Idempotency-Key":
                field = "idempotency_key"
        code: Literal[
            "FIELD_REQUIRED",
            "VALUE_INVALID",
            "TYPE_INVALID",
            "TIMESTAMP_INVALID",
            "EXTRA_INPUT_FORBIDDEN",
            "REQUEST_INVALID",
        ]
        if category == "extra_forbidden":
            code, message = "EXTRA_INPUT_FORBIDDEN", "Yêu cầu chứa trường không được phép."
        elif field is None:
            code, message = "REQUEST_INVALID", "Kiểm tra cấu trúc yêu cầu."
        elif category == "missing":
            code, message = "FIELD_REQUIRED", "Trường này là bắt buộc."
        elif field == "consent_expires_at":
            code, message = "TIMESTAMP_INVALID", "Nhập thời điểm RFC3339 có múi giờ."
        elif "type" in category or "parsing" in category:
            code, message = "TYPE_INVALID", "Kiểm tra kiểu dữ liệu của trường."
        else:
            code, message = "VALUE_INVALID", "Kiểm tra giá trị và giới hạn của trường."
        errors[field, code] = CandidateFieldError(field=field, code=code, message=message)
    ordered = sorted(errors.values(), key=lambda e: (e.field is None, e.field or "", e.code))[
        :limit
    ]
    return CandidateErrorRecord(
        code="CANDIDATE_INPUT_INVALID",
        message="Kiểm tra các trường bắt buộc và định dạng.",
        field=next((e.field for e in ordered if e.field is not None), None),
        errors=ordered,
    )
