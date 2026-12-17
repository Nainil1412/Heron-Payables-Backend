# Heron Payables implementation plans

Created 17 December 2026 from the supplied brief and current source. The request for an agentic system-architecture run is treated as a multi-agent architecture review and planning exercise. No autonomous AI agents are added to the invoice/payment runtime. No application behavior, infrastructure or data is changed by this documentation task.

## Functionality plans

- [Authentication and users](01-authentication-and-users.md) — requirement 1.
- [Organisation isolation and role permissions](02-organisations-and-permissions.md) — requirement cross-cutting.
- [Suppliers and protected bank details](03-suppliers-and-bank-details.md) — requirement 2.
- [Invoice upload and private document storage](04-invoice-upload-and-storage.md) — requirement 3.
- [Local PDF extraction and confidence](05-local-pdf-extraction.md) — requirement 4.
- [Invoice review, search, list and document detail](06-invoice-review-and-list.md) — requirement 4, 9.
- [Invoice lifecycle and approvals](07-workflow-and-approvals.md) — requirement 5.
- [Configurable approval rules](08-approval-rules.md) — requirement 6.
- [Currencies, rates and precise money](09-currencies-and-money.md) — requirement 7.
- [Terms, due dates, scheduling and payment recording](10-payment-terms-and-payments.md) — requirement 8 and payment portions of 5.
- [Live updates, viewer presence and edit conflicts](11-live-updates-and-presence.md) — requirement 10.
- [Partner API, keys and OpenAPI](12-public-api-and-api-keys.md) — requirement 11.
- [Webhooks, signatures and delivery history](13-webhooks.md) — requirement 12.
- [Email notifications](14-email-notifications.md) — requirement 13.
- [Reports and asynchronous CSV exports](15-reports-and-csv-exports.md) — requirement 14.
- [Audit history and historical navigation](16-audit-history.md) — requirement 15.
- [Organisation settings and personal preferences](17-organisation-settings.md) — requirement 16.

## Architecture and delivery plans

- [System architecture](00-system-architecture.md)
- [Agent review and implementation workflow](18-agentic-development-workflow.md)
- [Shared frontend components and custom validation](19-frontend-shared-components.md)
- [Background work and recovery](20-background-work-and-recovery.md)
- [Security and data boundaries](21-security-and-data-boundaries.md)
- [Testing and acceptance gates](22-testing-and-acceptance.md)
- [Scale, deployment and submission](23-deployment-and-submission.md)
- [Optional enhancements](24-optional-enhancements.md)
- [Architecture findings and prioritized backlog](25-architecture-review.md)

## Reading the status

“Implemented baseline” means a corresponding source path exists. A check box is an acceptance scenario for verification, not an unfinished-code count. Historical test passes do not establish complete coverage or current runtime health. Findings in the review override broad implementation summaries when a concrete gap is identified. Production setup and submission are separate from feature implementation.
