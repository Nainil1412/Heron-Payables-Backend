# Testing and acceptance plan

## Historical baseline

The 17 December regression passed 154 unit/security tests, 57 integration tests and 58 desktop/mobile Playwright checks. Twenty-four browser checks exercise the real application; 34 explicitly mock HTTP responses for UI and reliability scenarios. See docs/VERIFICATION.md for environment and limits.

## Layers

- Unit: terms, weekend/discount arithmetic, FX precision/overflow, rule operators/order, extraction variation, password/encryption/signatures, SSRF classification and CSV safety.
- Integration: real MySQL/Redis/storage authorization, locks/versions, lifecycle, API scopes/filters, historical visibility, malformed input and audit navigation.
- Browser: login, role views, invoice correction/approval/payment, rules, exports, bank notifications, mobile layout and custom inline validation.
- Recovery: worker kill/reclaim, duplicate delivery, database deadlock/rollback, storage/SMTP/webhook failures and lost SSE connections.
- Scale: 200,000 invoices, stable cursor traversal, indexed queries, bounded export memory and complete downloads.

## Reproduction

Follow root README Docker commands. Run integration before browser tests against a disposable demo environment; test setup deliberately resets demo login-rate counters, never production business records. Do not use aggregate counts to claim every required edge case is covered.

## Release acceptance

- [ ] Each required brief item maps to a plan, source and meaningful acceptance scenario.
- [ ] Security/recovery findings in the review have explicit dispositions.
- [ ] Fresh Ubuntu 24.04 x86_64 startup succeeds with only Docker Engine 27/Compose v2.
- [ ] Tests run on the final revision and results retain commands/environment/time.
- [ ] README commands, demo users, API key creation, OpenAPI, Notes and limitations are accurate.
