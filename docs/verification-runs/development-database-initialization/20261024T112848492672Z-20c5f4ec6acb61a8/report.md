# Development database initialization and synthetic upgrade

Original B decision: STOP. AI qualification: STOP.

Date: 2026-10-24. Mode: EMPTY_BASELINE_INITIALIZATION_AND_SYNTHETIC_UPGRADE.

The user confirmed no development data needs retention and approved this separate preparation. The original B STOP remains unchanged. This run initializes the existing empty development database; its populated-upgrade proof uses newly created synthetic fixtures in a separate cluster. It establishes no populated original-history upgrade, production readiness, AI qualification or Phase11 execution.

## Actual operations

The original PostgreSQL18.6 target was verified by owner marker, data directory, database, port5451 and system identifier7698681256774112688. Before migration it had only public schema, zero user relations and no Alembic revision. Main created a fresh consistent custom backup and globals backup, restored both in an isolated owned cluster, rotated only disposable login credentials and compared empty catalogs/role dependencies. Backup archives and locators remain private. No original restore, drop, recreation, stamp or default account creation occurred.

A first restored clone lay outside the existing test-settings path boundary. The migration runner correctly refused its configuration before DDL; that clone was stopped and the attempt retained. Main repeated backup/restoration into the permitted owned test directory without changing the validator. This restored clone migrated from empty to0035_rubric_utf8_terms successfully before the original was touched.

Main then rechecked the original identity, empty state, absence of other clients/prepared transactions and frozen source. The existing explicit cv_migrator Alembic runner applied the chain to0035_rubric_utf8_terms. The original now has68 application tables with forced RLS. Full inventory confirmed only the migration-created unconfigured installation metadata exists; no agency/admin/business fixture was added. No model or AI inference ran.

## Verification

| Check | Actual result |
| --- | --- |
| Fresh empty backup and restored comparison | PASS; database plus role/catalog dependencies, database-only scope |
| Empty restored clone migration before original | PASS: null revision to0035 |
| Original initialization | PASS: null revision to0035;68 application tables |
| Restricted runtime | PASS: DDL/direct DML/private staff reads/invalid authority refused; rollback probes unchanged |
| Actual socket API | PASS: live200, anonymous company read401; ready503 intentionally incomplete but database capability ready |
| Deep original inventory/API | PASS: forced RLS, unconfigured installation, no accounts/business data; before/after fingerprints equal |
| Synthetic PostgreSQL/API regression | PASS:16 selected cases executed, zero failures/errors/skips; full JUnit and test lifecycle retained privately |
| Worker A offline harness controls | PASS:12 controls, separate from product cases |
| Worker B verifier controls | PASS:35 offline controls, separate from product cases |
| Service state | PASS: original returned to stopped; disposable clusters stopped, PID files absent |
| Preservation | PASS:13,197 entry files checked with five explicit existing-document changes;238 implementation/config/test source paths unchanged; original HEAD/index/staged tuples preserved |

The16 synthetic cases include valid0032-to0035 populated preservation, transactional refusals for malformed date/quality/duplicate historical data and0034 protected-term refusal, authenticated date/Unicode read/write controls, tenant/purpose/revocation isolation and interrupted-command rollback. Fresh synthetic data has its own fixture provenance; it is not old development data. The observed suite duration is89.32 seconds on this host and is not a performance qualification.

## Review and completion boundaries

Main integrated both helpers, ran checks and self-review before the distinct tester-reviewer. Review and separate verifier receipts are linked by the final manifest and current operational pointer. Engineering checks alone do not close required private Git delivery. The original B report, A, phase evidence, frozen98 migration files, earlier losses and AI STOP remain preserved. Operational restore12 and full backup38 retain their owners.

The database has no configured agency/admin yet. Authenticated business workflows were tested only in disposable synthetic databases; account creation on the development target remains an explicit supported bootstrap operation, not a hidden seed. No native UI, release, Actions, Oracle, Phase11 or live personal onboarding was performed.

Private Git delivery and final acceptance are recorded separately after review/seal verification. This report remains an engineering record.

Development database decision: STOP
