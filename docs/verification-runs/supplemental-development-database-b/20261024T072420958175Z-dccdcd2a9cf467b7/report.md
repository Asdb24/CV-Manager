# Supplemental verification B: existing development database

Development database decision: STOP

The configured existing development database is empty and has no Alembic revision.
This run did not verify an upgrade of a populated development database. The user
confirmed there is no alternate configuration and instructed that this database
remain unchanged, without invented historical data, deletion or recreation.

## Exact target and source

| Item | Actual observation |
| --- | --- |
| Project | NEW CV Manager repository, `C:/Users/DHTT/Downloads/Download/do an cn` |
| Configuration | `infra/config/database-phase10-test.json`, validated with the existing settings schema |
| Target | `127.0.0.1:5451`, database `cv_phase03_rubric_development` |
| Cluster | `.local/phase03/phase10-development/postgres` |
| PostgreSQL | 18.6; installed executable and data-directory identities verified |
| System identifier | `7698681256774112688`, offline/live readback matched |
| Existing owner marker | Exact original project and cluster paths matched |
| Schema/revision before and after | Only `public`; zero user relations; no application schema or Alembic version table |
| Frozen implementation commit | `a01f42f117073cfacbddb22fd10b81a719e29f61` |
| Tree | `93916e82c05b4f627d78bbf61990fa0983469e25` |
| Expected source head | `0035_rubric_utf8_terms`; 98 migration files match the immutable ledger |
| Broader source pin | 177 migration/configuration/lock/test inputs rechecked unchanged |
| Original service state | Stopped before this run; returned to stopped after the bounded diagnostic |

Actual supplemental A report and all four completion receipts were read. Its
bounded PASS remains unchanged. B uses the same migration source; it does not
relabel A's test results as tests against this development target.

## What actually ran

Main started only the already-existing owned cluster with the verified installed
`pg_ctl`. It did not invoke the provisioning/seed path of `database_cluster.py`.
Live database identity, roles, schemas, absence of relations, absence of Alembic
metadata, database size and absence of other client/prepared transactions were
read. No application API was started and no staff identity/session was created.

The missing-revision admission control refused with exit 2. No Alembic upgrade,
stamp, downgrade, seed, business write, original restore, drop or recreation ran.
This is `NOT_ATTEMPTED_MISSING_REVISION`, not an already-at-head no-op.

A custom-format consistent database backup and separate privileged globals backup
were created in protected private storage. Both actual commands exited 0; archive
readability, sizes and SHA-256 identities were checked. The private backup locator
and original paths are retained in the run's private backup manifest. No archive,
global-role SQL, credentials or document payload is included in this packet.

Restoration actually ran in a new, separately marked disposable PostgreSQL cluster
on dynamically selected port 53257, system identifier `7700125134363996044`.
The database name was retained within that isolated cluster. Globals restoration
omitted exactly the duplicate CREATE of the bootstrap role already made by initdb;
all following role attributes, memberships and privileges were restored. Restored
login roles received fresh credentials confined to the disposable cluster.

The original-before, restored and original-after inventories use repeatable-read,
read-only transactions and fingerprint catalogs, role/grant dependencies, data and
sequence identities. All three payload/catalog hashes were recomputed by main;
catalogs and empty table/sequence/revision sets matched. Backup, globals restore,
database restore and service transitions have ten actual exit-0 command receipts.
The disposable cluster and original cluster are stopped, with no PID files.

This proves restoration of this **empty database and its role/catalog dependencies**.
It proves no populated-data upgrade, application-history recovery, runtime RLS,
canonical scoring or full application/workspace backup. There were zero document
references because there were zero user relations; document files were untouched.

## Checks and remaining mandatory coverage

| Scope | Actual result |
| --- | --- |
| Worker A inventory/comparison controls | 52 offline tests passed; actual empty-target SQL and restored comparison subsequently ran under main |
| Worker B admission/privacy controls | 32 offline tests passed; exact missing-revision refusal exited 2 |
| Existing product regression collection | 207 IDs collected; zero product test executions in B |
| Backup/restoration and original preservation | PASS for the explicitly empty scope above |
| Populated rehearsal upgrade / transactional malformed-history refusals | NOT_EXECUTED: no admissible predecessor schema/revision |
| Original forward upgrade and populated history/data comparison | UNVERIFIED: no populated development baseline |
| Original restricted runtime, FORCE RLS, exact legacy/new arithmetic and authenticated histories | UNVERIFIED: no application schema or suitable records |
| Original API readiness and history-500 regression | NOT_EXECUTED: no suitable owned application setup was established |
| Independent tester-reviewer | Actual disposition attached separately after main checks/self-review |
| Required Git delivery | NOT_EXECUTED: successful B acceptance and required review label are absent |

The collections overlap neither a claimed product-test total nor a new populated
qualification. See [requirement coverage](REQUIREMENTS.md) and the retained
[source-derived risk matrix](evidence/risk-matrix.md).

## Preservation and retained failures

All 13,161 inventoried existing nonignored files, 13 exact ignored current pointers,
original raw Git index and staged tuples were compared with this run's new external
entry authority. They remained unchanged. The first Git listing omitted long
paths; its original entry remains retained. A separate command-local longpaths
inventory added 1,680 paths and verified all 11,481 original entries without
refreshing a historical baseline or changing Git configuration.

The initial offline preflight joined ledger paths twice; the corrected private
harness validated all 98 actual files. The first live revision query returned
UndefinedTable; later complete catalog discovery proved the version table and all
user relations absent. The first inventory SQL failed with PostgreSQL 42725 on
text concatenation with an internal char. The same Worker A added an explicit cast
and regression; the corrected exact source passed the real empty restoration run.
Original failure records and older worker manifests remain retained privately.
Worker B's first collection refused an out-of-scope log path; its later collection
and corrected measured receipt remain collection-only evidence.

Two implementation helpers had disjoint private write namespaces: Worker A Jason
`01a16ca7-0241-7451-901e-5059418a6601`, Worker B Goodall
`01a16ca7-033d-7f52-9274-dc7808e53b88`. Neither connected to a database or operated
Git/services. Main owned the actual databases, integration, configuration and
publication. One distinct tester-reviewer is invoked after integrated checks and
self-review. No historical staffing or review claim is changed.

The exclusive publication and separate pre/post verifier receipts establish the
integrity of this STOP record. A seal is not successful B acceptance. The accepted
B current pointer is not created while its operational conditions remain unmet.

## Conditions and preparation proposal

The user confirmed that no other populated target is available. Continue only
under a separately supplied plan that identifies the intended baseline and its
acceptance meaning. The [preparation proposal](PREPARATION_PROPOSAL.md) explains a
non-destructive forward initialization option for the existing empty database and
clearly new synthetic fixtures. Nothing in that proposal has run.

There was no commit/push, Actions dispatch, release, deployment, model download or
inference. AI qualification remains STOP. Phase11 and later owners are unchanged;
this STOP cannot satisfy their B prerequisite.

PostgreSQL skill fallback: no matching installed best-practices skill was found.
The operation used official version-18 references for [consistent SQL backup](https://www.postgresql.org/docs/18/backup-dump.html),
[pg_dump](https://www.postgresql.org/docs/18/app-pgdump.html) and
[pg_restore](https://www.postgresql.org/docs/18/app-pgrestore.html).

Development database decision: STOP
