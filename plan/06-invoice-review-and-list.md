# Invoice review, search, list and document detail

## Scope and status

Brief requirement: 4, 9. Implemented baseline identified in source on 17 December 2026. This is a functionality/acceptance plan, not a claim that every scenario below has already been tested. Consult the architecture review for gaps.

## Actors and permissions

Clerks/Admins edit Received/On hold invoices; Approvers receive a scoped read/decision view.

## Workflow

1. List by tenant/visibility with state, supplier, approver and date filters, sorting and signed keyset cursors.
2. Display extraction status, overdue indicators, original document, amounts, approvals and history.
3. Link a supplier and correct invoice fields using shared controls and inline errors.
4. Validate subtotal + tax = total, currency/date/terms and invoice version on the server.
5. Keep unsaved corrections on conflict; offer an explicit reload instead of overwriting another edit.

## Data and implementation

invoices, suppliers, approvals, audit; backend/src/routes/invoices.ts; backend/src/services/invoices.service.ts; frontend/src/features/invoices

## Interfaces

GET /api/invoices; GET/PATCH /api/invoices/:id; GET /api/invoices/:id/history; GET /api/invoices/:id/document

## Acceptance and failure scenarios

- [ ] Page tied and missing sort values in both directions exactly once.
- [ ] Reject altered or query-mismatched cursors and SQL-injection filter inputs.
- [ ] Test edits after submission/terminal states and stale concurrent versions.
- [ ] Document original-currency sort semantics; verify custom validation never relies on native popups.

## Verification evidence

Historical counts are recorded in [../docs/VERIFICATION.md](../docs/VERIFICATION.md). Relevant checks live in `backend/tests` and `tests/e2e`. Re-run affected checks after implementing changes; unchecked acceptance items are not evidence of a failure or a pass.
