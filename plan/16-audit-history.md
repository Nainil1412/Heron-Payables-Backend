# Audit history and historical navigation

## Scope and status

Brief requirement: 15. Implemented baseline identified in source on 17 December 2026. This is a functionality/acceptance plan, not a claim that every scenario below has already been tested. Consult the architecture review for gaps.

## Actors and permissions

Admins inspect organisation audit; invoice viewers see authorized invoice activity.

## Workflow

1. Append actor/key identity, action, entity and UTC timestamp to meaningful mutations.
2. Store appropriate before/after data while redacting bank values, passwords and key material.
3. Record invoice transitions and preserve historical decisions after approval pools reset.
4. Page backward through organisation and invoice history using tenant-scoped IDs.

## Data and implementation

audit; backend/src/infrastructure/database.ts; backend/src/routes/admin.ts; backend/src/routes/invoices.ts; frontend/src/features/audit/Audit.tsx

## Interfaces

GET /api/manage/audit?type=...&before=...; GET /api/invoices/:id/history?before=...

## Acceptance and failure scenarios

- [ ] Test API-key actor identity, history ordering and tenant isolation.
- [ ] Test no secret disclosure in audit JSON.
- [ ] Check write/audit atomicity for each mutating endpoint rather than assuming all use the same transaction.
- [ ] Application append-only behavior is not tamper-proof storage against database administrators.

## Verification evidence

Historical counts are recorded in [../docs/VERIFICATION.md](../docs/VERIFICATION.md). Relevant checks live in `backend/tests` and `tests/e2e`. Re-run affected checks after implementing changes; unchecked acceptance items are not evidence of a failure or a pass.
