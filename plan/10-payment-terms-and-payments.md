# Terms, due dates, scheduling and payment recording

## Scope and status

Brief requirement: 8 and payment portions of 5. Implemented baseline identified in source on 17 December 2026. This is a functionality/acceptance plan, not a claim that every scenario below has already been tested. Consult the architecture review for gaps.

## Actors and permissions

Admin schedules and records payments; a write key may record payment of a Scheduled invoice.

## Workflow

1. Parse Net N or discount/day Net N; use organisation defaults if missing.
2. Move weekend due dates to Monday but never move the discount deadline.
3. Calculate overdue in the organisation timezone, not the browser timezone.
4. Schedule/reschedule an Approved/Scheduled invoice, recalculating the discount and rounded payable amount.
5. Record a nonempty payment reference and paid timestamp; transition Scheduled → Paid atomically.

## Data and implementation

invoices.terms/due_date/scheduled_date/pay_amount/paid_at; backend/src/domain/invoice.ts; backend/src/services/invoices.service.ts; frontend/src/features/invoices/InvoiceDetail.tsx

## Interfaces

POST /api/invoices/:id/actions with schedule/pay; POST /api/v1/invoices/:id/payment

## Acceptance and failure scenarios

- [ ] Test weekends, leap days, timezone boundaries and exact discount cutoff.
- [ ] Prevent payment before scheduling, repeat payment and Clerk payment actions.
- [ ] Test version conflicts between rescheduling and payment.
- [ ] This records financial activity; it does not execute a bank transfer.

## Verification evidence

Historical counts are recorded in [../docs/VERIFICATION.md](../docs/VERIFICATION.md). Relevant checks live in `backend/tests` and `tests/e2e`. Re-run affected checks after implementing changes; unchecked acceptance items are not evidence of a failure or a pass.
