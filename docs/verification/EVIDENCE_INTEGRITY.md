---
title: Run-owned evidence and result verification
version: cv-evidence/v1
date_created: 2026-10-15
owner: project verification maintainer
---

# Evidence integrity

This repair protects verification output and result reporting. It leaves Phase01–08 reports,
applied migrations, business APIs, scoring, authentication policy and product UI unchanged.
The accepted ADR083 exception remains permanent: the original Phase07 query-plan JSON is lost.
Its recorded checksum is not the checksum of the retained replacement. No new run restores it.

## Contract and acceptance

| Requirement | Observable acceptance and failure |
| --- | --- |
| EVI-001 starting preservation | Read-back-verified external snapshot of all closed phase records and applied files; every checkpoint compares bytes before/after, including failure cleanup. Any new mismatch blocks completion. |
| EVI-002 explicit context | Owner, root, settings, profile and acceptance specification are required before tests/dependency work. Old checkpoint commands fail with migration guidance. |
| EVI-003 run allocation | UTC microsecond timestamp plus64-bit random suffix; exclusive directory reservation rejects duplicate IDs. Each invocation gets a new run. |
| EVI-004 containment | Canonical relative child paths only; reject traversal, absolute/drive paths, Windows device names and symlink/reparse components. Closed historical destinations are refused. |
| EVI-005 publication | Exclusive temporary file, flush/fsync, then no-replace hard link. Occupied differing bytes fail; explicitly requested identical verification performs no write. Incomplete publications remain identifiable. |
| EVI-006 concurrent ownership | One creator-process coordinator and per-attempt namespace. Filesystem publication lock serializes child/end transitions; no lock stealing. A Windows Job Object holds the trusted command host and descendants, with kill-on-close and no breakaway; host release occurs after job assignment. Command completion waits for the whole tree, including children with exited parents. Registered publisher creation identities are also checked before sealing. |
| EVI-007 command receipt | Immutable registration/start/spawn/end/stdout/stderr per command and attempt, sanitized argv, relative cwd, UTC, exact source, profile/tool/OS metadata and baseline result. Nonzero/timeout/cancel cannot establish PASS. |
| EVI-008 source identity | Sorted nonignored tracked/untracked path-to-byte-hash map; includes changed tests/settings/locks/tooling and deletion markers. HEAD/index support the map. Command end must match start/current map. |
| EVI-009 raw results | Pytest hook preserves collection and setup/call/teardown outcomes; Playwright normalizer preserves IDs and retries. Missing collection, lifecycle, raw reports or required artifacts fail. |
| EVI-010 counts | Passed/failed/skipped/xfail/xpass, attempt observations, unique IDs and flakiness are distinct. No cross-framework grand total. Parameter IDs remain separate; reruns of one identity add attempts. |
| EVI-011 acceptance | Required commands and coverage come from a source-fingerprinted acceptance JSON. Verifier recomputes results, statuses and counts; it rejects missing receipts, incompatible source/profile or manufactured aggregates. |
| EVI-012 finalization | Finish children and review, publish report/outcome/inventory, run fresh read-only pre-seal verifier, exclusively publish seal, then verify sealed set in another process. Post-seal failure invalidates completion. |
| EVI-013 immutable inventory | Relative path, byte size and SHA256 for every run artifact; manifest/seal exclusions explicit. Seal binds manifest checksum and outcome; detected replacement requires a new run. |
| EVI-014 external baseline | Required settings select a root outside the actual worktree; missing, occupied, unwritable or reparse destinations fail. No automatic baseline refresh after mismatch. CI creates a separate ephemeral snapshot outside checkout. |
| EVI-015 bypass inventory | Python AST, locked TypeScript parser and PowerShell AST inspect write/import/shell sites. Exact reviewed call/source/helper hashes, category, reason and regression test are required; no directory-wide exemptions. |
| EVI-016 privacy | No environment dumps, runtime credentials or real CVs in reports/snapshots. Known secret patterns and synthetic sentinels are redacted or refused. Private runtime/config output must stay in ignored local storage. |
| EVI-017 review | Exactly one read-only reviewer after main checks and self-review for this repair. Reuse that reviewer for corrections; record assessed source and closure. A verifier program is not that reviewer. |
| EVI-018 scope/handoff | Frozen reports stay byte-identical. Restore remains REQUIRED/UNVERIFIED with company checkpoint12. Product preparation PREP_02 and PREP_03 precede separately supplied09. Remote CI is NOT_RUN here. |

## Entry points

The installed locked Python/Node/tools are used without installing replacements. From the Git root:

```powershell
node scripts/evidence.mjs baseline-check --root . --settings .local/verification/baseline-settings.json
node scripts/evidence.mjs checkpoint --root . --settings .local/verification/baseline-settings.json --owner fix-before-phase-09 --evidence-root docs/verification-runs --profile tooling-test --requirements infra/verification/quality.json --report docs/verification/QUALITY_REPORT_TEMPLATE.md
```

Baseline creation is explicit and separate, with `baseline-create --external-root <approved-absolute-root>`.
The private settings file stores the selected external root, snapshot ID and inventory digest. The
shared code and workflow contain no workstation baseline path. Snapshot creation validates closed
manifest entries and the specific ADR083 exception before copying; each copy is read back.
An existing settings file/snapshot ID is never refreshed or reused for creation.

The owner of future numbered work supplies its actual phase owner. Regression tests keep origin
names/IDs, but output follows this current owner. Use a new run for retry or re-verification.
The old checkpoint wrappers (`scripts/checkpoint.mjs` and the quality/design/company variants),
the old acceptance wrappers and the old automated native exporter have been removed from the
repository (cleanup, 14/12/2026). Archived executable source
under closed evidence trees is historical input, not a supported verification entrypoint.

Python adapters use `Child.from_environment().json(name, value)` or `.publish(name, bytes)`.
Node uses `requireEvidenceContext()`, `evidenceJson`, `evidenceBytes` and `evidenceScratch`.
The coordinator supplies `CV_EVIDENCE_CONTEXT`; it never contains application credentials.
Native captures/reports/attachments must also use this adapter. Frameworks write intermediate
screenshots/reports to command-private scratch; the coordinator exports them without overwriting.
Runtime private command channels, DB configurations and generated build overlays are not published.
Before exporting scratch files or logs, the coordinator rechecks each source's containment and
reparse components after the entire owned command tree has exited. Sensitive arguments, including
configured redaction sentinels, are refused before command registration; dynamic sensitive values
must travel through private environment/config references. Pytest skipped or failed setup/teardown
cannot be normalized as a passing call. Unresolved Python open modes/flags require write review.

## Receipt and source definitions

`run.json` declares `cv-evidence/v1`, owner/run, source map/digest, environment, baseline digest,
requirements file/digest and Git metadata. Each `commands/<id>/attempt-<n>/` has registration,
context, start/spawn/end receipts, two logs and its `artifacts/`. Attempts never overwrite.
`.writers/<id>/` records actual publication-process identity and completion. Namespace and
finished/sealed state are re-read under the filesystem lock before every child publication.

`cv-source/v1` hashes canonical sorted JSON of the relative file-to-SHA256 map and the documented
exclusion definition. Closed historical evidence, new run output, ignored state, dependency/build
caches and binary outputs are excluded to avoid cycles. Relevant source/configuration/locks,
tooling and untracked nonignored files remain included. Source/profile mismatch refuses reuse;
this repair defines no cross-fingerprint compatibility shortcut.

Pytest raw reports use `cv-pytest/v1`, collection digest, stable node IDs and each lifecycle report.
The normalizer records framework/suite/collection/test ID/status/evidence and command attempt.
Playwright raw JSON keeps its project IDs and retry observations. Commands with no stable test
report are checks at suite level, not invented unique tests. Native observations, screenshot
counts, API readbacks and database cases are separate evidence classes.

`writers-closed.json` lists completed command namespaces. `outcome.json` contains recomputable
commands, coverage and status accounting. `manifest.json` inventories artifacts while excluding
itself and `seal.json`. `cv-run-seal/v1` binds the manifest digest and outcome, with a checksum
over its payload for accidental-change detection. Neither checksum is a digital signature.

For this repair the coordinator can wait after main checks using `--await-review` and an acceptance
specification with `review_required: true`. It emits a main-only checkpoint with no Fix PASS claim.
The same live coordinator receives a finalization control record referencing private review/report
files. The recorded reviewer source must match before final sealing. If it exits or source changes,
recovery creates a new run; its PID or abandoned lock never authorizes takeover.

## Separate read-only verification

```powershell
.venv/Scripts/python.exe -B -m scripts.verification.verify --root . --run docs/verification-runs/<owner>/<run-id> --settings .local/verification/baseline-settings.json --sealed
```

This fresh process reads actual files, source, external baseline, raw framework reports and acceptance
requirements. It recomputes inventory/counters/outcome and writes JSON only to stdout; nonzero means
verification failed. It imports shared parsing/schema helpers, not writer/coordinator result state.
Preserve post-seal output in a new verification run or exclusive external completion receipt, never
inside the sealed target. The coordinator uses `.local/verification/completions/<run-id>/` for those
external receipts; the final current pointer links their path and checksum.

## CI and limits

The quality workflow retains manual reviewed-SHA admission, `contents: read`, full-SHA action pins,
locked tools, disabled cache and Windows hosted runner. It creates its baseline outside checkout
before executing the run-owned quality specification, including writer/verifier tests, syntax guard
and preservation checks. Local equivalents and syntax/order are tested; remote execution is NOT_RUN.

The snapshot is another local copy, not off-device disaster recovery. Writer guards are application
controls, not OS-wide immutability. An administrator who rewrites source, snapshots, manifests and
all trusted references can defeat these consistency checks. No cryptographic authentication,
certification, universal future-writer detection, elimination of future bugs or scoring accuracy is
claimed. Syntax inventory and manual helper tracing cover the current repository call graph; a new
write site/helper requires review and a narrow exception or adapter migration.

Implementation references: [Python file/link APIs](https://docs.python.org/3.13/library/os.html),
[bounded subprocesses](https://docs.python.org/3.13/library/subprocess.html), and
[pytest hooks](https://docs.pytest.org/en/stable/how-to/writing_hook_functions.html).
