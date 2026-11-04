# UIROLE-CURIE-R1 readiness metadata correction

Company readiness now lists `database`, `staff_authentication` and `current_account_role`. Its comment states that anonymous readiness cannot establish current authenticated account-role authority. The correction changes only the dependency label and comment in `packages/foundation/src/cv_foundation/database.py`; [exact patch](readiness.patch) and [source freeze/pins](SOURCE_FREEZE.json) are included.

Actual targeted results:13 ASGI tests passed,0 failed,0 skipped. Ruff lint and formatting passed. Strict mypy passed for34 source files after including API/foundation source paths. The first installed-module typing-discovery failure remains in the [command results](CHECK_RESULTS.json) and logs. [Actual pytest XML](raw/pytest.junit.xml) retains every case/status/timing; only its machine hostname was removed. This is development JUnit evidence, not a cv-evidence seal or reconstructed raw lifecycle.

The tests verify503/ready=false/company-unavailable with no configured database, plus12 negative combinations across staff capabilities, current session, role access and company list. Missing proof, an untrusted synthetic bearer and a client role claim remain401/AUTH_DENIED; readiness grants no authenticated authority, issues no session cookie and does not change after denial. No database, service, listening port or browser was started.

[Original finding context](FINDING_CONTEXT.json) and [transformation provenance](PROVENANCE.json) retain the original reviewer observation. Private paths are explicitly local-context identifiers. Existing0040/protected10 bytes and every old80 manifest entry match; the old80 bundle and its cleanup refusal were not changed. This targeted correction adds no SQL/live-business proof, readiness flag or availability claim.

[SHA256 manifest](SHA256SUMS.txt) covers every other packet file. Source is held for SAME Curie recheck; finding closure, final review, main guard/acceptance and delivery remain with their owners. Candidate607 is not approved or delivered by this handoff.
