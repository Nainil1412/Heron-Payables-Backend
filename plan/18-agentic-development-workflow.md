# Agent-assisted architecture and implementation workflow

## Review roles used for this request

1. Coordinator: inventories requirements, integrates evidence and owns the plan index.
2. Architecture reviewer: independently reads backend, worker, database and deployment boundaries.
3. Functionality reviewer: independently reads frontend/shared validation, feature flows and coverage.

Review agents are read-only. Their findings are consolidated in the architecture-review file. No production agents, external model calls or AI payment approvals are introduced.

## Future change workflow

- Choose one plan and a bounded acceptance criterion.
- Capture current behavior and relevant source evidence.
- Have a reviewer analyze concurrency, tenant access and recovery impacts independently.
- Assign non-overlapping implementation ownership if multiple agents are explicitly authorized.
- Keep shared contracts and financial invariants under coordinator review.
- Run targeted unit/integration tests, then browser scenarios when UI or flow behavior changes.
- Reconcile conflicting findings against source/tests; do not resolve by majority vote.
- Update the plan, evidence and release notes only after checks succeed.

## Completion gate

A task is complete when implementation, acceptance checks, security boundaries, migration/recovery behavior and documentation agree. Report tests that were not run. Human authorization remains necessary for bank transfers or external submission actions outside the agreed scope.
