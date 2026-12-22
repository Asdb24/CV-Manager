# Phase 15 verification

The candidate starts from GitHub `main` at `80646c9791780e3e47aa06245dd157f5d3dc535b`. Admission checked the preceding Phase 14 gate, its private receipts, the amended scope, and the current delivery rule. Main tests used synthetic files, a locked private Windows Python installation and disposable PostgreSQL 18.6. A separate process ran the real parser against those bytes. Each PostgreSQL run had an exclusive output directory and stopped its owned cluster afterward.

| Requirement | Main verification |
| --- | --- |
| P15-01 | Independent parser invocations produced the same canonical output. Tests checked Vietnamese text slices and quote digests, exact decimal precision, separate positive and negative mentions, omitted sections, and per-version reuse of verified identical bytes in both storage realms. |
| P15-02 | Twelve cases covered six Vietnamese or mixed-language sources with two layout variants. Malformed input, image-only pages, unsupported layouts, long documents, real process timeout, run interruption, conflicting requests, wrong-candidate reads, and consent withdrawal had explicit outcomes. |
| P15-03 | Tests exercised the exact two-year boundary, leap-day and same-date intervals, unsupported day and week conversion, unknown dates, repeated sections, and absent evidence. PostgreSQL rejected altered coordinates and quote digests. |
| P15-04 | All six named occupational groups went through the shared alias pipeline. Positive, negative, unknown, and contradictory claims keep their source status. The result contains no generated summary or rating. |

The runtime matrix also exercised forward migration with an admitted PDF created at the Phase 14 revision, empty down/up, restricted SQL privileges, and removal of extraction rows and attempts under privacy erasure. The corrupt-duplicate test checks that the original result remains available for its own version and the damaged version records an unavailable failure. The test-only predecessor fixture was corrected to initialize directly at Phase 14 after an earlier attempt hit the production protection against populated downgrade.

The first main matrix passed 68 cases and the general Python suite passed 558. Independent review found additional cases that required correction and extended the test matrix. Candidate 07 passed 82 runtime and parser cases and 568 general Python cases with zero skips. Its independent review reproduced ambiguity errors that the next candidate addresses. The accepted source and its final counts belong to the delivery readback.

The generated public, local-AI, and configuration contracts match the base bytes. A global format scan reported a line-ending-only change in the frozen Phase 14 revision. The revision's bytes still match its immutable manifest.

The database runner was `scripts.phase13_acceptance` (since removed from the repository) with explicit main ownership and port. The private plan and raw XML, PostgreSQL version, readback records, and stop log remain under the ignored Phase 15 worktree. The read-only reviewer and exact pushed SHA receipts are separate delivery steps.
