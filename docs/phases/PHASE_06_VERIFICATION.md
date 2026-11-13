# Phase 06 verification

Date: 2026-10-14. Authority: complete supplied [PHASE_06_SHARED_DESIGN_SYSTEM.md](PHASE_06_SHARED_DESIGN_SYSTEM.md). Predecessor is exact Phase05 PASS, verified before edits against549 final source/evidence hashes at `06cb8b05c4936f72d30edb0637c551c44149686a`. Main read its status/verification and main final audit directly. Phase05 required no independent review; this supplied phase prohibits subagents. Main implements, checks and self-reviews; no independent Phase06 review is required or claimed.

Skills read completely: design-taste-frontend, no-ai-slop, project-spec-no-slop and its create-specification dependency. Applicable design preflight/theme/typography/control/accessibility rules are applied. This is product/table/form UI; marketing hero/image/logo-wall/testimonial/marquee rules are not applicable. Official Fluent source/metadata, W3C control patterns and native platform documentation informed the implementation. [Design brief](evidence-06/design-brief-and-audit.json) records scope; [design system](../design/DESIGN_SYSTEM.md) links technical authorities.

## Source, scope and preservation

Shared code provides semantic tokens, local Vietnamese typography, validated presentation preferences, associated fields/errors, state notices, roving tabs, native modal controls, semantic scrollable tables and document/evaluation layouts. Desktop lazy-loads a developer/test preview; public Next.js has a separate labeled preview route. All fixture actions are memory-only with zero API calls. Filename display is not PDF validation/upload/processing. No score/session/consent/business record/intake receipt is fabricated.

Real health actions retain configured API/proxy calls, reject duplicate same-tick requests immediately and discard stale replies after navigation/unmount. A service response never claims authenticated/business readiness. Existing failure/selection checks remain enabled.

[Preservation](evidence-06/predecessor-preservation.json) compares every Phase05 manifest entry:534/549 unchanged. The fifteen differences are current authority/index/decision/status documents, UI/app wiring, UI package/lock and task/audit wiring. All migration-directory files, backend/auth/worker/model definitions, generated clients and prior phase evidence are byte-identical. Retained npm package versions have zero changes. No database/service/account is edited or migrated. Root/origin remain those in [preflight](evidence-06/predecessor-and-start.json).

Six needed official Fluent modules were inventoried, exactly installed and locked with MIT licenses/React19-compatible peers. [Inventory](evidence-06/fluent-package-inventory.json) preserves rejected dialog/tab attempts. Latest actual npm audit reports zero vulnerabilities across325 packages, without a security-certification claim. No unrelated dependency/font download/model/payload/reboot was introduced.

Work stays local and uncommitted on the existing codex branch. This bounded prompt does not require commit/push/dispatch. Earlier Phase05 Actions success is preserved historical evidence, not current Phase06 remote verification. No release installer/portable, upload, publication or deployment occurred.

## Current checkpoint

Reproduce: `node scripts/design-checkpoint.mjs --config infra/config/test.json --profile test`. [commands.json](evidence-06/commands.json) records actual UTC start/end and zero exit for all eight commands after the final keyboard repairs. No failed check is skipped/downgraded.

| Check | Current result / evidence |
| --- | --- |
| `node scripts/tasks.mjs format:check` | PASS; [Prettier/Ruff/Rust](evidence-06/format-checkpoint.log) retained. |
| `node scripts/tasks.mjs lint` | PASS; [ESLint/Ruff/locked Clippy](evidence-06/lint-checkpoint.log), warnings denied. |
| `node scripts/tasks.mjs typecheck` | PASS; [Next route generation, five TS projects and48 strict-mypy files](evidence-06/typecheck-checkpoint.log). Exact optional/skipLibCheck policies unchanged. |
| `node scripts/tasks.mjs test` | PASS; [73 Python, realm/expiry/stale-session/CI contract, new presentation probes, actual API/worker lifecycle/strict-port failures and generated-client stale probes](evidence-06/test-checkpoint.log). |
| Configured Vite/Next/unbundled Tauri debug build | PASS; [actual builds](evidence-06/build-checkpoint.log). Root JS407.51 kB and lazy preview40.03 kB before gzip, without warning-limit override. No release installer/bundle. |
| Configured native inspection | PASS; [actual own Windows windows](evidence-06/native-checkpoint.log), six panels × two sizes × two themes, validation/modal/wide-table and all state patterns. |
| Production-public design/shell Playwright | PASS; [19 expected,0 unexpected/skipped/flaky](evidence-06/ui-results.json); [log](evidence-06/ui-checkpoint.log). Ten preceding shell plus nine design/concurrency cases. |
| Preview Lighthouse | PASS; [two actual audits](evidence-06/audit-results.json); [log](evidence-06/lighthouse-checkpoint.log). Both accessibility1.00; zero failed weighted accessibility audits. Other scores are host/preview observations only. |

Node26.8.2/npm12.0.2/Python3.13.15/Rust1.98.1 run on Windows11 10.0.26100. Native WebView is Edg/155.0.4283.45; browser audit uses HeadlessChrome156.0.8078.4/Lighthouse13.5.0. [Environment](evidence-06/environment.json) separates native/browser/delivery evidence. API/worker probes are real; holding a real response exercises UI timing only, not server business transactions.

Final main review strengthened the existing tab test with explicit Space activation and Home/Enter selection. Application source/build/native evidence did not change. Affected test formatting, strict lint and UI typing passed; [all four desktop size/theme cases passed](evidence-06/tab-space-followup.json) with no skip/flaky result. [Follow-up log](evidence-06/tab-space-followup.log) records the actual result. The earlier complete19-case receipt is retained; unrelated DB/auth/build checks were not repeated for a test-only assertion change.

New presentation behavior has two valid configurations, missing/partial/invalid/extra rejection and actual theme/density switching. Preview profile reader covers development/test/server and missing/invalid/incompatible values. Runtime browser uses test profile; deployed server denial/HTTPS remains source/unit boundary and owner42 qualification, not a staged-server claim.

## Actual inspections and acceptance

[UI_ACCEPTANCE.md](../design/UI_ACCEPTANCE.md) defines UI06-001–016 with Given/When/Then and source/evidence limits. UX-001/UX-002 are verified for shared patterns/developer shells; complete business workflows retain future owners.

[Native receipt](evidence-06/native/inspection.json) measures actual own visible PID/title HWNDs without viewport emulation:1280×800 logical/2560×1600 physical and1024×768 logical/2048×1536 physical; DPI192/display scale2(200%). Current binary SHA256: `264e46b88027be1fd11c38039878e89bc91b88fd229cd77ad82d0e30414f369f`. Helper closes only its own apps normally. Debug WebView DB/cache/context directories stay ignored; evidence copies only selected PNGs/receipts/logs.

Native checks cover Enter, forward/backward modal Tab wrapping, Escape/return focus, visible outline, associated validation focus, actual table ArrowRight and primary-action retention. All state presets run; denied/expired body is absent. Metrics show zero root horizontal overflow, preview API calls and page errors. Public390×844/360×800 are scale1 browser emulation on actual production Next.js in light/dark, covering unchecked consent, Space, keyboard file chooser with synthetic metadata, long names, CSP/no-store, overflow and no-send/no-save feedback. Desktop browser is Vite development, supplemented by the actual bundled native app.

[Main visual receipt](evidence-06/main-visual-review.json) records exact28 current PNGs actually opened and inspected, with hashes/findings. It covers all six native patterns across required size/theme samples, both public layouts at both widths/themes and native modal/focus/evaluation/denied/conflict. Other captured files are automated evidence, not claimed as manually viewed. Screenshots show current client scroll position; long content uses ordinary vertical scrolling. Wide-table overflow is contained, Vietnamese text wraps, modal actions/focus fit and public form actions remain reachable. Native chooser button follows browser locale; application labels/hints/errors are Vietnamese.

Examples: [native company1280/light](evidence-06/native/native-Công%20ty-1280x800-light.png), [native modal1024/dark](evidence-06/native/native-dialog-1024x768-dark.png), [public browse390/light](evidence-06/browser/public-browse-390x844-light.png), [public apply360/dark](evidence-06/browser/public-apply-360x800-dark.png). [Contrast report](evidence-06/contrast-summary.json) measures painted visible control text using its own slot color/composited background; minimum4.8086:1 exceeds unchanged4.5. No disabled/non-text/screen-reader/full runtime accessibility is inferred.

## Repairs and main review

Preserved failures: [first label/public route](evidence-06/ui-first-attempt.json), [wide-table grid](evidence-06/ui-wide-table-before-grid-repair.json), [contrast parent slot](evidence-06/ui-contrast-parent-slot-attempt.json), [first Lighthouse sentinels](evidence-06/lighthouse-first/audit-results.json), [native backward focus](evidence-06/native-shift-tab-return-failure.log), [native-dialog boundary](evidence-06/native-dialog-tab-boundary-before-repair.json) and [delayed focus](evidence-06/dialog-delayed-focus-before-repair.json). Repairs are a pure RSC subpath, canonical labels, bounded grid, painted-text measurement and native modal/Fluent-button roving tabs. Delayed custom close-focus was removed; platform restoration is verified. Assertions/typing/all weighted Lighthouse checks are intact and current checkpoint re-verifies affected behavior.

Main reviewed final design/control contracts, code, hardcode classifications, current evidence/preservation and supplied-next-prompt reconciliation. UI06-001–016 have current bounded evidence; no mandatory Phase06 defect remains. [Final audit](evidence-06/final-audit.json) and [source/evidence manifest](evidence-06/final-source-evidence-manifest.json) anchor the final tree. This is main self-review; no independent PHASE_06_REVIEW.md is manufactured.

## Remaining ownership and handoff

Company API07, company desktop/real session/navigation08; positions/rubrics/candidates/stages09–12; files/PDF/facts13–16; scorer/evaluation17–20; Windows AI21–25; actual public/inbox26–29 remain UNVERIFIED at their owners. Their rights/revocation/final revisions/idempotency/files/resource cases require real integration tests, not preview states. Packaging34/40, clean offline41, HTTPS42 and final security/resources/handoff43–45 stay UNVERIFIED. No real onboarding/accessibility certification/legal approval/encryption/model-quality claim follows.

Exact next permitted separately supplied standalone prompt: `PHASE_07_COMPANY_API.md`. It is not generated or executed. Dated roadmap/ledger and fixed06/34/40/41/42 milestones remain.

Gate decision: PASS
