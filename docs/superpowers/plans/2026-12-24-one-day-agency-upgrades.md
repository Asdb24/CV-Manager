# One-Day Agency Upgrades (Combo A) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` or `superpowers:executing-plans` to implement this plan task-by-task. Work inside `C:\Users\DHTT\Downloads\Download\cv-1day-upgrades` on branch `gemini/1day-agency-upgrades` (from `origin/main` `97eec7ef`, v0.1.1). After EACH feature passes local checks (`node --test`, `tsc --noEmit`, `eslint`, `prettier --check`), a fresh read-only Verifier subagent audits its diff for hardcode, spaghetti code, duplication, oversized files, and spec/UX compliance before advancing. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver three zero-migration, agency-focused workflow upgrades on CV Manager v0.1.1 — (1) Client-Ready Shortlist Dossier Print/PDF with Blind mode, (2) Evidence-Backed Printable Interview Kit, and (3) Approved Rubric Template Cloner — with clean modular architecture and first-time-usable Vietnamese UX.

**Architecture:** Each feature follows the codebase's established separation between pure Node-testable TypeScript domain models (type-only imports, zero React/DOM dependencies), small single-responsibility React UI components using `@cv/ui/components/ui/*` primitives and existing print CSS (`apps/desktop/src/applications/print.css`), and minimal wiring in existing screens. Zero database migrations, zero backend changes, zero raw `fetch` calls.

**Tech Stack:** TypeScript 5.9, React 19, Vite 8, `@cv/ui` (Radix/shadcn primitives), `@cv/api-client`, Node 26 built-in `node:test`, ESLint 10, Prettier 3.

**Spec:** User-approved Combo A decisions from `/grill-me` (2026-12-24) + project UX/UI simplicity rule + `docs/product/DEFERRED_SCOPE.md`.

## Global Constraints

- **Offline single-machine v0.1.1:** Zero cloud calls, zero external AI APIs, zero database migrations, zero backend changes.
- **No hardcode / no spaghetti / no monoliths:** Every new file has one clear responsibility (aim ≤ 260 lines per file); reuse `blindAlias`/`withoutName`/`candidateName` (`applications/blind.ts`), `confirmedRecord`/`mandatoryRule` (`applications/review/report-model.ts`), `confirmedLevel`/`confirmedFacts`/`widestCriteria` (`compare/model.ts`), `NOTE_LABELS`/`spanRange` (`applications/timeline.ts`), `integrityLabel` (`applications/integrity.ts`), `formatTimestamp`/`recommendationLabel` (`format.ts`), and `print.css`.
- **First-time UX simplicity:** Minimum clicks to finish (1 click for Shortlist print, 1 click for Interview Kit print, 2 dropdowns + 1 button for Clone Rubric); plain, concise Vietnamese labels; zero unnecessary modals or verbose explanations.
- **Strict scoring & privacy invariants:** Never present AI proposals as confirmed scores; never count `Chưa rõ` (`null`) as `0`; when blind mode is active, replace every candidate name with `blindAlias` and scrub occurrences of real names from evidence/notes via `withoutName`; Clone Rubric MUST clear foreign `source_ids` and bind `jd_id` to the target position's own JD.
- **Per-feature verification gate:** After each feature, run `node --test`, `tsc --noEmit`, `eslint`, and `prettier --check` in a loop until zero errors, then dispatch a read-only Verifier subagent to review the feature diff before moving on.

## Review Focus

1. **Shortlist blind-mode PII leak in evidence/reasons:** When "Ẩn tên ứng viên" is enabled (either via global `blindOn` or the Shortlist toggle), every candidate name MUST become `blindAlias(application_id)` AND any occurrence of that candidate's real name inside cited CV facts or override reasons MUST be scrubbed via `withoutName(...)` before rendering to print. _(Pinned in Task 1 & Task 2.)_
2. **Shortlist with unassessed applications or `Chưa rõ` criteria:** Unassessed candidates must clearly show `"Chưa chấm"` and `Chưa rõ` criteria must show `"Chưa rõ"` (never `"0"` or AI estimate as an official total), while collecting `Chưa rõ` items cleanly into "Điểm cần hỏi thêm khi phỏng vấn". _(Pinned in Task 1.)_
3. **Interview Kit when no AI proposal, no timeline, or no integrity report exists:** Building an Interview Kit on a freshly scored manual-only application (no AI, unreadable/empty timeline, zero integrity hints) must still render cleanly with `Chưa rõ` criteria sorted by exact weight descending and neutral empty-state messages rather than crashing or printing empty tables. _(Pinned in Task 3 & Task 4.)_
4. **Interview Kit prompt-injection safety & blind redaction:** Integrity hints in the Interview Kit must never print raw `INSTRUCTION_LINE` excerpts verbatim as instructions (show neutral code label + page + safe hint only), and when `blindOn` is true, candidate names inside AI text, facts, and timeline labels must be scrubbed with `redact`. _(Pinned in Task 3.)_
5. **Clone Rubric cross-position safety & draft protection:** Cloning an approved rubric from another position MUST deep-clone criteria/levels/mandatory/policy, strip all foreign `source_ids` to `[]`, set `jd_id` to the target position's approved JD (never the source position's `jd_id`), filter out archived/draft-only rubrics so only `status === "approved"` rubrics appear as templates, and never auto-save or auto-approve. _(Pinned in Task 5 & Task 6.)_

---

## File Structure

### Feature 1 — Client-Ready Shortlist Dossier (`apps/desktop/src/compare/`)

- Create: `apps/desktop/src/compare/shortlist-model.ts` — Pure builder (`buildShortlistDossier`, `shortlistDocumentTitle`) transforming compared columns into a client-ready printable dossier with blind-mode scrubbing.
- Create: `apps/desktop/src/compare/shortlist-print.tsx` — Compact header control (1-click `"Xuất Shortlist"` button + simple `"Ẩn tên"` checkbox synced with `blindOn`) + `createPortal` print sheet reusing `../applications/print.css`.
- Modify: `apps/desktop/src/compare/page.tsx` — Mount `<ShortlistPrintControls />` in the `Comparison` header when `sameRubric(state.contexts)` is ready.
- Test: `tests/shortlist-model.mjs`

### Feature 2 — Printable Interview Kit (`apps/desktop/src/applications/review/`)

- Create: `apps/desktop/src/applications/review/interview-kit-model.ts` — Pure builder (`buildInterviewKit`, `interviewKitTitle`) merging `Chưa rõ`/failed mandatory criteria (weight-sorted), timeline notes (`GAP`/`OVERLAP`/`SHORT_SPELLS`), neutral integrity hints, and clearly labeled AI verify/question prompts.
- Create: `apps/desktop/src/applications/review/interview-kit-print.tsx` — 1-click `"Phiếu phỏng vấn"` button right beside `ReportPrintButton` + `createPortal` print sheet reusing `../print.css`.
- Modify: `apps/desktop/src/applications/review/review-header.tsx` & `apps/desktop/src/applications/review.tsx` — Pass `timelineReport` to `ReviewHeader` and render `<InterviewKitButton />`.
- Test: `tests/interview-kit-model.mjs`

### Feature 3 — Clone Approved Rubric Template (`apps/desktop/src/positions/`)

- Create: `apps/desktop/src/positions/rubric-clone.ts` — Pure clone helper (`cloneApprovedRubric`, `approvedRubricsOf`, `cloneTitle`) stripping foreign `source_ids` and binding target `jd_id` cleanly.
- Create: `apps/desktop/src/positions/rubric-clone-dialog.tsx` — Minimal 2-dropdown dialog (`Công ty` → `Bộ tiêu chí đã duyệt`) with live criteria count/weight preview and 1 action button (`Điền vào biểu mẫu`).
- Modify: `apps/desktop/src/positions/use-position-draft.ts`, `apps/desktop/src/positions/authoring-view.tsx`, `apps/desktop/src/positions/workspace.tsx` — Add `applyClonedRubric(next: Definition)` and mount `"Dùng mẫu bộ tiêu chí"` button right beside `"Soạn bộ tiêu chí mới"`.
- Test: `tests/rubric-clone.mjs`

---

### Task 1: Pure Shortlist Dossier Model (`shortlist-model.ts`)

**Files:**

- Create: `apps/desktop/src/compare/shortlist-model.ts`
- Test: `tests/shortlist-model.mjs`

**Interfaces:**

- Consumes: `confirmedLevel`, `confirmedFacts`, `widestCriteria`, `levelSpread` from `./model`; `confirmedRecord`, `mandatoryRule`, `MANDATORY_STATE_LABELS` from `../applications/review/report-model`; `blindAlias`, `withoutName` from `../applications/blind`.
- Produces:
  - `export type ShortlistCandidateInput = { context: AssessmentContext; realName: string | null; fallbackName: string; stageLabel: string };`
  - `export type ShortlistLabels = { factText: (fact: Fact) => string; recommendation: (value: string) => string; time: (value: string) => string };`
  - `export type ShortlistDossier = { positionTitle: string; companyName: string | null; rubricLabel: string; anonymous: boolean; printedAt: string; candidates: ShortlistCandidateSummary[]; criteria: ShortlistCriterionRow[]; followUpQuestions: ShortlistFollowUp[]; notes: readonly string[] };`
  - `export function buildShortlistDossier(input: { positionTitle: string; companyName: string | null; anonymous: boolean; printedAt: string; candidates: readonly ShortlistCandidateInput[] }, labels: ShortlistLabels): ShortlistDossier;`
  - `export function shortlistDocumentTitle(dossier: ShortlistDossier): string;`

- [ ] **Step 1: Write failing unit tests in `tests/shortlist-model.mjs`**
  - Verify confirmed totals & recommendations are preserved verbatim from server records (never AI estimates, never `0` for `Chưa rõ`).
  - Verify `anonymous: true` replaces candidate names with `blindAlias(application_id)` AND scrubs real names from cited CV facts and follow-up text via `withoutName`.
  - Verify criteria rated `Chưa rõ` (`null`) populate `followUpQuestions` per candidate, and `widest` flag marks criteria with maximum spread.
  - Verify unassessed candidate shows `"Chưa chấm"` cleanly.
- [ ] **Step 2: Run `node --test tests/shortlist-model.mjs` to verify failure.**
- [ ] **Step 3: Implement `apps/desktop/src/compare/shortlist-model.ts`.**
- [ ] **Step 4: Run `node --test tests/shortlist-model.mjs` to verify pass.**

### Task 2: Shortlist Print UI & Compare Page Wiring + Verifier Gate 1

**Files:**

- Create: `apps/desktop/src/compare/shortlist-print.tsx`
- Modify: `apps/desktop/src/compare/page.tsx`

**Interfaces:**

- Consumes: `buildShortlistDossier`, `shortlistDocumentTitle`, `AssessmentContext`, `ReportRow`, `formatTimestamp`, `recommendationLabel`, `factText`, `../applications/print.css`.
- Produces: `export function ShortlistPrintControls({ positionTitle, companyName, contexts, rows, blindOn }: ...)`

- [ ] **Step 1: Implement `apps/desktop/src/compare/shortlist-print.tsx`** (1-click `"Xuất Shortlist"` button + simple `"Ẩn tên ứng viên"` checkbox locked ON when global `blindOn` is true; prints clean `createPortal(<ShortlistSheet />, document.body)` via `window.print()`).
- [ ] **Step 2: Mount `<ShortlistPrintControls />` in `apps/desktop/src/compare/page.tsx`** header when `positionId && state.kind === "ready" && rows.kind === "ready" && !foreignRows(...) && sameRubric(state.contexts)`.
- [ ] **Step 3: Run check loop (`node --test tests/shortlist-model.mjs`, `tsc --noEmit`, `eslint`, `prettier --check`) and fix until 0 errors.**
- [ ] **Step 4: Invoke fresh read-only Verifier subagent (`research`) to audit Feature 1 diff; fix any finding and re-verify before committing Feature 1.**

---

### Task 3: Pure Interview Kit Model (`interview-kit-model.ts`)

**Files:**

- Create: `apps/desktop/src/applications/review/interview-kit-model.ts`
- Test: `tests/interview-kit-model.mjs`

**Interfaces:**

- Consumes: `AssessmentContext`, `confirmedRecord`, `mandatoryRule`, `MANDATORY_STATE_LABELS` (`./report-model`), `TimelineReport`, `NOTE_LABELS`, `spanRange` (`../timeline`), `IntegrityReport`, `integrityLabel` (`../integrity`).
- Produces:
  - `export type InterviewKit = { candidate: string; position: string; company: string; stage: string; rubric: string; savedSummary: string; printedAt: string; unknownCriteria: InterviewCriterionPrompt[]; mandatoryAlerts: InterviewMandatoryAlert[]; timelineChecks: InterviewTimelinePrompt[]; cvChecks: InterviewCvCheck[]; aiVerifyItems: string[]; aiQuestions: string[]; notes: readonly string[] };`
  - `export function buildInterviewKit(input: { candidateName: string; positionTitle: string; companyName: string; stageLabel: string; context: AssessmentContext; timeline: TimelineReport | null; integrity: IntegrityReport | null; printedAt: string }, labels: { recommendation: (v: string) => string; time: (v: string) => string; redact: (s: string) => string }): InterviewKit;`
  - `export function interviewKitTitle(kit: InterviewKit): string;`

- [ ] **Step 1: Write failing unit tests in `tests/interview-kit-model.mjs`**
  - Verify `Chưa rõ` criteria are sorted by exact weight descending (comparing integer hundredths / rational value, never lexicographical string order!) and carry criterion evidence guidance.
  - Verify mandatory `fail` / `unknown` rules populate `mandatoryAlerts`.
  - Verify timeline `notes` (`GAP`, `OVERLAP`, `SHORT_SPELLS`) map via `NOTE_LABELS` and redact candidate names.
  - Verify integrity hints include neutral `integrityLabel(item.code)` + page number ONLY (never dumping raw `INSTRUCTION_LINE` excerpt text as instructions).
  - Verify AI `verify_items_vi` and `interview_questions_vi` are included when proposal matches `rubric_id`, redacted via `labels.redact`, and omitted cleanly when proposal is null or stale.
- [ ] **Step 2: Run `node --test tests/interview-kit-model.mjs` to verify failure.**
- [ ] **Step 3: Implement `apps/desktop/src/applications/review/interview-kit-model.ts`.**
- [ ] **Step 4: Run `node --test tests/interview-kit-model.mjs` to verify pass.**

### Task 4: Interview Kit Print UI & Review Header Wiring + Verifier Gate 2

**Files:**

- Create: `apps/desktop/src/applications/review/interview-kit-print.tsx`
- Modify: `apps/desktop/src/applications/review/review-header.tsx`
- Modify: `apps/desktop/src/applications/review.tsx`

**Interfaces:**

- Consumes: `buildInterviewKit`, `interviewKitTitle`, `AssessmentRepository`, `useRedact`, `TimelineReport`, `IntegrityReport`, `../print.css`.
- Produces: `export function InterviewKitButton({ session, applicationId, candidateName, positionTitle, companyName, stageLabel, timelineReport, integrityReport }: ...)`

- [ ] **Step 1: Implement `apps/desktop/src/applications/review/interview-kit-print.tsx`** (1-click `"Phiếu phỏng vấn"` button; fetches latest `AssessmentRepository.context`, builds kit with current `timelineReport`, `integrityReport`, and `useRedact()`, prints cleanly via `createPortal` + `window.print()`).
- [ ] **Step 2: Wire `timelineReport` prop in `review.tsx` → `ReviewHeader` and render `<InterviewKitButton />` beside `<ReportPrintButton />`.**
- [ ] **Step 3: Run check loop (`node --test tests/interview-kit-model.mjs`, `tsc --noEmit`, `eslint`, `prettier --check`) until 0 errors.**
- [ ] **Step 4: Invoke fresh read-only Verifier subagent (`research`) to audit Feature 2 diff; fix any finding and re-verify before committing Feature 2.**

---

### Task 5: Pure Rubric Clone Helper (`rubric-clone.ts`)

**Files:**

- Create: `apps/desktop/src/positions/rubric-clone.ts`
- Test: `tests/rubric-clone.mjs`

**Interfaces:**

- Consumes: `Definition`, `Rubric` from `@cv/api-client/position`.
- Produces:
  - `export function approvedRubricsOf(rubrics: readonly Rubric[]): Rubric[];`
  - `export function cloneTitle(sourceTitle: string, maxChars: number): string;`
  - `export function cloneApprovedRubric(source: Rubric, options: { targetJdId: string; maxTitleChars?: number }): Definition;`

- [ ] **Step 1: Write failing unit tests in `tests/rubric-clone.mjs`**
  - Verify `approvedRubricsOf` returns only `status === "approved"` rubrics sorted newest version first.
  - Verify `cloneApprovedRubric` deep-clones criteria, weights, 5 level anchors, duration rules, mandatory rules, and policy intervals WITHOUT mutating the source rubric.
  - Verify EVERY cloned criterion has `source_ids: []` (zero foreign source leakage) and `jd_id === options.targetJdId` (never the foreign `jd_id`).
  - Verify `cloneTitle` appends `" (bản sao)"` cleanly within `maxTitleChars` without doubling `" (bản sao) (bản sao)"`.
- [ ] **Step 2: Run `node --test tests/rubric-clone.mjs` to verify failure.**
- [ ] **Step 3: Implement `apps/desktop/src/positions/rubric-clone.ts`.**
- [ ] **Step 4: Run `node --test tests/rubric-clone.mjs` to verify pass.**

### Task 6: Clone Rubric Dialog & Positions Wiring + Verifier Gate 3

**Files:**

- Create: `apps/desktop/src/positions/rubric-clone-dialog.tsx`
- Modify: `apps/desktop/src/positions/use-position-draft.ts`
- Modify: `apps/desktop/src/positions/authoring-view.tsx`
- Modify: `apps/desktop/src/positions/workspace.tsx`

**Interfaces:**

- Consumes: `cloneApprovedRubric`, `approvedRubricsOf`, `CompanyRepository` (`@cv/api-client/company`), `fetchPositionPage` (`./workspace-commands`), `session.client().GET("/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions")`, `@cv/ui/components/ui/{dialog,select,button,badge}`.
- Produces:
  - `applyClonedRubric(next: Definition)` on `usePositionDraft`.
  - `export function RubricCloneDialog({ open, onClose, session, defaultCompanyId, currentPositionId, targetJdId, maxTitleChars, onApply }: ...)`

- [ ] **Step 1: Implement `apps/desktop/src/positions/rubric-clone-dialog.tsx`** (ultra-simple dialog: pick Company [pre-selected to current company!] → pick Position → pick Approved Rubric [auto-picks newest approved!] → short preview of criteria count + total weight + 1-line note _"Nguồn căn cứ của vị trí cũ sẽ được xóa để bạn chọn nguồn của vị trí này."_ → click **"Điền vào biểu mẫu"**).
- [ ] **Step 2: Wire `applyClonedRubric` in `use-position-draft.ts`, pass to `authoring-view.tsx` & `workspace.tsx`, and place `"Dùng mẫu bộ tiêu chí"` button cleanly beside `"Soạn bộ tiêu chí mới"`.**
- [ ] **Step 3: Run check loop (`node --test tests/rubric-clone.mjs`, `tsc --noEmit`, `eslint`, `prettier --check`) until 0 errors.**
- [ ] **Step 4: Invoke fresh read-only Verifier subagent (`research`) to audit Feature 3 diff; fix any finding and re-verify before committing Feature 3.**

---

### Task 7: Final Full Verification Loop & Whole-Branch Audit

- [ ] Run ALL unit tests (`tests/shortlist-model.mjs`, `tests/interview-kit-model.mjs`, `tests/rubric-clone.mjs`, plus affected existing tests: `tests/report-print.mjs`, `tests/ui-compare.mjs`, `tests/blind-view.mjs`, `tests/timeline-view.mjs`, `tests/integrity-labels.mjs`, `tests/ui-positions-screens.mjs`, `tests/ui-review-screens.mjs`).
- [ ] Run `tsc --noEmit` on `packages/api-client`, `packages/ui`, `apps/desktop`.
- [ ] Run `eslint` on `apps/desktop` and `prettier --check` on all touched files.
- [ ] Verify `git status` is clean in `cv-1day-upgrades` and zero changes occurred in `do an cn`.
