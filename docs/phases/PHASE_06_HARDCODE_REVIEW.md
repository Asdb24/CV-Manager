# Phase 06 hardcode review

Date: 2026-10-14. Main reviewed changed active call paths and the [candidate scan](evidence-06/hardcode-candidates.txt). This is a manually classified bounded review, not a regex claim of zero hardcode across the repository. Backend, applied migration, model, auth and generated-client bytes remain unchanged; [preservation evidence](evidence-06/predecessor-preservation.json) records the comparison.

| Category / source | Classification and owner | Disposition / evidence |
| --- | --- | --- |
| Desktop/public health origins and request timeouts | Operational; central config projection/validated Next build environment | Retain explicit profile/settings and missing/invalid rejection. Pending guards use owned AbortControllers; no new URL/timeout/sample fallback. Actual API/proxy/unavailable/stale cases pass. |
| Web preview profile and desktop developer entry | Central component/profile configuration | Profile reader explicitly admits development/test/server; server route denies preview and missing/invalid profile fails. Desktop entry is development/test only. Pure probes and current test-profile rendering pass; deployed server/HTTPS qualification stays42. |
| Theme/density choices/defaults | Central validated presentation preference;06 | System/comfortable grants no identity/realm. Two valid light/comfortable and dark/compact configurations work; missing/partial/invalid/extra keys fail. Actual theme/density controls are exercised. |
| Colors, typography, spacing/radii, control sizes,880 px table and1100/767 px breakpoints | Shared design definitions;06 | Central CSS/Fluent aliases, not operational limits/per-page palettes. Recorded visible control text minimum4.8086:1. Actual layout/focus/overflow checks pass. |
| State labels, errors, canonical Vietnamese wording | Presentation/state definitions;06 | Examples cannot authenticate/send/save/upload/score/change stage. Denied/expired body unmounts. Security/scoring/state authority stays unchanged. |
| Names/locations/descriptions, synthetic credentials, `.invalid` email and PDF metadata | Explicit synthetic fixtures;06 | Isolated, labeled mẫu/tổng hợp. No live account, CV/contact dataset, score or consent is seeded. File input reads filename only; preview network observations are empty. |
| ARIA IDs, roles and CSS/DOM selectors | Control protocol definitions;06 | Associated labels/panels/errors, one roving tab stop, native modal. No hidden sentinels/audit exclusions. Keyboard/Lighthouse assertions remain enabled. |
| Required1280×800/1024×768/390×844/360×800, loop counts and contrast threshold | User acceptance fixtures / engineering checks | Explicit test definitions, not production policy. Actual native200% scale measured separately; browser mobile scale1 is labeled emulation. |
| Loopback CDP, ephemeral port, Tauri virtual origin, debug binary/workspace and unique WebView context | Owned native development context | OS allocates port; root derived; target/title match project build/config. Inspection origins are platform protocol, not app-server fallback. Only own PID/title is measured/closed. Context DB/cache stays ignored and is not copied. |
| Win32 DPI/window-message constants and `.exe`/debug convention | Native platform/test protocol | Platform APIs/project build; no personal workstation path or recipient credential/process handling. Actual owned HWND/DPI/shutdown checks pass. |
| Wait factors/pauses and log capacity | Bounded developer checks derived from central timeout/validated quality manifest | No business speed/progress promise. Recorder stops at first nonzero command; all final eight exits are zero. |
| Repo/ref/tool versions/licenses/output paths | Delivery/evidence metadata | Approved repo is documented only, never app-server URL. Six official control modules exact-pinned; retained npm versions unchanged. Removed dialog/tab attempts stay in inventory/history. No Phase06 commit/push/dispatch is required. |

Manual inspection covered UIProvider, controls, every preview/fixture, state/preference/profile readers, desktop entry/health, public route/health/config, central styling, native/audit/task helpers and new tests. Preview has no fetch/client, durable storage, shell/SQL or business mutation path. Existing genuine health actions use current central settings and generated/proxy clients.

No identity/tenant/consent/scoring invariant, applied migration, golden fixture, model pin or security assertion became a bypass switch. Typing/lint/audit requirements were not weakened. [Commands](evidence-06/commands.json), [UI results](evidence-06/ui-results.json), [native receipt](evidence-06/native/inspection.json), [contrast](evidence-06/contrast-summary.json) and [main visual review](evidence-06/main-visual-review.json) support these classifications.

Future API rights/revocation/revisions/files/resources remain UNVERIFIED with ledger owners. Main self-review found no unresolved Phase06-owned operational literal or mandatory hardcode defect.

Gate decision: PASS
