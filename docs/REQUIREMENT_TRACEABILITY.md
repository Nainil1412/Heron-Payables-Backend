# Assignment requirement traceability

Source: byte-identical attached ZIP README, verified 17 December 2026. This register preserves required functionality across refactors and distinguishes source coverage from test evidence. Each plan includes permissions, workflow, storage, interfaces and acceptance/failure scenarios.

| Functionality | Implementation | Acceptance evidence | Current verification |
|---|---|---|---|
| [Authentication and users](../plan/01-authentication-and-users.md) | Source mapped in plan | Unit/integration/browser acceptance mapped in plan | Regression passed; see verification limits |
| [Organisation isolation and role permissions](../plan/02-organisations-and-permissions.md) | Source mapped in plan | Unit/integration/browser acceptance mapped in plan | Regression passed; see verification limits |
| [Suppliers and protected bank details](../plan/03-suppliers-and-bank-details.md) | Source mapped in plan | Unit/integration/browser acceptance mapped in plan | Regression passed; see verification limits |
| [Invoice upload and private document storage](../plan/04-invoice-upload-and-storage.md) | Source mapped in plan | Unit/integration/browser acceptance mapped in plan | Regression passed; see verification limits |
| [Local PDF extraction and confidence](../plan/05-local-pdf-extraction.md) | Source mapped in plan | Unit/integration/browser acceptance mapped in plan | Regression passed; see verification limits |
| [Invoice review, search, list and document detail](../plan/06-invoice-review-and-list.md) | Source mapped in plan | Unit/integration/browser acceptance mapped in plan | Regression passed; see verification limits |
| [Invoice lifecycle and approvals](../plan/07-workflow-and-approvals.md) | Source mapped in plan | Unit/integration/browser acceptance mapped in plan | Regression passed; see verification limits |
| [Configurable approval rules](../plan/08-approval-rules.md) | Source mapped in plan | Unit/integration/browser acceptance mapped in plan | Regression passed; see verification limits |
| [Currencies, rates and precise money](../plan/09-currencies-and-money.md) | Source mapped in plan | Unit/integration/browser acceptance mapped in plan | Regression passed; see verification limits |
| [Terms, due dates, scheduling and payment recording](../plan/10-payment-terms-and-payments.md) | Source mapped in plan | Unit/integration/browser acceptance mapped in plan | Regression passed; see verification limits |
| [Live updates, viewer presence and edit conflicts](../plan/11-live-updates-and-presence.md) | Source mapped in plan | Unit/integration/browser acceptance mapped in plan | Regression passed; see verification limits |
| [Partner API, keys and OpenAPI](../plan/12-public-api-and-api-keys.md) | Source mapped in plan | Unit/integration/browser acceptance mapped in plan | Regression passed; see verification limits |
| [Webhooks, signatures and delivery history](../plan/13-webhooks.md) | Source mapped in plan | Unit/integration/browser acceptance mapped in plan | Regression passed; see verification limits |
| [Email notifications](../plan/14-email-notifications.md) | Source mapped in plan | Unit/integration/browser acceptance mapped in plan | Regression passed; see verification limits |
| [Reports and asynchronous CSV exports](../plan/15-reports-and-csv-exports.md) | Source mapped in plan | Unit/integration/browser acceptance mapped in plan | Regression passed; see verification limits |
| [Audit history and historical navigation](../plan/16-audit-history.md) | Source mapped in plan | Unit/integration/browser acceptance mapped in plan | Regression passed; see verification limits |
| [Organisation settings and personal preferences](../plan/17-organisation-settings.md) | Source mapped in plan | Unit/integration/browser acceptance mapped in plan | Regression passed; see verification limits |

## Technical and delivery requirements

| Requirement | Evidence / remaining gate |
|---|---|
| Node/TypeScript/Express + React/TypeScript + MySQL 8 | Separate backend/frontend repositories, package manifests and Compose |
| Docker-only startup including storage/SMTP/workers | Dockerfile and Compose; empty-volume startup, seed and PDF smoke verified |
| Two API instances behind one entry point | nginx upstream and api1/api2 Compose services; verify cross-replica behavior |
| Liveness/readiness | /health/live and /health/ready; worker liveness is a separate signal |
| AWS SDK and environment config | Object-storage adapter, environment schema and .env.example |
| Two-organisation demo seed | backend/src/seed.ts; verify every role and meaningful states |
| 200,000 invoices in under ten minutes | Separate seed command and performance script; recorded timings are environment-specific |
| README setup/seed/login/API-key/OpenAPI/tests/Notes | Root README; verify final commands, not only document presence |
| Clean Ubuntu 24.04 x86_64, Docker Engine 27/Compose v2 | Direct target-host run remains a distinct gate; Linux ARM containers do not establish this |
| GitHub submission/access | Published to the user-specified public frontend/backend repositories; public read access needs no evaluator invitation |

## Optional scope

Rule preview, delivery-log replay, comments/@mentions and metrics are optional. Delivery logs and generic failure retry exist; that is not a full delivery replay interface. See the optional plan for individual acceptance criteria.

## Change discipline

For each fix, update its plan, add a regression that would fail without the fix, run the affected layer and then the full suite. Record failures and unrun checks explicitly. Do not infer complete functionality from aggregate test counts.
