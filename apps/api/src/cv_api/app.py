import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated, get_args

from cv_foundation.contracts import (
    JobProjection,
    Liveness,
    PublicCapabilities,
    PublicSubmissionContract,
    Readiness,
    SafeError,
    StaffCapabilities,
    SubmissionReceipt,
)
from cv_foundation.database import PersistenceError, configured_database, database_readiness
from cv_foundation.rubric_assist_contracts import RubricAssistError
from cv_foundation.settings import ClientConfiguration, Settings
from cv_worker.github_profile import fetch_account
from cv_worker.local_ai import manifest as local_ai_manifest
from cv_worker.local_ai.qualification import prompt_digests
from fastapi import Depends, FastAPI, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPBearer
from starlette.requests import Request
from starlette.responses import JSONResponse

from cv_api.ai_assessment_routes import router as ai_assessment_router
from cv_api.ai_assessments import (
    AiAssessments,
    AiJobRunner,
    EvaluatorFactory,
    manifest_digest,
    supervised_evaluator,
)
from cv_api.application_routes import router as application_router
from cv_api.application_validation import project_validation as application_validation
from cv_api.applications import ApplicationError, Applications
from cv_api.assessment_routes import router as assessment_router
from cv_api.assessments import AssessmentError, Assessments, assessment_validation
from cv_api.auth_boundary import AuthenticationBoundary, pdf_byte_limit, pdf_slots
from cv_api.auth_routes import proof, router
from cv_api.authentication import Authentication, AuthenticationError
from cv_api.blind import BlindPages
from cv_api.blind_routes import router as blind_router
from cv_api.candidate_routes import router as candidate_router
from cv_api.candidate_validation import project_validation as candidate_validation
from cv_api.candidates import CandidateError, Candidates
from cv_api.companies import Companies, CompanyError
from cv_api.company_routes import metadata_router as company_metadata_router
from cv_api.company_routes import router as company_router
from cv_api.cv_links import router as cv_links_router
from cv_api.documents import DocumentError, configured_documents
from cv_api.erasure import Erasure
from cv_api.erasure_routes import router as erasure_router
from cv_api.erasure_routes import validation_record as erasure_validation
from cv_api.errors import classify, message
from cv_api.fairness import FairnessChecks
from cv_api.fairness_routes import router as fairness_router
from cv_api.github import (
    GithubFetch,
    GithubReader,
    GithubRefusal,
    LinkFinder,
    authorize_pdf,
    unwired_links,
)
from cv_api.github_routes import router as github_router
from cv_api.integrity import IntegrityError, IntegritySignals
from cv_api.integrity_routes import router as integrity_router
from cv_api.pdf_extraction import router as pdf_extraction_router
from cv_api.pdf_routes import pdf_error
from cv_api.pdf_routes import router as pdf_router
from cv_api.pdf_validation import PdfValidationError
from cv_api.position_routes import router as position_router
from cv_api.position_validation import project_validation
from cv_api.positions import PositionError, Positions
from cv_api.report_routes import router as report_router
from cv_api.reports import ReportError, Reports
from cv_api.rubric_assist import (
    ModelTaskReadiness,
    RubricAssist,
    RubricAssistReadiness,
    RubricAssistRefusal,
)
from cv_api.rubric_assist_routes import router as rubric_assist_router
from cv_api.rubric_routes import router as rubric_router
from cv_api.rubrics import RubricError, Rubrics
from cv_api.screening import Screening, ScreeningError
from cv_api.screening_routes import router as screening_router
from cv_api.support import Support
from cv_api.support_routes import router as support_router
from cv_api.support_routes import validation_record as support_validation
from cv_api.timeline import CvTimeline
from cv_api.timeline_routes import router as timeline_router

bearer = HTTPBearer(auto_error=False)

# Rubric/JD routes share one error envelope with a nullable field and quality slot.
RUBRIC_OPERATIONS = frozenset(
    {
        "listRubricDefinitions",
        "getRubricDefinition",
        "writeRubricDefinition",
        "listJobSourceVersions",
        "writeJobSourceVersion",
    }
)


# Refusals that carry their HTTP status and the record the client reads.
RecordError = (
    ApplicationError
    | ReportError
    | ScreeningError
    | IntegrityError
    | AssessmentError
    | CandidateError
    | RubricError
    | CompanyError
)


async def record_error(_: Request, exc: RecordError) -> JSONResponse:
    record = exc.record if isinstance(exc.record, dict) else exc.record.model_dump()
    return JSONResponse(
        status_code=exc.status, content=record, headers={"Cache-Control": "no-store"}
    )


def create_app(
    settings: Settings,
    *,
    ai_evaluator: EvaluatorFactory | None = None,
    github_fetch: GithubFetch | None = None,
    github_links: LinkFinder | None = None,
) -> FastAPI:
    """`ai_evaluator`, `github_fetch` and `github_links` replace runtime or external
    dependencies, for tests only."""
    database = configured_database(settings)
    # Read once so a broken manifest stops startup; asset files are checked per readiness call,
    # with hashing on a background thread so /ready never waits for it.
    ai_manifest = local_ai_manifest.configured_manifest(settings)
    ai_readiness = local_ai_manifest.LocalAIReadiness(
        settings, ai_manifest, prompt_digests(settings.local_ai)
    )
    authentication = Authentication(database, settings)
    # One background runner per API process, only when local AI is enabled and a database
    # holds the jobs. It is started and stopped by the lifespan.
    ai_runner: AiJobRunner | None = None
    if ai_manifest is not None and database is not None:
        ai_runner = AiJobRunner(
            authentication,
            (ai_evaluator or supervised_evaluator)(settings, ai_manifest),
            runtime_tag=ai_manifest.runtime_tag,
            manifest_digest=manifest_digest(settings),
            batch_max_jobs=settings.local_ai.batch_max_jobs,
            task_ttl_s=settings.rubric_assistant.result_ttl_s,
            queue_order=settings.screening.ai_queue_order,
        )

    task_readiness = ModelTaskReadiness(settings, ai_manifest)
    assist_readiness = RubricAssistReadiness(settings, ai_manifest, tasks=task_readiness)

    def staff_authority(token: Annotated[str, Depends(proof)]) -> None:
        with authentication.staff(token):
            pass

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        # Start the first verification now rather than on the first /ready.
        ai_readiness.current()
        task_readiness.start()
        if ai_runner is not None:
            await asyncio.to_thread(ai_runner.start)
        try:
            yield
        finally:
            if ai_runner is not None:
                await asyncio.to_thread(ai_runner.stop)
            if database is not None:
                database.close()

    app = FastAPI(title="Agency CV API", version="1.1.5", lifespan=lifespan)
    documents = configured_documents(authentication, settings)
    app.state.documents = documents
    app.state.ai_runner = ai_runner
    pdf_requests = pdf_slots(settings.resources)
    app.add_middleware(
        AuthenticationBoundary,
        settings=settings,
        max_bytes=authentication.policy.request_max_bytes,
        pdf_requests=pdf_requests,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.network.cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "Idempotency-Key",
            "X-Bootstrap-Authority",
            "Range",
            "If-Range",
        ],
        expose_headers=["Accept-Ranges", "Content-Range", "Content-Disposition"],
    )
    app.include_router(router(authentication))
    app.include_router(
        pdf_router(documents, settings.resources, settings.network.request_timeout_ms, pdf_requests)
    )
    app.include_router(pdf_extraction_router(documents, settings.resources))
    app.include_router(cv_links_router(documents, settings.resources))
    github_authorize = authorize_pdf(documents, pdf_byte_limit(settings.resources))
    app.include_router(
        github_router(
            GithubReader(
                # Part 1's CV link reader replaces unwired_links once merged.
                find_links=github_links or unwired_links(github_authorize),
                authorize=github_authorize,
                readiness=lambda: task_readiness.reason(ai_runner),
                runner=ai_runner,
                settings=settings,
                fetch=github_fetch or fetch_account,
            )
        )
    )
    app.add_exception_handler(DocumentError, pdf_error)
    app.add_exception_handler(PdfValidationError, pdf_error)
    companies = Companies(authentication, settings.resources)
    app.include_router(company_router(companies))
    app.include_router(company_metadata_router(companies))
    app.include_router(position_router(Positions(authentication, settings.resources)))
    app.include_router(rubric_router(Rubrics(Positions(authentication, settings.resources))))
    app.include_router(
        rubric_assist_router(
            RubricAssist(
                Positions(authentication, settings.resources),
                settings,
                assist_readiness,
                ai_runner,
            )
        )
    )
    app.include_router(candidate_router(Candidates(authentication, settings.resources)))
    app.include_router(erasure_router(Erasure(authentication, documents)))
    app.include_router(support_router(Support(authentication)))
    app.include_router(application_router(Applications(authentication, settings.resources)))
    app.include_router(report_router(Reports(authentication, settings.resources)))
    # One derived-signal cache per API process, shared by the board and the review screen.
    integrity = IntegritySignals(authentication, settings.resources)
    app.include_router(integrity_router(integrity))
    app.include_router(timeline_router(CvTimeline(integrity)))
    app.include_router(blind_router(BlindPages(integrity)))
    app.include_router(
        screening_router(
            Screening(
                authentication,
                settings.resources,
                integrity,
                ai_steps=ai_runner,
            ),
            settings.network.request_timeout_ms,
            pdf_requests,
        )
    )

    def ai_reason() -> str | None:
        return ai_assessments.unavailable_reason()

    assessments = Assessments(authentication, settings.resources, ai_reason=ai_reason)
    ai_assessments = AiAssessments(assessments, ai_readiness, ai_runner, settings.resources)
    app.include_router(assessment_router(assessments))
    app.include_router(ai_assessment_router(ai_assessments))
    app.include_router(fairness_router(FairnessChecks(integrity, ai_assessments)))

    for refusal in get_args(RecordError):
        app.exception_handler(refusal)(record_error)

    @app.exception_handler(RubricAssistRefusal)
    async def rubric_assist_error(_: Request, exc: RubricAssistRefusal) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status,
            content=RubricAssistError(
                code=exc.code, message=exc.message, reason=exc.reason
            ).model_dump(),
            headers={"Cache-Control": "no-store"},
        )

    @app.exception_handler(GithubRefusal)
    async def github_error(_: Request, exc: GithubRefusal) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status,
            content=SafeError(code=exc.code, message=exc.message).model_dump(),
            headers={"Cache-Control": "no-store"},
        )

    @app.exception_handler(PositionError)
    async def position_error(request: Request, exc: PositionError) -> JSONResponse:
        operation = getattr(request.scope.get("route"), "operation_id", None)
        if operation in RUBRIC_OPERATIONS:
            return JSONResponse(
                status_code=exc.status,
                content={
                    "code": str(exc),
                    "message": exc.record.message,
                    "field": None,
                    "quality": None,
                },
                headers={"Cache-Control": "no-store"},
            )
        return JSONResponse(
            status_code=exc.status,
            content=exc.record.model_dump(),
            headers={"Cache-Control": "no-store"},
        )

    @app.exception_handler(AuthenticationError)
    @app.exception_handler(PersistenceError)
    async def authentication_error(_: Request, exc: Exception) -> JSONResponse:
        status, code = classify(exc)
        return JSONResponse(
            status_code=status,
            content={"code": code, "message": message(status, code)},
            headers={"Cache-Control": "no-store"},
        )

    @app.exception_handler(HTTPException)
    async def safe_exception(_: Request, exc: HTTPException) -> JSONResponse:
        code = str(exc.detail) if isinstance(exc.detail, str) else "REQUEST_REJECTED"
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "code": code,
                "message": "Chức năng chưa khả dụng hoặc quyền truy cập không hợp lệ.",
            },
        )

    @app.exception_handler(RequestValidationError)
    async def safe_validation(request: Request, exc: RequestValidationError) -> JSONResponse:
        application = application_validation(request.scope.get("route"), exc)
        if application is not None:
            return JSONResponse(status_code=422, content=application.model_dump())
        candidate = candidate_validation(
            request.scope.get("route"), exc, settings.resources.validation_error_limit
        )
        if candidate is not None:
            return JSONResponse(
                status_code=422,
                content=candidate.model_dump(),
                headers={"Cache-Control": "no-store"},
            )
        erasure = erasure_validation(request.scope.get("route"), exc)
        if erasure is not None:
            return JSONResponse(
                status_code=422,
                content=erasure,
                headers={"Cache-Control": "no-store"},
            )
        support = support_validation(request.scope.get("route"), exc)
        if support is not None:
            return JSONResponse(status_code=422, content=support)
        assessment = assessment_validation(request.scope.get("route"), exc)
        if assessment is not None:
            return JSONResponse(
                status_code=422,
                content=assessment,
                headers={"Cache-Control": "no-store"},
            )
        operation = getattr(request.scope.get("route"), "operation_id", None)
        if operation in RUBRIC_OPERATIONS:
            return JSONResponse(
                status_code=422,
                content={
                    "code": "RUBRIC_INPUT_INVALID",
                    "message": "Kiểm tra trường bắt buộc, kiểu dữ liệu và định dạng số chính xác.",
                    "field": None,
                    "quality": None,
                },
                headers={"Cache-Control": "no-store"},
            )
        projected = project_validation(
            request.scope.get("route"), exc, settings.resources.validation_error_limit
        )
        return JSONResponse(
            status_code=422,
            content=projected.model_dump()
            if projected is not None
            else {
                "code": "INPUT_INVALID",
                "message": "Kiểm tra các trường bắt buộc và định dạng dữ liệu.",
            },
            headers={"Cache-Control": "no-store"},
        )

    @app.get("/live", response_model=Liveness, tags=["system"], operation_id="apiLiveness")
    def live() -> Liveness:
        return Liveness(component="api", alive=True)

    @app.get(
        "/ready",
        response_model=Readiness,
        tags=["system"],
        operation_id="apiReadiness",
        responses={503: {"model": Readiness}},
    )
    def ready() -> JSONResponse:
        state = database_readiness(
            "api",
            database,
            document_storage_configured=documents is not None,
            local_ai=ai_readiness.current().capability(),
        )
        return JSONResponse(
            status_code=200 if state.ready else 503,
            content=state.model_dump(),
            headers={"Cache-Control": "no-store"},
        )

    @app.get(
        "/public/capabilities",
        response_model=PublicCapabilities,
        tags=["public"],
        operation_id="publicCapabilities",
    )
    def public_capabilities() -> PublicCapabilities:
        return PublicCapabilities(
            jobs="unavailable", applications="unavailable", code="PUBLIC_FEATURES_NOT_IMPLEMENTED"
        )

    @app.get(
        "/public/jobs",
        response_model=list[JobProjection],
        tags=["public"],
        operation_id="publicJobs",
        responses={503: {"model": SafeError}},
    )
    def public_jobs() -> None:
        raise HTTPException(status_code=503, detail="JOBS_NOT_IMPLEMENTED")

    @app.post(
        "/public/applications",
        response_model=SubmissionReceipt,
        tags=["public"],
        operation_id="publicApplication",
        responses={503: {"model": SafeError}},
    )
    def public_application(_: PublicSubmissionContract) -> None:
        # No accepted receipt or file/candidate creation exists in this phase.
        raise HTTPException(status_code=503, detail="PUBLIC_INTAKE_NOT_IMPLEMENTED")

    @app.get(
        "/staff/capabilities",
        response_model=StaffCapabilities,
        tags=["staff"],
        operation_id="staffCapabilities",
        dependencies=[Depends(staff_authority)],
        responses={401: {"model": SafeError}, 403: {"model": SafeError}},
    )
    def staff_capabilities() -> StaffCapabilities:
        return StaffCapabilities(authentication="ready", code="AUTHENTICATED")

    # Projection schema is generated from the same authoritative model, not a second validator.
    @app.get(
        "/contracts/client-configuration",
        response_model=ClientConfiguration,
        tags=["contract"],
        operation_id="clientConfigurationContract",
        include_in_schema=True,
    )
    def config_contract() -> None:
        raise HTTPException(status_code=503, detail="SCHEMA_ONLY")

    return app
