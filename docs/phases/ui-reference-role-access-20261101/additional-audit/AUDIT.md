# Additional read-only UI/account-role audit — 3 November 2026

Status: **CHANGES_REQUIRED**. Three confirmed actionable findings: one high, two medium. This is the additional audit explicitly requested by the user; it is separate from Curie's final tester-reviewer work. It grants no phase, delivery or universal correctness PASS.

Auditor UUID: `3bf71e74-7a65-4fcd-9577-a0de6ab69870`.

- Source: `f52943f5623a3c7679a1c500d92a66b9b1202dc1fb3275eed26cb5fac47ec728`.
- Candidate manifest SHA-256: `29ff8aeb6f0cea34c3e54cfdaab590cfa636163a93fdfd634a3525bfd8e7fd32`.
- Candidate diff SHA-256: `84f7580518a71da436fa4bf06fca0d317233f09579384aa76bb1fea40853b903`.
- Exact private candidate tree: `dc9d61371039ee08c9649aa38b744b3f77e7faec`, 607 changed paths atop `920f2e1ff9314d009c383b60910dcdb429a3e607`.
- Shared HEAD/index/staged/debug fingerprints and source matched before/after. Every Git read used `GIT_OPTIONAL_LOCKS=0`.

## Findings

### UIAUD-001 — HIGH / P1: A withdrawn duplicate remains visible after a successful authority refresh

Source: `apps/desktop/src/candidates/workspace.tsx:276-283`.

**Trigger:** Open candidate A with a duplicate suggestion B, then withdraw B while A stays active; focus the window or allow the periodic authority refresh.

**Observed:** The actual component refreshed staff access, list and selected A. The table redacted B, and the current duplicate source returned no matches, but the duplicate section retained B display_name and its matching-contact indicator. No JavaScript error occurred.

**Cause:** The refresh path only replaces list/detail. It neither refreshes duplicates nor clears them unless the SELECTED record loses consent. A different suggested person losing consent therefore leaves the old private suggestion indefinitely visible.

**Impact:** Private candidate identity/contact-match information remains displayed after withdrawal, even after successful revalidation. This violates the role amendment privacy/redaction obligation.

**Requested fix:** Revalidate or invalidate all displayed duplicate suggestions on authority/privacy refresh, including when the selected person remains active; suppress late duplicate replies after withdrawal or selection changes. Preserve unrelated valid drafts.

**Verification scope:** Reproduced with the real React CandidateWorkspace and actual helper code, headless Chromium and isolated synthetic CandidateClient/metadata responses. No real SQL/API or production withdrawal was executed by this auditor.

Evidence: [component-probe-results.json](evidence/component-probe-results.json), [duplicate-after-withdrawal.png](evidence/duplicate-after-withdrawal.png).

### UIAUD-002 — MEDIUM / P2: Account conflict recovery cannot reach a target beyond the first staff page

Source: `apps/desktop/src/accounts/workspace.tsx:711-719`.

**Trigger:** Load a later staff page, edit one of its users, receive REVISION_CONFLICT, then choose Doc ban hien tai in the modal.

**Observed:** With actual server-metadata page_size=1 and a second-page target, the component replaced accumulated rows with page one. The target latest revision disappeared, Dung phien ban hien tai was absent, and Save remained disabled. The outside Load more button could not be activated because the native showModal dialog made the outer document inert.

**Cause:** The recovery action always calls loadUsers(access) without a cursor, but latest is searched only in rows. The recovery text asks the user to paginate while pagination is outside the modal.

**Impact:** The advertised recovery preserving the draft cannot finish for later-page accounts. The administrator must close and reopen the edit, losing the drafted role/activity changes.

**Requested fix:** Provide an in-modal, bounded way to obtain the exact target current revision across pages, preserving the draft and normal revision/authority checks. Do not rely on outside modal controls.

**Verification scope:** Reproduced in the actual React StaffAccounts/AccountCommands/AccountDialog with synthetic paginated responses and a synthetic 409; native modal pointer blocking was exercised in headless Chromium. No real account was changed.

Evidence: [component-probe-results.json](evidence/component-probe-results.json), [account-second-page-conflict.png](evidence/account-second-page-conflict.png).

### UIAUD-003 — MEDIUM / P2: The Windows native application icon still uses the retired paper mark

Source: `apps/desktop/src-tauri/tauri.conf.json:21-21`.

**Trigger:** Build the current native Windows shell using its existing tauri_build::build() configuration.

**Observed:** Both the existing native ICO and 128px PNG visibly contain the paper logo. The config supplies no replacement native icon, build.rs uses default tauri_build::build(), and none of the 607 candidate overlay paths updates native icon assets. Headers/favicon do use Vanh mo.

**Cause:** Only browser/public brand assets were integrated. The locked tauri-build 2.7.2 source resolves the Windows resource icon to icons/icon.ico when neither WindowsAttributes nor bundle.icon overrides it (src/lib.rs lines 798-810, 860-864). This behavior also applies to the current debug/no-bundle build.

**Impact:** The actual Windows application retains a logo explicitly prohibited by the supplied 31 October locked branding decision, despite the selected Vanh mo mark elsewhere.

**Requested fix:** Use the approved supplied Vanh mo vector for the current Windows ICO/native icon set and verify the debug application resource/window icon. This requires no installer, release, model, or new logo design.

**Verification scope:** Static current build/config and locked local Tauri source inspection, native ICO lossless decoding and visual inspection. This auditor did not rebuild or launch a native binary.

Evidence: [native-icon-decoded.png](evidence/native-icon-decoded.png), [additional-check-results.json](evidence/additional-check-results.json).

## Completed audit and boundaries

Reviewed the complete supplied 31 October prompt, current AGENTS/user overrides, role amendment and all four integration documents plus main self-review. Reviewed the fourteen-screen mapping, separate staff/public entrypoints and builds, actual authentication and admin provisioning adapters, purpose-free contracts, forward migration privacy/role guard paths, live unavailable/null-score boundaries, reference CSS/assets/brand and delivery closure. Only shadcn-ui was used as a design skill. No sub-agent was invoked.

All607 candidate files match size/hash; nonprojections match current source. The actual candidate Git tree contains exactly the manifest diff paths and matching blobs. Packet Markdown links resolve. No additional candidate dependency omission was confirmed in this bounded review. The new360 evidence and this audit are later addenda outside that tree, to be included in a newly reviewed final candidate.

Actual component probes use production React code and its real helper classes in headless Chromium with synthetic in-memory transport. They reproduce UIAUD-001/002 with zero page errors. All requests were intercepted; no API, real account, database or listener was used. They do not establish real-DB withdrawal or administration behavior. Screenshots record the reproductions. The native icon finding is source/asset inspection, not a new native build/launch.

The new production360x800 addendum was independently read and rehashed: run20261103T114033084255Z-c1c8a9e5105a9f98 at the held source,4actual expected/0unexpected/0skipped/0flaky, exit0, source unchanged, process tree exited;12provenance hashes match. All four routes record exactly360x800, Vietnamese Inter, no page overflow/JS/axe violations. Jobs color-contrast remains incomplete. This closes the reported360 evidence gap only;16+4 are separate dated observations, not a fresh20-case command. The auditor did not rerun them.

Capture64 remains60exact/4different with unwaived source-replay anomalies and1px variability. A280 remains279retained+1targeted and B80 remains78+2. No AA/AAA, model, release, public intake or final delivery claim is made. Curie retains the independent actual runtime-negative scope. Historical failures/reports stay dated and unchanged.

Harness preparation failures are recorded in audit.json: process.env browser bootstrap, interrupted attempt02, about:blank crypto limitation, and existing-Pillow/terminal encoding differences. The final bounded probe04 completed both reproductions. No dependency was installed. Final browser cleanup completed; readback found no audit-owned Node/Playwright profile process. All writes were exclusive to the two allowed audit folders.

## Required recheck

All three finding IDs remain OPEN. Main and the SAME helpers own corrections. Preserve this initial source-bound report and failed observations. Request the SAME auditor UUID to recheck new source/candidate hashes, affected test evidence, native branding and final delivery addenda. New current checks must cover corrections; old dated reports must not be overwritten or treated as new-source PASS.

[Machine-readable audit](audit.json) · [Owned evidence index](evidence/index.json)
