# Email notifications

## Scope and status

Brief requirement: 13. Implemented baseline identified in source on 17 December 2026. This is a functionality/acceptance plan, not a claim that every scenario below has already been tested. Consult the architecture review for gaps.

## Actors and permissions

Approvers, submitters and organisation Admins receive workflow-specific messages.

## Workflow

1. Queue emails for pending approval assignments, including reassignment.
2. Notify the submitting Clerk on rejection or hold with the reason.
3. Notify organisation Admins when supplier bank data changes.
4. Send text messages through local Mailpit for development; retry background failures.

## Data and implementation

users, jobs; backend/src/services/invoices.service.ts; backend/src/routes/admin.ts; backend/src/worker.ts

## Interfaces

No public send-email endpoint; automatic workflow side effects

## Acceptance and failure scenarios

- [ ] Assert recipients belong to the same organisation and content contains no IBAN or key secret.
- [ ] Verify Mailpit delivery, not merely job creation.
- [ ] Test SMTP downtime and at-least-once duplicate behavior after worker crashes.
- [ ] Production SMTP credentials/TLS, delivery monitoring and retention must be configured for the chosen deployment.

## Verification evidence

Historical counts are recorded in [../docs/VERIFICATION.md](../docs/VERIFICATION.md). Relevant checks live in `backend/tests` and `tests/e2e`. Re-run affected checks after implementing changes; unchecked acceptance items are not evidence of a failure or a pass.
