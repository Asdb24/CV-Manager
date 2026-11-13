# Phase 07 verification

Date: 2026-10-14. Complete supplied [Phase07 prompt](PHASE_07_COMPANY_API.md), actual source and the45-phase authorities govern this bounded Company API. Predecessor exact Phase06 PASS, status/verification and required main self-review were read directly; [start receipt](evidence-07/predecessor-and-start.json) confirms all724 source/evidence hashes matched before edits. Main implements, checks and self-reviews; no subagent or independent reviewer/report is required, invoked or claimed.

Skills read completely and applied: supabase-postgres-best-practices, project-spec-no-slop, no-ai-slop/eval and its create-specification dependency. PostgreSQL security/locking/index/EXPLAIN references and official PostgreSQL18 documentation support engineering decisions. Hosted Supabase is not adopted. No visible UI is added, so the mandatory UI skill/Windows/mobile inspections are not a Phase07 operation; existing06 UI/evidence remain preserved.

## Bounded implementation

Implemented staff company create/read/update/archive/list/search using Phase04 authentication and repository transaction ownership. Organizational name, office/location, email/phone and active recruiter/admin owner are the only metadata. NFC display differs from DB-generated pinned comparison; duplicates suggest human review and never merge. Closed inputs cannot set tenant/company identity. Revision checks, scoped payload idempotency, immutable before/after journal and audit are atomic; final current authority is rechecked before returning a typed result.

Archive preserves history and rejects active positions; a parent lock/trigger serializes concurrent position creation. Forward0022 adds fields/comparison/history/functions/index; forward0023 preserves the established foreign-key error contract after the full preceding DB suite exposed a regression. All56 preceding migration files and six new files remain frozen under the62-file ledger. No applied migration is changed. Actual catalog, dictionary, staff/full OpenAPI and generated staff TS types are current. Public schema/types remain unchanged with no private Company DTOs. [Company API](../api/COMPANIES.md) documents field/query/error/replay/index/ownership semantics and limitations.

## Owned acceptance mapping

Each row is verified with real dependencies where applicable. Canonical stable IDs remain in the93-ID ledger; these local acceptance labels trace the supplied Phase07 clauses without declaring later requirements complete.

| Acceptance / supporting IDs | Source and actual observation |
| --- | --- |
| P07-A01 predecessor/review/scope | Start receipt724 matches, direct06 gate/main audit; no PHASE_07_REVIEW or future prompt generated. Current final main audit/source manifest close07 only. |
| P07-A02 CRUD / DOM-001 | company_routes/Companies/0022; `test_company_http_history_duplicates_revision_and_archive` passes in actual local and server-mode databases. Display/nullable metadata, owner, revision and archived read/list behavior round-trip. |
| P07-A03 closed values/current scope / SEC-002 | `test_company_validation_owner_and_no_tenant_input` and `test_company_foreign_tenant_purpose_and_membership_revocation`: malformed controls/types/contact/bounds/query/header/body/owner/foreign record rejected without protected data or write. |
| P07-A04 admin/recruiter/owner/purpose / SEC-002 | `test_recruiter_owner_and_purpose_revocation`: actual recruiter login, policy grant/revoke, same-agency assignment and public-role SQL denial; assignment never grants access. |
| P07-A05 normalization/duplicates / DOM-001 | Real Unicode comparison, separate display, same normalized name with distinct IDs, bounded review suggestions and literal wildcard/SQL-like search. No automatic merge. |
| P07-A06 idempotency / DAT-002 | Same key/content creates one record/audit/journal; changed content409; actual concurrent identical creates return one identity. Replay returns current authorized state without resurrecting archive. Socket retry models a discarded committed response truthfully. |
| P07-A07 concurrent revisions / DAT-002 | `test_company_concurrent_create_and_revision`: two revision1 edits produce exactly200/409, two total successful journal/audit entries including create. |
| P07-A08 archive/history/parent / DOM-001,DAT-002 | `test_company_archive_positions_history_and_parent_guard` plus `test_active_position_creation_serializes_with_archive`: active parent blocks archive, existing positions remain, active position restore under archive fails, actual PostgreSQL lock wait serializes the race. Original foreign-parent FK assertion still passes. |
| P07-A09 list/search/paging / CFG-001 | Exact prepared repository SQL, UUID keyset without repeated IDs, default/explicit archived scope, normalized name/location only, escaped %,underscore/backslash and accent-sensitive results. No total or multi-page snapshot invented. |
| P07-A10 two valid/missing/invalid configs / CFG-001,CFG-002 | Two actual valid resource configurations vary all eight new fields; length/default/max/search/suggestion differences are observable. Each required missing/zero field and incompatible page settings fails. Final follow-up strengthens actual five-versus-one duplicate cap and max-page2. |
| P07-A11 final revocation/expiry / SEC-002,DAT-002 | `test_final_purpose_revocation_rolls_back_company` and `test_company_purpose_expires_before_final_commit`: real mutation rolls back company/journal/audit after changed or expired purpose, including DB delay before final validation. Membership/logout denial is tested through HTTP. |
| P07-A12 interruption/resource/recovery / DAT-002 | Real caller interruption, targeted own runtime backend termination, row lock timeout, occupied bounded DB slot and statement timeout. Safe503/action, no provisional rows, then fresh/same-key recovery. |
| P07-A13 query plans / DB integrity | Real runtime proof/purpose, forced RLS,2agencies×2,000companies; exact-name BTree and primary-key paging/pruning. Trial unused trigram indexes removed before freeze. Current plans preserve agency-local substring scan and measured host limits. |
| P07-A14 generated contract/current checkpoint / client requirements | Actual FastAPI export/openapi-typescript, eight deliberate scratch drift failures, restricted public graph and strict TS/Python. All eleven current checkpoint commands pass; old assertions and source/byte checks are retained. |

Tests: [company HTTP suite](../../tests/auth/test_companies.py), [dependency/socket/plan suite](../../tests/auth/test_company_acceptance.py).17 company cases plus27 prior auth cases=44. Original94 PostgreSQL assertions also pass at current head0023; no previous failing assertion is loosened or skipped.

## Current checkpoint and environment

Entry command: `.venv/Scripts/python.exe -X utf8 scripts/company_acceptance.py --config infra/config/database-test.json`. The runner creates a fresh exact-owned synthetic DB from explicit central configuration, migrates head, invokes [checkpoint](../../scripts/company-checkpoint.mjs), then removes only its own DB. [Owned receipt](evidence-07/owned-checkpoint-database.json) records cleanup and exit0. [Commands](evidence-07/commands.json) contain actual argv/timestamps/exit codes, including the temporary explicit DB configuration paths that are removed on completion.

| Command group | Actual result / receipt |
| --- | --- |
| format | PASS; [log](evidence-07/format-checkpoint.log). Existing formatter-only frozen-file policy now includes applied0023's three-line wrap alongside0005/0013; hashes and lint remain required. |
| lint | PASS; [log](evidence-07/lint-checkpoint.log), ESLint/Ruff/locked Clippy with warnings denied. Global lint rules are unchanged. |
| types | PASS; [log](evidence-07/typecheck-checkpoint.log), five TS projects and53 strict-mypy source files. |
| foundation/runtime/client | PASS; [log](evidence-07/test-checkpoint.log),73 Python cases, actual API/worker lifecycle, configured-port failures and generated-client/stale-output probes. |
| authentication/company | PASS; [log](evidence-07/auth-company-checkpoint.log),44 real PostgreSQL/API cases; no skip. |
| preceding database | PASS; [log](evidence-07/database-checkpoint.log),94 actual PostgreSQL assertions at0023; no skip. |
| migration hashes | PASS; [log](evidence-07/migration-bytes-checkpoint.log),23 forward revisions/62 frozen files. |
| migration lifecycle | PASS; [log](evidence-07/migration-lifecycle-checkpoint.log) and [receipt](evidence-07/migration-lifecycle.json), empty upgrade/downgrade/reupgrade, all original populated columns preserved, populated downgrade refused. |
| legacy precision | PASS; [log](evidence-07/legacy-precision-checkpoint.log) and [receipt](evidence-07/legacy-precision.json), incompatible old rounded history refuses upgrade while12.5/13/components remain unchanged. |
| infrastructure | PASS; [log](evidence-07/infra-checkpoint.log), central profiles/infrastructure contract validation. Docker engine is not used as proof. |
| developer build | PASS; [log](evidence-07/build-checkpoint.log), configured desktop/web/unbundled debug build. No installer/portable/release packaging or remote dispatch. |

The later test-only duplicate-cap assertion was verified independently: [configuration follow-up](evidence-07/configuration-final-followup.log),1passed/8deselected. The current source also passes affected formatting/lint and strict typing; [final source checks](evidence-07/final-source-checks.log) record this. No unrelated Windows/UI/full runtime suite is repeated for that assertion-only change.

Windows11 x64/native PostgreSQL18.6, Python3.13.15, Node26.8.2/npm12.0.2 are recorded in [environment](evidence-07/environment.json). No dependency was installed or lockfile changed. The approved GitHub repository/ref metadata remain delivery-only; no07 commit/push/deploy/Actions claim. Real socket uses central loopback bind host plus OS-selected test port. Server-mode TestClient is actual API/SQL authority evidence, not HTTPS staging/TLS network qualification. All data is synthetic.

## Repairs, preservation and main review

Preserved failed checkpoints show: expired historical synthetic policy fixture; fixed-argv runner lint exception; parent-FK/anonymous-readiness regressions; frozen migration wrap. The initial too-long23 identifier failed Alembic stamping and rolled back; the final short23 applied. Source fixes keep all old migration bytes and runtime/security assertions. The previous DB and immutable policy expiry were preserved; the fresh owned DB makes the required test evidence current without renewing old policy history. Earlier API diagnosis/failure logs are retained with ephemeral Bearer proofs redacted.

Actual [catalog](evidence-07/schema-catalog.json)/[dictionary](../database/DATA_DICTIONARY.md), [plans](evidence-07/company-query-plans.json), [trial plan](evidence-07/company-query-plans-before-unused-index-removal.json), [hardcode review](PHASE_07_HARDCODE_REVIEW.md) and [main audit](evidence-07/final-audit.json) anchor the result. [Final manifest](evidence-07/final-source-evidence-manifest.json) records current source/evidence. Main reviews all owned acceptance, auth/transaction/query/write/generated-response traces, scoped literal classification and prior-source preservation. No independent review or runtime certification is claimed.

Only the documented changed authorities/settings/backend/contracts/evidence helpers and new07 files differ from06. Desktop/web/UI source,06 evidence and all old migration files remain unchanged against the predecessor manifest. The applied0023 style exception is explicit and hash-guarded; it does not disable lint/type/security/runtime checks.

## Limits and handoff

Company desktop integration/restore08, positions/JD/rubrics09–10, candidates/stages11–12, physical files13–16, scorer17–20, Windows AI21–25, public/inbox26–29, reports30–32, native/runtime/release34–42 and security/resource/final qualification43–45 remain UNVERIFIED at their owners. No legal/real-contact onboarding/production retention, encryption, speed/capacity, AI quality or whole-product/offline/HTTPS qualification is established. Substring search currently filters an agency under RLS and configured timeout; no production performance promise. Archive is not erasure. No future prompt is generated or executed.

Exact next separately supplied prompt after this gate: `PHASE_08_COMPANY_DESKTOP_UI.md`.

Gate decision: PASS
