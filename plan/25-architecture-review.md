# Agent-assisted architecture review and remediation

Reviewed 17 December 2026 by independent backend/operations and frontend/functionality agents, coordinated against the supplied assignment. Initial review was read-only; the user subsequently requested completing confirmed gaps and adding/running tests. The review found that historical passing counts did not establish exhaustive compliance.

## Required functionality and reliability findings

| Priority | Finding | Remediation / evidence | Verification gate |
|---|---|---|---|
| P1 | Unfenced worker claims permit stale consumers to overwrite a reclaimed job | Claim-token ownership checks and transactional state fencing in `backend/src/jobs/ownership.ts` and `backend/src/worker.ts`; migration 002 | Ownership-loss unit tests and real claim/reclaim checks |
| P1 | Existing database volumes have no upgrade path | Versioned SQL/checksummed ledger and exclusive migration lock in `backend/src/migrate.ts`; startup migration service | Fresh and existing-volume migration runs, idempotency and failure tests |
| P1 | Lost live events during disconnect can leave stale views | Shared reconnect/status hook and draft-aware invoice refresh | Reconnect and peer-edit browser tests |
| P2 | Zero/supplier/category confidence not consistently visible | Explicit confidence summary and zero-safe rendering | Mocked zero/missing confidence cases |
| P2 | Personal timezone UI accessible only through Admin Settings | Shared personal timezone form reachable by every role | Role-aware UI and API checks |
| P2 | Modal lacks focus containment/restoration | Shared modal keyboard/focus lifecycle | Keyboard-only browser checks |
| P2 | Own-save event can produce a false stale banner | Version-aware reconciliation and own-save suppression | Own-save and concurrent-peer update checks |
| P2 | Upload limiter runs after memory buffering | Organisation quota checked before Multer | Exhausted quota beats malformed multipart parsing |
| P2 | Webhook response may stream indefinitely after headers | Bounded request helper closes response and enforces total deadline | Header/response/timeout tests |
| P2 | Worker shutdown may be killed before a safe drain | Bounded drain, child cancellation, connection shutdown; 75-second Compose grace | Stop/restart worker during work and confirm recovery |
| P2 | Static emulator storage settings impede production AWS use | Optional endpoint/credentials, provider-chain support and explicit path-style setting; create only on confirmed missing bucket | Missing/forbidden/unavailable storage unit cases |
| P2 | SSE opening rate does not cap concurrent connections; early failures may leak subscribers | Redis atomic per-user leases, early cleanup, bounded output and session revalidation; unit and real HTTP integration checks passed | Lease/cleanup/backpressure tests and cross-replica checks |

## Operational and maintainability work

- A process heartbeat is liveness, not proof of healthy dependencies or advancing work. Track readiness, queue age and dead-letter alerts separately.
- Define and enforce retention for sessions, completed jobs, deliveries, exports and orphan objects before production. Audit retention requires a deliberate policy.
- Add tenant-qualified foreign keys where practical as defense in depth; current request checks remain essential.
- Narrow broad `any` response types and introduce URL/deep-link routing when justified; these do not change the prescribed runtime stack.
- An immutable external audit sink, independent penetration test, production deployment and clean Ubuntu 24.04 x86_64 run are separate release evidence.

## Status rules

Source remediation does not count as verified until its gate passes. The final run results belong in `docs/VERIFICATION.md` and the requirement matrix. Optional enhancements remain in 24-optional-enhancements.md. No financial decisions or payment transfers are delegated to runtime AI agents.
