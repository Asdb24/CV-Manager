# Exact reference UI capture

This runner captures the **64 states** in the31/10/2026 handoff against two explicitly supplied, already-running UI fixture origins. It reuses the installed Playwright selected by `--tool-root`; it does not install dependencies, start services, modify product state on a server, or write to reference inputs. It uses only the prototype's synthetic UI actions. Do not point it at real applicant/staff data or substitute it for authenticated integration tests.

The visual authority is the supplied snapshot source/CSS/assets. `shadcn-ui` is the only UI design skill under the user's current override; no shadcn initialization, theme replacement or redesign is performed by this tooling.

```powershell
node scripts/ui-reference/capture.mjs --help
```

For a future authorized capture, main supplies the two actual fixture URLs and an explicit timeout. This PowerShell example intentionally has no guessed port or executable:

```powershell
node scripts/ui-reference/capture.mjs `
  --reference-root 'C:/Users/DHTT/Downloads/Download/test/shadcn tét/output/UI_FINAL_HANDOFF_2026-10-31' `
  --desktop-url $softwareFixtureUrl `
  --website-url $websiteFixtureUrl `
  --browser-executable $snapshotChromiumExecutable `
  --tool-root 'C:/Users/DHTT/Downloads/Download/test/shadcn tét' `
  --output-dir $newExclusiveEvidenceDirectory `
  --timeout-ms $configuredTimeoutMs
```

All path arguments must be absolute. The output parent must exist; the output directory must **not** exist. Both URL origins must be distinct. Base paths/query strings are retained and the recipe's hash is applied. Supplied credentials/hash fragments in base URLs are refused. Main owns fixture readiness, source freeze, output authorization and service cleanup. This runner closes only its own browser/context and records cleanup failures; it never kills other processes or stops main's services.

The original producer uses the default Playwright headless renderer. For exact rasterization prefer the already-installed revision1248 headless shell when main selects the executable. The tool inventory also found the revision1248 Chrome binary; its Windows resource says156.0.8078.4. `browser.version()` must equal156.0.8078.4 at capture time, regardless of executable filename or package version. The reference project has Playwright1.64.1, while target currently pins1.64.0; record the actual tool path/version, never silently upgrade target.

## Outputs and outcome

- `start.json`, `browser.json`: inputs, module/executable/runner hashes, actual browser version and required environment.
- `expected/<group>/<state>.png`: all64 unmodified package image bytes, copied into the fresh output before browser launch.
- `actual/<group>/<state>.png`, `diff/<group>/<state>.png`: complete full-page render and complete diff for each successfully captured state. A state that could not be constructed is FAILED, never a fabricated image match.
- `states/01.json` through `64.json`: operations outcome, active focus/scroll/nav/tab/identity observations, font/environment checks, console/page errors, dimensions/pixel counts and PNG hashes. Later cases continue after an individual state fails.
- `failure-snapshots/`: best-effort actual page on failure, separate from a valid baseline capture.
- `report.json`: actual count, missing/failed/different/exact counts, errors, input/runner preservation and browser cleanup. Abrupt process termination can prevent this file; partial files are not a successful result.

Exit0 requires all64 captured states, identical dimensions, **zero** changed RGBA pixels, correct environment/fonts, no console/page errors, unchanged inputs/runner and successful browser cleanup. Exit1 records actual mismatch/state failures. Exit2 records setup/environment/fatal/interruption. No percentage or generous tolerance is a PASS rule. Red marks different overlapping pixels; magenta marks pixels missing from one image; white marks exact equality; grey is outside both images for crossed-size dimensions. Alpha is compared too. No region masks, clipping, crop, blur or anti-aliasing threshold.

The package itself reports13/14 base desktop build images pixel-exact and19edge pixels different on login. This historical measured difference is not waived here. This runner does not report100% unless all64 actual render comparisons are exact.

## Reuse and checks

`states.json` stores all64 source-derived transition recipes in manifest order. The CLI follows the original `capture-final-handoff.mjs`: **one context/page for the entire sequence**, with44 explicit goto+reload boundaries and20 continuations. Each continuation names the immediately preceding state; if its preparation failed, the continuation fails rather than silently reconstructing another state. Page, native focus, scroll and paint history survive at the same boundaries as the producer. No skip-link focus, navigation marker or pixels are forced to match the baseline.

`states.mjs` exports `validateManifest`, `prepareReferenceState`, `captureReferenceState` and `inspectNavigation` for an externally-owned Playwright fixture. These functions do not launch a browser or write evidence. Pass `{ producer: true }` to `prepareReferenceState` and retain the same page to replay the producer sequence; its default independent recipe mode remains available for constructing a single state and does not establish an exact sequential replay. The two wrapped settings select labels use the producer's partial label matching; other labels retain exact matching. Nav button dispatch honors `step.exact` and defaults to Playwright's partial matching: state23 explicitly preserves the producer's exact `Ứng viên` selector;24/25 explicitly preserve its nonexact review selector, whose accessible name includes badge2. Nav searches remain scoped to the software navigation landmark. All static captures use DPR1,vi-VN,light,reduced-motion:reduce and await fonts. Keep keyboard-focus captures focused; other states blur as the inspected producer does. The90ms settle delay is the producer's value, not a newly chosen operational timeout.

`pixels.mjs` exports exact `compareRgba` and `comparePngBytes`. The latter decodes whole PNGs using an existing blank browser page, so no new image dependency is needed. Canvas decoding follows the original producer's build comparison; a native rasterizer comparison remains a separate check.

```powershell
node --test scripts/ui-reference/self-test.mjs
node --check scripts/ui-reference/capture.mjs
node --check scripts/ui-reference/states.mjs
node --check scripts/ui-reference/pixels.mjs
```

Self-tests cover pixel equality, changed channels/alpha, size mismatch and absent pixels, invalid input, all64 distinct recipes, refusal of wrong manifest/browser/DPR/order, required state histories, producer continuation boundaries and select label matching. A recorded page double checks the64 recipe dispatches; it is a tool logic check only. No browser/axe/runtime success is implied. Axe4.14.0 is installed in the reference project's tool root but absent from target; this capture runner does not add it or claim a new accessibility audit.

Capture01 remains a failed exact-comparison attempt:49 EXACT,11 DIFFERENT,4 FAILED,60 actual images. The four settings-related failures and the page-history mismatch were runner defects; the corrected runner requires a new fresh capture directory. Existing differences, including the9,288-pixel skip-link regions in states19–21 and the smaller edge differences elsewhere, remain nonzero failures until an actual new comparison proves otherwise. No capture01 record or expected image is rewritten.

Capture02 remains a separate failed exact-comparison attempt:58 EXACT,4 DIFFERENT,2 FAILED,62 actual images. Its24/25 settings selection and Apply succeeded, then the runner's exact nav-button selector timed out on the badge-bearing review button. The capture03 runner corrects that selector dispatch and tests the actual24/25 recipes. The prior capture02 runner and receipts remain backed up privately; capture03 still requires actual execution. Neither nonexact locator matching nor this correction changes pixel comparison rules or waives remaining visual differences.

The private Worker B `CAPTURE_MATRIX.md`/`state-map.json` additionally list all14 implementation components, rights/empty/dialog/focus/reduced-motion checks, integration boundaries, current dependency differences and existing evidence limitations. Full UI integration with real session/API/consent/revision behavior remains required; exposing only a preview entrypoint does not complete that scope.
