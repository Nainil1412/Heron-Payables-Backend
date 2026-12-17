# Invoice lifecycle and approvals

## Scope and status

Brief requirement: 5. Implemented baseline identified in source on 17 December 2026. This is a functionality/acceptance plan, not a claim that every scenario below has already been tested. Consult the architecture review for gaps.

## Actors and permissions

Clerks/Admins submit; eligible assigned users decide; Admins reassign.

## Workflow

1. Received or On hold → submit after required fields, exchange rate and eligible approver checks.
2. Snapshot the first matching rule and conversion; create the current approval pool.
3. Require different people and exclude the submitter; reject duplicate/stale decisions.
4. Approve when the required count is reached; hold/reject requires a reason.
5. Resubmitting a held invoice re-evaluates rules and resets current approvals while preserving decision audit.
6. Admin reassignment preserves completed approvals and replaces only the pending pool.

## Data and implementation

invoices, approvals, approval_rules, audit, jobs; backend/src/services/invoices.service.ts; backend/src/validation/invoice.schemas.ts

## Interfaces

POST /api/invoices/:id/actions with submit/approve/hold/reject/reassign

## Acceptance and failure scenarios

- [ ] Use a transaction and invoice row lock for every decision.
- [ ] Test concurrent distinct approvals, insufficient eligible users and Admin self-approval.
- [ ] Rejected and Paid are final; scheduling/payment have separate Admin/API permissions.
- [ ] Persist actor, reasons and transitions atomically with queued notifications/events.

## Verification evidence

Historical counts are recorded in [../docs/VERIFICATION.md](../docs/VERIFICATION.md). Relevant checks live in `backend/tests` and `tests/e2e`. Re-run affected checks after implementing changes; unchecked acceptance items are not evidence of a failure or a pass.
