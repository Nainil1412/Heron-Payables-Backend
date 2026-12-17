# Invoice upload and private document storage

## Scope and status

Brief requirement: 3. Implemented baseline identified in source on 17 December 2026. This is a functionality/acceptance plan, not a claim that every scenario below has already been tested. Consult the architecture review for gaps.

## Actors and permissions

Clerks/Admins upload; write-scoped partner keys upload through the public API.

## Workflow

1. Accept one PDF with a 10 MiB implementation limit; validate MIME type and PDF magic.
2. Generate an organisation-prefixed UUID object key and persist through the AWS SDK.
3. Create a Received invoice and extraction job with an audit entry.
4. Compensate for database failure by deleting the newly stored object.
5. Serve PDFs through an authenticated tenant/role-authorized proxy.

## Data and implementation

invoices, jobs, audit; backend/src/routes/invoices.ts; backend/src/infrastructure/object-storage.ts; frontend/src/features/invoices/UploadModal.tsx

## Interfaces

POST /api/invoices; POST /api/v1/invoices; GET /api/invoices/:id/document

## Acceptance and failure scenarios

- [ ] Test invalid MIME, fake PDF content, multiple/unknown file fields and oversized uploads.
- [ ] Ensure duplicate external references return 409 and do not retain the second object.
- [ ] Exercise storage failure, compensating-delete failure and orphan reconciliation as recovery work.
- [ ] Rate-limit uploads before expensive work; inspect buffer limits and parser isolation in the architecture review.

## Verification evidence

Historical counts are recorded in [../docs/VERIFICATION.md](../docs/VERIFICATION.md). Relevant checks live in `backend/tests` and `tests/e2e`. Re-run affected checks after implementing changes; unchecked acceptance items are not evidence of a failure or a pass.
