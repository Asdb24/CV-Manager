# Applications, manual stages and operational restore

This is the Phase 12 implementation contract. See the current status for tested behavior and release boundaries. [Phase 12 status](../phases/PHASE_12_STATUS.md).

## Application identity and authority

An application belongs to one candidate and one position. PostgreSQL identifies its record by agency, privacy scope and application ID. The existing uniqueness constraint covers agency, candidate, position and privacy scope. A second position has a separate application ID, revision, pinned definitions and history. Application creation starts at revision 1 and stage `received`.

The authenticated staff session determines the account, agency, realm and role. The server checks the candidate, privacy scope and active position and company before accepting a new application. The create request contains the candidate and position identifiers. The server resolves and pins the position's current approved JD and its approved rubric for that JD. A binding remains attached to the application even when staff author newer definitions. Existing rows with no proven versions retain null pins during upgrade. General intake stays unassigned until an explicit staff binding operation. Phase 12 application reads expose the stage and its attributed history. `score` is null.

The current application database role cannot execute the legacy intake review writer. That writer depends on a publication snapshot that stores a JD reference and lacks a rubric reference. Existing intake reviews, application rows and receipts remain part of retained history. Phase 26 owns publication-time pins and Phase 29 owns the connected review command that consumes them. The Phase 12 staff application API uses the approved position definitions and writes the initial stage event with the authenticated actor in the same transaction.

## Staff endpoints

All paths below are relative to `/staff/v1`. Writes require the `Idempotency-Key` header and a current staff session. The authoritative path and response types come from the [generated staff schema](../../contracts/generated/staff.openapi.json).

| Method and path                                                | Request and response                                                                                                                            |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /applications`                                            | Filters are `candidate_id`, `position_id` and `stage`. `after` and `limit` page by application ID. The response includes the configured limits. |
| `POST /applications`                                           | Body contains `candidate_id` and `position_id`. Returns the application, creation event and `replayed` flag.                                    |
| `GET /applications/{application_id}`                           | Returns the current authorized application projection, including pinned identifiers, stage and revision.                                        |
| `GET /applications/{application_id}/history`                   | `after_revision` and `limit` page through attributed stage events.                                                                              |
| `POST /applications/{application_id}/stage`                    | Body contains `expected_revision`, `target_stage` and optional `reason`. Returns the current application and the event for this command.        |
| `POST /companies/{company_id}/restore`                         | Body contains `expected_revision`. Returns the company, replay flag and restore summary.                                                        |
| `POST /companies/{company_id}/positions/{position_id}/restore` | Body contains `expected_revision`. Returns the position, replay flag and restore summary.                                                       |
| `POST /candidates/{candidate_id}/restore`                      | Uses the existing candidate revision guard. Returns the candidate, replay flag and restore summary.                                             |

## Stage commands

| Stored key       | Label          |
| ---------------- | -------------- |
| `received`       | Đã nhận        |
| `evaluating`     | Đang đánh giá  |
| `interview`      | Phỏng vấn      |
| `hired`          | Đã tuyển       |
| `not_continuing` | Không tiếp tục |

| From                                  | To               | Authority and reason                                  |
| ------------------------------------- | ---------------- | ----------------------------------------------------- |
| `received`                            | `evaluating`     | Authorized admin or recruiter.                        |
| `evaluating`                          | `interview`      | Authorized admin or recruiter.                        |
| `interview`                           | `hired`          | Authorized admin or recruiter.                        |
| `received`, `evaluating`, `interview` | `not_continuing` | Authorized admin or recruiter.                        |
| `evaluating`                          | `received`       | Authorized admin or recruiter with a nonblank reason. |
| `interview`                           | `evaluating`     | Authorized admin or recruiter with a nonblank reason. |
| `hired`, `not_continuing`             | `received`       | Authorized admin with a nonblank reason.              |

The server refuses all other transitions. A successful command increments the application revision and records its source and target stage, expected and resulting revision, actor, audit time and supplied reason. Every transition requires a staff command. Evaluation, scoring and AI findings have no stage authority. Missing scores stay null during manual recruitment work.

## Operational restore

| Record    | Required checks and result                                                                                                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Company   | Validate current staff authority, archived lifecycle, expected revision and applicable identifier collision rules. Restore the company row and retain history. Return a bounded indication that archived positions remain archived. |
| Position  | Validate current staff authority, archived lifecycle, expected revision and the active company parent. Restore the position row and retain history. Related archived records keep their lifecycle.                                  |
| Candidate | Validate current staff authority, archived lifecycle, expected revision, current consent and the applicable restore policy. Retained history stays attributable. Privacy erasure is irreversible.                                   |

Each restore is an explicit command on the selected record. The server checks the applicable parent, lifecycle, scope and privacy again at commit. The summary identifies the revision restored by the command, whether history is retained, the kind of related records still archived, the visible archived identifiers returned and whether further visible identifiers remain. A foreign or unavailable record produces safe feedback without exposing restricted rows. Phase 38 owns recovery from backups.

## Request, retry and audit

The staff API accepts a versioned payload and operation key for mutations. Revision fields are positive integers. Raw booleans, strings or fractional numbers cannot stand in for a revision. A reason must satisfy the configured limit and, when required, contain a non-whitespace character. Pagination and text limits come from validated resource settings. Unsafe values and unknown request fields receive stable codes and bounded field feedback.

The server commits the mutation, its new revision, attributed history, audit and idempotency receipt together. After an uncertain response, a client retries the identical payload with the original operation key or reads back the authorized record. A reused key with different content or a stale competing revision receives a conflict. A refused command leaves no partial business, history or audit change.

The acceptance matrix pairs HTTP responses with PostgreSQL state and adds a separate Windows checkpoint after the backend passes. [Phase 12 entry matrix](../phases/PHASE_12_ENTRY_MATRIX.md).
