# Strict rubric SQL repair acceptance

Date: 2026-10-22. Owner: rubric-sql-repair. Status: IN_PROGRESS; Fix decision: STOP.
This supplemental repair does not reopen Phase10 or authorize Phase11.

| ID | Original observation / required result | Verification / disposition |
| --- | --- | --- |
| P10-AUD-001 | At0030, JSON-null criterion key with null warning commits through authenticated cv_runtime; HTTP POST422 and later list500. Reject malformed keys/warnings before any persistent effect. | Fresh isolated predecessor reproduction; new-head runtime matrix, HTTP readback, exact before/after rows. OPEN. |
| P10-AUD-002 | Nullable mandatory predicates are source-confirmed. Independently reproduce {}, null kind and missing minimum level; reject malformed discriminated shapes while preserving mandatory:null. | Separate predecessor fixtures and new-head matrix, including valid endpoints. OPEN. |
| RSQL-003 | Required nested scalar/array/object types must precede extraction/casts/expansion. Structurally valid incomplete drafts remain readable. | Confirm adjacent examples independently; typed matrix and draft controls. NOT_COMPLETE. |
| P10-AUD-003 | Adjacent same-contract defect: criterion title number, engine profile number and policy mandatory_fail:null each independently committed at0030 and produced history500, while HTTP POST rejected422. | Three distinct raw predecessor fixtures in the diagnostic run below. Strict nested structure and new-head regressions required. OPEN. |
| P10-AUD-004 | Main confirmed that valid JSON strings containing U+0001/U+202E commit at0030 and0031 but violate the existing DefinitionText contract; definition history500 follows while HTTP POST422. Source-write parity is verified separately without claiming source history500. | Separate real diagnostic, forward0032 text guard, authenticated field matrix, valid Vietnamese/TAB/LF control, existing-data refusal and supplementary Unicode-category/helper parity. OPEN. |
| RSQL-004 | Forward migration preserves immutable bytes and refuses malformed populated history transactionally; populated downgrade must refuse unsafe restoration. | Empty/valid/malformed lifecycle with raw catalog/data comparisons. NOT_COMPLETE. |
| RSQL-005 | Authority, protected declarations, exact decimals, concurrency, replay, immutable versions and public isolation remain. | Existing meaningful contract/authenticated suites and changed-path checks. NOT_COMPLETE. |
| RSQL-006 | Current-source browser authoring; native execution only if applicable admission requires it. | Explicit source-qualified PASS/FAIL/NOT_RUN. NOT_COMPLETE. |
| RSQL-007 | Entry preservation, main self-review, exactly one read-only reviewer reused for corrections, separate raw pre/post-seal verifier processes. | New exclusive cv-evidence/v1 runs. Historical sealed/unsealed records unchanged. NOT_COMPLETE. |
| RSQL-008 | Reviewed dependency-complete bounded commit/push to PRIVATE Asdb24/CV-Manager, preserving unrelated work/index. | Per-path/hunk delivery allowlist, same reviewer, content comparison and remote SHA/visibility readback. NOT_COMPLETE. |

Entry: `.local/rubric-sql-repair/20261021T173628152128Z-18354165b575a4bf/entry.json`.
The external copy was created before modifications. HEAD/index and historical records remain
fixed through the engineering checkpoint. Authorized Git delivery is a separate recorded transition.
ADR083, ADR101 and unavailable probability bytes remain disclosed and unchanged.

The human explicitly authorized review, commit and push of only the Phase06–10 prerequisite
files/hunks actually needed by this repair, with a list and rationale for each and the SAME
repair reviewer covering the entire delivery. Unrelated work, secrets, personal CVs, databases,
models and runtime payloads are excluded. This supplements the supplied prompt's Git section.

Skills read completely: project-spec-no-slop, no-ai-slop and their required dependencies.
No authoritative PostgreSQL skill is installed in the current catalog or matching skill files.
Installed PostgreSQL18.6; fallback references are official version18 documentation:
[JSON](https://www.postgresql.org/docs/18/functions-json.html),
[NULL comparisons](https://www.postgresql.org/docs/18/functions-comparison.html),
[PL/pgSQL control](https://www.postgresql.org/docs/18/plpgsql-control-structures.html),
[function privileges/search_path](https://www.postgresql.org/docs/18/sql-createfunction.html).
SQL JSONB cannot recover transport lexemes normalized before storage. No DTO loosening,
scoring/model qualification or real-data repair is authorized or claimed.

## Retained diagnostic attempts

The0031 main run `20261021T181642001043Z-d0fb878441571ebb` completed292 backend
cases,119 SQL cases,6 installation cases, the actual lifecycle/legacy checks and11 browser
cases, then stopped at a duplicate conftest argument in its type-check command. It is
unsealed and is not repair PASS. Main also confirmed P10-AUD-004 before any reviewer
invocation, at `rubric-sql-text-probe/20261021T182507253826Z-ecac78ee9fc8a6e0`:
four actual approved malformed definition commits across0030/0031, each POST422/history500.
The unused stop package/control are preserved; no reviewer has yet been invoked.

All975 current repair attempt/private-observation files and applied0031/its ledger
were copied/read back under an additive external history manifest. The exact566-file
old main source was also preserved separately against its recorded digest. One original
inputs JSON was reconstructed in memory by removing the later history-reference field,
and its exact bytes matched the immutable old run hash. No worktree byte or old baseline
was replaced by that reconstruction. These pins extend preservation, not old gate scope.

The forward0032 guard follows the existing Python3.13 DefinitionText Unicode15.1.0
categories Cc/Cf/Cs, permitting TAB and LF. Its literal character set contains232 UTF8-
representable forbidden scalars, independent of locale categories/ranges. NUL and lone
surrogates cannot inhabit PostgreSQL UTF8 text/JSONB; their raw transport rejection remains
with the API/parser. No request lexeme recovery, generalized text-safety guarantee or new
Unicode policy is claimed. See [Python Unicode data](https://docs.python.org/3.13/library/unicodedata.html)
and [PostgreSQL Unicode escapes](https://www.postgresql.org/docs/18/sql-syntax-lexical.html#SQL-SYNTAX-STRINGS-UESCAPE).
All0031 bytes/ledger remain frozen;0032 is additive and reuses the same active function OIDs.
The0032 development probe `20261021T184130783399Z-85c39adadd6d5fbf` completed37
targeted cases: typed text fields, valid Unicode/TAB/LF, supplementary Unicode/helper
parity and source/definition historical-data refusal, alongside positive and migration
controls. It is diagnostic evidence only. The new full source-bound acceptance collection
is292 backend,141 SQL regression,11 installation and27 verifier-control cases, plus11
real browser cases; these are separate suites/observations, not a cross-framework total.

The successful predecessor diagnostic is
`docs/verification-runs/rubric-sql-repair-before/20261021T174428626617Z-806c397d44caa111`:
one valid control and seven independently committed malformed fixtures. Its consistency seal
does not establish repair PASS. The preceding attempt refused an incorrectly located test
cluster before startup; it remains unsealed. The first new-head development probe caught
an incorrect0031 parent revision before applying SQL. It remains failed/unsealed.

The119-case probe `rubric-sql-repair-probe/20261021T175202521877Z-f391f3ed4b68f7da`
recorded5 passing controls and114 failed tests caused by an incorrect test expectation of
HTTP422 on the internal Positions exception. The actual SQL command rejected those cases
with the safe RUBRIC_INPUT_INVALID code; tests must separately assert the actual HTTP422
and all persistence/readback invariants, not infer HTTP status from an internal adapter.

That probe also detected raw-index drift at its preservation checkpoint. No successful
end/seal is claimed. Binary comparison of both valid indexes found the same550 paths,
blob IDs, modes, stages, flags and extensions; only stat-cache fields of four unchanged
generated client/schema files differed. The initiating process is UNKNOWN. Both incident
diagnoses and the observed index remain outside the checkout under the approved baseline
root, incident `20261021T175758654504Z-92144b4f092e4a0b`. The exact original63696 index
bytes were restored from the verified original external copy, SHA256
`018aea216594540dd74cf18dfebb75799cb53ec23bcec01dda83654270213d86`.
No baseline was refreshed; no staged entries or HEAD changed. This recovery is distinct
from ADR101's permanently unavailable original bytes. A new current-source run is required.
The same four-file stat-cache drift recurred during read-only preparation. Each observation
is retained separately outside the checkout and the same verified original bytes are
restored only after semantic-entry equality checks. The final live coordinator holds its
own exclusive Git advisory lease to prevent recurrence during the engineering checkpoint;
it releases only that exact lease after finalization or failure. It never refreshes a baseline.
