# Architecture

Date: 2026-10-13. Phase work began 2026-10-12; Phase 01 baseline remains dated 2026-10-12. Baseline: [product](../product/PRODUCT_SPEC.md), [quality](../product/QUALITY_ACCEPTANCE.md), [release](../product/RELEASE_CONTRACT.md) and [local AI](../product/LOCAL_AI_CONTRACT.md). This document defines Phase 02 architecture and records its implemented foundation. Application transactions, identity, document processing, scoring and inference remain with their numbered owners.

## Current modules

| Module | Implemented foundation | Future runtime owner |
| --- | --- | --- |
| `apps/desktop` | Tauri 2 Windows host, React/Vite shell, Vietnamese labels, explicit configuration, bounded service check and stale-selection cancellation | Full design 05; native transport/processes 14–15; artifacts 16–17 |
| `apps/web` | Next.js public shell, shared Fluent primitives, restricted generated public client, server-side API forwarding, nonce CSP and no-store responses | Browse 06, application 08, approved deployment 16–17 |
| `apps/api` | FastAPI factory; real liveness, unavailable dependency readiness, public/staff/configuration OpenAPI contracts and safe errors | PostgreSQL 03, identity 04, domain 06–12 |
| `apps/worker` | Owned loopback process, bounded queue/runner/cancellation interfaces, and `cv_worker.local_ai` sequential llama.cpp runtime/pipeline package; document runner absent | Document execution/storage 08–09 |
| `packages/foundation` | Sole typed settings owner (`LocalAISettings`), DTOs, and local-AI proposal contracts | Native integration 14–15 |
| `packages/api-client` | Actual generated public, staff (including AI assessment proposal routes) and configuration types; separate transport exports | Domain endpoints supplied by their owners |
| `packages/ui` | Modular official Fluent provider/button/text/theme, Radix icons, shared tokens and light/dark shells | Complete components/workflows 05 |
| `infra`, `tests`, `docs` | Development/test Compose definition, locked tooling, real process tests, browser inspections and dated evidence | Actual PostgreSQL qualification 03 |

There is no broker, employer portal, applicant account, hosted AI endpoint or generic microservice platform. No business record, score, applicant receipt or successful login is fabricated.

```mermaid
flowchart LR
  D[Windows shell] -->|development HTTP; generated staff binding| A[FastAPI foundation]
  W[Public browser shell] --> N[Next.js public server]
  N -->|restricted public binding| A
  A -.->|schema and transaction contract; owner 03| P[(PostgreSQL)]
  A -.->|intents; owner 08| F[Protected durable files]
  A -.->|bounded jobs; owner 08| Q[Document worker]
  A -->|standalone M2, option A: in-process thread| R[AiJobRunner]
  R -->|Supervisor; one model process at a time| L[llama-server on loopback]
```

Solid paths are implemented shell/service paths. Dashed paths are required future runtime. In standalone M2 the FastAPI process is the local API on the staff member's Windows machine, and only that process runs the model. It follows option A of the [M2 local AI design](../design/M2_LOCAL_AI.md) ("Hai phương án"): one background thread, `AiJobRunner`, takes the jobs this process queued in `cv.ai_assessment_job` and calls `Supervisor` to start and stop `llama-server` on loopback, one model at a time (`apps/api/src/cv_api/ai_assessments.py`). A central FastAPI (connected mode, future M4) must never run the model; its AI capability is advisory attachment validation and storage only (see [data flow](DATA_FLOW.md)). The settings validator enforces this: a configuration with `realm` `server` and `local_ai.enabled` true is rejected with `SERVER_LOCAL_AI_FORBIDDEN` (`packages/foundation/src/cv_foundation/settings.py`), so `create_app`, which starts the runner whenever `local_ai.enabled` is true and a database is configured (`apps/api/src/cv_api/app.py`), never starts it in the server realm. Connected-mode local AI on the staff machine (M4) is not designed yet and is rejected by the same rule. The browser and external AI providers never run inference.

## Execution and distribution

Standalone owns a private local identity/database/file realm. Connected uses one approved HTTPS server and its canonical data. Neither mode shares sessions, caches or data with the other. A connected outage produces a connection error; it cannot start a local fallback, synchronize, switch mode or restore another realm's view. In this phase the validator fixes the realm/mode pair and the shell has no session or business cache. Native switching, device sessions and outage qualification remain UNVERIFIED owner 15.

Installed/portable is read from an independently validated native release manifest. It never selects standalone/connected. The developer shell is an unbundled executable requiring this workstation's tools and Evergreen WebView2. Private Python/PostgreSQL/Fixed Version WebView2, zero recipient setup, installer and single-EXE portable qualification remain UNVERIFIED owners 14–17.

Development/test use explicit HTTP loopback services with one bound socket and no replacement port. The embedded Windows origin `http://tauri.localhost` is Tauri's virtual origin, separately declared in the exact CORS allowlist; it is not a guessed API address. Production native transport is a Rust-owned, allowlisted bridge contract for 14–15: resolve service addresses from owned startup context; keep startup/staff secrets in native memory; attach current realm/session context; prohibit arbitrary paths, commands and remote destinations. The present shell exposes no native filesystem or HTTP command.

## Persistence and whole-command boundary

A future application service owns one whole-command PostgreSQL transaction: authenticate staff before selecting tenant context, recheck membership/role/record/purpose/consent, lock or compare the expected revision, resolve scoped idempotency against payload identity, write related entities and audit, then commit once. Replays recheck current authority. Conflicts and failed final checks roll back the entire command. Browser/native assertions, tenant headers, documents and AI reports grant no authority.

Relational references are tenant-consistent and versions/history immutable. Forward Alembic revisions belong to 03; startup `create_all` is prohibited. Current Alembic scaffolding deliberately has zero revisions and its environment refuses schema execution. `migration:check` verifies this scaffold, not a database upgrade.

External files use durable intents and protected staging: reserve a scoped intent, write and verify bytes, commit the associated database state, finalize the file, then reconcile pending intents after restart. SQL cannot atomically commit a filesystem write. Final authorization is rechecked before attachment, finalization, preview and export. Durable document storage and crash recovery remain UNVERIFIED owner 08. Release storage is protected local disk; development Compose contains PostgreSQL only and no S3 emulator.

Removal/restore retains permitted history. Privacy erasure removes private facts, files, scores, advice and equality/hash caches and advances the privacy epoch. Restore cannot recreate erased private derivations. Durable erasure and backup reconciliation remain UNVERIFIED owners 03/08/16/18.

Canonical calculation identity includes confirmed factual/evidence content, complete rubric/calculation definitions and any pinned reference date. Transport IDs, clock, filenames and advisory versions cannot change points. Integer/null ratings, exact weights, final half-up rounding, weighted Unknown and separate mandatory/stage rules follow the authorities. This phase implements no score calculator.

## Health and lifecycle

`/live` confirms the actual API/worker process can respond. API `/ready` returns 200 with `ready=true` only when the migrated database answers at the expected schema revision under the least-privilege `cv_runtime` role; otherwise it returns 503 with `ready=false`. A supervisor or load balancer can therefore use it as a real serving probe. The worker has no serving dependency yet and stays 503. Per-capability entries (`packages/foundation/src/cv_foundation/contracts.py`, `database.py`): `shell` is `ready` with code `SHELL_ONLY`; `database` reports `DATABASE_READY` or `DATABASE_UNAVAILABLE`; `company`, `authentication` and `document` stay `unavailable` with a reason code, because they depend on the caller's current authority, which an anonymous probe cannot establish, or on a missing dependency. On the API, `capabilities.local_ai` reports local model readiness (`LOCAL_AI_READY`, `AI_DISABLED`, `LOCAL_AI_CHECKING`, or missing/corrupt/mismatch codes) by checking manifest file sizes, SHA-256 hashes on a background thread, and prompt digests without loading a model or affecting overall `ready`; the worker reports `LOCAL_AI_API_REQUIRED`, because only the API owns the runtime (see [M2 local AI design](../design/M2_LOCAL_AI.md)).

Future company commands require their own database/implementation capability; authentication requires its database/identity capability. Neither may depend on the future document runner or local model. Document readiness separately requires database, protected storage and a real document runner. Consumers must check the relevant capability; the aggregate readiness response cannot be a universal screen-unlock switch. Public capability responses currently state jobs/application unavailable. Staff requests always deny unauthenticated/unimplemented identity before tenant context.

Development ownership uses explicit profile/config arguments, strict bind, one socket passed to Uvicorn, bounded keep-alive and graceful shutdown. An opt-in owner stdin channel requests shutdown on STOP/EOF; no HTTP process-kill route exists. Worker admission requires a real runner, bounds queue and concurrency, and propagates cancellation/timeout. AI jobs do not go through this worker: in M2 the API's `AiJobRunner` owns them. A job is `queued`, `running`, `completed` or `failed` (`apps/api/migrations/versions/0052_ai_proposal.sql`). Each CV has a time budget (`AI_TIMEOUT` when passed); a job erased with its privacy scope while it waits or runs is dropped with its input; on shutdown the unfinished jobs of the running batch are recorded `AI_INTERRUPTED`, and at the next startup every unfinished job of an earlier API process fails with `AI_INTERRUPTED` (`apps/api/src/cv_api/ai_assessments.py`).

## Local AI runtime (M2)

[The pinned manifest](../../contracts/model-manifest.json) (`local-ai-v2`, runtime tag `b11681`, quote normalization `NFC+ws-collapse`) pins `llama-server.exe` plus 22 Windows x64 CPU DLLs and two GGUF models, along with frozen `prompts` digests (`ai1`, `ai2`):

- **AI 1 (`Qwen3.5-4B-Q4_K_M.gguf`, Apache-2.0)**: reads redacted CV text (contact/private spans, candidate name heading, and labelled personal attribute values replaced with `[đã ẩn]`), JD, and rubric criteria under a schema-constrained compact-JSON GBNF grammar; produces per-criterion JD keywords, up to `quotes_per_criterion` (3) verbatim CV quotes tagged `DECLARED`/`CONTEXTUAL`/`SUPPORTED`, criterion statuses (`MATCH`/`PARTIAL`/`NOT_SHOWN`, with worker-assigned `UNKNOWN` when unverifiable), Vietnamese explanations and missing-detail notes, plus Vietnamese summary, items to verify, and interview questions.
- **AI 2 (`d1-3B-Q8_0.gguf`, LFM Open License v1.0)**: evaluates each criterion that kept validated quotes via `/v1/systemone` and returns a proposed level 1–5 with probabilities, or Unknown when there are no validated quotes (model not called), `p_max < 0.40`, or `margin < 0.10`; criteria with only `DECLARED` quotes are capped at level 2 (`declared_only`).

The user places the runtime and GGUF models manually in `dependencies.runtime_root` and `dependencies.model_root` (see [development guide](../process/DEVELOPMENT.md)); there is no runtime or build-time network model downloader, and external AI providers or fallbacks are prohibited. `GET /ready` (`capabilities.local_ai`) verifies file sizes and SHA-256 hashes (rejecting any unpinned `ggml*.dll`) plus prompt digests without loading a model.

`AiJobRunner` runs as a single background thread inside the local API process (`apps/api/src/cv_api/ai_assessments.py`) and invokes `Supervisor` (`apps/worker/src/cv_worker/local_ai/supervisor.py`) to run AI 1 and AI 2 **strictly sequentially—never two models at the same time**. Before loading a model, `Supervisor` checks free physical RAM (`memory_headroom_bytes`, 512 MiB beyond model file size); while running, it enforces an allowlisted environment, per-start 32-byte bearer token after listener PID verification, Windows Job Object cleanup, and the memory ceiling `peak_working_set_bytes` (**5 GiB, `5,368,709,120` bytes**): every 250 ms it reads the peak working set of `llama-server` through Windows PSAPI and kills the process above the ceiling. The requirement is R2 in [AI qualification](../process/AI_QUALIFICATION.md): the **total** working set of `llama-server` and every helper process stays ≤ 5 GiB; `llama-server` is the only process `Supervisor` starts. Proposals are persisted separately in `cv.ai_assessment_proposal` and never write canonical `cv.assessment` records; staff confirm or override every level (`assessment_write_v3`), and manual scoring works unchanged when AI is disabled or unavailable. For schema details, batching, per-CV budgets, and accepted deviations, see [M2 local AI design](../design/M2_LOCAL_AI.md); qualification criteria and the LFM license note live in [AI qualification](../process/AI_QUALIFICATION.md).
