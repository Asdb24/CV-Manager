# Ordered 45-phase roadmap

Date: 2026-10-14. The supplied Phase 05 prompt supersedes remaining 18-phase numbering. The user explicitly chose to let the main agent define the remaining order while preserving fixed 06/34/40/41/42 milestones. Existing 01–04 gates stay bounded to their original source/evidence and are not replayed.

Each row is a planned ownership boundary, not a generated execution prompt or authorization to start it. The user supplies each full future prompt separately; its exact wording controls its gate/reviewer policy. Execute sequentially after exact predecessor PASS. Phase 05 uses main implementation/checks only and prohibits subagents. Reviewer arrangements for 06–45 remain UNVERIFIED until their complete prompt arrives.

| Phase | Standalone prompt reference | Owned result | Current gate |
| --- | --- | --- | --- |
| 01 | `PHASE_01_PRODUCT_SCOPE_AND_ACCEPTANCE.md` | Existing product/quality/release/AI definitions | PASS in original owned scope; dated evidence preserved |
| 02 | `PHASE_02_ARCHITECTURE_AND_TOOLCHAIN.md` | Existing stack, locked tools, generated contracts and model pins | PASS in original owned scope; dated evidence preserved |
| 03 | `PHASE_03_POSTGRESQL_SCHEMA_AND_MIGRATIONS.md` | Existing persistence, immutable history and isolation | PASS in original owned scope; dated evidence preserved |
| 04 | `PHASE_04_LOCAL_AUTH_AND_BOOTSTRAP.md` | Existing staff/local/server/public identity boundary | PASS in original owned scope; dated evidence preserved |
| 05 | `PHASE_05_CONTINUATION_AND_QUALITY_CI.md` | Source-matched predecessor, 45-phase roadmap, quality workflow and real dispatch | PASS in owned Phase 05 scope; run 38453840035 |
| 06 | `PHASE_06_SHARED_DESIGN_SYSTEM.md` | Shared Vietnamese tokens/components, keyboard/focus and required viewport design checks | UNVERIFIED |
| 07 | `PHASE_07_DESKTOP_NAVIGATION_AND_SESSION_UX.md` | Real Phase 04 login/session/navigation, expiry/revocation and stale reply states | UNVERIFIED |
| 08 | `PHASE_08_COMPANY_VERTICAL_SLICE.md` | Company API/desktop CRUD, revision/removal/restore | UNVERIFIED |
| 09 | `PHASE_09_POSITION_AND_JD_VERSIONS.md` | Positions and immutable attributed JD revisions | UNVERIFIED |
| 10 | `PHASE_10_RUBRIC_AND_RATING_DEFINITIONS.md` | Exact weights 100, complete job adapters/mandatory predicates and pinned references | UNVERIFIED |
| 11 | `PHASE_11_CANDIDATE_SOURCE_AND_CONSENT.md` | Candidates/contact/profile source, purpose/consent/privacy epoch | UNVERIFIED |
| 12 | `PHASE_12_APPLICATION_AND_STAGE_VERTICAL_SLICE.md` | Applications and complete manual five-stage permissions/reasons | UNVERIFIED |
| 13 | `PHASE_13_PROTECTED_DOCUMENT_STORAGE.md` | Local/server durable intents, file finalization, recovery, access and erasure hooks | UNVERIFIED |
| 14 | `PHASE_14_PDF_UPLOAD_AND_PREVIEW.md` | Bounded text-PDF upload/private preview and failure states | UNVERIFIED |
| 15 | `PHASE_15_PDF_PARSING_AND_EVIDENCE.md` | Versioned text parsing/normalization and approved semantic spans | UNVERIFIED |
| 16 | `PHASE_16_FACT_REVIEW_AND_AI_INPUT.md` | Immutable reviewed facts/protected-trait exclusion and authorized AI snapshot manifests | UNVERIFIED |
| 17 | `PHASE_17_EXACT_SCORING_ENGINE.md` | Actual exact canonical math, Unknown/mandatory rules and golden fixtures just below, on and just above a recommendation interval bound (1–5 scale, [SCR-005](../product/PRODUCT_SPEC.md)) | UNVERIFIED |
| 18 | `PHASE_18_EVALUATION_API_AND_REUSE.md` | Guarded canonical claims, full calculation/evidence identity, retry/restart/reupload and erasure-safe reuse | UNVERIFIED |
| 19 | `PHASE_19_VIETNAMESE_EXPLANATIONS.md` | Vietnamese projections from persisted components/evidence; no frontend recalculation | UNVERIFIED |
| 20 | `PHASE_20_EVALUATION_AND_PIPELINE_UI.md` | Official evaluation/evidence and manual stage UI, all async/error states | UNVERIFIED |
| 21 | `PHASE_21_WINDOWS_LOCAL_AI_PROCESS.md` | Pinned llama.cpp b11681 CPU `llama-server` running two local models one at a time (AI 1 Qwen3.5-4B Q4_K_M, AI 2 LiquidAI d1-3B Q8_0; [model manifest](../../contracts/model-manifest.json)), total working set of `llama-server` and every helper ≤ 5 GiB, on-demand loading, offline developer inference in both modes. M2 replaces the earlier ONNX plan; see [M2 local AI](../design/M2_LOCAL_AI.md) | UNVERIFIED |
| 22 | `PHASE_22_AI_SEMANTIC_EVIDENCE_RETRIEVAL.md` | AI 1 verbatim CV quotes per criterion (`DECLARED`/`CONTEXTUAL`/`SUPPORTED`, `NFC+ws-collapse`, max 3), dropped when fabricated; M2 replaces the earlier semantic ranking ([local AI](../product/LOCAL_AI_CONTRACT.md) AI-003) | UNVERIFIED |
| 23 | `PHASE_23_AI_INFORMATION_TO_VERIFY.md` | AI 1 neutral Vietnamese explanations, items to verify and interview questions, with no score/stage effect ([local AI](../product/LOCAL_AI_CONTRACT.md) AI-004) | UNVERIFIED |
| 24 | `PHASE_24_VIETNAMESE_INTERVIEW_QUESTIONS.md` | AI 2 levels 1–5 or Unknown; staff confirm or override every level, with `override_reason` ([local AI](../product/LOCAL_AI_CONTRACT.md) AI-005). M2 replaces the earlier template plan | UNVERIFIED |
| 25 | `PHASE_25_ADVISORY_ATTACHMENT_AND_REVIEW.md` | Current server authorization/manifest checks, claimed execution provenance and separate staff advice review | UNVERIFIED |
| 26 | `PHASE_26_CONNECTED_JOB_PUBLICATION.md` | Connected Windows approval/publish/unpublish with pinned public projection | UNVERIFIED |
| 27 | `PHASE_27_PUBLIC_JOB_SEARCH_AND_DETAIL.md` | Next.js approved browse/search/filter/detail, mobile UX and restricted generated client | UNVERIFIED |
| 28 | `PHASE_28_PUBLIC_PDF_APPLICATION_AND_RECEIPT.md` | Anonymous contact/text-PDF/explicit consent, durable pending intake, quota/expiry/idempotency/abuse | UNVERIFIED |
| 29 | `PHASE_29_CONNECTED_INBOX_AND_INTAKE_REVIEW.md` | Private inbox/preview, explicit reviewed candidate linking, never automatic person merge | UNVERIFIED |
| 30 | `PHASE_30_REPORTS_AND_STATISTICS.md` | Authorized snapshot/filter counts and explicit denominators | UNVERIFIED |
| 31 | `PHASE_31_CSV_AND_PDF_EXPORTS.md` | Protected durable Vietnamese CSV/PDF, formula safety and revoked-access rejection | UNVERIFIED |
| 32 | `PHASE_32_SYNTHETIC_IMPORT_AND_BATCH.md` | Generated corpus validation, bounded per-item batch progress/failure/retry | UNVERIFIED |
| 33 | `PHASE_33_DEVELOPMENT_END_TO_END_ACCEPTANCE.md` | Current real DB/API/files/public/connected/developer Windows AI E2E; release and native qualification stay later | UNVERIFIED |
| 34 | `PHASE_34_HOSTED_PAYLOAD_RECIPES.md` | Pinned official licensed runtime/model/Fixed Version WebView2 payload acquisition recipes for GitHub-hosted Windows | UNVERIFIED |
| 35 | `PHASE_35_PRIVATE_RUNTIME_PROCESS_SUPERVISION.md` | Rust-owned runtime integrity, loopback startup/readiness/shutdown and recovery | UNVERIFIED |
| 36 | `PHASE_36_NATIVE_LOCAL_BOOTSTRAP_AND_HTTP_BRIDGE.md` | Native local bootstrap/owned services/guided real identity with no technical setup | UNVERIFIED |
| 37 | `PHASE_37_CONNECTED_NATIVE_SESSIONS_AND_LOCAL_AI.md` | Native HTTPS transport/device Credential Manager, realm isolation, approved temporary inputs and local advice in both modes | UNVERIFIED |
| 38 | `PHASE_38_BACKUP_RESTORE_AND_ERASURE_RECONCILIATION.md` | Coherent protected DB/files backups, restore/reapply erasure and recovery evidence | UNVERIFIED |
| 39 | `PHASE_39_UPGRADE_AND_SERVER_DEPLOYMENT_CONFIGURATION.md` | Ordered forward upgrade/recovery plus independently validated approved server/web deployment config | UNVERIFIED |
| 40 | `PHASE_40_HOSTED_INSTALLER_AND_PORTABLE_BUILD.md` | Real GitHub-hosted Windows x64 Actions NSIS/per-user and single-EXE portable builds/upload; no local release build | UNVERIFIED |
| 41 | `PHASE_41_CLEAN_OFFLINE_WINDOWS_QUALIFICATION.md` | Downloaded hash-verified artifacts on clean offline Windows, both distributions/core/AI and zero recipient setup | UNVERIFIED |
| 42 | `PHASE_42_APPROVED_HTTPS_CONNECTED_QUALIFICATION.md` | Authorized synthetic HTTPS public/connected flows, TLS/origin/cache/abuse/CSRF and own-server transmission | UNVERIFIED |
| 43 | `PHASE_43_SECURITY_PRIVACY_AND_ERASURE_QUALIFICATION.md` | Actual permission/log/device/file/erasure/backup footprint/security limits | UNVERIFIED |
| 44 | `PHASE_44_RESOURCE_AND_AI_QUALITY_MEASUREMENTS.md` | 100 synthetic CV offline rows, actual Windows peak total working set ≤ 5 GiB ([AI qualification](../process/AI_QUALIFICATION.md) R2), failures/quotes/levels/verify items/questions and approved thresholds | UNVERIFIED |
| 45 | `PHASE_45_FINAL_ACCEPTANCE_AND_HANDOFF.md` | Complete requirement/evidence/manifest/license/user/operator/recovery handoff; no fabricated certification | UNVERIFIED |

## Release and qualification amendment

Release packaging runs exclusively on GitHub-hosted Windows x64 Actions in Asdb24/CV-Manager. Phase 34 pins recipes/checksums/licenses; 40 remotely builds/uploads and verifies installer/portable; 41 verifies downloaded binaries on clean offline Windows; 42 verifies approved HTTPS. Standard public GitHub-hosted runners are used for this quality checkpoint; no paid signup, paid run, automatic Release or deployment is authorized. Local development/build checks and inference tests remain allowed and cannot replace remote release packaging.

Installer: per-user NSIS, private runtimes/model/Fixed Version WebView2, LocalAppData mutable application data retained on ordinary uninstall. Portable: one self-extracting EXE and writable local NTFS sibling workspace; close and move the EXE plus whole workspace to relocate. Mode is a separate explicit standalone/connected axis. No recipient runtime download/manual service setup. All actual distribution behavior stays UNVERIFIED 40–42.

Native runtime completion in 35–37 follows developer E2E 33. Development tests may use explicitly configured own services/operator accounts; they never qualify release zero-setup/device security/approved network staging. No sync, cross-realm session/cache or outage fallback is introduced.

## Historical ownership reconciliation

Old 05→new 06–07; 06→08–10 and 26–27; 07→11–12 and 29; 08→13–14 and 28–29; 09→15–16; 10→17–19 and 21–24; 11→20/25; 12→30–32; 13→33; 14→34–35; 15→36–37; 16→38–40; 17→41–42; 18→43–45. Completed 01–04 keep their existing numbers and dated ownership. [The acceptance ledger](../product/ACCEPTANCE_LEDGER.md) maps every existing stable ID individually.

## Owner scope decisions, 2026-12-08

Phases 26–29, the connected part of 37, and 42 are DROPPED: the product is offline only. Phases
34–36, 38–41, 43 and 45 stay required for the offline installer; phase 44 measures 100 synthetic
CVs without the holdout qualification. Details: [DEFERRED_SCOPE](../product/DEFERRED_SCOPE.md#owner-scope-decisions-2026-12-01-and-2026-12-08);
progress: [STATUS](../process/STATUS.md).
