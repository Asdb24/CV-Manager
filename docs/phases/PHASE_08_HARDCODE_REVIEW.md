# Phase 08 hardcode review

Date: 2026-10-14. Main reviewed the active company UI, request/session wrappers, metadata routes/repository, settings/projection and new guard migration. Scan candidates were classified against their call paths; this is not a claim that regex proves zero hardcode throughout the repository.

| Candidate | Owner/classification | Disposition and proof |
| --- | --- | --- |
| API/desktop origins, instance/tenant/actor/purpose IDs | Validated central configuration or current authorized backend identity/records | UI has no URL/account/purpose default. Keys carry realm/tenant/actor/purpose; foreign/tampered authority and stale-session checks use real dependencies. |
| Rights/session cadence | Required central company_ui policy, workspace administrative owner |1000ms/2000ms real suites pass; strict missing/invalid tests fail closed. No timer fallback. |
| Input/search/page/duplicate bounds | Existing resource/authentication policy and effective server constraints | Forms read backend limits; SQL page limits take current auth/resource caps; metadata accumulation is capped. UUID cursors do not imply numeric totals. |
| `120000`, strictness and loopback/HTTPS predicates | Existing04 transport envelope and sourced trust invariants | Validation caps/security constraints are not adjustable bypass switches; actual timeout/cadence comes from settings. |
| HTTP status codes, method/route names, generation markers, null/empty state | Fixed protocol or application state | Required generated API contracts, no fake readiness/result. Lifecycle and pending-owner tests establish behavior. |
| `crypto.randomUUID()` and request keys | Transport/idempotency identities only | Same body/key retained through uncertain retry. They do not alter business names, authority, canonical scores or stages. |
| CSS geometry and breakpoints | UI layout extending shared Fluent/Phase06 tokens | Colors/spacing/type/radius use actual shared tokens. Layout rem/pixel geometry is visual structure, not an operational resource limit. Browser and actual native inspections complete at both desktop sizes/200% DPI. |
| Migration function suffixes/cap+1/UUID order | Frozen forward migration and algorithm/security definition |0024 adds lean read-only guard functions; prior62 bytes unchanged; real lifecycle/security integration pass. No startup create_all. |
| Harness loopback, synthetic names, dates,60s test budget and viewport dimensions | Explicit isolated acceptance fixtures | Real records are created through actual API; fault setup/fixtures are not release defaults. Private credential files and databases stay ignored. Test budgets make no production speed claim. |

No dependency install, external AI endpoint, public deployment, commit, push or Actions dispatch was introduced. Generated public client excludes company/staff metadata. Existing scoring/state/security fixtures and applied revisions remain preserved. The actual native company UI inspection is recorded at both required sizes/200% scale. Whole-repo cleanliness, release qualification, encryption, legal approval and real-data onboarding are not claimed.

Main self-review of these classifications and the final source/evidence audit are complete for the changed paths. Evidence output paths are explicit owner inputs, and the writer preserves prior exact bytes by checksum; corrupt archives are refused. These are developer acceptance artifacts, not product retention policy or permission authority.


Prior-record integrity defect: the old query-plan test wrote its current08 result to docs/phases/evidence-07/company-query-plans.json. The original manifest/hash and all other dated phase evidence remain intact, but that exact old JSON content has not been recovered. The test now takes an explicit owner evidence directory; current08 results are recorded separately. [Integrity notice](evidence-08/predecessor-record-integrity-notice.json) records the loss and recovery checks. Original-byte restoration is not claimed. The direct user acceptance recorded in ADR083 and the dated disposition closes this exception while preserving its disclosure. Current real plans supplement the original obligation; the other489 dated records remain unchanged.

Gate decision: PASS
