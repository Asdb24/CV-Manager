---
title: Scope boundaries and deferred work
version: 1.0
date_created: 2026-10-12
owner: Product authority from Phase 01 objective
tags: [scope, deferred]
---

# Deferred scope and prohibited paths

The required scope is defined in [product](PRODUCT_SPEC.md), [quality](QUALITY_ACCEPTANCE.md), [release](RELEASE_CONTRACT.md) and [AI](LOCAL_AI_CONTRACT.md). Deferral is a product decision, not a way to relabel broken active requirements or avoid a failed gate. Scope changes require a dated decision, new/updated stable acceptance and affected earlier-owner verification.

| Deferred capability | Current boundary | Future change authority |
| --- | --- | --- |
| Applicant/employer accounts and portals | Anonymous published-job browse/intake only; companies are internal records | New user-approved scope and identity/privacy design |
| Separate public-web administration portal | Staff publish/unpublish/review from connected Windows | New user-approved scope |
| OCR and DOCX resume intake | Text PDF only; scanned-only/unsupported/encrypted/malformed input gets explicit safe status | New parser/resource/privacy scope |
| Training/fine-tuning models | No model training or fine-tuning; use the two pinned pretrained GGUF models (`Qwen3.5-4B-Q4_K_M.gguf` and `d1-3B-Q8_0.gguf`) with llama.cpp `b11681` CPU inference (see [M2 local AI design](../design/M2_LOCAL_AI.md)) | New approved dataset/license/resource scope |
| Free-form local LLM generation | Schema-constrained local proposals from the two sequential GGUF models (`Qwen3.5-4B-Q4_K_M.gguf` and `d1-3B-Q8_0.gguf`) with verbatim quote verification and staff review are required now (see [M2 local AI design](../design/M2_LOCAL_AI.md)) | New separately reviewed model/resource scope |
| Email/calendar integration | No sending, calendar operations or automated outreach | Explicit user authorization and new integration scope |
| SLA, commercial offers/billing/service packages | No commercial workflows, availability promises or contractual service metrics | New product/legal authority |
| Multi-agency management UI | One agency per workspace; second synthetic agency for isolation tests only | New product/authorization scope |
| Automatic local/server synchronization | No cross-realm sync or sharing; explicit independent execution modes | New product/security/conflict design |

External AI provider APIs are PROHIBITED, not an optional deferred integration. Required local AI failure never authorizes an external fallback. Real personal datasets, paid hosting signups and public external deployment are not authorized by this phase. Final approved synthetic HTTPS qualification remains mandatory in Phase 17; absence there is STOP.

Mandatory future implementation is not deferred: public job browse/search/detail, anonymous text-PDF/contact/consent intake, connected staff publication/inbox/review, standalone/connected identity/data boundaries, genuine employee-Windows AI in both modes, canonical exact scores, five manual stages, reports, private runtimes, installer/portable and offline zero recipient technical setup. All are UNVERIFIED runtime until their primary owners execute acceptance. [The phase roadmap](../architecture/PHASE_ROADMAP.md) records ownership and exact prompt filenames; no future prompt is generated here.

## Phase 05 amendment (2026-10-14)

The separately supplied Phase 05 prompt and user roadmap choice supersede remaining 18-phase numbers. Original definitions/IDs/dated evidence above remain intact. Current owner mappings are in [ACCEPTANCE_LEDGER](ACCEPTANCE_LEDGER.md) and exact order in [PHASE_ROADMAP](../architecture/PHASE_ROADMAP.md). Release payload recipes are Phase 34, GitHub-hosted Windows x64 builds Phase 40, clean offline qualification Phase 41, approved HTTPS Phase 42, and final measurements/handoff Phases 43–45. Packaging is per-user NSIS with retained LocalAppData data and single-EXE portable with a writable local NTFS sibling workspace. No local/self-hosted recipient-PC release packaging, automatic public Release or deployment is authorized. Runtime behavior remains UNVERIFIED at its new owner.

## Rubric assistant amendment (2026-12-03)

The owner reopened free-form local generation for one place only: the rubric assistant on the position screen. Staff describe in free text what a position needs; AI 1 (`Qwen3.5-4B-Q4_K_M.gguf`, the pinned llama.cpp runtime, no external API) answers with a draft rubric that a grammar holds to 3–8 criteria of bounded text, five level descriptions and an integer weight each. The server normalises the draft (keys, weights summing to exactly 100, the sources staff chose, the current rubric's policy and declared engine) and runs the rubric quality check; nothing is stored. Staff put the draft into the rubric form, edit it and save and approve it themselves through `rubric_write_v2`; the AI never approves a rubric. Prompt `rd-v1` is pinned by [the assistant manifest](../../contracts/rubric-assistant-manifest.json), independently of the assessment prompts, and qualified by [the rubric assistant qualification](../process/RUBRIC_ASSIST_QUALIFICATION.md). Every other row of the table above is unchanged: CV assessment output stays schema-constrained with verbatim quotes, and free-form generation elsewhere remains deferred.


## Owner scope decisions (2026-12-01 and 2026-12-08)

- **Offline only (2026-12-01).** The product ships as an offline Windows desktop application.
  The public website, anonymous public applications, connected publication and inbox, the
  connected HTTPS mode and its staging qualification are dropped, not deferred: PUB-001..008,
  UX-004, SEC-006, SEC-007, the public and connected parts of SEC-003, REL-007, REL-009,
  AI-008, AI-009, the server/web part of REL-008, and phases 26–29, the connected part of 37,
  and 42. `apps/web` stays in the repository unused. A future online edition needs a new
  owner-approved scope. Narrow outbound network exceptions on explicit user action or opt-in:
  downloading the pinned AI models, checking for application updates, and clicking "Lấy thông tin
  GitHub" to read public profile and repository data of a GitHub account linked in a CV (sending
  only the account name and returned repository names, never CV text, never persisted, never
  scored; AI summarisation runs locally on the machine).
- **Full offline installer (2026-12-08).** Phases 34–36 and 40 stay required: the desktop
  supervises its own PostgreSQL and API, runs a first-run setup, and ships as a per-user NSIS
  installer and a portable build made on GitHub-hosted Windows Actions. The API keeps
  supervising the local AI process (Python, not Rust). Code signing is not done.
- **AI shipped unqualified (2026-12-08).** The owner will not label the 24 development CVs nor
  write the 12 holdout CVs, so the one-time holdout qualification of
  [AI_QUALIFICATION](../process/AI_QUALIFICATION.md) does not run. AI stays enabled, proposes
  only, and the application and README state that it has not been independently qualified. No
  accuracy figure is published.
- **Retention (2026-12-08).** Expired consent closes access as before; an admin sees the
  applications whose consent has expired and erases them permanently after confirmation. There
  is no automatic purge.
- **Licence (2026-12-08).** Project source code is MIT licensed; the two AI models keep their
  own licences (Apache-2.0 and LFM Open License v1.0).

## One-machine decision (2026-12-15)

Following the owner's decision of 2026-12-15 on the redesign proposals:

- **Dropped, not deferred.** The product stays on one offline machine: no AI worker over the LAN,
  no Tailscale or HTTPS bridge, no workstation monitoring, MachineGuid, online status or IP
  address, and no Windows notifications. Narrow user-initiated outbound reads (model downloads,
  update checks, and public GitHub lookups for an account linked in a CV—memory-only and never
  scored) are the only exceptions.
- **Permissions.** No later work may remove a permission that staff have today.
- **Position hub screen ("Trung tâm vị trí").** Put off; not started.

## Keyword queue order (2026-12-17)

The owner brought Gemini's keyword ranking module (G5) into the product for one use only: the
order in which a screening run's queued AI jobs reach the local model
(`screening.ai_queue_order`, [M2 local AI design](../design/M2_LOCAL_AI.md) item 24). Every
queued CV is still read; nothing is stored or shown.

- **Prohibited (never built).** A keyword score, rank, matched or missing list shown to staff,
  in a report, CSV or the printed report, or in any staff API response; reordering the board by
  keyword; running the AI only for the top K CVs by keyword ("chỉ chạy AI cho K hồ sơ đầu"); a
  "few keywords, review manually" label ("Ít từ khóa khớp, nên xem tay"). The first shows a
  deficiency score, the second and third filter or rank CVs by keyword.
- **Dropped from G5.** Free phrases of criterion descriptions and the JD as keywords, and fuzzy
  matching: they let place, school, family-status and student proxies into the profile and
  caused most false matches. Keywords come from the curated synonym table and criterion titles
  only.

## Rubric health and reporting proposals (2026-12-18)

Following the owner's scope decision of 2026-12-18:

- **Rubric health (approved, raw counts only).** Reports show per-criterion raw counts alongside
  the assessed sample size `N`, with `"Chưa rõ"` separated from levels 1–5 and descriptive
  observations only. No AI accuracy figure and no AI directional bias metric are computed or
  shown.
- **Fast-Pass (dropped).** Keyword-based triage and filtering are dropped because they contradict
  the [Keyword queue order (2026-12-17)](#keyword-queue-order-2026-12-17) (G5) decision against
  filtering or ranking CVs by keyword.
- **What-if sensitivity and Gap-to-Hire (deferred).** Both proposals are deferred and require a
  new owner-approved scope before any implementation.

## Feature freeze (2026-12-20)

On 2026-12-20 the owner froze feature work to stabilize the product. The last three features
allowed to finish were PR #76 (AI progress on the screening board), PR #78 (rubric health in
Reports) and PR #80 (mandatory and self-service password change), merged on 2026-12-21.

The areas below are **paused** as future development work, not dropped:

- **Assigning CV batches to staff (`FEAT-004`).** Not implemented on `main`: no migration, API route
  or screen. The permissions decision of 2026-12-15 above applies to it.
- **`apps/web` folder.** The legacy Next.js code stays in the repository, unused and outside the
  desktop installer. This does not reopen the public website or the connected mode, which stay
  dropped ([Owner scope decisions](#owner-scope-decisions-2026-12-01-and-2026-12-08)); an online
  edition needs a new owner-approved scope.

**Exception (2026-12-22).** The owner approved one more feature after the freeze: a screen after the
first-run setup that offers to add the two AI models, with a scan of the machine's drives for copies
already there. The scan reads file names, sizes and attributes only. The installer pages are in
Vietnamese since the same change.

**Exception (2026-12-22), UI redesign.** The freeze first paused the redesign (phases B and C) after
PR #77. The owner reopened it the same day as the exception above: the submitted product uses the
new interface on every screen. The change is limited to the interface; the API, permissions and
database stay as they were. Not taken from the redesign: workstation and IP views, several
machines, live updates, an AI worker, batch assignment and recruiter-only views.

**Exception (2026-12-24), version 0.1.1.** The owner asked for two small features with the fixes
collected after 0.1.0: deleting a company that never had a position, and an update offered inside the
installed application, which the person starts or leaves for later.

**Exception (2026-12-24 and 2026-12-25), version 0.1.2.** After using 0.1.0 and 0.1.1 the owner asked
for every inconvenience found to be removed, so that a person who has read no guide can use the
application, and for these additions: renewing a consent, reusing the criteria of another position,
deleting any company and any candidate, one by one or many at once, no limit on how many CVs are
loaded, and the AI on the graphics card of any computer. Left out on purpose: reading a job description
from a PDF or Word file, moving many applications to another stage at once, and renewing many consents
at once.

**Left for later from the account work (PR #72, #80):** asking for the administrator's password again
before resetting another administrator, listing the accounts whose passwords changed after a backup
when restoring it, and showing display names in messages, history and the company owner field.
