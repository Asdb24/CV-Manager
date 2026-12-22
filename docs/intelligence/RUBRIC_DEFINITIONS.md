# Rubric definitions

Phase 10 authors definitions. The current gate is recorded in [Phase10 status](../phases/PHASE_10_STATUS.md).
The supplied contract and [owned amendment](../product/RUBRIC_AMENDMENT_2026_10_20.md) govern.

An authored version pins one same-job JD, ordered stable criterion keys, exact decimal weights,
five described levels, evidence requirements, source versions, mandatory predicates and a
recommendation policy. Draft saves create immutable revisions. Approval creates another
attributed version; it never changes the draft or prior evaluation references.

The arithmetic identity is `ordinal-1-5-unknown-v1`: sum(weight * level) / 100, with one final
half-up rounding to two decimal places. A positive-weight Unknown prevents a total; a
zero-weight Unknown cannot change the numeric total. Mandatory status remains separate.
This document declares arithmetic and its definition checks, not a running scoring engine.

Policies compare unrounded exact totals within [1,5]. Every point belongs to exactly one
interval. Staff provide each endpoint and its inclusivity, the recommendation label and the
mandatory-failure rule. Required Unknown or unresolved mandatory facts leave a recommendation
pending. Later d1 disagreement must remain RECOMMENDATION_CONFLICT with retained raw output.

New approvals explicitly pin `missing_policy_then_unknown_then_mandatory_fail_then_exact_interval`:
missing policy is pending; unresolved weighted or mandatory facts are pending; otherwise a failed
mandatory predicate uses the authored failure label; remaining cases use the exact interval.
Earlier development JSON without that declaration remains readable and unqualified; it cannot
be newly approved without an explicit revision. No existing stored JSON is filled in or changed.

Decimals are ASCII fixed-point strings. Their digits are preserved, including trailing zeros;
there is no float conversion, normalization or intermediate rounding. Required
`resources.rubric_decimal_characters` selects the admitted representation length within the
absolute 128-character transport/storage ceiling. A value over the selected cap is rejected.
The synthetic development/test configuration selects 64; this is an operational cap, not a
rating cutoff, accuracy claim or permission to round an authored number.

Source records belong to the same agency and job and retain content, provenance, licensing,
author, approval and prior version. A source assertion or staff approval is not independent
verification of candidate facts. Protected traits and surrogate selection rules are prohibited.

Quality checks expose missing descriptions, duplicate descriptions, missing evidence and
ambiguous exact duration boundaries. They cannot establish semantic disjointness of all prose
or guarantee AI correctness. Authors must review warnings explicitly. Incomplete definitions
cannot be approved, and an approved definition remains visibly unqualified until a separately
accepted exact engine binding exists. No missing binding produces a default score.

Publication26 will pin its approved JD/rubric/policy pair explicitly; later JD selection cannot
move existing histories. Scoring17, actual AI16/21, knowledge retrieval22 and result approval25
remain UNVERIFIED here. Operational company restore12 and backup38 remain separate.

Literal protected-feature declarations are rejected by API validation and the SQL approval guard.
This guard is a bounded check, not universal detection of semantic proxies; job relevance
and the semantic-review warning still require deliberate staff review. New immutable
engine activations will identify a separately admitted qualification record and manifest;
there is no staff API to create a qualification, activate an engine or execute scoring here.

The screening board may show an AI estimate on the known criteria only (`ai_partial_estimate`)
when some weighted criteria are Unknown: the weighted mean of the known levels, Unknown left out
of both sums and never counted as 0. It appears only when the known criteria number at least
`PARTIAL_MIN_KNOWN` (2) and hold at least `PARTIAL_MIN_SHARE` (1/2) of the weight; both are set
once, in `cv_foundation/screening_contracts.py`. With weights 30/25/25/20, two known criteria
fall on either side of that line (45, 50 or 55 percent). Like the full estimate it is derived
on read, never stored, never a score or recommendation, and never in reports, the CSV, the PDF
or a comparison. Mandatory rules are shown as notes beside it and change no number or order.
