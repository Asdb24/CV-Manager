# Phase09 hardcode review

Date:2026-10-18. Owner/run:`docs/verification-runs/phase-09/20261018T063113772107Z-4f1a759db3e958e5`. Source:`ce3bfc838173d74ca78b3201a4b282dbca169224886c460953944c01842617a8`.

# Phase09 main inspection notes

Main self-review finalized after all17 current-source commands and their separate read-only checkpoint verifier passed. Reviewer closure and final sealing are still separate requirements.

## Source and security inspection

Positions routes are staff-tagged, nested under company, and use existing proof/key dependencies. Closed input models reject tenant/score/rubric/policy overrides. Positions.transaction enters Authentication.staff before company_authorize, derives tenant only from the returned authenticated context and returns typed responses only after context finalization. SQL read predicates include tenant and the full parent path. All write operations use one guarded function and the existing final current-authority transaction owner.

0025 locks company before position, matching existing company archive. Receipt fingerprint includes parent/target/revision/normalized body under actor/purpose/operation. New work checks parent and position lifecycle. Replay rechecks current rights and returns current position plus the original immutable JD for a JD command. Immutable history, scoped FKs, journal and audit survive archive. No personal scope, candidate linking, rubric, policy or score is fabricated.

Original 65 migration files and the original migration manifest retain their bytes. The separate Phase09 ledger extends the original exact hash and prefix. The initially rejected in-place manifest extension was restored from the external original copy before any migration; its rejected bytes and disposition remain disclosed. Applied0025 is frozen after actual isolated upgrade. SQL-history mutation would require a new forward revision.

## Manual literal classification

- P09/P090x identifiers, operation names, route paths, revision/status enums, immutable JSON format/rating-contract versions and SQL permission/transaction rules are protocol or supplied contract definitions.
- Operational title/JD/source/search/page bounds come from six mandatory central Resources fields. DB connection/time/capacity bounds remain centrally configured; endpoint/realm identity comes from settings/current authority. No model/account/server fallback is introduced.
- Test ports/owned paths are in a separate validated central synthetic DB configuration; the inherited phase03 directory/name allowlist remains intact and does not restart that phase. The installed PostgreSQL binary path is execution-only PATH context. Disposable DB names and free socket ports are allocated by the current test owner.
- Fixed dates, legacy0-4 engine/rubric examples, metacharacters, small alternate bounds and two synthetic agencies are explicit test inputs. No occupation/case-name runtime branch or desired-rating substitution exists.
- Writer inventory retains exact call/source/helper hashes. Four existing private-config write/remove sites changed only their selected forward-ledger read. Two new sites allocate/remove one validated ignored disposable DB config. Reports and raw test/query artifacts use Child with current owner/run; no historical output runner is invoked.

## Bounded outcome

This API adds no visible UI, model execution/acquisition, arithmetic engine, recommendation policy, publication/intake, protected file processing, restore or release. Required position UI/rubric10, operational restore12, scoring17 and later owners remain UNVERIFIED. Existing AI qualification STOP and deferred reference permission remain unchanged. Metadata1-5 readiness is not a legacy0-4 conversion or an executable scoring definition. Phase16 still requires the current qualified exact three-model definition.

## Current check and private metadata inspection

The formatter warning and environment-proxy issue were corrected before this source checkpoint; the real socket client explicitly uses trust_env=False. The full current17-command checkpoint passed, with separate pytest groups104/71/94/18 and no non-pass statuses. No aggregate case count or AI observation count is inferred.

The expanded legacy-history fixture imports only the current tests/database/conftest.py factory through a reviewed importlib loader; it supplies explicit synthetic engine/rubric/profile/source/application/evaluation/component/occurrence data. After a new JD, all seven historical tables compare unchanged. This fixture proves binding preservation, not AI correctness or parser truth.

The private metadata publisher is scoped to the four new generated Phase09 pointers. It checks current source, actual one-reviewer closure, exact script/plan/reviewer-response hashes, sealed attachments, external verifier receipts and unchanged pointer hashes before writing; it rechecks source/preservation afterward. The private capture helper invokes a fresh read-only verifier with explicit configuration/profile and records actual exit/stdout/stderr plus unchanged sealed bytes/mtimes outside the seal. Both scripts and the exact plan are supplied to the reviewer and must be hash-bound in its final review record. They do not write business source or sealed artifacts.

No unresolved main defect remains on this checkpoint. Exactly one actual read-only reviewer and independent pre/post-seal verification remain required before final Gate PASS.

## Dated index supplement and same-reviewer corrections

Original raw Git index preservation failed after the earlier main checkpoint. Logical staged tuples stayed equal, but original raw bytes were not recovered and a metadata-only cause remains unproven. The explicit human acceptance and ADR-101 authorize only a NEW baseline with the same657 protected identities, HEAD/staged tuples and a read-back external raw-index copy. Both old/new inventories and all711 prior-attempt files are checked. The generic checker is unchanged. Fresh current acceptance proves preservation under the new authorized entry, not uninterrupted original raw-index preservation.

Reviewer round1 also identified an inaccurate observed-plan description. Main confirmed it; the publisher now derives index names from the fresh artifact. Current actual plans: active-page: position_pkey; literal-search: no index node observed. No planner forcing or applied-migration change occurred. The same reviewer must confirm both corrections on this exact current source.


Actual current writer inventory and strict checks passed in [sealed report](../verification-runs/phase-09/20261018T063113772107Z-4f1a759db3e958e5/report.md). The scan is supporting evidence; the manual classifications above establish the reviewed scope.

Gate decision: PASS
