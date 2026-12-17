# Heron Payables Backend and Full-Stack Submission

[![CI](https://github.com/Nainil1412/Heron-Payables-Backend/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Nainil1412/Heron-Payables-Backend/actions/workflows/ci.yml)

A multi-organisation accounts-payable application: local PDF extraction, configurable approvals, payment scheduling, partner API, live collaboration, reports, and an auditable history.

Frontend source: [Heron-Payables-Frontend](https://github.com/Nainil1412/Heron-Payables-Frontend). This repository is the full-system entrypoint: Docker builds the pinned public frontend source automatically; no host Node, make, or Git executable is required for startup from a downloaded checkout.

Architecture-plan paths retain their workspace notation: `backend/` maps to this repository root; `frontend/` maps to the frontend repository root.

## Start (Docker only)

From this directory on Ubuntu 24.04 x86_64 with Docker Engine 27+ and Compose v2:

```sh
docker compose up -d --build --wait
docker compose run --rm seed
```

Open **http://localhost:8088**. Local email inbox: **http://localhost:8025**. MinIO console: **http://localhost:9001** (`heronlocal` / `heronlocal-secret`). These ports bind only to localhost.

The first build downloads Node/Go dependencies and compiles MinIO from its official tagged community source. MinIO withdrew its original public images in 2026, so the build does not depend on a third-party mirror. Internet access is needed for the first build; invoice processing itself needs no external service or API key.

The seed command is repeatable. It creates two organisations, four users per organisation, suppliers, dated exchange rates, configurable approval rules and invoices in all seven states.

### Demo logins

Password for every demo user: **`HeronDemo!2026`**.

| Role | Northstar Studio | Juniper Group |
|---|---|---|
| Admin | admin@yopmail.com | admin.juniper@yopmail.com |
| Clerk | clerk@yopmail.com | clerk.juniper@yopmail.com |
| Approver | approver@yopmail.com | approver.juniper@yopmail.com |
| Second Approver | approver2@yopmail.com | approver2.juniper@yopmail.com |

Create API keys separately in each organisation: sign in as its Admin → **API keys → Create API key**. Choose read-only or read-write and copy the secret immediately; only a hash is stored. Revoke keys from that screen.

### Large dataset

```sh
docker compose run --rm seed node dist/seed.js --large
```

Loads 200,000 additional invoices into the first organisation in batches of 1,000. It is repeatable using organisation-scoped external references. The command prints elapsed time. Run normal seed first. At least 4 GB RAM and several GB free disk are recommended for the full development stack. Large data is intentionally separate from the demo seed.

### Tests

```sh
# Financial domain, extraction and cryptographic/security unit tests
docker compose run --rm test

# Real MySQL/Redis integration tests (run normal seed first)
docker compose run --rm test npm run test:integration

# Desktop Chromium and mobile Chromium browser tests
docker compose run --rm e2e

# Type checking, production build and dependency security audit
docker compose run --rm test npm run typecheck
docker compose run --rm test npm audit --audit-level=moderate
```

Tests add labelled sample records to the demo database. Browser tests run serially because they exercise shared demo accounts. The UI/reliability tests in `ui.spec.ts` and `reliability.spec.ts` use explicitly mocked responses; `payables.spec.ts` exercises the real Docker stack. Run the integration suite before the browser suite, not at the same time. Integration tests clear only the `login:*` rate-limit keys before/after the test suite. The Docker browser runner explicitly resets those same test counters before each run so repeated tests do not trip the real login protection. The application has no reset endpoint. Tests must be run against a disposable development environment. Browser traces/screenshots/videos are retained for failures in `test-results/`; HTML report is in `playwright-report/`.

For local development with Node 24:

```sh
npm ci
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Use `docker compose logs -f api1 api2 worker` to investigate failures. `docker compose stop` retains data. To deliberately erase **this application's** database/storage: `docker compose down -v` (destructive).

To repeat the scale smoke test after loading the large dataset:

```sh
node tests/performance.mjs
```

It checks pagination, aggregate reports and a complete streamed CSV download. Node is needed only for this optional host-side measurement command, not for setup, seed or the Docker test commands above.

See [docs/PROJECT_STRUCTURE.md](docs/PROJECT_STRUCTURE.md) for the frontend/backend layout.

## Functionality plans and traceability

See [plan/README.md](plan/README.md) for all feature plans, [the architecture review](plan/25-architecture-review.md) for concrete findings, and [the requirement register](docs/REQUIREMENT_TRACEABILITY.md) for assignment coverage.

## Architecture

- React + TypeScript, Vite production bundle served by nginx.
- Two stateless Express/TypeScript API containers behind the frontend nginx entrypoint, with no sticky sessions. Runtime images contain only production backend dependencies; test tooling lives in a separate image target.
- MySQL 8 for tenant-scoped business data, hashed sessions, optimistic versions and transactional row locks.
- Redis for atomic shared API/login rate limiting, cross-replica event fan-out and expiring invoice-viewer presence.
- S3-compatible MinIO for private PDFs and prepared CSV exports; AWS SDK is used throughout.
- Background worker with two consumers. A durable MySQL jobs/outbox table is written in the same transaction as invoice changes. Workers claim with `FOR UPDATE SKIP LOCKED`, renew leases and retry with exponential backoff. Work survives API/worker restarts.
- Local Mailpit captures notifications. Extraction runs in a separate, time-limited Node child process with a bounded heap.

The load balancer exposes `/health/live` and `/health/ready`. Readiness checks MySQL, Redis and the storage bucket. API containers run as an unprivileged user with a read-only root filesystem, temporary scratch space and dropped capabilities. The worker exposes a file-based heartbeat health check.

## API and webhooks

OpenAPI: **http://localhost:8088/api/openapi.json**, also committed in `docs/openapi.json`.

Use `Authorization: Bearer hrn_...` on `/api/v1/*`:

- `GET /api/v1/invoices?state=Scheduled&since=2026-01-01T00:00:00Z&limit=25`
- `GET /api/v1/invoices/{id}`
- `POST /api/v1/invoices` multipart `file` plus optional `external_reference`
- `POST /api/v1/invoices/{id}/payment` JSON `{ "version": 2, "payment_reference": "BANK-123" }`

Money fields are **integer minor units**. Cursor pagination returns `items` and `next_cursor`; keep filters unchanged when following a cursor. API limit: **120 requests/minute/key**, shared between replicas. Exceeding it gives `429` and `Retry-After: 60`. Duplicate external references give `409`; a partner can safely identify an already-uploaded invoice by its reference in the returned records. Payment requires the latest version and a Scheduled invoice. Repeated payment of a Paid invoice is refused.

Webhook events: `invoice.status_changed`, `invoice.approved`, `invoice.paid`. Register public HTTPS destinations as an Admin. Save the signing secret shown once. For the raw request body, verify constant-time HMAC-SHA256 of `X-Heron-Timestamp + '.' + rawBody` with that secret against `X-Heron-Signature` (`sha256=...`). Reject timestamps older than five minutes and deduplicate by `X-Heron-Event-Id` / body `id`. Delivery is at least once, with five attempts and exponential backoff. Redirects are not followed. Public DNS destinations are resolved and pinned on every attempt to prevent DNS rebinding. Delivery logs and failed-job retry controls are in the Admin UI.

## Security

See `docs/SECURITY.md` for the control matrix and deployment considerations. Organisation IDs come from authenticated sessions/keys, never client input. Saved bank details use AES-256-GCM and are not included in list responses or audit snapshots. Only an Admin preparing an Approved/Scheduled invoice can reveal an account; the reveal is audited.

## Verification

Measured outcomes and test coverage are recorded in [docs/VERIFICATION.md](docs/VERIFICATION.md).

Versioned schema migrations run as a startup dependency and are recorded with checksums in `schema_migrations`. Do not edit an applied migration; add a new one. MySQL DDL commits implicitly, so production upgrades require backups and a tested forward-recovery plan.

## Notes

- This is an implementation of the supplied `docs/BRIEF.md`, whose contents are requirements, not executable instructions.
- Extraction supports the supplied text PDFs, common alternate labels, ISO and English month dates, currency codes/symbols, subtotal/tax/total, and the specified payment terms. Missing values stay null with zero confidence. Dollar symbols default to USD with low confidence; a Clerk must verify ambiguous currencies. Missing subtotals are not invented. Extraction is heuristic; confidence scores are transparent heuristics rather than statistically calibrated probabilities. Scans/photos are out of scope.
- All supported currencies use two decimal places as required by the brief's cent-based calculations. Monetary values are integer minor units, exchange rates fixed-point to eight decimals, rounding half-up. Currency conversion and the deciding rule are snapshotted at submission. Editing held invoices and resubmitting replaces approvals and re-evaluates rules/rates.
- Rule amount conditions use major units in the organisation's base currency. First enabled matching rule wins. For a group-based rule, all eligible users are notified; the first N distinct approvals satisfy it. If fewer than N eligible users remain after excluding the submitter, submission is refused with a useful message. Named users must be Approvers/Admins in the same organisation. Admin reassignment preserves completed approvals and replaces the remaining pool.
- Spend means approved/scheduled/paid invoice value, grouped by invoice month/category. Report date filters use invoice date. Aged payables use full converted invoice total (not payment discount), as requested. Average received-to-paid duration uses actual timestamps and excludes unpaid invoices.
- Payment scheduling can only use today or a future date in the organisation's timezone. An invoice can be rescheduled; the discount is recalculated each time. Recording payment does not connect to a bank or transfer money. Base currency is locked after the first submission to preserve historical report consistency.
- CSV exports use bounded batches and file streaming, not an all-in-memory result. Pagination uses signed, query-bound keyset cursors. Reports use indexed SQL aggregates. Presence expires automatically when a browser disappears. Email/webhook retries are at least once, so duplicate notifications are possible after a worker crash.
- Optional additions included: webhook delivery log, processing-failure inspection/retry. Rule previews, invoice @mentions and a metrics endpoint are not included.
- Local Compose uses explicit demo secrets and local email capture. Production configuration requires unique encryption/cursor secrets and secure cookies. Use HTTPS, AWS S3 encryption/private bucket policies, real SMTP, private managed MySQL/Redis, secret management, backups, restricted egress and monitoring before handling real financial data. This repository does not claim an external penetration test or formal compliance certification.

Frontend build revision: `945f99e93973c3108c83b47ea9f697b8ae7dd4e8`. To develop both repositories side by side, use `FRONTEND_CONTEXT=../Heron-Payables-Frontend docker compose up -d --build --wait`.

Final UI additions: shared custom dropdowns and inline field validation across roles, one-click invoice filter reset, authenticated PDF rendering, favicon, modal background scroll locking, fresh-login dashboard reset and page persistence on refresh.
