Use no-ai-slop for the repair documentation. Read every selected skill completely before applying it. The prompt-engineering-patterns skill was used to AUTHOR this prompt; execution does not require writing another prompt. No visible product UI changes are authorized, so this repair does not require a UI redesign.

Use exactly ONE read-only reviewer sub-agent for this repair. Main must finish implementation, its own checks and self-review before invoking that reviewer. Give it this prompt, the bounded changed files, acceptance ledger, source identity and actual results. The reviewer must edit nothing and invoke no additional agent. Validate every finding, fix confirmed defects, rerun affected checks and request correction checks from the SAME reviewer. Missing reviewer capability, any unresolved confirmed critical/high finding, or any incomplete mandatory repair condition means STOP. Completing a review of a STOP report is not closure of its open defects. A separate evidence-verifier process is not another reviewer.

# Pre-Phase10 repair — evidence synchronization, bounded builds and source-stable browser verification

Revision: 2026-10-19. This is a complete standalone execution prompt. Implement only this repair in the NEW independent project. Do not execute Phase10 or another phase. Authoring this prompt creates no repair or phase PASS.

## 1. Project identity and authoritative inputs

The intended project is C:/Users/DHTT/Downloads/Download/do an cn. The chat may be attached to an older repository. Resolve the actual Git root, read its AGENTS.md and current appended authorities, and verify that this is the project with the 45-phase roadmap. Do not modify the old 18-phase project or copy its roadmap. The path identifies this task; it must not become a hardcoded runtime path.

Read docs/architecture/PHASE_ROADMAP.md, docs/product/ACCEPTANCE_LEDGER.md, docs/verification/EVIDENCE_INTEGRITY.md and the applicable source/preservation settings. Read Phase08 and Phase09 status/verification/review, the current supplemental strict-date/safe-field-error repair outcome at docs/verification/phase-09-input-validation-repair/STATUS.md, and the development-readiness amendment. Resolve dated superseded statements through their explicit amendments instead of rewriting old documents.

Read the actual audit report, manifest, review and separate verification receipts under docs/verification-runs/audit-phase01-09-disposition/20261019T033526485422Z-392a8b2eade84715. Its report.md records Audit decision: STOP. Its consistency seal PASS verifies truthful reporting of that STOP; it is not product acceptance or permission to begin Phase10. The recorded manifest SHA-256 is e40f4d9066907bf2bcf7fa3275b530a88d48685a3da173699678b20470152346. Verify the bytes and associated receipts rather than trusting this quoted checksum alone.

Read the two original audit collections under docs/verification-runs/audit-phase01-09-before10/20261018T160704461254Z-f2560207992dc5f0 and 20261018T161204098660Z-243f8a1c20e54a94. Inspect the actual framework failure, build end/stdout/stderr, browser raw report, source-drift/restoration records and same-reviewer responses. There are 17 ended attempts across those collections, not a complete successful audit. The final history command was blocked before creating an attempt; do not invent a missing command receipt.

The audit entry/restored repository source was 698e1abcdca2cf52c881e3ed96a10924eac73c779f92d1b57d481306b2a53573. Verify the current source. A newer source is not automatically corruption: inventory and attribute existing differences before editing, preserve unrelated work, and assess whether the original reproductions remain applicable. Never reset the working tree or force it to this digest.

## 2. Entry, preservation and bounded scope

Before implementation, create a source-fingerprinted repair acceptance definition mapping AUD-01, AUD-02 and AUD-03 to observable behavior, failure cases, exact commands and required results. Record what must rerun and what unchanged historical evidence remains relevant. Do not downgrade a mandatory condition after observing failure.

Verify the approved external historical baseline and preserve Git HEAD, staged entries, raw index bytes, applied migrations and all closed records. Separately back up current files this repair may intentionally change outside the Git root, verify the copies by reading them, and record an explicit change allowlist. Authorized source edits are distinct from protected historical evidence. A new repair-entry inventory must not replace or refresh the historical baseline to conceal a mismatch.

Retain ADR083's lost original Phase07 JSON, ADR101's unrecovered original raw index, and old missing model-probability disclosures. The prior exact restoration of next-env.d.ts does not restore those historical losses. Do not reconstruct missing historical bytes, replace hashes, or rewrite old PASS/STOP records.

Limit implementation to verification tests, necessary build/test launchers, narrowly justified generated-type configuration, process diagnostics and evidence tooling, plus this repair's documents. Preserve backend authorization, transactions, immutable history, score semantics and all applied migration bytes. Do not change business APIs, schema, scoring, models, hiring policy or visible product UI. If a necessary repair would cross that boundary, report the concrete blocker and STOP rather than absorbing a new feature.

Use synthetic data and disposable resources. Do not import CVs, acquire models, run inference, weaken security, install broad tool upgrades, create paid resources, commit, stage, push, dispatch Actions, deploy, or perform Oracle operations. Inventory existing tools and use the locked supported environment.

## 3. AUD-01 — make writer-liveness tests deterministic

Inspect tests/verification/test_policy_and_lifetime.py, scripts/verification/storage.py, runner.py and process-identity checks. The original test waits for proof.json, although artifact publication precedes the writer's done.json receipt. Closing in that window safely raises EVIDENCE_JSON_MISSING_OR_INVALID instead of its expected WRITERS_STILL_ACTIVE. The full suite failed; a passing isolated rerun did not repair this race.

Create a deterministic synchronization barrier for the intended live-writer scenario. Confirm that publication has completed with a valid matching done receipt while the same child process remains alive, then test that finalization refuses it. Bind observations to process creation identity and namespace, not just an existing PID or filename.

Add separate controlled cases for artifact-visible/done-not-yet-published, interrupted/incomplete publication and malformed or missing receipt. Every incomplete case must refuse successful finalization and leave no successful seal. Use explicit handshakes/events or bounded observable barriers; arbitrary longer sleeps and repeated attempts until success are not a repair.

Keep the distinction between a live completed publisher and incomplete publication. Do not remove the liveness assertion, broadly swallow exceptions, accept success after any exception, weaken process identity, or bypass the common publication lock. Production behavior need only change if the tests demonstrate an actual tooling defect; a deterministic fixture repair is acceptable when the implementation already fails closed.

Run the full current verification-framework collection and the new controlled cases. Report collected IDs, outcomes and repetitions separately; 95 was the historical collection size, not a required future count. Any bounded repetition used for stress must be declared in advance and must retain every failed attempt. Repetition alone is not evidence of causation.

## 4. AUD-02 — make build completion real and bounded

Reproduce the real Vite/Next/Tauri unbundled development build through the current common coordinator and Windows process-tree ownership mechanism. Capture root and descendant creation identities, parent relationships and actual ownership where observable. Keep root exit, whole-tree completion, timeout and cleanup as distinct facts.

The audit observed root exit0 with status timeout after the configured 600-second bound. vctip.exe was present during the wait, but its exact job membership and sole causation were not proved. Identify the actual remaining owned process or processes before choosing a repair. A filename, a temporal coincidence or compiler-success text is insufficient.

Prefer a supported scoped tool configuration or build-specific lifecycle correction supported by evidence. If using a vendor environment option, verify that it applies to the installed tool version and record the official source and observed behavior. Do not assume an undocumented variable fixes the problem or alter machine-wide settings.

Preserve Job Object containment, child release after ownership assignment, process-creation identity, kill-on-close, and the requirement that an accepted command has no remaining owned descendants or active evidence writers. Do not broadly kill Visual Studio, Node or Python processes. Do not ignore descendants, convert timeout to completed, force exit0, truncate logs, or merely enlarge/disable the timeout.

If expected tool-specific auxiliary cleanup is required, make it narrowly attributable and explicit in the receipt, validate that no necessary build work or evidence publication is interrupted, and prove unrelated processes remain untouched. A command root returning zero must never authorize arbitrary cleanup or imply that all child work succeeded.

Test a real successful build, a failing build/tool invocation, timeout/cancellation with a deliberately lingering owned synthetic child, and cleanup after a root exits before its child. Verify actual artifact creation separately from lifecycle completion. The repair must produce a real development-build receipt with exit0, completed status, unchanged admitted source and confirmed owned-tree termination under the retained bounded policy.

Do not build installer or portable releases locally. This is development-build verification only; hosted Windows release packaging remains Phase40.

## 5. AUD-03 — prevent dev/build verification from mutating admitted source

Inspect tests/ui/playwright.config.ts, playwright.dev.config.ts, scripts/tasks.mjs, Next/TypeScript configuration, next-env.d.ts and the source fingerprint contract. The development browser run passed 10 cases but changed next-env.d.ts imports from .next/types to .next/dev/types. Its source-drift receipt is a failed acceptance condition and remains unchanged.

Implement a source-stable strategy, such as an explicitly owned ignored staging tree with admitted inputs or supported separation of generated declarations/output. Choose the smallest correct approach after checking the installed Next.js behavior. Keep authored application sources and compiler checking covered; do not exclude all declaration files, silence typing, ignore build errors or casually remove generated files from an existing fingerprint.

If generated inputs legitimately have a different lifecycle, record an exact reviewed source/derived-output classification before execution. Bind the staging input set, generated-output identity, configuration and actual command to the run. Stale generated types, missing outputs or a changed authored input must fail. No untracked edit may escape merely because the test runs in a copy.

A disposable test tree must use the current admitted source and locked dependencies, retain config validation and public/staff separation, and use a run-owned bounded path. Prove what was copied or linked; prevent writes through links or reparse points into protected originals. Do not borrow another repository, reuse stale build output, or exercise fake success responses.

Verify dev then build and build then dev, repeated supported execution, and interruption/cleanup. Test paths with spaces, occupied output roots and a forbidden or redirected output destination where relevant. The original authored/protected tree must remain stable; failures must not require source restoration to qualify as successful tests.

Add a negative guard showing that a genuine authored-source edit during a command still produces a source-drift failure. Do not disable that guard to accommodate Next. Keep the original drifted receipt and exact prior-restoration record; restoring a file after a run cannot retroactively make that run PASS.

Run the real development browser suite against actual API/Vite/Next dependencies using the corrected strategy. Derive counts from the current collection. The historical audit executed10 shell cases;19 historical shell/shared-preview cases were a different scope. Inspect artifacts relevant to this repair without claiming a new native Windows workflow or later public business acceptance.

## 6. Evidence and efficient orchestration

Use the existing run-owned evidence contract with owner pre-phase-10-tooling-repair, an exclusively allocated run ID and new output beneath docs/verification-runs. Preserve all failures, cancelled attempts and unsealed records. Never publish current regressions into Phase01–09 evidence directories.

Use the common Python/Node writers and explicit command contexts. Keep command start/end metadata, sanitized logs, actual source/profile/tool identities, raw framework reports and process receipts. Preserve passed/failed/skipped/xfail/xpass, distinct test IDs, attempt counts and source/environment differences. Root exit0 without completed status and compatible source cannot establish PASS.

Keep repair coordinator/verifier code inside the source identity or as exact hash-bound admitted artifacts with explicit invocation receipts. Do not execute mutable unbound helper paths or trust a discovery pointer without pinning its selected run and input identity. Cache repeated reads only within one immutable admitted snapshot; retain genuinely fresh before/after-command source and preservation checks. Avoid recomputing the full tree for every individual file.

Run an independent read-only verifier as a separate process. It must inspect actual files and raw results, refuse missing/duplicate/mismatched receipts, reject a substituted collection or stale source, and independently determine whether all three repairs passed. The same writer's PASS flag is not sufficient. A generic consistency seal over a truthful STOP record never qualifies a failed repair.

Before sealing, finish owned children, main self-review, the one reviewer and corrections. Finalize the manifest once, then run fresh read-only pre/post-seal checks; retain actual invocations, streams and exit receipts outside the sealed run. Sealed content must remain unchanged.

Publish a current status pointer only after successful verification and preservation, using the established atomic commit-last mechanism. A verified STOP record may publish a truthful STOP pointer; it must never leave a PASS pointer if publication or post-seal validation fails. Do not bypass existing completion-publication boundary tests.

## 7. Required acceptance and final review

Run relevant checks during implementation. At completion run the full current verification-framework collection, new deterministic writer/process/generated-file regressions, format/lint/strict typing for changed authored files, actual development build and actual browser suite, plus the current affected bypass-inventory and evidence-verifier checks.

Classify existing foundation/auth/company/position/PostgreSQL/migration evidence by exact affected files and environment. Rerun any invalidated acceptance, including real dependencies when their adapter or lifecycle changes. Retain and reference demonstrably unaffected evidence with a written reason rather than copying old totals into a new current-source PASS. Do not rerun unrelated large suites without a dependency reason.

Require stable source, whole-tree cleanup, raw reports, preservation and independent verification across the final accepted commands. All AUD-01–03 must be CLOSED with actual repair evidence. A medium-severity finding cannot remain open merely because only critical/high findings are called out in the reviewer rule.

Give the reviewer concrete before/after evidence, process ownership observations, the generated-file/staging design, negative cases, source identities and the proposed closure of each audit finding. Resolve confirmed issues and have the same reviewer recheck corrections. A reviewer agreeing that a report honestly says STOP does not authorize repair PASS.

## 8. Outputs and handoff

Create docs/verification/pre-phase-10-tooling-repair/REQUIREMENTS.md, IMPLEMENTATION.md, VERIFICATION.md and REVIEW.md with a truthful STATUS.md pointer backed by immutable run evidence. Record exact changes, root cause versus hypothesis, security/data impact, count accounting, source/configuration identities, external preservation results, actual reviewer responses, remaining limitations and the dispositions of AUD-01–03.

Preserve the audit report and historical phases byte-for-byte. Do not edit the closed Phase09 report or its repair outcome. Do not claim AI qualification, native recipient readiness, release artifacts, remote CI or enterprise certification.

Only after this repair's own PASS and unchanged applicable Phase09 prerequisites may the user separately supply docs/fresh-start-prompts-english/PHASE_10_RUBRIC_AND_RATING_DEFINITIONS.md. This prompt does not execute it, waive its gate, or authorize an automatic phase sequence.

End the final response with exactly Pre-Phase10 tooling repair decision: PASS only when all three defects, preservation, required checks, same-reviewer closure and separate verification are complete. Otherwise end with exactly Pre-Phase10 tooling repair decision: STOP.

