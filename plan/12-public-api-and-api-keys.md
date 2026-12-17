# Partner API, keys and OpenAPI

## Scope and status

Brief requirement: 11. Implemented baseline identified in source on 17 December 2026. This is a functionality/acceptance plan, not a claim that every scenario below has already been tested. Consult the architecture review for gaps.

## Actors and permissions

Admin manages keys; partner access is read-only or read-write.

## Workflow

1. Create a random key; reveal once and store only its hash and non-secret prefix.
2. Scope every key to one organisation; enforce read/write permissions on each public route.
3. Provide invoice list/detail, multipart upload with optional unique external reference, and Scheduled payment recording.
4. Preserve state/changed-since/limit/cursor query parameters; normalize timestamp offsets.
5. Apply the shared Redis limit of 120 requests/minute/key; return 429 and Retry-After.
6. Publish the checked-in OpenAPI contract and serve it through the application.

## Data and implementation

api_keys, invoices; backend/src/app.ts; backend/src/middleware/auth.ts; docs/openapi.json; frontend/src/features/integrations/Keys.tsx

## Interfaces

/api/v1/invoices; /api/v1/invoices/:id; /api/v1/invoices/:id/payment; /api/manage/keys; /api/openapi.json

## Acceptance and failure scenarios

- [ ] Test revocation, read-only mutations, tenant isolation, external-reference duplication and actor-key auditing.
- [ ] Test public filter preservation, offset timestamps and cursor tampering.
- [ ] Payment retries on final state are refused; document this rather than promising general idempotency.
- [ ] Review upload tenant-field privacy and synchronization behavior during simultaneous writes.

## Verification evidence

Historical counts are recorded in [../docs/VERIFICATION.md](../docs/VERIFICATION.md). Relevant checks live in `backend/tests` and `tests/e2e`. Re-run affected checks after implementing changes; unchecked acceptance items are not evidence of a failure or a pass.
