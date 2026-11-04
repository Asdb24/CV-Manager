# Configuration and authority review

Main active-call-path review,3November2026; final reviewer acceptance pending.
This is a classified source review supplemented by actual tests, not a regex
cleanliness certificate.

| Source category | Classification and evidence |
|---|---|
| Account identity and permissions | `DesktopAccess` obtains the actual configured instance, then authenticates before staff context. StaffAccounts reads `/staff/v1/access`, matches all identity fields, and clears a mismatched session. No default account, agency, purpose or admin identity. |
| Role choices and limits | `admin`/`recruiter` are existing canonical permission definitions. Actual choices, permissions, page/staff/password/login limits come from validated server metadata. UI cannot grant authority. Server SQL rechecks membership, role and activity at final commit. |
| Pending account/company commands | Random idempotency key is a transport identifier, not business authority. Pending data is held in session-scoped memory; realm/origin/instance/tenant/user/session/role/generation changes purge it. Passwords are cleared after a definite outcome; uncertain create retains only the original pending request for exact retry. No localStorage/sessionStorage credential cache. |
| Operational addresses/configuration | Actual desktop/web/API origins, realm and request timing come from central validated profile/settings. Explicit test fixture ports and paths are owned evidence inputs. Missing incompatible settings fail clearly. No outage or administrative fallback. |
| Purpose-shaped search hits | Applied migration SQL and immutable legacy PolicyDefinition/provenance retain historical fields. Current PolicyActivate requires candidate-role-v2 and rejects obsolete candidate purpose fields. Unused historical PurposeGrant/GrantRecord types do not register an endpoint or confer staff rights. Current routes/DTOs/desktop operations are purpose-free. |
| Privacy/scoring invariants | Existing source/consent/retention/erasure/resource policies and final transaction guards remain. Null/unavailable scores do not become0. Models remain STOP and are not acquired for core/UI work. |
| Fixture identities/counts/URLs | The exact six people/three jobs, labels/counts and local capability examples belong only to the supplied labelled reference preview/tests. Live unavailable views do not use them as staff/public backend responses. Source/API fixtures are synthetic and separate from the original development database. |
| UI constants | Brand paths, sourced typography/spacing/motion/token values and golden fixtures are required visual definitions. The150ms navigation duration and original producer90ms settle value are sourced UI/capture definitions, not invented operational service limits. |
| Fonts/dependencies | Locked Inter Vietnamese and JetBrains Mono assets; narrow Next loader aliases point to the installed locked packages. No remote font fetch or runtime model dependency. Vendored shadcn stylesheet retains source checksum/license. |
| Evidence write guard | Exact source/helper fingerprints and AST call identities; current main guard434syntax sites/399distinct exceptions passed. No blanket directory waiver. A delivered subset must independently pass the guard against its actual exported source. |

Historical applied migrations and657 external-baseline records remain protected.
Index-stat incidents are disclosed independently; equal staged entries did not
justify silently refreshing a raw-index baseline. No destructive restore, schema
stamp, historical evidence overwrite, broad staging or unreviewed payload upload
is justified by this review.
