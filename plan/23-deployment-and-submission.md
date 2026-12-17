# Scale, deployment and submission

## Development topology

Retain separate frontend/backend workspaces, nginx, two API replicas, MySQL 8, Redis, S3-compatible storage, SMTP catcher and background workers. Configuration belongs in environment variables. Liveness and readiness have distinct endpoints. Preserve private dependency networking and avoid exposing credentials through frontend bundles.

## Required submission work

- [ ] Publish the repository to the agreed GitHub owner/name and grant evaluator access. No remote publication is recorded.
- [ ] Verify the exact README sequence on clean Ubuntu 24.04 x86_64 with Docker Engine 27 and Compose v2 only. Apple Silicon Linux-container checks are different evidence.
- [ ] Run two-organisation demo seed and the separate 200,000-invoice loader; retain elapsed time.
- [ ] Confirm public API/OpenAPI and cross-replica session/live-event behavior.
- [ ] Run the CI workflow on the submitted revision and retain artifacts.

## Production plan, if requested

Use maintained managed storage, private database/cache, unique secrets, HTTPS, SMTP configuration, backups/restore drills, migration/versioning strategy, metrics/alerts and restricted outbound traffic. Define retention for documents, exports, audit and completed jobs. Plan rolling deployment/worker compatibility and graceful shutdown. This file does not authorize a cloud deployment or expenditure.

## Performance evidence

Historical local seed: 200,000 invoices in 10.9 seconds. The last recorded list/report/export measurements are in `docs/VERIFICATION.md`. Re-measure after index/schema/export changes on the target hardware; local timings are not production SLOs.
