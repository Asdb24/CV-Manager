# Requirement-to-evidence mapping

Scope: the full supplied 31 October UI handoff, plus purpose-free current staff
roles. Completion remains unproven until the final reviews, verifier and private
delivery receipts are attached. A prototype observation proves its own fixture
behavior; it does not prove a missing business API.

## Fourteen screens

| Screen | Current implementation | Evidence / integration boundary |
|---|---|---|
| Staff overview | `packages/ui/src/reference/Workspace.tsx`; live `apps/desktop/src/main.tsx` | Full-width one-column work table; supplied fixture counts in preview only. Capture05 overview states and bounding boxes. Live overview does not invent evaluations/counts. |
| Candidates | Shared Workspace and `apps/desktop/src/candidates` | Fixture search/filter/selection, actual authenticated list/search and policy redaction. Candidate SQL/API67, business browser18, both native sizes. |
| Candidate profile | Shared RecruitmentDetails; live candidates/detail and reference-profile CSS | Correct-person evidence; actual revision/history, consent/source, edit and privacy lifecycle. Native correction creates revision2 with API/SQL readback. |
| Review | Shared Workspace review and `apps/desktop/src/unavailable-views.tsx` | All supplied tabs/evidence/dialog states; approved/incomplete/focus images retain disclosed skip-link differences. Live score/AI unavailable/null. |
| Positions | Shared RecruitmentDetails; `apps/desktop/src/positions/reference-details.tsx` | Search, master/detail and Description/Criteria/Applicants tabs; Backend/QA no-rubric states retained. Actual JD/source/rubric authoring browser19 and A30position cases. |
| Companies | Shared Workspace; `apps/desktop/src/companies/workspace.tsx` | Actual CRUD/history/revision/idempotency. Seven browser tests include close/reopen pending writes and per-record recovery. A company21 cases. |
| Compare | Shared Workspace detailed score table | Weighted contributions, difference filter and correct-person excerpt links; removed explanatory section remains absent. Keyboard horizontal-table scrolling tested. Live comparison unavailable. |
| Reports | Shared Workspace | Labelled sample CSV download; no prototype data is sent to real report APIs. Live reporting unavailable. |
| Settings | Shared fixture settings; `apps/desktop/src/accounts` | Actual server access metadata, administrator employee creation and restrictions. Four account browser cases at1280/1024; six axe states. Preview role toggles are isolated simulations. |
| Login | Shared Login; real `companies/login.tsx` and DesktopAccess | Actual configured-realm login, no default identity. Sample password visibility remains preview-only. Actual employee native and browser login evidence. |
| Public jobs | Shared Website; `apps/web/app/PublicViews.tsx` | Complete fixture search/filter/detail; actual public Next renders truthful unavailable publication. Four production widths. |
| Public apply | Shared PublicPages and separate Next host | Fixture required fields/local PDF/consent/selected-or-general job flow. Live intake unavailable; no fake upload success. Four production widths. |
| Public receipt | Shared PublicPages | Entered fixture name/job and real sample download. Live receipt unavailable before server acceptance. Four production widths. |
| Public tracking | Shared PublicPages | Correct/incorrect fixture capability states. Live lookup unavailable and no private result disclosure. Four production widths. |

All64 named states, viewport dimensions, producer actions, hashes and exact pixel
counts are enumerated in [the comparison report](main/comparison/report.projection.json)
and can be opened in [the image gallery](main/comparison/index.html). None is
missing or silently omitted. Dated raster differences remain visible.

## Supplied acceptance conditions

| Requirement | Evidence and conclusion |
|---|---|
| Separate staff/public entrypoints, addresses and builds | Existing Tauri/Vite and Next preserved; two independent reference Vite entries; actual separate product build commands/readbacks. No product switch. |
| Selected logo and nine icons | Supplied BrandAssets/brand-selection and SVGs copied with source pins; headers/favicons and actual Windows titlebar now use Vành mở. Fresh build/native normal-use packet pins the SVG/ICO/PNG and retains the old icon unchanged. |
| Typography, copy, spacing, radii/shadows, dither | Exact source reuse;64 full image comparisons without masking/cropping/tolerance. Current Next font/runtime16 verifies Inter Vietnamese and no JS/overflow errors.60exact/4different is retained. |
| Overview table full width, removed tools absent | Source and capture observation; no old right-hand tools column. |
| Navigation150ms, hover/press, reduced motion | Actual motion/geometry observations in `main/reference-behavior/motion-spacing-forced-colors.json`; mobile marker fractional offset disclosed. |
| Comparison and position detail requirements | Capture states and eight interaction flows; correct candidate/criterion excerpts, weighted table, tabs, search and selected state retained. |
| Tabs underline, hover/focus | Original shared CSS; image/keyboard/motion checks. One underline pixel can vary on the same build; cause remains unproven. |
| Public search→apply→receipt→download→correct/incorrect tracking | Actual isolated fixture interaction report; general intake retains no position. These are not live backend claims. |
| Keyboard, labels, required, dialog Escape/focus, locking | Fixture interaction checks; actual accounts4cases; actual Tauri candidate workflows at both sizes; real company pending/Escape regression7cases. |
| Responsive1440/1024/390/320 and no page overflow | Reference56view/width combinations; production Next16; accounts1280/1024. Requested baseline captures1440×1000 and390×844/DPR1 retained. |
| Axe and contrast | Bounded reference scans, seven representative pairs8.01–19.08, accounts six states zero violations/incomplete, public16 zero violations with four jobs color-contrast incomplete. No whole-product AA/AAA certification. |
| Actual Windows renderer | Tauri1280×800 and1024×768, DPI192/200%, actual employee login/candidate correction/history, keyboard and focus. Chrome is not substituted for Windows proof. |
| Types/build/no JS errors | Strict TS/mypy/Ruff/format and actual product builds; observed UI flows recorded no JS errors. Build lifecycle failures remain separate records. |
| Results/screenshots/diffs/run commands | This packet and README; raw hashes/projection transforms recorded; no invented percentage. |

## Account-role amendment

| Requirement | Source and actual checks |
|---|---|
| Remove purpose UI, parameters, permission metadata and grants endpoint | Staff DTOs/routes/generated client and active desktop adapters are purpose-free. Obsolete request fields422, retired route404; contract/generated-client drift and B actual SQL/HTTP matrix. Historical purpose provenance remains immutable. |
| Server-confirmed admin/recruiter access; no hidden default | `/staff/v1/access` verifies session/agency/role and returns permissions/assignable roles/constraints; actual account browser and A/B auth/business cases. |
| Administrator provisions employee; employee cannot elevate/manage | Actual create→employee login and restricted settings; no employee GETusers. Forged/revoked/wrong-realm/agency/final-commit cases in A280/B80 matrix. |
| Revision, idempotency, final transaction checks | Actual SQL/API serialization and negative cases; same-scope pending commands survive Escape; session/identity generation invalidates stale replies. |
| Privacy/source/consent/history remains | B80 includes actual withdrawal/expiry/redaction/replay/current policy checks; candidate67; no score fabricated. |
| Forward upgrade valid data/refusal, no historical merge | Frozen0039/0040 and B18upgrade/refusal plus4legacy cases. Original development DB was not reset/recreated. New fixtures are explicitly synthetic. |
| Required team and final audits | Main+A Popper+B Fermat implemented/checked; same Curie final review and one extra user-requested audit still required. |

Final gate additionally requires main self-review, independent pre/post-seal
verification, exact reviewed candidate closure and private remote SHA/branch
readback. These pending items are not inferred from the tables above.

The4November correction supplement adds6duplicate-refresh component cases,
6account browser cases including second-page conflict recovery,13ASGI readiness
cases and a complete maximized Windows correction/readback. Existing full product
limits and all earlier dated size-specific records remain as declared. See the
current VERIFICATION record for exact sources, scopes and retained failures.
