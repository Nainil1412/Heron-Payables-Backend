# Local PDF extraction and confidence

## Scope and status

Brief requirement: 4. Implemented baseline identified in source on 17 December 2026. This is a functionality/acceptance plan, not a claim that every scenario below has already been tested. Consult the architecture review for gaps.

## Actors and permissions

Worker extracts; Clerk/Admin reviews and corrects the output.

## Workflow

1. Claim the extraction job and expose processing state.
2. Read the private object and parse text in a bounded child process; no external AI service or OCR.
3. Recognize supplier, invoice number/date, terms, currency, subtotal, tax, total and suggested category.
4. Persist confidence scores; leave missing values null rather than inventing financial amounts.
5. Notify viewers on completion; provide failed-job inspection and retry.

## Data and implementation

invoices.confidence/processing; backend/src/pdf-child.ts; backend/src/domain/invoice.ts; backend/src/worker.ts; frontend/src/features/invoices/InvoiceDetail.tsx

## Interfaces

GET /api/invoices/:id; PATCH /api/invoices/:id; Admin failure endpoints

## Acceptance and failure scenarios

- [ ] Exercise supplied and additional text-PDF layouts with alternate labels, symbols and dates.
- [ ] Bound confidence to 0–1; flag ambiguous dollar currency for review.
- [ ] Test corrupt/password-protected PDFs, page limits, timeouts, worker death and retry.
- [ ] Confidence is heuristic, not statistically calibrated; scanned documents remain outside scope.

## Verification evidence

Historical counts are recorded in [../docs/VERIFICATION.md](../docs/VERIFICATION.md). Relevant checks live in `backend/tests` and `tests/e2e`. Re-run affected checks after implementing changes; unchecked acceptance items are not evidence of a failure or a pass.
