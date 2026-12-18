"""The sole operational-settings validator. Browser projections are allowlists."""

from __future__ import annotations

import argparse
import json
from decimal import Decimal
from enum import StrEnum
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    SecretStr,
    ValidationError,
    model_validator,
)
from pydantic_core import PydanticCustomError


class ClosedModel(BaseModel):
    # A validation error's text never quotes the input it refused: the input may be a CV text
    # or a candidate's details, and that text can reach a log (cv_foundation.safe_logging).
    model_config = ConfigDict(extra="forbid", frozen=True, hide_input_in_errors=True)


class InfrastructureSettings(ClosedModel):
    profile: Literal["development", "test"]
    project: str = Field(pattern=r"^cv-synthetic-[a-z]+$")
    bind_host: Literal["127.0.0.1"]
    port: int = Field(ge=1, le=65535, strict=True)
    database: str = Field(pattern=r"^cv_synthetic_[a-z]+$")
    role: str = Field(pattern=r"^cv_synthetic_[a-z]+$")
    password_environment: str = Field(pattern=r"^[A-Z][A-Z0-9_]*$")
    health_interval_seconds: int = Field(gt=0, le=120, strict=True)
    health_timeout_seconds: int = Field(gt=0, le=120, strict=True)
    health_retries: int = Field(gt=0, le=100, strict=True)
    memory_bytes: int = Field(gt=0, le=10737418240, strict=True)


class DatabaseTestSettings(ClosedModel):
    """Isolated synthetic cluster settings; never a recipient runtime manifest."""

    profile: Literal["test"]
    cluster_directory: str = Field(min_length=1)
    credential_file: str = Field(min_length=1)
    host: Literal["127.0.0.1"]
    port: int = Field(ge=1, le=65535, strict=True)
    database: str = Field(pattern=r"^cv_phase03_[a-z_]+$")
    connect_timeout_seconds: int = Field(gt=0, le=60, strict=True)
    statement_timeout_ms: int = Field(gt=0, le=120000, strict=True)
    lock_timeout_ms: int = Field(gt=0, le=120000, strict=True)
    startup_timeout_seconds: int = Field(gt=0, le=120, strict=True)
    seed_validity_seconds: int = Field(gt=0, le=604800, strict=True)
    synthetic_company_count: int = Field(gt=0, le=100000, strict=True)
    synthetic_person_count: int = Field(gt=0, le=100000, strict=True)
    query_page_size: int = Field(gt=0, le=1000, strict=True)

    @model_validator(mode="after")
    def owned_paths(self) -> DatabaseTestSettings:
        root = Path.cwd().resolve()
        for value in [self.cluster_directory, self.credential_file]:
            if not (root / value).resolve().is_relative_to(root / ".local" / "phase03"):
                raise ValueError("DATABASE_TEST_PATH_OUTSIDE_OWNED_DIRECTORY")
        return self


class DatabaseConnectionSettings(ClosedModel):
    host: str = Field(min_length=1)
    port: int = Field(ge=1, le=65535, strict=True)
    database: str = Field(min_length=1)
    user: Literal["cv_runtime", "cv_public", "cv_probe"]
    password: SecretStr
    sslmode: Literal["disable", "verify-full"]
    sslrootcert: str | None
    connect_timeout_seconds: int = Field(gt=0, le=60, strict=True)
    statement_timeout_ms: int = Field(gt=0, le=120000, strict=True)
    lock_timeout_ms: int = Field(gt=0, le=120000, strict=True)
    connection_limit: int = Field(gt=0, le=64, strict=True)
    # Idle pooled connections are closed after this many seconds (minimum psycopg_pool allows).
    pool_idle_seconds: int = Field(default=60, ge=10, le=3600, strict=True)

    @model_validator(mode="after")
    def secure_connection(self) -> DatabaseConnectionSettings:
        if not self.password.get_secret_value():
            raise ValueError("DATABASE_PASSWORD_REQUIRED")
        if self.sslmode == "disable" and self.host not in {"127.0.0.1", "::1"}:
            raise ValueError("DATABASE_TLS_REQUIRED")
        if self.sslmode == "verify-full" and not self.sslrootcert:
            raise ValueError("DATABASE_TRUST_ROOT_REQUIRED")
        return self


class Profile(StrEnum):
    DEVELOPMENT = "development"
    TEST = "test"
    STANDALONE = "standalone"
    SERVER = "server"
    CONNECTED = "connected"


class Component(StrEnum):
    DESKTOP = "desktop"
    WEB = "web"
    API = "api"
    WORKER = "worker"
    LOCAL_AI = "local_ai"


class Binding(ClosedModel):
    host: str
    port: int = Field(ge=1, le=65535, strict=True)


class Network(ClosedModel):
    api_origin: str
    desktop_origin: str
    native_desktop_origin: Literal["http://tauri.localhost"]
    web_origin: str
    worker_origin: str
    ai_origin: str
    approved_server_origin: str | None
    cors_origins: list[str]
    api_binding: Binding
    worker_binding: Binding
    request_timeout_ms: int = Field(gt=0, le=120000, strict=True)
    shutdown_timeout_ms: int = Field(gt=0, le=120000, multiple_of=1000, strict=True)
    keep_alive_seconds: int = Field(gt=0, le=120, strict=True)
    tls_verify: Literal[True]
    redirect_policy: Literal["deny"]
    csp_script_policy: Literal["nonce-self"]
    csp_frame_ancestors: Literal["none"]


class Resources(ClosedModel):
    policy_version: str = Field(min_length=1)
    validation_error_limit: int = Field(gt=0, le=64, strict=True)
    max_pdf_bytes: int = Field(gt=0, le=1073741824, strict=True)
    max_pdf_pages: int = Field(gt=0, le=10000, strict=True)
    max_text_characters: int = Field(gt=0, le=10000000, strict=True)
    worker_queue_size: int = Field(gt=0, le=10000, strict=True)
    worker_concurrency: int = Field(gt=0, le=64, strict=True)
    worker_task_timeout_ms: int = Field(gt=0, le=120000, strict=True)
    temp_expiry_seconds: int = Field(gt=0, le=86400, strict=True)
    temp_capacity_bytes: int = Field(gt=0, le=10737418240, strict=True)
    public_page_size: int = Field(gt=0, le=200, strict=True)
    public_submission_quota: int = Field(gt=0, le=10000, strict=True)
    company_name_characters: int = Field(gt=0, le=10000, strict=True)
    company_location_characters: int = Field(gt=0, le=10000, strict=True)
    company_email_characters: int = Field(gt=0, le=320, strict=True)
    company_phone_characters: int = Field(gt=0, le=1000, strict=True)
    company_page_size: int = Field(gt=0, le=1000, strict=True)
    company_max_page_size: int = Field(gt=0, le=1000, strict=True)
    company_search_characters: int = Field(gt=0, le=1000, strict=True)
    company_duplicate_limit: int = Field(gt=0, le=100, strict=True)
    position_title_characters: int = Field(gt=0, le=10000, strict=True)
    jd_content_characters: int = Field(gt=0, le=1000000, strict=True)
    jd_source_characters: int = Field(gt=0, le=10000, strict=True)
    position_page_size: int = Field(gt=0, le=1000, strict=True)
    position_max_page_size: int = Field(gt=0, le=1000, strict=True)
    position_search_characters: int = Field(gt=0, le=1000, strict=True)
    rubric_criteria_limit: int = Field(gt=0, le=64, strict=True)
    rubric_source_limit: int = Field(gt=0, le=128, strict=True)
    rubric_interval_limit: int = Field(gt=0, le=64, strict=True)
    rubric_text_characters: int = Field(gt=0, le=100000, strict=True)
    rubric_decimal_characters: int = Field(ge=3, le=128, strict=True)
    candidate_name_characters: int = Field(gt=0, le=10000, strict=True)
    candidate_email_characters: int = Field(gt=0, le=320, strict=True)
    candidate_phone_characters: int = Field(gt=0, le=1000, strict=True)
    candidate_source_characters: int = Field(gt=0, le=10000, strict=True)
    candidate_reason_characters: int = Field(gt=0, le=10000, strict=True)
    candidate_page_size: int = Field(gt=0, le=1000, strict=True)
    candidate_max_page_size: int = Field(gt=0, le=1000, strict=True)
    candidate_search_characters: int = Field(gt=0, le=1000, strict=True)
    candidate_duplicate_limit: int = Field(gt=0, le=100, strict=True)
    application_page_size: int = Field(gt=0, le=1000, strict=True)
    application_max_page_size: int = Field(gt=0, le=1000, strict=True)
    application_reason_characters: int = Field(gt=0, le=10000, strict=True)
    # Strict scoring: a level cited only by skill or education lines (no experience fact)
    # cannot exceed this level.
    assessment_skill_only_max_level: int = Field(ge=1, le=5, strict=True)
    # Highest level for 1, 2, ... cited facts; the last entry also covers more citations.
    assessment_levels_by_citations: list[Annotated[int, Field(ge=1, le=5, strict=True)]] = Field(
        min_length=1, max_length=5
    )

    @model_validator(mode="after")
    def company_bounds(self) -> Resources:
        if self.company_page_size > self.company_max_page_size:
            raise ValueError("COMPANY_PAGE_CONFIGURATION_INVALID")
        if self.position_page_size > self.position_max_page_size:
            raise ValueError("POSITION_PAGE_CONFIGURATION_INVALID")
        if (
            self.candidate_page_size > self.candidate_max_page_size
            or self.candidate_duplicate_limit > self.candidate_max_page_size
        ):
            raise ValueError("CANDIDATE_PAGE_CONFIGURATION_INVALID")
        if self.application_page_size > self.application_max_page_size:
            raise ValueError("APPLICATION_PAGE_CONFIGURATION_INVALID")
        levels = self.assessment_levels_by_citations
        if any(low > high for low, high in zip(levels, levels[1:], strict=False)):
            raise ValueError("ASSESSMENT_EVIDENCE_LEVELS_INVALID")
        return self


def decimal_text(value: object) -> object:
    # Thresholds are written as decimal strings; a JSON float would already be rounded.
    if isinstance(value, Decimal):
        return value
    if not isinstance(value, str):
        raise PydanticCustomError("decimal_text_required", "DECIMAL_TEXT_REQUIRED")
    return value


DecimalText = Annotated[Decimal, BeforeValidator(decimal_text), Field(allow_inf_nan=False)]


class LocalAISettings(ClosedModel):
    """Two local models run one at a time by llama-server; file names live in the manifest."""

    enabled: bool = Field(strict=True)
    # Peak working set of one model process, measured with PSAPI (AI_QUALIFICATION R2).
    peak_working_set_bytes: int = Field(gt=0, le=5368709120, strict=True)
    # Free physical memory required beyond the model file size before a model is loaded.
    memory_headroom_bytes: int = Field(ge=0, le=17179869184, strict=True)
    # llama-server -t: threads that generate tokens, one at a time.
    threads: int = Field(ge=1, le=64, strict=True)
    # llama-server -tb: threads that read the prompt in batches; prompt reading scales with
    # threads further than generation does.
    threads_batch: int = Field(ge=1, le=64, strict=True)
    # llama-server -fa.
    flash_attention: Literal["on", "off", "auto"]
    # Most queued jobs one batch takes: AI 1 is loaded once for them all, then AI 2 once.
    # Each job still has its own budget (task_budget_ms). A job's result is stored when the
    # stage of its last model turn ends (AI 1 for one without a validated quote, else AI 2), so
    # a larger batch delays every result, the first one too, by the other jobs' turns there.
    batch_max_jobs: int = Field(ge=1, le=64, strict=True)
    ai1_context_tokens: int = Field(gt=0, le=262144, strict=True)
    ai2_context_tokens: int = Field(gt=0, le=262144, strict=True)
    # Most tokens one AI 1 request (one criterion group, ai1.criterion_groups) may generate.
    ai1_max_tokens: int = Field(gt=0, le=262144, strict=True)
    startup_timeout_ms: int = Field(gt=0, le=600000, strict=True)
    request_timeout_ms: int = Field(gt=0, le=600000, strict=True)
    # A CV's time budget grows with its work (task_budget_ms): a base, plus one share per AI 1
    # request and one per criterion. It counts the CV's requests plus each model process it
    # used, from load until the process is gone (AI_QUALIFICATION R3); in a batch, an even
    # share of each shared load and stop.
    task_base_ms: int = Field(gt=0, le=600000, strict=True)
    task_per_request_ms: int = Field(ge=0, le=600000, strict=True)
    task_per_criterion_ms: int = Field(ge=0, le=600000, strict=True)
    ai2_min_probability: DecimalText
    ai2_min_margin: DecimalText
    quotes_per_criterion: int = Field(ge=1, le=20, strict=True)
    # Where a batch runs (docs/design/GPU_DEVICE.md): "cpu"; "cuda" or "vulkan" only, never
    # falling back (to measure one); "auto" the first GPU backend whose manifest allows it and
    # whose device passes the probe, else the CPU.
    device: Literal["cpu", "auto", "cuda", "vulkan"] = "cpu"
    # Free VRAM required beyond the model file size before a model is loaded on a GPU: Windows
    # spills a model that does not fit into shared memory silently, many times slower.
    vram_headroom_bytes: int = Field(default=1073741824, ge=0, le=17179869184, strict=True)
    # The probe that admits a GPU: its last answer within this time and each of its
    # probabilities within the tolerance of the backend's measured answer. On the RTX 4060
    # laptop (05/12/2026) d1 answers it in 49 ms on CUDA, about 0.1 s on Vulkan, 857–898 ms on
    # the integrated Radeon 780M and about 3 s on the CPU. Any GPU faster than the CPU is used,
    # an integrated one too (owner, 05/12/2026); the bar keeps out a CUDA build that silently
    # runs on the CPU.
    probe_max_ms: int = Field(default=2000, gt=0, le=60000, strict=True)
    probe_tolerance: DecimalText = Decimal("0.01")
    # How long auto keeps a GPU that failed out, and stays on the CPU once no GPU passed,
    # before it tries them again: a laptop turns its discrete GPU off without its charger (RTX
    # 4060 laptop, 06/12/2026) and on again with it.
    gpu_retry_ms: int = Field(default=600000, ge=0, le=86400000, strict=True)

    def task_budget_ms(self, requests: int, criteria: int) -> int:
        """The time budget of a CV whose rubric has `criteria` criteria, sent to AI 1 in
        `requests` requests (ai1.criterion_groups)."""
        return (
            self.task_base_ms
            + requests * self.task_per_request_ms
            + criteria * self.task_per_criterion_ms
        )

    @model_validator(mode="after")
    def local_ai_bounds(self) -> LocalAISettings:
        if self.ai1_max_tokens >= self.ai1_context_tokens:
            raise ValueError("LOCAL_AI_OUTPUT_EXCEEDS_CONTEXT")
        # No model start or request may wait longer than the smallest CV may take.
        if self.startup_timeout_ms > self.task_base_ms or self.request_timeout_ms > (
            self.task_budget_ms(1, 1)
        ):
            raise ValueError("LOCAL_AI_TIMEOUT_EXCEEDS_TASK")
        for threshold in [self.ai2_min_probability, self.ai2_min_margin]:
            if not Decimal(0) < threshold < Decimal(1):
                raise ValueError("LOCAL_AI_THRESHOLD_INVALID")
        return self


class RubricAssistantSettings(ClosedModel):
    """The rubric assistant: AI 1 drafts a rubric from staff's free-text requirements. It runs
    only where local AI runs, on the same model slot; staff still edit and approve the rubric."""

    enabled: bool = Field(strict=True)
    # {prompt_version, digest, model} of the qualified assistant configuration.
    manifest: str = Field(min_length=1)
    # Requirement texts one conversation may send, the first one included.
    max_turns: int = Field(ge=1, le=20, strict=True)
    max_requirement_chars: int = Field(ge=1, le=4000, strict=True)
    # How long a finished draft stays readable in the API's memory.
    result_ttl_s: int = Field(ge=60, le=86400, strict=True)


class DocumentStoragePolicy(ClosedModel):
    staging_capacity_bytes: int = Field(gt=0, le=2**63 - 1, strict=True)
    free_reserve_bytes: int = Field(ge=0, le=2**63 - 1, strict=True)
    intent_ttl_seconds: int = Field(gt=0, le=86400, strict=True)
    cleanup_batch_size: int = Field(gt=0, le=1000, strict=True)
    scanner_required: bool = Field(strict=True)


class GpuBackendDependency(ClosedModel):
    model_manifest: str = Field(min_length=1)
    runtime_root: str = Field(min_length=1)


class Dependencies(ClosedModel):
    authentication_policy_file: str = Field(min_length=1)
    database_secret_env: str | None = Field(pattern=r"^[A-Z][A-Z0-9_]*$")
    document_root: str | None = Field(min_length=1)
    document_storage: DocumentStoragePolicy | None = None
    temporary_root: str = Field(min_length=1)
    model_manifest: str = Field(min_length=1)
    # Folders holding the manifest's assets; relative paths resolve against the working directory.
    model_root: str = Field(min_length=1)
    runtime_root: str = Field(min_length=1)
    # GPU builds of the runtime, each with its own manifest (the same models, its runtime
    # files, its qualification digests and probe answer). Absent: CPU only.
    gpu_backends: dict[Literal["cuda", "vulkan"], GpuBackendDependency] = Field(
        default_factory=dict
    )


class PrivacyPolicy(ClosedModel):
    version: str = Field(min_length=1)
    owner_role: str
    data_class: str
    real_onboarding_approved: bool
    source_policy_version: str = Field(min_length=1)
    consent_policy_version: str = Field(min_length=1)
    purpose_policy_version: str = Field(min_length=1)
    retention_policy_version: str = Field(min_length=1)
    erasure_policy_version: str = Field(min_length=1)


class ReleaseManifest(ClosedModel):
    manifest_version: str = Field(min_length=1)
    release_kind: Literal["installed", "portable"]
    owner: Literal["native-release"]

    @model_validator(mode="after")
    def valid_kind(self) -> ReleaseManifest:
        if self.release_kind not in {"installed", "portable"} or self.owner != "native-release":
            raise ValueError("RELEASE_MANIFEST_INVALID")
        return self


def origin_parts(value: str) -> tuple[str, str, int]:
    parsed = urlsplit(value)
    if (
        value != value.strip()
        or parsed.scheme not in {"http", "https"}
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
        or value.endswith("/")
    ):
        raise ValueError("ORIGIN_INVALID")
    # IANA default scheme ports are protocol definitions, not a dev-service fallback.
    port = parsed.port
    if port is not None and port < 1:
        raise ValueError("ORIGIN_PORT_INVALID")
    effective_port = port if port is not None else (443 if parsed.scheme == "https" else 80)
    host = f"[{parsed.hostname}]" if ":" in parsed.hostname else parsed.hostname
    default_port = 443 if parsed.scheme == "https" else 80
    canonical = f"{parsed.scheme}://{host}" + (
        f":{effective_port}" if effective_port != default_port else ""
    )
    if value != canonical:
        raise ValueError("CANONICAL_ORIGIN_REQUIRED")
    return (
        parsed.scheme,
        parsed.hostname,
        effective_port,
    )


class CompanyUIPolicy(ClosedModel):
    policy_version: str = Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
    owner_role: Literal["workspace-admin", "agency-admin"]
    session_recheck_ms: int = Field(ge=100, le=120000, strict=True)


# Order in which a screening run's queued AI jobs reach the local model: "arrival" as queued;
# "keyword" by keyword match with the run's rubric and JD within each cohort of waiting jobs
# (cv_api.ai_queue_order). Never stored or shown; not part of the AI input or the prompt digest.
AiQueueOrder = Literal["arrival", "keyword"]


class ScreeningSettings(ClosedModel):
    """Batch screening: how many CVs one drop accepts (also the size cap of one run), how
    often the board rereads while files and AI jobs are still in progress, and the order in
    which waiting AI jobs run (every job runs either way; the board order does not change)."""

    max_files_per_batch: int = Field(ge=1, le=200, strict=True)
    board_poll_ms: int = Field(ge=1000, le=60000, strict=True)
    ai_queue_order: AiQueueOrder


class Settings(ClosedModel):
    profile: Profile
    realm: Literal["local", "server"]
    realm_key: str = Field(min_length=1)
    execution_mode: Literal["standalone", "connected"]
    release_manifest: str | None
    network: Network
    resources: Resources
    local_ai: LocalAISettings
    rubric_assistant: RubricAssistantSettings
    dependencies: Dependencies
    privacy: PrivacyPolicy
    company_ui: CompanyUIPolicy
    screening: ScreeningSettings

    @model_validator(mode="after")
    def validate_authority(self) -> Settings:
        if self.realm not in {"local", "server"} or self.execution_mode not in {
            "standalone",
            "connected",
        }:
            raise ValueError("MODE_INVALID")
        if (self.realm == "local") != (self.execution_mode == "standalone"):
            raise ValueError("REALM_MODE_MISMATCH")
        # Only the local API of the offline standalone realm runs the models (M2); a central
        # server never does, and connected-mode local AI (M4) is not designed yet.
        if self.realm == "server" and self.local_ai.enabled:
            raise ValueError("SERVER_LOCAL_AI_FORBIDDEN")
        origins = [
            self.network.api_origin,
            self.network.desktop_origin,
            self.network.web_origin,
            self.network.worker_origin,
            self.network.ai_origin,
            *self.network.cors_origins,
        ]
        for origin in origins:
            origin_parts(origin)
        for owned in [self.network.worker_origin, self.network.ai_origin]:
            scheme, host, _ = origin_parts(owned)
            if scheme != "http" or host not in {"127.0.0.1", "::1"}:
                raise ValueError("OWNED_LOOPBACK_REQUIRED")
        if self.profile in {Profile.DEVELOPMENT, Profile.TEST}:
            for origin in origins:
                # Tauri's Windows embedded origin is virtual, never a network destination.
                scheme, host, _ = origin_parts(origin)
                if origin != self.network.native_desktop_origin and (
                    scheme != "http" or host not in {"127.0.0.1", "::1"}
                ):
                    raise ValueError("DEVELOPMENT_LOOPBACK_REQUIRED")
            if self.release_manifest is not None:
                raise ValueError("DEVELOPMENT_RELEASE_MANIFEST_FORBIDDEN")
            endpoints = [
                origin_parts(value)[1:]
                for value in [
                    self.network.api_origin,
                    self.network.desktop_origin,
                    self.network.web_origin,
                    self.network.worker_origin,
                    self.network.ai_origin,
                ]
            ]
            if len(set(endpoints)) != len(endpoints):
                raise ValueError("OWNED_SERVICE_PORT_COLLISION")
        else:
            if self.profile == Profile.STANDALONE and self.realm != "local":
                raise ValueError("PROFILE_REALM_MISMATCH")
            if self.profile in {Profile.CONNECTED, Profile.SERVER} and self.realm != "server":
                raise ValueError("PROFILE_REALM_MISMATCH")
            if self.realm == "server":
                approved = self.network.approved_server_origin
                if approved is None or origin_parts(approved)[0] != "https":
                    raise ValueError("APPROVED_HTTPS_SERVER_REQUIRED")
                if self.network.api_origin != approved:
                    raise ValueError("APPROVED_SERVER_MISMATCH")
                if origin_parts(self.network.web_origin)[0] != "https":
                    raise ValueError("PUBLIC_HTTPS_REQUIRED")
            elif origin_parts(self.network.api_origin)[1] not in {"127.0.0.1", "::1"}:
                raise ValueError("LOCAL_API_LOOPBACK_REQUIRED")
        if self.profile == Profile.SERVER and (
            not self.dependencies.database_secret_env or not self.dependencies.document_root
        ):
            raise ValueError("SERVER_PERSISTENCE_SETTINGS_REQUIRED")
        storage = self.dependencies.document_storage
        if storage is not None:
            root = self.dependencies.document_root
            if self.profile == Profile.CONNECTED:
                raise ValueError("DOCUMENT_STORAGE_PROFILE_INVALID")
            if not root or not Path(root).is_absolute():
                raise ValueError("DOCUMENT_STORAGE_ROOT_REQUIRED")
            if not self.dependencies.database_secret_env:
                raise ValueError("DOCUMENT_STORAGE_DATABASE_REQUIRED")
            if storage.staging_capacity_bytes < self.resources.max_pdf_bytes:
                raise ValueError("DOCUMENT_STORAGE_CAPACITY_INVALID")
        if self.profile in {Profile.CONNECTED, Profile.STANDALONE} and not self.release_manifest:
            raise ValueError("NATIVE_RELEASE_MANIFEST_REQUIRED")
        if self.realm == "local" and self.network.approved_server_origin is not None:
            raise ValueError("LOCAL_SERVER_ORIGIN_FORBIDDEN")
        if set(self.network.cors_origins) != {
            self.network.desktop_origin,
            self.network.native_desktop_origin,
            self.network.web_origin,
        }:
            raise ValueError("EXACT_CORS_ALLOWLIST_REQUIRED")
        for origin, binding in [
            (self.network.api_origin, self.network.api_binding),
            (self.network.worker_origin, self.network.worker_binding),
        ]:
            if binding.host not in {"127.0.0.1", "::1"}:
                raise ValueError("SERVICE_BINDING_LOOPBACK_REQUIRED")
            if (
                self.profile in {Profile.DEVELOPMENT, Profile.TEST}
                or origin == self.network.worker_origin
                or self.realm == "local"
            ):
                _, host, port = origin_parts(origin)
                if (host, port) != (binding.host, binding.port):
                    raise ValueError("BINDING_ORIGIN_MISMATCH")
        if self.privacy.data_class != "synthetic-only" or self.privacy.real_onboarding_approved:
            raise ValueError("REAL_ONBOARDING_NOT_APPROVED_IN_FOUNDATION")
        if self.privacy.owner_role not in {"workspace-admin", "agency-admin"}:
            raise ValueError("POLICY_OWNER_INVALID")
        return self

    def for_component(self, component: Component) -> Settings:
        allowed = {
            Component.DESKTOP: {
                Profile.DEVELOPMENT,
                Profile.TEST,
                Profile.STANDALONE,
                Profile.CONNECTED,
            },
            Component.WEB: {Profile.DEVELOPMENT, Profile.TEST, Profile.SERVER},
            Component.API: {Profile.DEVELOPMENT, Profile.TEST, Profile.STANDALONE, Profile.SERVER},
            Component.WORKER: {
                Profile.DEVELOPMENT,
                Profile.TEST,
                Profile.STANDALONE,
                Profile.SERVER,
            },
            Component.LOCAL_AI: {
                Profile.DEVELOPMENT,
                Profile.TEST,
                Profile.STANDALONE,
                Profile.CONNECTED,
            },
        }
        if self.profile not in allowed[component]:
            raise ValueError("COMPONENT_PROFILE_INCOMPATIBLE")
        return self


class ClientConfiguration(ClosedModel):
    profile: Profile
    execution_mode: Literal["standalone", "connected"]
    realm_key: str
    api_origin: str
    desktop_origin: str
    web_origin: str
    desktop_host: str
    desktop_port: int
    web_host: str
    web_port: int
    request_timeout_ms: int
    release_kind: Literal["installed", "portable"] | None
    company_ui: CompanyUIPolicy
    screening: ScreeningSettings


def load_settings(path: Path, profile: Profile, component: Component) -> Settings:
    settings = Settings.model_validate_json(path.read_text(encoding="utf-8"))
    if settings.profile != profile:
        raise ValueError("EXPLICIT_PROFILE_MISMATCH")
    settings.for_component(component)
    if settings.release_manifest:
        ReleaseManifest.model_validate_json(
            Path(settings.release_manifest).read_text(encoding="utf-8")
        )
    return settings


def client_projection(settings: Settings) -> ClientConfiguration:
    release = None
    if settings.release_manifest:
        release = ReleaseManifest.model_validate_json(
            Path(settings.release_manifest).read_text(encoding="utf-8")
        ).release_kind
    return ClientConfiguration(
        profile=settings.profile,
        execution_mode=settings.execution_mode,
        realm_key=settings.realm_key,
        api_origin=settings.network.api_origin,
        desktop_origin=settings.network.desktop_origin,
        web_origin=settings.network.web_origin,
        desktop_host=origin_parts(settings.network.desktop_origin)[1],
        desktop_port=origin_parts(settings.network.desktop_origin)[2],
        web_host=origin_parts(settings.network.web_origin)[1],
        web_port=origin_parts(settings.network.web_origin)[2],
        request_timeout_ms=settings.network.request_timeout_ms,
        release_kind=release,
        company_ui=settings.company_ui,
        screening=settings.screening,
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--profile", type=Profile, required=True)
    parser.add_argument("--component", type=Component, required=True)
    parser.add_argument("--client", action="store_true")
    args = parser.parse_args()
    try:
        settings = load_settings(args.config, args.profile, args.component)
    except (ValueError, OSError, ValidationError):
        parser.exit(2, "CONFIGURATION_INVALID: inspect required settings and component/profile.\n")
    if args.client:
        print(client_projection(settings).model_dump_json())
    else:
        print(json.dumps({"valid": True, "component": args.component, "profile": args.profile}))


if __name__ == "__main__":
    main()
