# Configurable approval rules

## Scope and status

Brief requirement: 6. Implemented baseline identified in source on 17 December 2026. This is a functionality/acceptance plan, not a claim that every scenario below has already been tested. Consult the architecture review for gaps.

## Actors and permissions

Admin creates, edits, orders, enables/disables and deletes rules.

## Workflow

1. Build amount/base-currency, original currency, category or supplier conditions with AND/OR.
2. Select outcome: 1–3 approvals from Approvers/Admins/named eligible users plus priority, or automatic rejection with reason.
3. Evaluate enabled rules in explicit order; the first match wins.
4. Use one Approver at Normal priority when no rule matches.
5. Show the deciding rule snapshot on each submitted invoice; edits must not rewrite existing snapshots.

## Data and implementation

approval_rules.definition/position/version; backend/src/routes/admin.ts; backend/src/domain/invoice.ts; frontend/src/features/rules/Rules.tsx

## Interfaces

GET/POST /api/manage/rules; PATCH/DELETE /api/manage/rules/:id; POST /api/manage/rules/reorder

## Acceptance and failure scenarios

- [ ] Cover every operator, AND/OR, disabled rules, first-match order and fallback.
- [ ] Validate named-user tenant/role membership and approval counts.
- [ ] Reject stale edits and invalid/duplicate/missing reorder IDs.
- [ ] Draft-rule preview is optional and has no committed implementation in this plan.

## Verification evidence

Historical counts are recorded in [../docs/VERIFICATION.md](../docs/VERIFICATION.md). Relevant checks live in `backend/tests` and `tests/e2e`. Re-run affected checks after implementing changes; unchecked acceptance items are not evidence of a failure or a pass.
