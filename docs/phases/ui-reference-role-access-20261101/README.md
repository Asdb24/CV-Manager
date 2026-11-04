# Staff/public reference UI and account roles

Current engineering handoff, 4 November 2026. Engineering acceptance, SAME review,
additional audit and separate seal verification have passed. Exact reviewed private
Git source delivery is verified in [the delivery receipt](delivery/README.md).
This packet does not close
a numbered product phase or qualify AI/release behavior.

The supplied 31 October source, CSS, fonts, SVGs and 64 images govern the UI.
The 1 November user instruction replaces staff-selected purposes with current
authenticated account roles. Only `shadcn-ui` is used as a design skill.

- [Screen and acceptance mapping](REQUIREMENTS.md)
- [Verification and limits](VERIFICATION.md)
- [Configuration and hardcode review](HARDCODE_REVIEW.md)
- [64-state image gallery](main/comparison/index.html)
- [Exact image measurements](main/comparison/report.projection.json)
- [Dated capture source and anomaly investigation](main/comparison/CAPTURE05_HANDOFF.md)
- [Current reference input comparison](main/comparison/current-source-closure.json)
- [Main copy provenance](main/COPY_PROVENANCE.json)
- [Supplemental copy provenance](main/SUPPLEMENT_PROVENANCE.json)

The new packet contains copies of dated observations, not retroactively rerun
evidence. JSON projections replace absolute workspace/user-home prefixes and
reserialize JSON; their records retain original hashes. Images retain exact bytes.
The original private evidence remains local context and is not guaranteed to exist
in a clone. No database, backup, runtime, model, private login fixture or secret is
part of this packet. All people and records in the UI evidence are synthetic.

## Run and build the two products

Use the locked workspace tools and validated explicit configuration/profile.
The existing staff host remains Tauri/Vite; the public host remains Next. Each
uses its own configured origin. There is no product switch or shared login realm.

```powershell
npm run dev:desktop -- --config infra/config/development.json --profile development
npm run dev:web -- --config infra/config/development.json --profile development
npm run build:desktop -- --config infra/config/test.json --profile test
npm run build:web -- --config infra/config/test.json --profile test
```

The development desktop command starts Vite. The existing native runner owns
Tauri and its scoped API/database fixtures during Windows verification. Desktop
build produces `apps/desktop/dist` and a debug, no-bundle Tauri binary. It is not
an installer or an offline release qualification.

The Next commands require a current coordinator-issued evidence context because
they physically copy admitted source/dependencies to an exclusive workspace.
Run those commands as child commands of `scripts/evidence.mjs checkpoint`, with
an authorized owner, explicit baseline settings, requirements and report. A raw
Next command without that context correctly fails `EVIDENCE_CONTEXT_REQUIRED`.
Do not reuse a historical checkpoint or refresh its baseline to make it run in
a new clone. Actual web outputs and process ownership are recorded below the new
run's private workspace; source `apps/web/.next` is not a release deliverable.

The complete labelled UI reference can also run independently of business APIs:

```powershell
npm run ui:reference:desktop -- --host 127.0.0.1 --port 5173 --strictPort
npm run ui:reference:web -- --host 127.0.0.1 --port 5174 --strictPort
npm run ui:reference:build:desktop
npm run ui:reference:build:web
```

These two ports reproduce the supplied prototype example; they are explicit
developer fixture selections. The website fixture entry is `/web.html`. Their
separate ignored outputs are below `.local/ui-reference-20261031/build/desktop`
and `website`. Live development/test hosts expose the same isolated reference at
staff `#design-preview` and public `/design-preview`; these previews do not grant
authority or supply records to actual staff/public API operations.

## Integration boundary

Actual company, position/JD/source/rubric authoring, candidate and employee-account
operations retain their existing authenticated APIs, revisions, idempotency and
privacy checks. Evaluation/assignment, comparison, reports and approved public
publication/intake/tracking lack their later-owned business implementation. Their
live views say unavailable and retain null scores; prototype fixtures cannot
invent server acceptance, candidate facts, receipts or model results. The full
reference interaction flows remain available in the labelled isolated preview.

The sole approved brand is 06 — Vành mở, with the nine supplied navigation SVGs,
Inter Vietnamese, Tabler actions and original CSS cascade. There was no new
shadcn initialization or replacement theme.
