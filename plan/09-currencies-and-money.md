# Currencies, rates and precise money

## Scope and status

Brief requirement: 7. Implemented baseline identified in source on 17 December 2026. This is a functionality/acceptance plan, not a claim that every scenario below has already been tested. Consult the architecture review for gaps.

## Actors and permissions

Admin maintains dated rates; submission snapshots conversion.

## Workflow

1. Store money in integer minor units and validate at most two decimal places.
2. For non-base currency choose the latest rate on or before invoice date.
3. Use fixed-point rate arithmetic with explicit rounding and overflow bounds.
4. Persist the selected rate and converted total at submission; reports and amount rules use the snapshot.
5. Refuse submission without a historical rate; lock base-currency changes after submissions exist.

## Data and implementation

exchange_rates, invoices.exchange_rate/base_total; backend/src/domain/invoice.ts; backend/src/services/invoices.service.ts; frontend/src/features/settings/SettingsPage.tsx

## Interfaces

GET/POST /api/manage/rates; submission action; organisation settings

## Acceptance and failure scenarios

- [ ] Test no rate, future-only rate, multiple dates, same-currency conversion and historical snapshot stability.
- [ ] Test half-cent rounding, large values, precision limits and overflow.
- [ ] Preserve aggregate minor-unit strings through frontend formatting.
- [ ] Two-decimal currency behavior is an explicit brief-driven assumption, including currencies that normally use different minor units.

## Verification evidence

Historical counts are recorded in [../docs/VERIFICATION.md](../docs/VERIFICATION.md). Relevant checks live in `backend/tests` and `tests/e2e`. Re-run affected checks after implementing changes; unchecked acceptance items are not evidence of a failure or a pass.
