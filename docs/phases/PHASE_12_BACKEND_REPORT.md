# Phase 12 backend checkpoint scope

This checkpoint runs before desktop implementation. Its acceptance declaration is `docs/verification/phase-12/BACKEND_ACCEPTANCE.json`. The run identifies the exact tracked, dirty and untracked source inputs, test identities, command exits, environment and unchanged external historical baseline.

The owned suite uses real loopback HTTP, fixture TLS for the server realm, and an isolated PostgreSQL cluster containing synthetic data. It covers separate applications and definition pins, the complete manual stage table, current authority and final transaction expiry, lost responses, duplicate and competing commands, restore and erasure limits, and forward upgrade from populated 0040. The empty lifecycle targets 0040 and verifies the frozen refusal of a base downgrade. Existing company, position, candidate and role-business tests are executed as separate bounded regression commands.

The run also executes configuration and evidence-verifier regression tests, generated-client regeneration checks with stale-output negatives, typing, lint, the migration graph and frozen-byte check, the reviewed write guard and pre/post preservation checks. The separate backend verifier reads normalized executed test results and the required database readback artifacts. Both generic and backend verifiers run before and after sealing.

Actual command and test outcomes are recorded in `outcome.json`, the command receipts and raw reports inside this exclusive run. The external completion receipts identify the source digest, run and seal stage. The current pointer records the accepted checkpoint only after those receipts agree.

Phase 12 additionally requires actual desktop workflows, current integrated acceptance and self-review, one distinct tester-reviewer, final evidence verification and reviewed private Git delivery. Those gates are recorded separately in the Phase 12 status.
