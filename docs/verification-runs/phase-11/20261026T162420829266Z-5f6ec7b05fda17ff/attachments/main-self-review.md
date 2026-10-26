# Phase11 main acceptance and self-review — 26 October 2026

Implementation source09 is
`d8318d4404b0e223df7c951531722489d142e21b499207c462de11b66d5f1c81`.
Main completed integration, affected acceptance and this self-review before
requesting SAME Curie's correction recheck. This is main self-review, not
independent review or the final phase gate. The [source08 findings](PHASE_11_REVIEW_SOURCE08_FINDINGS.json)
remain formally OPEN until the reviewer closes them.

## Actual current-source results

| Evidence | Actual result and boundary |
| --- | --- |
| [Worker A SQL/API/configuration/migrations](../verification-runs/phase-11-worker-a/20261025T120914187725Z-6cb15e367c4d8b87/report.md) | 66 executed cases passed; no skips. Includes 0037→0038 empty/populated history preservation, restricted SQL/HTTP, normalization/search and final authority. |
| [Worker B browser](../verification-runs/phase-11-worker-b/20261025T121013833362Z-740d2487d8db106e/report.md) | 16 executed cases passed, no skips/retries; real API/PostgreSQL, both sizes, retained response-loss/stale-state cases and eight new correction regressions. |
| Main non-UI checks | 411 foundation/preservation/guard tests and 7 Node command tests passed; Python/desktop types, lint and format passed. Counts are separate suites. Write guard 376 syntax observations / 342 distinct keys; 107 frozen migration files. |
| [Generated clients](../verification-runs/phase-11/20261025T120850823156Z-9f827a8ad6761156/report.md) | Actual regeneration with no drift and eight deliberately stale controls rejected. |
| [Native 1280×800](../verification-runs/phase-11/20261026T153816540012Z-6d32b39233e0a1e6/report.md) | Actual Tauri, DPI192 / scale200%, eight captures, three API/SQL readbacks, owned cleanup and source unchanged. |
| [Native 1024×768](../verification-runs/phase-11/20261026T154709890622Z-c61b24f5c7158d20/report.md) | Actual Tauri, DPI192 / scale200%, the same bounded workflow and cleanup, source unchanged. |

Main actually inspected both native workflows: selected detail beside a redacted
expired row, a saved name/phone correction, formatted and canonical phone search
finding the same person, a held revision2 operation refused after a separate
revision3 correction, retained draft/disabled confirmation, Esc returning focus,
and private display clearing while the actual API process was stopped. API
restart rechecked authority and displayed revision3 rather than reviving the
older contact. Readbacks establish attributed revisions1–2–3 and no revision4;
prior history is unchanged and score remains null/unavailable.

The expired native row was already expired when observed. These captures do not
claim a timed native expiry transition. Worker B's separate actual browser cases
exercise the transition while another person is selected and while its valid
editor remains open. Browser response-loss/held-reply cases are not described as
native transport tests. Public web rendering is unchanged; no new public UI,
anonymous intake flow or public mobile runtime claim is made.

## Main review against the owned ledger

Main rechecked the [17-row requirement ledger](../verification/phase-11/REQUIREMENTS.md)
against the actual raw observations. P11-001 retains the accepted Phase10,
repair/A and empty-baseline B prerequisites; this phase did not rerun or relabel
their gates. P11-002–007 and010–012 have actual SQL/HTTP/configuration/migration
coverage, separate person identity, no automatic merge, attributed immutable
source/consent history, final authority/replay guards and null scores. P11-008–009
have the current browser/native evidence above, including R1/R2 affected paths.

Main inspected the new0038 query-only function: query normalization matches the
existing stored phone expression, preserves literal escaping/name/email matching
and rejects an empty normalized phone match; tenant/purpose/consent/cap/keyset and
final-read authority remain. Frozen0036/0037 and all prior applied bytes stay
unchanged. The desktop list/detail refresh uses one cancellation lane, retains
session/query guards and clears private state on either request failure; a valid
other editor is not discarded merely because a different row expires.

P11-013 uses SAME A `01a16dfa-2932-7c41-a8ed-2ff44a0deecb` and SAME B
`01a16dfa-2a45-7e03-83a3-9bd99aef03c4`, with their completed useful outputs and
separate63221/63222 ownership. Main owns63223 and shared Git/evidence. P11-014
main readback checks all five current sealed development runs, framework raw
results, native bytes/geometry/history/cleanup and the exact external baseline.
The [sanitized recomputation](PHASE_11_MAIN_READBACK_SOURCE09.json) records this
bounded main program result. Separate final-owner verification remains due.

The first engineering reader failed closed because old writer PIDs were reused
by protected processes. Its failed attempt remains unchanged. A private explicit
read-only CIM creation-time adapter then disproved those old identities; no
process was changed or killed. Actual observer checks detect a current writer
and refuse a matching/ambiguous protected identity. This is disclosed observer
supplementation, not an unmodified generic-verifier success or a product-source
change; SAME reviewer must assess it and the final independent programs.

P11-017 [exact Phase07 recovery](../verification/phase-11/recovery-07/RECOVERY_2026_10_25.md)
matches the existing blob and frozen original SHA256,12116 bytes. The old
replacement, five historical pins, ADR083/loss interval and index-drift disclosure
remain intact. Main's current before/after checks preserve13208 entry files,
657 historical files,107 migration files and the exact raw index/staged/HEAD.
Original development5451 remains untouched by this continuation; synthetic
fixture histories are not original populated development data.

P11-015–016 remain incomplete: SAME reviewer independent correction closure,
final owner pre/post-seal verification, exact candidate/dependency review,
committed-export execution and PRIVATE Git delivery are still required. The
current pointers retain STOP until these axes finish. No known remaining product
defect was found by this main self-review; this statement cannot close the
reviewer's findings or authorize an unreviewed delivery.

## Retained limits and failures

The source09 native attempts `20261025T121613814504Z-2550d2b5f3ea43bd`,
`20261026T133316930527Z-ce11c57133474257` and
`20261026T152702753846Z-2a549d7929830c41` remain failed/incomplete; none supplies
acceptance for the two completed runs above. The intervening launcher rejected
a backslash-form requirements path before executing a test; the valid retry used
the same declared forward-slash path. The engineering-reader observer failure is
retained separately, with preservation passing after the failed checkpoint.

AI qualification remains STOP. Original populated-data upgrade, actual file
erasure/outbox/stages, later public workflows, scoring, release/HTTPS and universal
accessibility/correctness remain outside this acceptance. No successor runs here.

Main self-review: COMPLETE for declared current engineering scope.

Gate decision: STOP
