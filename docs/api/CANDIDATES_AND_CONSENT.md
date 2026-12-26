# Candidate person, source and purpose-consent API

Owner: Phase11. Current implementation is in progress; this contract does not
establish runtime acceptance. See [status](../phases/PHASE_11_STATUS.md) and
[owned requirements](../verification/phase-11/REQUIREMENTS.md).

All operations require the current staff session. The backend derives the agency
after authentication and checks the selected purpose grant. Requests cannot set a
tenant or agency. A candidate identifies a person; these operations create no
application, upload, evaluation, stage or score. `score` must be present and null.

| Path under `/staff/v1/candidates`      | Operation             | Result                                                                                  |
| -------------------------------------- | --------------------- | --------------------------------------------------------------------------------------- |
| GET                                    | listCandidates        | Purpose-scoped keyset page; literal search; optional archived records; no global total  |
| POST                                   | createCandidate       | Attributed person/source/consent revision and command receipt; HTTP201                  |
| GET `/metadata`                        | candidateMetadata     | Current permitted purposes, scoped policy choices, source kinds and configured limits   |
| GET `/{candidate_id}`                  | getCandidate          | Current authorized record or redacted lifecycle shell                                   |
| POST `/{candidate_id}`                 | editCandidate         | New attributed correction, privacy scope/epoch and immutable contact/source history     |
| POST `/{candidate_id}/archive`         | archiveCandidate      | Operational removal with a reason and expected revision                                 |
| POST `/{candidate_id}/restore`         | restoreCandidate      | Eligible operational restoration under live consent and retention policy                |
| POST `/{candidate_id}/withdraw`        | withdrawCandidate     | Current consent withdrawal (including expired scopes); cannot be undone by restore      |
| POST `/{candidate_id}/consent-renewal` | renewCandidateConsent | In-place consent renewal in the same scope/epoch; appends ledger row and bumps revision |
| GET `/{candidate_id}/history`          | candidateHistory      | Attributed revision page under current active authority                                 |
| GET `/{candidate_id}/duplicates`       | candidateDuplicates   | Permitted matching email/phone reasons for staff review; `automatic_merge=false`        |

Reads carry `purpose_id` in the query. Writes carry it in the body and require
`Idempotency-Key`. Edit and lifecycle commands additionally require the expected
revision. The same key and payload returns a replay under current authority;
changing the payload conflicts. A lost response leaves completion uncertain.
Retry with the same body/key rather than assuming the write rolled back.

Create/edit requires a display name, at least one contact, source kind and
description, five explicit source/consent/retention/erasure/resource policy IDs,
an explicit future RFC3339 consent expiry, and explicit `consent_confirmed=true`
and `synthetic=true`. Only synthetic onboarding is currently admitted. Edit also
requires a correction reason. A staff correction is an assertion with an author,
not external verification of an applicant's facts.

Display values and immutable provenance are retained alongside the versioned
comparison values. A normalized match does not establish that two records are
one person. Duplicate suggestions disclose only records authorized in the same
agency and purpose. There is no linking or automatic merge operation here.

Candidate-enabled purpose policies and purpose-bound policy groups are explicit
extensions to the existing activation DTO. Legacy policies keep their existing
admission requirements. Candidate retention policies name the current contact,
source assertion, consent and history classes and supply their duration and
restore permission; erasure policies supply eligibility. Resource policies retain
their existing required limits and add candidate read caps. No legal retention
period, production approval or default consent is supplied by this phase.

An expired/withdrawn record returns a lifecycle shell with private contact/source
values redacted; its history and matching suggestions are unavailable. Active
read projections and writes register final transaction obligations. Correction
creates a new privacy epoch and revokes the old scope; prior history and existing
application/evaluation bindings are not relabeled. Future packages must recheck
their pinned scope/epoch and authority in their owning phase.

Removal, eligible restoration, consent withdrawal and irreversible erasure are
different operations. Eligibility reports `actual_erasure=later_owner_required`;
this API does not claim full person/file/model/outbox erasure or backup recovery.
Anonymous intake can retain an unassigned scope without inventing a candidate;
public intake review/linking remains with its owner. Private candidate schemas
and contact/consent output do not belong to public job projections.

Name/email/phone/source/reason length, page/search and duplicate limits come from
validated required settings and current policy. Errors use stable codes and
bounded allowlisted fields. They omit submitted values, unknown field names, SQL
and validator contexts. Staff/public generated clients follow the real OpenAPI
partition; the desktop uses the generated staff operations and a session-bound
adapter with actual-null score checking.

Migration0036 is a new forward revision. Its first owned apply is retained in the
failed initial SQL/HTTP development run: the migration applied, but all21 tests
failed setup before business assertions because the activation DTO was missing
the candidate extension. Those applied bytes remain frozen. The subsequent DTO
integration and synthetic resource-policy fixture repair need fresh execution.

SQL/HTTP acceptance, populated upgrade preservation, browser and native Windows
proof, final hardcode/write-guard review, tester-reviewer closure, independent
verification and private Git delivery are required and are not established by
this document. AI qualification remains STOP.

## Explicit operational limit authority — 25 October 2026

Forward migration0037 adds immutable, installation-owned operational limit
revisions. It leaves0036, existing policies, personal revisions and command
identities intact. An operator explicitly installs the complete validated
candidate limit definition; API startup performs no installation or migration.
The SQL write entry point requires the installed definition, and the renamed
0036 implementation is unavailable to runtime/public roles. Candidate API
transactions compare their central settings with that installed definition after
staff authentication. Missing or incompatible limits return the safe
`CANDIDATE_CONFIGURATION_INVALID`/503; staff authentication and company operations
retain their own authority checks.

The explicit `scripts.phase11_configure_limits` development/test command requires
`--database-config`, `--app-config`, `--profile`, `--instance-id` and
`--expected-revision`, plus the configured API database secret environment.
It verifies that both configurations identify the same existing synthetic target,
the current migration head and actual installation realm/instance. It uses the
existing migration role, appends one configuration revision transactionally and
checks committed state through a new connection. Identical definitions are
idempotent; a changed definition requires the current revision. A failed or lost
confirmation requires readback/retry, never automatic restoration. This is not a
recipient/server installer or permission to operate the original development
database.

Limits affect future admissions; they do not revise legal policies, consent,
retention or historical personal data. No operational cap has a SQL default.
The SQL integer representation bound is a structural constraint. Actual0037
configuration, upgrade/history and UI integration evidence is required separately;
this amendment alone establishes no PASS. The earlier rejected diagnostic remains
unexecuted and disclosed in its dated record.

## Reviewer corrections in progress — 25 October 2026

The distinct Phase11 reviewer reproduced two current defects on source08. Search
used a text comparison form for a displayed phone even though stored phone keys
remove spacing and punctuation. The planned forward0038 repair must accept the
same displayed and canonical phone without changing stored contact/history,
authorization, pagination or literal name/email search behavior. Frozen0036 and
0037 remain unchanged. A phone term that normalizes to empty must not become a
match for every phone.

The reviewer also observed a visible list contact remain after consent expiry
while another person's detail was selected. Periodic/focus authority checks must
refresh both the visible page and selected detail, respecting current session,
purpose, query and cancellation. An unavailable authority check clears private
display rather than preserving stale contact. This is bounded online rechecking,
not instantaneous knowledge of revocation. Editor revision guards, uncertain
command identity and old-response suppression remain required.

Both findings remain OPEN pending same-team repair, actual affected SQL/HTTP and
browser/native verification, and the SAME reviewer's recheck. This section records
the repair contract and establishes no new PASS or AI capability.

## Consent renewal — migration 0067

Forward migration `0067_consent_renewal` adds in-place consent renewal via
`POST /staff/v1/candidates/{candidate_id}/consent-renewal` (`renewCandidateConsent`,
requiring `candidate.write`, `Idempotency-Key`, `expected_revision`,
`consent_confirmed=true`, a new future RFC3339 `consent_expires_at`, and a `reason`):

- **In-place scope preservation**: renewal extends `consent_expires_at` on the
  candidate's existing `cv.privacy_scope`, keeping the same `scope_id` and
  `privacy_epoch`. Attached CV documents, applications, reviewed facts, AI proposals
  and assessments remain intact.
- **Ledger and audit history**: each renewal inserts one append-only row into
  `cv.consent_renewal` (required by `cv.scope_policy_check` to permit increasing
  `consent_expires_at`), increments `revision`, and appends a `renew` entry to
  `cv.candidate_change_v2` attributed to the staff actor.
- **Expired scopes and contact verification**: both renewal and consent withdrawal
  (`POST /{candidate_id}/withdraw`) are accepted when a candidate's consent has
  already expired. On an expired record (where displayed name/contact are redacted),
  renewal requires a `contact` value matching the candidate's stored email or phone
  before the extension is admitted.
- **Permanent refusal after withdrawal**: once consent is withdrawn (including any
  scope of the candidate carrying a `withdrawal` record in `cv.privacy_fence`),
  renewal is permanently refused.

Stable error codes returned by `renewCandidateConsent`:

- `CANDIDATE_CONSENT_WITHDRAWN` (HTTP 409): the candidate's consent was withdrawn
  and cannot be renewed.
- `CANDIDATE_RENEWAL_END_INVALID` (HTTP 422, field `consent_expires_at`): the
  requested expiry is not strictly later than the current expiry or exceeds the
  configured consent duration / pinned policy expiry.
- `CANDIDATE_RENEWAL_CONTACT_MISMATCH` (HTTP 422, field `contact`): on an expired
  record, the supplied email or phone does not match the stored contact.
