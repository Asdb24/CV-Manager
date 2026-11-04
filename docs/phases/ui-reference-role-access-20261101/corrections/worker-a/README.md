# Worker A — stale duplicate suggestion correction

The candidate workspace retained old private suggestions after focus refreshed the selected record/list. Refresh now hides previous suggestions immediately and reloads duplicates under the same read-slot/session/selection guard. Empty responses replace old suggestions. A duplicate-only transport failure leaves suggestions empty and preserves unsaved edits; authority failures retain fail-closed clearing. Selected-person withdrawal clears private views/editor. No permission, automatic merge, score or backend change.

Changed source: `apps/desktop/src/candidates/workspace.tsx`. New tests: `tests/ui/candidate-duplicate-refresh.fixture.tsx` and `tests/ui/candidate-duplicate-refresh.spec.ts`. Exact hashes and cleanup are in [handoff.json](handoff.json).

[Before-fix auditor observation](before-fix-observation.json), [source patch](workspace.patch), [actual six-case results](regression-results.json), [static checks](static-checks.json), [SHA-256 manifest](SHA256_MANIFEST.json).

Six actual component/browser cases PASS: empty refresh; failed refresh; selected-person withdrawal; late selection reply; late session reply; authority-denied refresh. First two preserve an unsaved draft while private suggestions disappear. Final run: no errors/skips/retries, exit0, unchanged owned files. Desktop/candidate TypeScript, affected ESLint and Prettier PASS. Earlier static failures and initial6PASS are retained privately.

Actual React/Chromium with synthetic transport only, no DB/API/listening services/native verification. Runner completed, browser closed, runner/immediate children absent. Main owns integrated checks and SAME reviewer/auditor recheck; no final-review/gate claim.

Original280 packet/manifest and all covered bytes rechecked unchanged. This is separate correction evidence. Original paths in JSON are **LOCAL_CONTEXT_ONLY** with original hashes and explicit projection transforms, not promised published links. No credentials, runtime configuration, DB, model or personal CV included. Product/tests FROZEN for main integration/recheck.
