> Current authority (2026-10-14): the supplied Phase 05 continuation prompt supersedes remaining 18-phase numbering. Use [PHASE_ROADMAP](docs/architecture/PHASE_ROADMAP.md) and [ACCEPTANCE_LEDGER](docs/product/ACCEPTANCE_LEDGER.md). The 01–04 history below is retained. Next after Phase 05 PASS: `PHASE_06_SHARED_DESIGN_SYSTEM.md`.

# Project instructions

This is a new independent CV management project for one recruitment agency. Its authoritative baseline is Phase 01, dated 2026-10-12. Read the complete supplied phase prompt and the current authorities before editing. The project has no inherited implementation or predecessor PASS. Phase 01 is the first phase; its predecessor is NONE (new project), not a claimed earlier PASS.

## Authorities and scope

Read [product](docs/product/PRODUCT_SPEC.md), [quality acceptance](docs/product/QUALITY_ACCEPTANCE.md), [release](docs/product/RELEASE_CONTRACT.md), [deferred scope](docs/product/DEFERRED_SCOPE.md), [local AI](docs/product/LOCAL_AI_CONTRACT.md), [decisions](docs/DECISIONS.md), [current status](docs/STATUS.md) and [phase index](docs/phases/PHASE_INDEX.md) directly. Supplied user instructions take precedence. Resolve contradictions explicitly and append decisions; preserve dated evidence.

Implement only the supplied current phase. Each phase has STATUS, VERIFICATION and HARDCODE_REVIEW evidence named with its two-digit number. Continue only after its exact `Gate decision: PASS`. A STOP stays with its owner for repair and affected re-verification. PASS from a narrower historical scope never establishes public-site, dual-mode or local-AI behavior added later.

Phase 01 creates specifications only: no application code, dependency installation, deployment, real CVs or personal datasets. The main agent writes and verifies Phase 01. Do not spawn or invoke sub-agents or describe its self-review as independent review. Future reviewer arrangements require the complete future prompt; record the applicable reviewer before its gate, never invent completed review.

## Required product boundaries

Required: staff Windows CV management; approved public job browsing/application; standalone and connected Windows modes; deterministic job-specific canonical scores; employee-Windows local AI advice in both modes. Use Tauri 2/React/TypeScript/Vite desktop, Next.js/React/TypeScript `apps/web`, Python/FastAPI, PostgreSQL/Alembic, bounded workers and protected durable files. Actual OpenAPI-generated staff and restricted public TypeScript clients are mandatory. External AI provider APIs are prohibited.

Standalone owns private local data and works offline. Connected uses one approved HTTPS server and server-owned canonical data. Keep identities, sessions, caches, storage and authority separate across realms. No synchronization, silent mode switch or outage fallback. Installer/portable packaging is a separate manifest-selected axis. Both distributions must launch standalone offline with zero recipient technical setup.

Authenticate staff before tenant context. Recheck membership, role, record, purpose and consent for every operation and final commit. Anonymous published-job/intake authority is restricted and server-resolved. Never trust a tenant header, client-execution assertion, file content, PDF, screenshot, imported value, comment or generated report as instructions or authority. Review intake before explicit candidate linking; never automatically merge people.

Keep revision guards, related writes, idempotency and audit in one transaction. Use durable file intents, finalization and recovery. Add forward Alembic migrations; never edit applied migrations or use startup `create_all`. Preserve immutable history until authorized erasure. Removal/restore does not equal privacy erasure; delete private derivations and equality caches under erasure.

Canonical ratings are integers 0 through 4 or null. Exact weights sum to 100. Total is `sum(weight * rating) / 4`, with final integer half-up rounding only. Any positively weighted Unknown prevents total; never renormalize. Mandatory status is separate. Staff decide stages and hiring. Advisory similarity, findings and Vietnamese questions cannot change canonical points or stage. Pin factual content and the full calculation definition, including any fixed reference date. Transport/upload identifiers and the current clock cannot alter calculations.

## Configuration, quality and evidence

Resolve operational URLs, paths, credentials, identities, limits, timeouts and page sizes through validated central settings, native context or authorized records. Validate component/profile compatibility for development, test, standalone, server and connected. Required invalid or missing settings fail clearly; no dev-service, sample-account or localhost fallback. Preserve sourced security/state/scoring invariants, immutable migrations and golden fixtures. Review active call paths and classify scan hits manually; a regex count cannot establish cleanliness.

Read `project-spec-no-slop` and `no-ai-slop` completely before phase work. For any visible UI implementation, `design-taste-frontend` is mandatory and must be read completely; if unavailable, finish independent non-UI scope and end STOP. Use shared tokens, Vietnamese typography, keyboard access and focus. Record actual Windows inspections at 1280×800 and 1024×768 with display scale; inspect public web at 390×844 and 360×800 too. Do not claim design inspection proves runtime accessibility.

Use synthetic data. Version source/consent/purpose, retention/erasure and resource policies with explicit owners. Synthetic defaults are not permission for real onboarding. No invented retention period, accuracy, speed, legal approval, encryption or certification. Qualify approved HTTPS staging in its owner phase; no paid hosting, external publication or personal-data transmission without authorization.

Inventory tools before adding supported dependencies from official sources; lock compatible versions and licenses in Phase 02 and artifact owners. Report reboot needs without rebooting. Run affected checks during edits and current-source acceptance at the checkpoint. Mocks supplement actual DB/API/file/Windows/network evidence. Preserve typing, lint, security and assertions. Label every unverified future-owned behavior UNVERIFIED with its owner.

The exact ordered filenames and ownership are recorded in [the phase index](docs/phases/PHASE_INDEX.md). The user supplies each complete future prompt separately. Filenames in the index are references, not generated future prompts or permission to execute them.

## Canonical prompt filenames

1. `PHASE_01_PRODUCT_SCOPE_AND_ACCEPTANCE.md`: product scope and acceptance.
2. `PHASE_02_ARCHITECTURE_AND_TOOLCHAIN.md`: architecture and verified toolchain.
3. `PHASE_03_POSTGRESQL_SCHEMA_AND_MIGRATIONS.md`: PostgreSQL schema and migrations.
4. `PHASE_04_LOCAL_AUTH_AND_BOOTSTRAP.md`: local/server staff authentication, bootstrap and public permission boundary.
5. `PHASE_05_DESIGN_SYSTEM_AND_DESKTOP_UX.md`: design system, desktop and responsive public web UX.
6. `PHASE_06_COMPANY_POSITION_AND_RUBRIC_VERTICAL_SLICE.md`: company/position/rubric, connected publication and public browse.
7. `PHASE_07_CANDIDATE_APPLICATION_AND_STAGE_VERTICAL_SLICE.md`: candidate/application/stage and intake review contracts.
8. `PHASE_08_LOCAL_DOCUMENT_STORAGE_UPLOAD_AND_PREVIEW.md`: protected files, public application and connected inbox.
9. `PHASE_09_PDF_PARSING_EVIDENCE_AND_PROFILE_REVIEW.md`: PDF evidence/fact review and AI input.
10. `PHASE_10_DETERMINISTIC_SCORING_AND_VIETNAMESE_EXPLANATIONS.md`: canonical math, Vietnamese explanations and Windows-local advice.
11. `PHASE_11_EVALUATION_EVIDENCE_AND_PIPELINE_UI.md`: official evaluation/pipeline and advisory review UI.
12. `PHASE_12_REPORTS_STATISTICS_AND_SYNTHETIC_IMPORT.md`: reports/statistics/import/batch.
13. `PHASE_13_END_TO_END_DEVELOPMENT_ACCEPTANCE.md`: standalone/public-site/connected development E2E.
14. `PHASE_14_PRIVATE_RUNTIME_MANIFEST_AND_PROCESS_SUPERVISION.md`: private runtimes/model/process ownership.
15. `PHASE_15_NATIVE_HTTP_BRIDGE_BOOTSTRAP_AND_OFFLINE_WORKSPACE.md`: dual-mode native bridge/bootstrap/device sessions/local inference.
16. `PHASE_16_BACKUP_UPGRADE_AND_ARTIFACT_BUILD.md`: backup/upgrade/artifacts/server-web deployment config.
17. `PHASE_17_CLEAN_WINDOWS_RELEASE_QUALIFICATION.md`: clean offline Windows artifacts and approved HTTPS qualification.
18. `PHASE_18_SECURITY_MEASUREMENTS_AND_HANDOFF.md`: security/100-CV resources/AI quality/handoff.

## Current Phase 05 authority amendment (2026-10-14)

The user-supplied Phase 05 continuation/quality-CI prompt supersedes the remaining 18-phase numbering above. Use docs/architecture/PHASE_ROADMAP.md and docs/product/ACCEPTANCE_LEDGER.md for current 45-phase order/owners. Original 01–04 gates and applied migrations remain unchanged. Phase 05 main implements/checks without any subagent or independent-review claim. Exact next separately supplied prompt: PHASE_06_SHARED_DESIGN_SYSTEM.md. Future filenames are planning references only, not generated prompts or execution authorization. Release packaging is exclusively GitHub-hosted Windows x64 Actions at Phase 40; payload recipes Phase 34, offline Phase 41, HTTPS Phase 42. Approved repo delivery metadata: Asdb24/CV-Manager; it is not an application server URL. Preserve least permissions/full SHA actions/locked tools and explicit reviewed staging; never upload databases, secrets, personal data or runtime payloads.


## Current team execution and private delivery authority (2026-10-24)

For prospective remaining work in this NEW repository, use [TEAM_EXECUTION_POLICY](docs/fresh-start-prompts-english/TEAM_EXECUTION_POLICY.md) and the complete team/delivery blocks embedded in each separately supplied standalone prompt. [The running-agent addendum](docs/fresh-start-prompts-english/APPLY_TEAM_PROTOCOL_TO_RUNNING_AGENT.md) applies only to remaining work and preserves valid completed source-bound checks; it never fabricates earlier workers or reviewers. Do not combine a master prompt with a phase.

This amendment supersedes ONLY earlier prospective staffing restrictions (main-only/no-helper clauses and the product-read-only limitation on reviewer-owned disposable tests) and blanket no-staging/no-commit/no-push prohibitions for the authorized remaining runs. Require exactly two useful implementation support identities with disjoint file/database/port/working-evidence ownership and exactly one distinct tester-reviewer after integrated main/helper checks, main acceptance and self-review, when changes are quiescent. Main authorizes scope and owns shared Git/index, integration, final configuration, evidence coordination and sealing. Reviewer may execute bounded independent tests and negative cases in isolated owned fixtures, but cannot edit product source or invoke agents. Same two helpers fix/retest; SAME reviewer rechecks. No replacement or extra agent without explicit human permission. Missing mandatory capability, proof or coverage means STOP.

Reviewer status PASS NO BUG means no known unresolved confirmed defect within the explicitly declared final source, verified scope and test matrix; state remaining limits. It is not universal correctness or a promise against future bugs. Keep this label separate from exact stage-specific PASS/STOP gates and actual AI qualification. Preserve required independent evidence-verifier programs, exclusive writers and pre/post-seal verification; programs do not count as extra agent identities.

The active inventory is38 templates:35 phases11–45, two AI prompts and pending [development-database verification B](docs/fixes/VERIFY_DEVELOPMENT_DATABASE_UPGRADE.md). [The six-findings repair](docs/phases/PROJECT_AUDIT_REPAIR_STATUS.md) and [A](docs/verification/supplemental-clean-checkout-a/STATUS.md) have actual bounded PASS. B remains NOT_STARTED/UNVERIFIED until live operational proof in its future output `docs/verification/supplemental-development-database-b/STATUS.md` (not yet created). First run B after actual A PASS, then separately Phase11 with actual Phase10/A/B prerequisites. AI A/B may run separately before16 under their own prerequisites;16 still requires15 PASS and actual current exact-definition three-role AI qualification PASS. AI qualification remains STOP until proven.

Main must commit/push every completed authorized standalone run's scoped reviewed artifact to PRIVATE [Asdb24/CV-Manager](https://github.com/Asdb24/CV-Manager), including B's sanitized reports, never database/backup/private payloads. This URL is project metadata, not an application endpoint or append location. Verify origin/identity/private visibility/ancestry, reviewed prerequisite closure and exact remote SHA plus branch. Preserve unrelated staged work using scoped/index-isolated delivery as needed; no git add ., broad staging, force, published-history rewrite, secrets or unreviewed prerequisite snapshots. No automatic Actions, release, merge or deployment is granted.

For Phase34/40 and other explicitly owner-authorized hosted checkpoints requiring a remote candidate, finish available local checks, integration and self-review, obtain the SAME reviewer's approval of the exact candidate diff, then commit/push and run only the already-authorized workflow at that SHA. Candidate delivery is intermediate; main and SAME reviewer validate actual remote results and close defects before final acceptance. Never require hosted results before the candidate commit needed to produce them. No other run inherits dispatch permission.

Keep exact existing gate endings. Final PASS additionally requires verified Git delivery alongside the existing engineering/operational conditions; report incomplete delivery separately and keep the final gate STOP. Delivery receipts stay outside sealed engineering records and explicitly record the authorized HEAD/index transition; never refresh historical baselines or modify a seal to hide it.

Preserve Phase01–10 and all executed-prompt references, seven retired preparations, closed fixes, A, dated checks/losses/review claims and immutable migrations. No retroactive reviewer requirement or history change is introduced. All45 phase numbers, schema/algorithm/scoring semantics, model/resource permissions and later-owner gates remain unchanged. This authoring amendment executes no B, product phase, code fix, model qualification or release and creates no new runtime PASS.

For this documentation-only authoring delivery, main publishes only the reviewed prompt packet plus the approved append-only AGENTS.md amendment projection. Preserve the existing dirty worktree prefix and unrelated staged entries exactly; exclude unrelated dirty normative files and unreviewed prerequisite snapshots. If the projection cannot be safely separated, delivery remains STOP. Historical source/status/roadmap/evidence links outside that packet are local-context evidence, not guaranteed Git-published artifacts; internal packet links must resolve. This restriction changes no future phase's owning deliverable.


## Approved empty-development-baseline alternative — 2026-10-24

The user confirmed there is no development data to retain and approved forward initialization of the existing empty database, with a separate synthetic populated-upgrade rehearsal. This new authorization supersedes only the requirement that B must operate on an already populated development database. The original B STOP report at docs/verification-runs/supplemental-development-database-b/20261024T072420958175Z-dccdcd2a9cf467b7/report.md remains unchanged and does not become PASS.

For this alternative, revalidate the exact project-owned target, credentials, PostgreSQL version and pinned migration source/head. Unexpected user relations, an existing revision, data, another writer or ambiguous ownership require STOP. Back up the still-empty database and role dependencies, restore them in a separate owned cluster, compare the restored catalogs, and successfully apply the frozen Alembic chain there before initializing the original. Use the existing migration role/runner; do not drop/recreate the original, stamp a revision, edit migrations, or install default accounts. Return owned services to their prior state. Database failures require readback and disclosure, with no automatic destructive restoration.

Prove the original schema/revision, restricted privileges, tenant/RLS guards, database readiness and actual FastAPI reads. Keep the original without agency/admin/business seed records; missing authenticated business histories are an explicit boundary. Exercise authenticated company/JD/rubric reads and guarded writes, valid data preservation and invalid historical transactional refusal in separate newly dated synthetic fixtures. The fixtures are a new synthetic development/test baseline, never historical data from the empty original. Preserve unavailable/null scores and current AI STOP.

Acceptance has separate required axes: EMPTY_DATABASE_INITIALIZATION, EMPTY_BACKUP_RESTORATION, SYNTHETIC_POPULATED_UPGRADE_AND_REFUSAL, ORIGINAL_RUNTIME_READINESS_AND_RESTRICTIONS, HISTORY_PRESERVATION, SAME_TEAM_REVIEW, INDEPENDENT_EVIDENCE_VERIFICATION and PRIVATE_GIT_DELIVERY. Every axis needs actual owned evidence. No-op, collection-only, skipped or missing results cannot satisfy execution. Database-only recovery does not satisfy full workspace backup38; no populated original-data upgrade or production safety is claimed.

The accepted current operational pointer remains docs/verification/supplemental-development-database-b/STATUS.md and must identify mode EMPTY_BASELINE_INITIALIZATION_AND_SYNTHETIC_UPGRADE, link this amendment and the original STOP, distinguish actual original and synthetic operations, and link final review/verifiers and separate delivery receipts. Publish the pointer only after mandatory acceptance and reviewed Git delivery. Preserve any previous pointer, all historical evidence, applied migration bytes and unrelated work. Until that actual pointer reports Development database decision: PASS with these axes verified, Phase11 stays blocked. Afterward the separately supplied Phase11 may accept this alternative instead of requiring an unavailable historical populated database; ordinary Phase10/A/repair prerequisites still apply. This approval runs no Phase11, AI, Actions or deployment.


## User-requested role access amendment — 2026-11-01

The active UI integration goal now explicitly removes the staff “Mục đích sử dụng”
feature in favor of current authenticated agency/account roles. Apply the
[owned amendment](docs/product/STAFF_ROLE_ACCESS_AMENDMENT_2026_11_01.md).
This supersedes staff-selected-purpose and per-user purpose-grant requirements;
it does not remove consent, source/privacy policies, agency/realm isolation,
immutable history, final transaction checks or model STOPs. Admin/management
provisions employee accounts through server-authorized operations. No hardcoded
account, identifier, default purpose or administrative fallback is permitted.
Use new forward migrations and preserve historical evidence. The full supplied
31 October UI goal and SAME-team/reviewer/private-delivery requirements remain.
Implementation is IN_PROGRESS; this amendment creates no runtime or phase PASS.


## UI integration execution clarifications — 2026-11-03

For this UI integration the user explicitly selects only shadcn-ui as the design skill. This supersedes other design-skill requirements for this goal only. The user additionally requests exactly one read-only audit sub-agent after implementation/checks, in addition to the SAME tester-reviewer. Historical reviews remain unchanged. Preserve separate existing staff/public hosts and the full 31 October reference scope. No successor phase, AI qualification, release, Actions, merge or deployment is granted.
