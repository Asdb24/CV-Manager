# Phase09 verification

Date:2026-10-18. Owner/run:`docs/verification-runs/phase-09/20261018T063113772107Z-4f1a759db3e958e5`. Source:`ce3bfc838173d74ca78b3201a4b282dbca169224886c460953944c01842617a8`.

Actual commands and raw setup/call/teardown reports are in [sealed report](../verification-runs/phase-09/20261018T063113772107Z-4f1a759db3e958e5/report.md); the source-bound
[acceptance definition](../../infra/verification/phase09.json) requires all declared IDs.

| Command | Actual result |
| --- | --- |
| prerequisites |0, completed; whole owned tree exited |
| preservation-pre |0, completed; whole owned tree exited |
| format |0, completed; whole owned tree exited |
| lint |0, completed; whole owned tree exited |
| strict-types |0, completed; whole owned tree exited |
| helper-types |0, completed; whole owned tree exited |
| generated-clients |0, completed; whole owned tree exited |
| foundation |0, completed; whole owned tree exited |
| auth-position |0, completed; whole owned tree exited |
| postgres-regression |0, completed; whole owned tree exited |
| migration-lifecycle |0, completed; whole owned tree exited |
| migration-graph |0, completed; whole owned tree exited |
| writer-inventory |0, completed; whole owned tree exited |
| writer-guards |0, completed; whole owned tree exited |
| documents |0, completed; whole owned tree exited |
| archive |0, completed; whole owned tree exited |
| preservation-post |0, completed; whole owned tree exited |

Pytest groups remain separate: {"foundation": 104, "auth-position": 71, "postgres-regression": 94, "writer-guards": 18}. None was skipped, xfailed, xpassed or retried
in this run. Required failure rejections are passing test assertions, not successful AI observations.
The real socket case uses the configured loopback host and no environment proxy. Server-realm
TestClient cases exercise actual API/DB authority, not deployed HTTPS. All data is synthetic.

The actual runtime plans observed: active-page: position_pkey; literal-search: no index node observed. Substring search filters
scoped rows; source/evidence retain exact SQL, role/RLS readback and EXPLAIN ANALYZE/BUFFERS JSON.
An available index is not proof that the planner selected it; no planner forcing was used.
The current helper adds complete legacy0-4 DB fixture history solely to prove unchanged bindings
after a new JD. No model, file parser or new scoring engine is executed by that fixture.

One reviewer `01a14d9a-ebdc-7cc3-9bc2-c7057777aaee` closed the exact source after main checks/self-review; separate fresh
pre/post-seal verification and [fresh additional verifier](../../.local/verification/completions/20261018T063113772107Z-4f1a759db3e958e5/phase09-fresh-postseal-exit.json) passed. Read
[current status](PHASE_09_STATUS.md) for preserved failures and later-owned limits.

Gate decision: PASS
