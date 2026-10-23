# Current writer catalog review,2026-10-23

The original219-site global catalog fails closed on four stale migration-ledger dependency
pins. Continuing the inventory also identifies56 current call sites absent from that catalog,
including the new pending-company screenshot. These are adjacent coverage gaps in AUD-05,
not evidence of unsafe execution. The existing parser and exact-call comparison are unchanged.

| Exact source                                       | Manual call-path classification and boundary                                                                                                                                                                                                                                                                     |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| scripts/database_migration_check.py                | Two existing private output calls use Child-derived private_path under the owned synthetic cluster; ledger selection changes to the actual additive head. Current ledger and source hashes are repinned after review, without changing destinations or relaxing ownership.                                       |
| scripts/database_legacy_precision_check.py         | Existing synthetic DB config is private; migration raw data uses the existing hash-bound adapter. The current ledger dependency is reviewed for exact forward lineage; no scoring-history rewrite.                                                                                                               |
| tests/auth/conftest.py                             | Existing policy/config writes remain within the coordinator's disposable pytest fixture directory. Optional predecessor revision is explicit; default current head is unchanged in meaning.                                                                                                                      |
| scripts/phase10_history.py                         | Three directory creations are under exclusive new external owned-history and ignored local receipts. Source validates preserved entry, outside-worktree containment, no reparses, live-writer absence and no-replace publication. No old baseline or run is refreshed.                                           |
| scripts/phase10_migration_raw.py                   | Parent creation is for Child-bound ignored raw observations; atomic_new and byte readback precede hash-only public receipt.                                                                                                                                                                                      |
| scripts/phase10_native.py                          | Exclusive ignored synthetic seed/overlay/owned-image/ready files and capture directories; actual owned-job membership and bounded file publication. Pipe writes release only the fixed trusted child argv; scratch streams are command-owned. No arbitrary evaluation, credential export or closed-record write. |
| scripts/phase10_ui.py                              | Ignored test-only settings/private synthetic credentials, scratch streams and fixed owned-command pipe. Scoped process lifetime and adapter export remain; no real data or shared settings are written.                                                                                                          |
| scripts/rubric_sql_before.py                       | Exclusive Child-bound ignored predecessor fixture directory, never a historical output tree.                                                                                                                                                                                                                     |
| scripts/rubric_sql_text_before.py                  | Exclusive ignored synthetic predecessor setup; source retained and raw snapshots use the bound adapter.                                                                                                                                                                                                          |
| scripts/rubric_sql_checkpoint.py                   | Own exclusive advisory Git lock, fixed coordinator writes and ownership-checked unlink only. It never installs a Git index or steals a lock. Its original baseline admission still applies; this repair does not execute that retired owner.                                                                     |
| scripts/rubric_sql_observations.py                 | Parent creation is within the exact Child-bound ignored observation namespace. Raw synthetic rows stay private; atomic readback and hash receipt are required.                                                                                                                                                   |
| scripts/phase10_delivery.py                        | The newly inventoried call is the existing Coordinator failure writer, restricted to its owned unsealed run. Current-pointer publication uses the existing separately verified commit-last helper. No old Phase10 run is executed here.                                                                          |
| tests/ui/playwright.rubric.config.ts               | Both framework outputs use evidenceScratch, not a free path. The common owned command exports after process-tree exit and reparse/containment checks.                                                                                                                                                            |
| tests/ui/rubric.spec.ts                            | Exact screenshot calls all use evidenceScratch. The new screenshot covers pending Esc at both requested viewports using real API/PostgreSQL. Existing screenshots are individually retained in the catalog; no folder exception.                                                                                 |
| tests/verification/test_phase10_migration_proof.py | Two replace calls mutate strings in memory; mkdir/write/unlink operate only on supplied tmp_path or disposable test-run fixtures. Corruption is deliberate test input and never a production/history destination.                                                                                                |

Each catalog row pins its actual call AST, source hash, category, reason and meaningful
regression test. Existing row reasons remain. Changed helper dependencies are repinned only
when that path was manually traced above. New rows pin relevant shared writer/containment
dependencies as well. No directory-wide exemption, parser skip or weakened assertion is added.

The UTF-8 regression adds one exact `str.replace` call in
tests/auth/test_project_audit_repair.py. It replaces spaces with tabs in an immutable
in-memory Unicode fixture, without a filesystem destination. Its exact AST/source is
classified as disposable-fixture and pinned to the existing observation adapter;
the full inventory is now310 raw calls and278 unique catalog keys. Advancing to0035
also repins the same four migration-ledger dependencies and the unchanged two migration
output-call ASTs after reviewing the new additive manifest selector.

New negative controls reproduce stale dependency refusal, changed-call rejection and invalid
directory category rejection. A full unfiltered guard invocation must separately pass on
the final source; selected unit controls are not a substitute for that result. The sole
read-only reviewer must inspect this classification and the actual final catalog bytes.

# Native repair fixture

The two added calls in scripts/project_audit_native.py exclusively create and write
the ignored run/command's company-held receipt after an actual synthetic company
transaction commits. They cannot select historical output paths. The wrapper
retains real authentication, SQL and API behavior, and releases one response on an
explicit same-run marker within 50 seconds. Current source and the existing UI
fixture dependency are pinned separately. project_audit_checks and the separate
read-only acceptance module add no direct filesystem write calls.
