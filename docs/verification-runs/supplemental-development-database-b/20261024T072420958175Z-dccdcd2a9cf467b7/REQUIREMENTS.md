# B requirement and risk coverage

Controlling prompt: user-supplied supplemental B, revision
`2026-10-24-team-and-delivery-v6`, followed by the user's direction to keep the
empty database unchanged and report the unverified populated upgrade.

TESTED describes the exact listed observation. UNVERIFIED/NOT_EXECUTED mandatory
conditions keep B STOP. A source inspection, offline control, collection or empty
restore cannot substitute for product execution on an admissible target.

| ID | Requirement / proof | Current evidence / disposition |
| --- | --- | --- |
| B-01 | A actually passed before B | Actual A report and four completion JSONs read; unchanged bounded PASS |
| B-02 | Current config/owner/executable/directory/system/database/version/roles | Offline and live identity; PostgreSQL18.6; exact original marker and system identifier match |
| B-03 | No replacement target / no init/seed/drop/recreate | Complete catalog reads prove zero user relations; admission refuses missing revision; user confirms no alternate target |
| B-04 | Freeze source, graph, locks, immutable applied files | 98 immutable source files and 177 broader inputs checked; source head0035; actual applied predecessor UNVERIFIED because no Alembic metadata |
| B-05 | Plan, disk, limits, quiescence and prior writer state | Private operation plan; about63.9GB initially free; configured SQL/lock/startup bounds; no other clients/prepared transactions; original stopped state restored |
| B-06 | Data classes and document scope | Empty database, zero user relations and document references; no personal/live rows discovered; no document files modified |
| B-07 | Consistent backup including roles/ownership/ACL dependencies | pg_dump custom + pg_dumpall globals, actual exit0, positive size/hash/readability; protected private storage, no live data-file copy |
| B-08 | Actual isolated restoration / schema-role-data comparison | Distinct system identifier/port, fresh credentials, actual restore exit0 and equal empty catalog/data fingerprints; qualified empty scope only |
| B-09 | Restore rehearsal upgrade and date/JSON/Unicode valid/invalid atomicity | NOT_EXECUTED: absent predecessor/application schema; mandatory product proof missing |
| B-10 | Recheck target/source then supported original forward upgrade | REFUSED before Alembic invocation due missing revision. No schema mutation; not an at-head no-op |
| B-11 | Original data/history/revisions and exact legacy/new arithmetic | Empty before/after catalog preserved; populated history, arithmetic and business revisions UNVERIFIED |
| B-12 | Restricted runtime/auth/tenant/person/purpose/FORCE RLS/idempotency/concurrency | Original application checks UNVERIFIED. Offline admission checks cover only identity/checksum/missing-revision refusal |
| B-13 | Readiness and authenticated representative original histories | NOT_EXECUTED: no application schema, suitable records or established owned API |
| B-14 | Failure preserves state; no destructive automatic recovery | No original restore/downgrade/reset; backup retained; both owned clusters stopped; original unchanged |
| B-15 | Exactly two useful helpers; main integration/check/self-review then one distinct tester-reviewer | Actual helper IDs/output hashes and raw controls retained; reviewer metadata and raw response attached only after main self-review |
| B-16 | Exclusive owner/run and actual separate pre/post verification | New run-owned STOP packet; manifest/seal plus outside completion receipts. Integrity verification never changes STOP |
| B-17 | Successful engineering/review then scoped reviewed private Git delivery | NOT_EXECUTED: B operational acceptance is missing. Original HEAD/index/staged tuples unchanged; final gate STOP |
| B-18 | Preserve closed gates/AI STOP/no successor or unrelated scope | Current entry/external comparisons pass; no Phase11/B-success/AI/release/production/full-backup claim |
| B-19 | Latest user direction and future preparation proposal | Existing empty database retained. No fabricated historical data. Separate proposal describes prerequisites and its limited new-baseline meaning |

Current risk classes: normal/invalid/null/Unicode business commands, tenant/person/
purpose authority, revision/idempotency/concurrency/retry, outage/restart and
populated migration/history remain UNVERIFIED for B. UI stale-response/cancellation,
model resource qualification and full-product backup are not implemented or newly
qualified by this database diagnostic. Current operational service-state cleanup,
identity refusal and disk/timeout bounds were actually checked.
