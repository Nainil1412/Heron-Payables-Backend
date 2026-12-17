# Reports and asynchronous CSV exports

## Scope and status

Brief requirement: 14. Implemented baseline identified in source on 17 December 2026. This is a functionality/acceptance plan, not a claim that every scenario below has already been tested. Consult the architecture review for gaps.

## Actors and permissions

Admin views reports; users export only invoice data visible to them.

## Workflow

1. Aggregate unpaid Approved/Scheduled invoices into current, 1–30, 31–60, 61–90 and over-90 overdue buckets.
2. Aggregate approved/scheduled/paid spend by invoice month/category in base currency.
3. Average actual received-to-paid elapsed time for Paid invoices.
4. Filter reports by invoice date; apply the same visibility/filter rules to exported invoice lists.
5. Create an export job, stream bounded batches into a temporary CSV, store privately and allow owner-only download.

## Data and implementation

invoices, exports, jobs; backend/src/routes/admin.ts; backend/src/worker.ts; frontend/src/features/reports/Reports.tsx; frontend/src/features/exports/Exports.tsx

## Interfaces

GET /api/manage/reports; GET/POST /api/manage/exports; GET /api/manage/exports/:id/download

## Acceptance and failure scenarios

- [ ] Test bucket boundaries, timezone midnight, category/month grouping and unpaid exclusion from averages.
- [ ] Test export ownership/tenant scope and spreadsheet formula injection.
- [ ] Exercise complete 200,000-row export without collecting all rows in application memory.
- [ ] Define exports as a background scan, not a guaranteed point-in-time snapshot, unless snapshot semantics are added.

## Verification evidence

Historical counts are recorded in [../docs/VERIFICATION.md](../docs/VERIFICATION.md). Relevant checks live in `backend/tests` and `tests/e2e`. Re-run affected checks after implementing changes; unchecked acceptance items are not evidence of a failure or a pass.
