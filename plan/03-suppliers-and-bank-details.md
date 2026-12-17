# Suppliers and protected bank details

## Scope and status

Brief requirement: 2. Implemented baseline identified in source on 17 December 2026. This is a functionality/acceptance plan, not a claim that every scenario below has already been tested. Consult the architecture review for gaps.

## Actors and permissions

Clerks/Admins create and edit suppliers; only Admins reveal a bank account while arranging payment.

## Workflow

1. Collect name and IBAN; validate checksum and normalize whitespace/case.
2. Encrypt IBAN with authenticated encryption before persistence; return no bank value in ordinary supplier responses.
3. Use supplier version checks for concurrent edits.
4. Permit bank reveal only for an Approved/Scheduled invoice linked to that supplier; audit the reveal.
5. Queue notifications to organisation Admins when bank details are created or changed.

## Data and implementation

suppliers, audit, jobs; backend/src/routes/admin.ts; backend/src/security/cryptography.ts; frontend/src/features/suppliers/Suppliers.tsx

## Interfaces

GET/POST /api/manage/suppliers; PATCH /api/manage/suppliers/:id; GET /api/manage/suppliers/:id/bank?invoice_id=...

## Acceptance and failure scenarios

- [ ] Reject invalid IBAN and stale versions.
- [ ] Verify Clerk responses and audit snapshots contain no plaintext bank values.
- [ ] Verify mismatched supplier/invoice and cross-tenant reveals fail.
- [ ] Verify actual bank-change notification delivery to Mailpit; plan production encryption-key rotation.

## Verification evidence

Historical counts are recorded in [../docs/VERIFICATION.md](../docs/VERIFICATION.md). Relevant checks live in `backend/tests` and `tests/e2e`. Re-run affected checks after implementing changes; unchecked acceptance items are not evidence of a failure or a pass.
