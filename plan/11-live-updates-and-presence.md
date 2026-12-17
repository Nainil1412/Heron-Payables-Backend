# Live updates, viewer presence and edit conflicts

## Scope and status

Brief requirement: 10. Implemented baseline identified in source on 17 December 2026. This is a functionality/acceptance plan, not a claim that every scenario below has already been tested. Consult the architecture review for gaps.

## Actors and permissions

Authenticated users receive only events for invoices they may view.

## Workflow

1. Publish committed changes through the durable event job to an organisation Redis channel.
2. Subscribe via SSE on either API replica; update list/detail without a page reload.
3. Maintain expiring presence entries for invoice viewers and remove connections on close.
4. Validate invoice visibility for Approvers and terminate expired/revoked sessions.
5. Protect edits/actions with a required version; never silently replace an unsaved draft.

## Data and implementation

sessions, Redis pub/sub and sorted sets, jobs; backend/src/app.ts; frontend/src/app/App.tsx; frontend/src/features/invoices/InvoiceDetail.tsx

## Interfaces

GET /api/events; optional invoice_id query

## Acceptance and failure scenarios

- [ ] Test events across both API replicas and reconnect behavior.
- [ ] Test unauthorized subscriptions, historical visibility, revocation and dropped-browser expiry.
- [ ] Separate duplicate notifications from duplicate business mutations.
- [ ] Presence timing/duplicate connections and stale-draft behavior need dedicated deterministic scenarios beyond aggregate test counts.

## Verification evidence

Historical counts are recorded in [../docs/VERIFICATION.md](../docs/VERIFICATION.md). Relevant checks live in `backend/tests` and `tests/e2e`. Re-run affected checks after implementing changes; unchecked acceptance items are not evidence of a failure or a pass.
