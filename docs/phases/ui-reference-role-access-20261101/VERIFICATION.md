# Actual checks and remaining limits

Main engineering verification,4November2026. This record separates dated source
observations, current source applicability, final review and delivery.

## UI and runtime

| Check | Actual result | Owning run / receipt |
|---|---|---|
| Supplied package | 204files,64images,50source pins verified | Original reference inventory; capture report pins manifests |
| Exact reference comparison |64actual/expected/diff;60exact/4different;0failed/missing | Capture05 and its complete copied gallery/report |
| Current capture input readback |84paths checked;82unchanged; only Next font aliases and root build-command aliases changed | `main/comparison/current-source-closure.json` |
| Fixture interactions/accessibility |8flows and56view/width axe/overflow observations | `main/reference-behavior/interactions.json` |
| Motion/text spacing/forced colors |21 bounded observations; navigation150ms, hover/press, reduced motion and14views320px | `main/reference-behavior/motion-spacing-forced-colors.json` |
| Representative contrast |7actual foreground/background pairs,8.01–19.08 | `main/reference-behavior/contrast.json` |
| Native employee1280×800 | Actual Tauri, DPI192/200%; login, candidate edit/Escape/focus and revision2/API/SQL history; position keyboard tabs | `20261101T144754789915Z-897e02ae50937924`; `main/native-1280x800` |
| Native employee1024×768 | Actual Tauri, DPI192/200%; login, candidate edit/Escape/focus and revision2/API/SQL history | `20261102T053058668437Z-729b43da2a9d5da1`; `main/native-1024x768` |
| Company browser |7passed; pending Esc/reopen and per-record command recovery | `20261102T055506258082Z-03ebaa57106dcc72` |
| Position/JD/rubric browser |19passed; actual authoring and three-tab navigation | `20261102T055653869069Z-aa43fd1a878c3bbd` |
| Candidate/role browser |18passed; actual purpose-free operations | `20261101T144509902462Z-7f0f6ba42b812b72` |
| Employee provisioning and conflict browser |6passed:4actual API-backed account workflows plus2controlled second-page conflict responses; draft/revision/idempotency preserved | `20261103T115849826705Z-6ecaebf025526ce1`; `corrections/main/accounts` |
| Account axe/layout |6rendered states;0violations/0incomplete and no page overflow | Same actual account run |
| Public production Next |16passed: jobs/apply/receipt/tracking×1440/1024/390/320; Inter Vietnamese loaded,0JS errors/overflow | `20261103T080526642692Z-961159b20cb2b198`; `main/public-runtime` |
| Public axe |0tagged violations; jobs color-contrast incomplete at all4widths, other12states0incomplete | Same public runtime; manual limits below |
| Additional public mobile |4passed at360×800; one jobs contrast incomplete, other3none;0violations/overflow/JS errors | `20261103T114033084255Z-c1c8a9e5105a9f98`; `main/public-mobile360` |
| Maximized Windows normal use and brand |Actual Tauri login/search/correction, Esc focus return, revision2 API+SQL attribution, approved Vành mở native icon;8screenshots; lifecycle/owned cleanup PASS | `20261104T020844407785Z-7cb0da3f8764939a`; `main/native-normal-use-20261104` |

## SQL, source and builds

| Check | Actual result / scope |
|---|---|
| Candidate SQL/API |67passed,0failed/skipped; full setup/call/teardown. Run `20261102T172133338139Z-4b3ecf37294e42e0`. |
| Worker A regression |280required unique IDs accounted/PASS:279retained actual passes plus1actual targeted rubric serialization rerun. This is a source-applicability reconciliation, not a fresh280-case command. Target `20261103T015126160883Z-3b9917e25d552c2a`. |
| Worker B role/business |80unique IDs/PASS:78retained actual passes plus2actual targeted resource-policy reruns. Target `20261103T015204068223Z-96194d13f17dfd12`. Source/AST/dependency closure and original failures retained. |
| Python/types/style |398actual unit cases at corrected bafa source; strict mypy131files, desktop/UI test TS and ESLint passed. Correct source-folder Ruff/format and affected UI Prettier passed. `main/current-checks-20261104` retains exact command scopes and failed overbroad scan. |
| Reviewer correction checks |6actual React duplicate-refresh cases with synthetic transport;13actual ASGI readiness/denial cases;6account browser cases above. `corrections` records scope, raw hashes and original failures. |
| Node state/quality tests |Session-state, presentation and quality-CI tests passed. |
| Workspace admission |43passed including genuine count/byte boundary/refusal cases.100877dependency files/865790638bytes; central maximum110000files and unchanged2147483648byte cap. |
| Frozen migrations |Current head0040_staff_role_business;113frozen files checked. No applied bytes edited. |
| Write guard |434syntax sites/399distinct exact exceptions passed; no broad waiver. |
| npm production audit |0vulnerabilities; current locked dependencies. |
| Client/runtime checks |Generated OpenAPI/TS drift and negative probes; actual owned API/worker liveness, unavailable readiness, strict ports and cleanup passed in `20261102T180811295869Z-254ca004a85c8469`. |
| Compose configuration |Actual valid and missing-secret checks passed in `20261102T175923328048Z-d256d316661608cc`. |
| Combined build |Vite, Next and Tauri compiled successfully, root exit0, but parent timed out waiting an MSVC auxiliary. Run `20261102T180535339215Z-f86c5fdbd9f87dc2` remains lifecycleFAIL. |
| Tauri affected lifecycle |Fresh debug binary/exit0/no source drift/whole tree exited; run `20261102T181608169513Z-3f218d21c4731cb0` PASS. No release/installer claim. |
| Separate desktop build |`build:desktop` actual Vite+Tauri fresh outputs, exit0/source unchanged/tree exited; run `20261103T082059877939Z-acfe7cfe836a6878` PASS; `main/build-desktop`. |
| Current native brand build |Fresh actual Vite+Tauri build at6507049c;exit0/no source drift/whole tree exited. `20261104T020811093875Z-786d3f8d3c96381b`; `main/native-brand-build-20261104`. |
| Separate web build |`build:web` actual production Next, exit0/source unchanged/tree exited; run `20261103T111842937011Z-a9b4d19810eaeffe` PASS; `main/build-web`. |
| Scoped candidate export |Published Phase11 parent920f2e1 plus explicit UI/role overlay: actual385unitPASS,453auth tests collect, guard434/399PASS. Module origins point inside export. Collection is not SQL execution. `main/candidate-checks`. |

Current source is
`6507049cf272dd99d5db5f804425ff47ccb9d0f33cd1b3aa744b27d1e82eb50c`.
The four source-map changes after corrected bafa are the explicit native icon
configuration, SVG, ICO and README. The PNG is separately byte-pinned because
the source protocol excludes PNG. No React/Python/business authority changed.
`main/native-normal-use-20261104/CURRENTNESS_AND_READBACK.json` records the exact
delta. Older385-case and f529 build records remain dated observations; they are
not presented as new execution. Evidence-only packet files do not change source.
The SAME reviewer approved candidate05 and8metadata files at exact hashes. New
seal/publication metadata requires its own exact addendum review before delivery;
exported tests and content approval alone do not establish remote delivery.

## Disclosed failures and boundaries

Capture05 raw outcome remains NOT_EXACT_OR_INCOMPLETE. States19–21 each differ
by9288pixels; state46 differs by6pixels. Those actual PNGs equal the dated
untouched-source replay. State30 is exact in primary05 but one underline pixel
reappears in a paired replay on the same unchanged target build. Measured
geometry/styles agree; the low-level raster cause remains unproven. There is no
mask/blur/crop/tolerance waiver and no100% match claim.

The four production jobs axe color-contrast results are incomplete, not passes.
Seven representative contrast measurements and visual inspection do not resolve
every textured/pseudo-element combination. Full screen-reader coverage, every
focus/hover/error state and whole-product AA/AAA conformance remain unverified.
Actual native proof covers the declared employee candidate/position workflows;
browser account/race tests do not become native proof of every administrator flow.

The original interrupted B fixture database failed cleanup identity admission
because it lacked an Alembic revision. It remains stopped/undeleted; no guard was
weakened. Successful requalification uses a different explicitly owned synthetic
cluster. No original development database was recreated or labelled historical
populated data. Earlier failed tests/timeouts and the unapplied failed0040 fixture
remain preserved. The later rubric correction concerns DRAFT selection semantics;
an earlier explanation based only on qualification was incorrect and is not used.

Public harness01 failed Windows multiprocessing entrypoint admission;02 failed
because the private scanner lacked the actual page's CSP nonce. Those failures
remain. The corrected scanner uses the existing nonce and does not relax product
CSP. Public harness03's interrupted creator has no terminal receipt. A separate
successful16-case run supplies actual runtime proof. The first separate web build
returned0 but lost its coordinator before an end receipt; it remains interrupted,
and a new exclusive run above supplies the complete lifecycle. No run was reopened.

Two raw-index stat incidents are preserved separately. For incident02 the cause
is UNASSIGNED. Exact staged entries, staged flags and all1634debug entry flags
were compared before restoring the already-preserved original index bytes.
Original HEAD/index and657 external-baseline records remain required; no baseline
was refreshed. The older Phase07 artifact loss stays disclosed and accepted only
under its dated supplement.

Final main self-review, SAME Curie CLOSED/PASS NO BUG, additional audit PASS and
separate pre/post-seal verifiers have completed. Owning final run
20261104T023428200832Z-b6ec98baf25be2a4 executed398unit/guard/frozen/packet checks
at current source before sealing. Selected copies and explicit local-archive limits
are in main/final-seal-20261104. Reviewed PRIVATE source delivery is now verified
in the actual C1 receipt below; the separate metadata follow-up remote readback
is recorded outside the engineering seal. The bounded current pointer is PASS.

The first maximized normal-use run timed out after a visible save, before its
API/SQL readback and graceful cleanup receipts. It remains FAIL. The new run above
completed readback, finish and owned cleanup; it did not reopen the old run.
The first icon build exited0 but failed source-currentness because main added
the icon README during compilation. The following build kept source unchanged
and passed. Icon generation wrote all files before a cp1252 console-print error;
their original SVG/generator hashes and successful build/native use are recorded.
The new artifacts disclose these limits and preserve all original records.

## Actual private source delivery

Exact reviewed C1 commit`1b935e68e006d96b37baaa102ae1554327c87a20` and branch`codex/ui-reference-role-access` were
read back from the verified private repository, with fresh post-push identity/private
metadata and shared HEAD/index/staged preservation. The separate [delivery receipt](delivery/README.md)
records actual results. This metadata follow-up grants no new product/AI/release
behavior; its final remote readback remains separate from the sealed engineering run.
