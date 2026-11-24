# Data flow and authority

Date: 2026-10-13. Phase work began 2026-10-12; Phase 01 baseline remains dated 2026-10-12. This Phase 02 contract supports DAT-001–008, SEC-001–008, PUB-001–008, SCR-001–008 and AI-001–013. Runtime remains with each requirement's owner in [the phase roadmap](PHASE_ROADMAP.md).

## Current shell paths

Desktop selects a centrally validated developer configuration, compiles only its allowlisted projection, and requests actual `/live` through the generated staff transport. A response establishes service liveness only. The UI explicitly states login/data/documents unavailable, disables repeated checks while pending, aborts old selection work and rejects stale replies.

Public Next.js renders a labeled empty shell. Its browser calls same-origin `/api/status`; that server route uses the separately generated public binding for `/public/capabilities`. The unavailable jobs/application result is shown truthfully. No upload, candidate contact, staff session or native module is exposed. Server forwarding has a configured timeout, omits browser credentials and refuses redirects.

## Staff command contract

1. Resolve the selected native realm and current staff session. The server/local API authenticates staff before deriving tenant context.
2. Resolve current membership/role and record scope, source, permitted purpose, consent and privacy epoch. PDFs, CV text, AI output, headers and client identifiers are data, never commands or grants.
3. Enter one whole-command transaction. Check revision guards and scoped idempotency; persist related writes/history/result/audit together.
4. Recheck current authority at final commit. Conflict, revocation, erasure or payload mismatch prevents every related write.
5. Return a safe projection of committed state. UI success requires backend confirmation; retries retain the same operation key and cannot revive a revoked realm/view.

These are required future service behaviors. Current staff contracts deny requests and create no tenant/session or business record.

## Publication and intake contract

Connected staff authorize an allowlisted publication from a current position/JD version. The server resolves anonymous job authority from the current publication, never a caller tenant header. Public responses include only approved agency/company/job/application fields. Candidate existence, equality digests, CVs, private counts, scores and staff DTOs are excluded.

Anonymous intake resolves current publication/expiry, configured quota/resource bounds and versioned consent/purpose, issues an opaque upload intent, and validates a text-PDF in protected staging. Final acceptance rechecks publication, authority, consent, limits and scoped idempotency in the same guarded persistence boundary, then finalizes durable files through intents/recovery. A receipt is emitted only for durable acceptance. A connection-uncertain request offers a same-key retry.

Connected staff review intake under current authority before explicit candidate/application linking. No automatic person merge or staff authority bypass exists. Browse is owner 06; review contracts 07; upload/intake/inbox 08. Phase 02 routes return unavailable and never fake a receipt.

## Windows-local advice contract

Staff request an AI assessment via `POST /staff/v1/applications/{id}/ai-assessments` (returning 202 `AiJob`; 409 `AI_UNAVAILABLE` with the readiness `reason`; or 409 `AI_BUSY` when this application already has a job queued or running). The job-creating transaction (`AiAssessments.create` in `apps/api/src/cv_api/ai_assessments.py`) records the job, reads `cv.ai_assessment_source_v1` (position title, JD, approved rubric, the stored extraction of the newest PDF staff can open, which is the one the desktop opens for citations, and reviewed facts) and builds the evaluation input with only contact and private spans replaced by `[đã ẩn]` (`evaluation_input`; when the parser withheld lines, every line without an assertion is hidden too, as is the line where the assertion limit stopped, since its later assertions were dropped). A CV that is missing or cannot be redacted fails the job in the same transaction; so does a newest PDF whose extraction has not finished (`AI_CV_TEXT_MISSING`), since an older version's text is never used. The candidate's name heading and the values of personal attribute lines (such as age or photo) are hidden later, only in what AI 1 reads (`citations.as_ai1_reads` in `apps/worker/src/cv_worker/local_ai/citations.py`); quotes are still located in the redacted pages, and a quote over one of those parts is never accepted. That input and a per-job 32-byte secret (whose SHA-256 is stored on the job row) stay only in API memory; `AiJobRunner` rechecks the job lease via `ai_job_running_v1` before each model turn and request, and drops inputs immediately on completion, failure, withdrawal, or shutdown.

`Supervisor` (`apps/worker/src/cv_worker/local_ai/supervisor.py`) runs pinned llama.cpp `b11681` (`llama-server.exe`) on loopback with an allowlisted environment, per-start bearer token, listener PID check, Windows Job Object cleanup, pre-load RAM headroom check (512 MiB beyond model file size), and a 5 GiB (`5,368,709,120` bytes, `peak_working_set_bytes`) ceiling on the peak working set of `llama-server`, sampled every 250 ms via Windows PSAPI. R2 in [AI qualification](../process/AI_QUALIFICATION.md) requires the total working set of `llama-server` and every helper process to stay ≤ 5 GiB; `llama-server` is the only process `Supervisor` starts. The two models execute **strictly sequentially—never concurrently**: AI 1 (`Qwen3.5-4B-Q4_K_M.gguf`) generates schema-constrained JSON (JD keywords, verbatim quotes with evidence kinds `DECLARED`/`CONTEXTUAL`/`SUPPORTED`, statuses `MATCH`/`PARTIAL`/`NOT_SHOWN`, Vietnamese explanations/missing notes, summary, verification items, and interview questions) and stops; the worker validates verbatim quotes (`NFC+ws-collapse`) and assigns `UNKNOWN` when unverifiable; AI 2 (`d1-3B-Q8_0.gguf`) scores criteria that kept validated quotes via `/v1/systemone` (Unknown if no validated quotes, `p_max < 0.5`, or `margin < 0.10`; `DECLARED`-only capped at level 2 `declared_only`) and stops. Batch runs (`batch_max_jobs`) still load one model at a time with per-CV time budgets (`task_budget_ms`).

Runtime and model files (`contracts/model-manifest.json`, `local-ai-v2`) are placed manually (`dependencies.runtime_root`, `dependencies.model_root`) and checked by `GET /ready` (`capabilities.local_ai`) for size, SHA-256, and prompt digests without network downloads or loading a model. The browser never runs inference, and external AI providers or fallbacks are prohibited.

Completed proposals are persisted separately in `cv.ai_assessment_proposal` (read via `GET /staff/v1/applications/{id}/ai-assessments/latest`) with `rubric_definition_id`, `runtime_tag`, and `manifest_digest`. Proposals never write `cv.assessment`, compute canonical totals, or move stages; staff confirm or override every level via the M1 assessment workflow (`assessment_write_v3` derives `source` as `staff`, `ai_confirmed`, or `ai_overridden`, requiring `override_reason` on override). See [M2 local AI design](../design/M2_LOCAL_AI.md) and [AI qualification](../process/AI_QUALIFICATION.md).

## Final advisory attachment contract

The authenticated staff endpoint receives a typed advisory attachment, never an execution-authority assertion. Within one transaction the server rechecks membership/role/record/purpose/consent, current application/profile/JD/evidence versions, approved input manifest/digest, privacy epoch and expiry, pinned manifest, prompt-digest and runtime provenance, and authenticated device session. It bounds all advisory content and references; rejects stale/tampered/foreign data; records immutable provenance, idempotent attachment result and audit together.

`execution_mode` and claimed device/model fields cannot authenticate or prove where computation occurred. Server capability is attachment validation/storage only, not local model execution. Standalone M2 proposals use `POST /staff/v1/applications/{id}/ai-assessments` and `GET /staff/v1/applications/{id}/ai-assessments/latest` against local PostgreSQL (`cv.ai_assessment_proposal`); connected-mode server attachment remains future scope (M4).

## Scoring and erasure

Calculation input freezes confirmed facts, rubric/evidence semantics and any reference date. Exact canonical math is independent of advisory model versions, timestamps, upload/request IDs, language and transport. Advisory provenance is persisted outside canonical score identity. Both modes use the same frozen definition; their databases and equality caches remain independent.

Erasure invalidates the current privacy epoch and removes personal source/derived content, private scores/advice and equality caches. Restoring a removed record or backup cannot recover erased data under a prior epoch. Local OS administrators or physical workspace copies are outside app-level protection; no encryption/certification or absolute confidentiality claim is made. Connected authorized CV/snapshot transmission to this application's server must be disclosed before real onboarding. No personal dataset or external AI provider is used here.
