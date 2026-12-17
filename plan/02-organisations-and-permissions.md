# Organisation isolation and role permissions

## Scope and status

Brief requirement: cross-cutting. Implemented baseline identified in source on 17 December 2026. This is a functionality/acceptance plan, not a claim that every scenario below has already been tested. Consult the architecture review for gaps.

## Actors and permissions

Every actor belongs to one organisation; partner keys are organisation-scoped.

## Workflow

1. Authenticate before resolving resources.
2. Take org_id from the actor, never from a writable request field.
3. Apply tenant predicates to invoices, suppliers, rules, keys, rates, webhooks, exports and audit.
4. Clerks/Admins see organisation invoices; Approvers see current assignments and their historical decisions.

## Data and implementation

organisations and tenant-owned tables; backend/src/middleware/auth.ts; backend/src/services/invoices.service.ts; backend/src/routes/admin.ts

## Interfaces

All authenticated routes, document downloads, export downloads and SSE subscriptions

## Acceptance and failure scenarios

- [ ] Attempt cross-tenant IDs for reads, edits, documents, history and downloads.
- [ ] Test historical Approver access after hold/resubmission or reassignment.
- [ ] Treat hidden navigation as convenience; enforce permissions server-side.
- [ ] Review composite tenant foreign keys and permission-sensitive background jobs in the gap assessment.

## Verification evidence

Historical counts are recorded in [../docs/VERIFICATION.md](../docs/VERIFICATION.md). Relevant checks live in `backend/tests` and `tests/e2e`. Re-run affected checks after implementing changes; unchecked acceptance items are not evidence of a failure or a pass.
