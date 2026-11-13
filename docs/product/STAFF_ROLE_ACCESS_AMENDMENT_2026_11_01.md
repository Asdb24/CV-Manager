# Staff access by account role — 1 November 2026

Authority: the user's update to the active UI integration goal explicitly removes
the “Mục đích sử dụng” feature. Management/administration uses the highest account
role; an authorized administrator provisions employee accounts. The user forbids
hardcoded identities or operational substitutes. This instruction supersedes
earlier requirements for staff-selected purposes and per-user purpose grants.

Implementation and acceptance are IN_PROGRESS. This document does not create a
runtime PASS, alter a historical gate, or authorize a successor phase or release.
The complete 31 October staff/public UI integration remains part of the goal.

## Required current behavior

1. Staff authenticate into the configured realm before any data access. Current
   server-confirmed agency membership, account activity, role and session govern
   access. Employees do not select a purpose or receive separate purpose grants.
   Removing the feature includes its active UI, request parameters, permission
   metadata and grant-management endpoint; silently selecting a hidden default
   purpose does not satisfy the request.
2. Preserve the existing two canonical account roles: `admin` for management /
   administration and `recruiter` for employees. These are versioned permission
   definitions, not account names or client assertions. Staff administration is
   authorized on the server. Employees cannot create accounts, assign roles,
   reactivate accounts or promote themselves by forging requests or UI state.
3. Admin account management uses actual server records and validated constraints.
   It contains no seeded account, default credential, fixed agency/user/policy
   identifier, role toggle that grants access, or fallback administrative identity.
   Revocation, inactivity and role changes are rechecked at the final transaction
   boundary. Related changes, revision guards, idempotency and audit remain atomic.
4. Keep realm/agency isolation, candidate consent and source assertions, retention,
   erasure and resource policy obligations, privacy redaction and immutable history.
   Removing a staff authorization dimension does not authorize invented consent,
   cross-agency reads, identity merging, exposure of revoked private data or
   relaxation of scoring/model qualification. Scores remain unavailable/null.

## Data and migration boundary

Use new forward Alembic revisions. Applied migration bytes, dated reports and
original loss disclosures remain unchanged. Historical purpose identifiers may
remain in immutable provenance; they must not continue acting as staff-selected
authority or be disguised as a newly named default-purpose feature.

Inventory actual legacy rows before an upgrade. Multiple distinct privacy/consent
contexts for one person cannot be silently merged, chosen by cursor order or
replaced by a fabricated policy. An ambiguous or invalid historical state requires
an explicit transactional refusal and an actionable report. Rehearse valid data
preservation and refusal using separate owned synthetic databases. Do not use this
amendment to drop/recreate or destructively restore the original development DB.

## Acceptance evidence required

- Purpose-free generated staff API/client contracts and actual desktop flows.
- Administrator-created employee can sign in and use authorized company,
  position/JD/rubric and candidate operations without a purpose grant or selector.
- Employee forged account-management/role-elevation requests fail; inactive,
  revoked, wrong-realm and wrong-agency authority fail, including final-commit
  races. Account role and limits come from current server metadata.
- Consent expiry/withdrawal still redact private content; revision, idempotency,
  conflict, history and late-response protections remain verified.
- New migration preserves valid populated synthetic records and immutable source;
  ambiguous historical records refuse transactionally with no partial upgrade.
- Finish the supplied UI matrix, both Windows sizes, bounded accessibility and
  strict image comparisons with disclosed raster differences; fix the observed
  loading/focus defect. The old purpose-based matrix proves only its dated source.
- Main checks/self-review, the SAME two implementation helpers, SAME distinct
  tester-reviewer, required independent verifier receipts and scoped reviewed
  PRIVATE Git delivery remain required before final acceptance.
