# Organisation settings and personal preferences

## Scope and status

Brief requirement: 16. Implemented baseline identified in source on 17 December 2026. This is a functionality/acceptance plan, not a claim that every scenario below has already been tested. Consult the architecture review for gaps.

## Actors and permissions

Admin changes organisation settings; each user has a personal timezone.

## Workflow

1. Validate the timezone and three-letter base currency.
2. Parse default payment terms before saving.
3. Use organisation time for overdue/payment scheduling and personal timezone for activity display.
4. Block a base-currency change once historical converted invoices exist.

## Data and implementation

organisations, users, audit; backend/src/routes/admin.ts; backend/src/app.ts; frontend/src/features/settings/SettingsPage.tsx

## Interfaces

GET/PATCH /api/manage/organisation; PATCH /api/me

## Acceptance and failure scenarios

- [ ] Test invalid zone/currency/terms and unauthorized changes.
- [ ] Test default terms on submission and existing-invoice snapshot behavior.
- [ ] Verify current dates near timezone midnight; avoid UTC-only defaults for local payment dates.
- [ ] Document which setting changes affect only future submissions.

## Verification evidence

Historical counts are recorded in [../docs/VERIFICATION.md](../docs/VERIFICATION.md). Relevant checks live in `backend/tests` and `tests/e2e`. Re-run affected checks after implementing changes; unchecked acceptance items are not evidence of a failure or a pass.
