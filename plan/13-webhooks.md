# Webhooks, signatures and delivery history

## Scope and status

Brief requirement: 12. Implemented baseline identified in source on 17 December 2026. This is a functionality/acceptance plan, not a claim that every scenario below has already been tested. Consult the architecture review for gaps.

## Actors and permissions

Admin configures destinations; worker delivers supported events.

## Workflow

1. Validate a public HTTPS URL and reject unsafe credentials, ports and non-public IPs.
2. Store an encrypted signing secret; show it once.
3. Queue supported status_changed/approved/paid events after business commit.
4. Sign timestamp plus raw JSON body; keep stable event IDs across retries.
5. Resolve/check DNS and pin the destination on every delivery; do not follow redirects.
6. Record outcomes and retry failed work with backoff.

## Data and implementation

webhooks, webhook_deliveries, jobs; backend/src/security/cryptography.ts; backend/src/worker.ts; frontend/src/features/integrations/Webhooks.tsx

## Interfaces

GET/POST /api/manage/webhooks; DELETE /api/manage/webhooks/:id; GET /api/manage/deliveries

## Acceptance and failure scenarios

- [ ] Test private, metadata, mapped IPv6, mixed-DNS and unsafe URL cases.
- [ ] Verify signatures and document consumer deduplication/timestamp freshness.
- [ ] Test receiver timeout, non-2xx response, disablement and crash between send and acknowledgment.
- [ ] Dedicated replay from a delivery record is optional; generic failed-job retry is a different capability.

## Verification evidence

Historical counts are recorded in [../docs/VERIFICATION.md](../docs/VERIFICATION.md). Relevant checks live in `backend/tests` and `tests/e2e`. Re-run affected checks after implementing changes; unchecked acceptance items are not evidence of a failure or a pass.
