# Restricted SQL write-limit verification — open

Worker A's source self-audit identified a gap between the central HTTP field
limits and caller-supplied limits accepted by the candidate SQL write function in
frozen migration0036. Source text supports a possible write-admission difference;
it does not prove that a hostile transaction committed or that HTTP reads fail.
The earlier23-case development run used trusted limits and does not close this
specific concern.

The same worker prepared a six-case isolated synthetic diagnostic, including
normal HTTP/SQL controls, committed-state and audit readback, and subsequent
HTTP behavior. It was not executed. Automatic review rejected that request with
the stated reason "possible cybersecurity risk" before a diagnostic runtime was
started. Its private prepared scripts and digest packet remain under the existing
Phase11 Worker A namespace; no result is fabricated from preparation or source
inspection.

This rejected diagnostic is not routed to another worker or executed by main.
No new agent identity is substituted. The original development database is not
used, no applied migration is edited and no historical baseline is refreshed.
Ordinary candidate UI checks continue only within their independently authorized
synthetic fixtures; they cannot stand in for the missing SQL verification.

The concern remains OPEN/UNREPRODUCED. Any repair needs a forward migration,
authoritative versioned limits shared by SQL/HTTP, preserved history and policy
command compatibility, plus the required actual regression evidence through an
approved verification capability. Neither a proposed cap definition nor normal
UI success closes the missing condition. No Phase11 PASS, independent-review
closure or Git-delivery acceptance follows from this note.
