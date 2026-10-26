# Phase11 entry ledger and bounded acceptance

Owner: phase-11. Supplied prompt: `2026-10-24-team-and-delivery-v6`.
Execution run: `20261024T125018852897Z-8472084dcf8247bd`.
Predecessor authority and external entry readback are retained in the run's private
entry records. No Phase12, scoring/model, production, release or deployment work is authorized.

| ID      | Classification and owner                                  | Observable behavior / mandatory failure coverage                                                                                                                                                              | Required evidence                                                                                                                                                                                               |
| ------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P11-001 | required-now; main                                        | Verify actual Phase10/repairs/A and accepted B alternative, dated amendment, current private delivery, raw records/seals; reject missing/STOP or baseline mismatch                                            | Entry authority; actual hash/readback and remote identity receipts before new snapshot                                                                                                                          |
| P11-002 | required-now; backend helper + main                       | Staff-only candidate list/search/detail/create/edit using current identity/purpose; no tenant/person override; strict raw input and bounded safe errors                                                       | Actual restricted SQL and HTTP tests in local and server configurations, malformed/null/type/Unicode/boundary and denied effects                                                                                |
| P11-003 | required-now; backend helper                              | Separate person/candidate identity from application/document identity; contact display preserved, scoped normalized matching suggests duplicates without merge                                                | Real persisted same-email/two-person cases, cross-tenant/purpose/person/count/search/detail denials and generated public-client inspection                                                                      |
| P11-004 | required-now; backend helper                              | Immutable attributed source assertions, contact corrections and consent policy/version; staff correction is not external verification                                                                         | Revision/history reads and SQL immutability; policy/source/consent revocation and expiry at delayed/final transaction boundaries                                                                                |
| P11-005 | required-now; backend helper + main                       | Valid policy-owned source/purpose/consent/retention/erasure/resource references; no invented legal duration; scope privacy epochs; corrections invalidate future package reuse                                | Stored policy provenance and new epoch/revision; old history unchanged; known derivatives not silently rebound                                                                                                  |
| P11-006 | required-now; backend helper                              | Explicit operational removal/eligible restoration/withdrawal and erasure eligibility; never equate removal with privacy erasure                                                                               | Real atomic denial/restore/withdrawal/revision/replay tests; expiry/revocation and ineligible actions fail without mutation                                                                                     |
| P11-007 | required-now; backend helper                              | Related writes, audit, revision and payload-bound idempotency atomic; response loss is uncertain completion                                                                                                   | Same-key retry/replay, changed-payload conflict, concurrent edits, revoked final authority, interrupted transaction and no duplicate side effects                                                               |
| P11-008 | required-now; UI helper + main                            | Real Vietnamese candidate list/search/detail/create/edit/source/consent/history/duplicate review UI; shared controls and focus                                                                                | Browser real API/persisted evidence and measured actual Windows 1280x800/1024x768 with DPI, keyboard and saved data                                                                                             |
| P11-009 | required-now; UI helper                                   | Pending/error/empty/expiry/revocation/conflict/outage states; protect retained uncertain command body/key; stale result cannot revive prior scope or clear newer work                                         | Held/lost responses, navigation/remount/logout, revocation during edit and old correction response after navigation on real API                                                                                 |
| P11-010 | required-now; backend helper + main                       | Prepare unassigned anonymous-intake provenance without a candidate; private contact/consent absent from public job output                                                                                     | Current intake schema/nullable candidate authority inspection plus tests; no public intake workflow or automatic linking implementation                                                                         |
| P11-011 | required-now; main                                        | Central validated operational caps/settings, two valid affected configurations plus invalid/missing refusal; no AI acquisition for core                                                                       | Actual configuration/transport tests, generated staff/public OpenAPI clients, manual reachable-call hardcode review                                                                                             |
| P11-012 | required-now; main                                        | New forward migration only for actual schema gaps; immutable prior bytes/history; exact legacy/new scoring unchanged and absent scores null                                                                   | Migration graph/ledger, actual empty and populated forward preservation/refusal, current affected regressions                                                                                                   |
| P11-013 | required-now; main + both helpers then distinct reviewer  | Exactly two useful disjoint workers; main integrates/checks/self-reviews before one tester-reviewer; same identities for corrections                                                                          | Actual IDs, write/database/port/evidence ownership, raw outputs, integration and scoped review findings/closure                                                                                                 |
| P11-014 | required-now; main                                        | Exclusive run-owned immutable attempts, raw framework lifecycles, independent recomputed pre/post-seal verification; preserve historical records/index                                                        | Current source/baseline checks and final receipts; no producer-label substitution or missing/skip promoted to PASS                                                                                              |
| P11-015 | required-now; main + same reviewer                        | Deliver exact reviewed scoped source/dependency closure to PRIVATE Asdb24/CV-Manager; preserve unrelated work/index; execute affected tests from isolated committed export                                    | Explicit allowlist/diff/review, exact committed blobs, actual clean execution and remote branch/SHA/privacy readback; no dispatch/merge/release                                                                 |
| P11-016 | required-now; main                                        | Publish API doc and all four truthful Phase11 pointers only after mandatory completion                                                                                                                        | `docs/api/CANDIDATES_AND_CONSENT.md`, status/verification/hardcode/review, current immutable report and completion/delivery links                                                                               |
| P11-017 | required-now; main; user-added recovery handoff25 October | Independently verify original Phase07 bytes from the existing Git object and frozen manifest, add a dated copy/provenance at a safe checkpoint, retain the old replacement, ADR083/loss interval and baseline | New recovery addendum/artifact; raw blob/SHA256/tree mapping; five historical input hashes and before/after index/baseline; same Phase11 final review/verifier, no retroactive gate or off-machine-backup claim |

Unchanged-supported-by-current-evidence: Phase01–10 bounded definitions and historical
gates, accepted six-findings repair, A and B source-qualified scopes. Their raw
history remains read-only; affected paths must be revalidated after Phase11 edits.

Later-owned: application/stages12, documents/upload/parsing owners, actual erasure
of future file/model/outbox derivatives and backup38, connected package/outbox and
public linking/lookup owners, scoring17 and current AI qualification16/21, release
40/offline41/HTTPS42. Phase11 must define eligibility/invalidation boundaries and
protect current candidate data; later functionality cannot be invented as proof.

UI scope is a dense staff product workflow using existing shared components/tokens.
Design reading: restrained Vietnamese staff workspace; variance3, motion2, density6.
Marketing hero/image/marquee prescriptions are not applicable. Preserve keyboard,
focus, table/forms and current navigation patterns. Public UI is unchanged unless
an explicitly owned candidate privacy correction requires affected verification.

All rows start IN_PROGRESS/UNVERIFIED for this run. No entry statement is a final
phase PASS. The exact next supplied prompt, only after actual PASS, is Phase12;
it is not executed here. AI qualification remains STOP.

## Current reviewer correction coverage — 25 October 2026

P11-R1 is a confirmed P2 within P11-002/003/008: searching a displayed formatted
phone must find the same authorized persisted person as its canonical phone.
The forward repair must preserve literal name/email search, empty-normalization
handling, pagination, purpose/privacy restrictions and all old history/receipts.

P11-R2 is the independently reproduced visible-row expiry failure within
P11-008/009: selecting a different person cannot stop the visible list from
refreshing and redacting expired contacts. Both page and selected detail must
follow current authority, cancellation, query and session state. Existing retained
command/revision and late-response protections remain mandatory.

The source08 failing raw runs remain unchanged. SAME Worker A owns the forward
SQL/search repair; SAME Worker B owns the narrow candidate refresh correction and
browser regressions. Main integrates/reverifies before SAME Curie rechecks. These
are current-phase defects, not deferred work or an expansion into Phase12.
