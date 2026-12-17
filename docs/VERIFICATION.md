# Verification — 17 December 2026

## Build and unit checks

Backend source/tests and frontend TypeScript checks and production builds pass. All **154 unit tests** pass, including real PDF parsing, worker ownership/deadlines, migrations, object storage and SSE leases/backpressure. The standalone backend was checked again after repository separation. Dependency auditing reports **zero known vulnerabilities**.

## Integration and browser checks

**57 integration tests** pass against real MySQL, Redis and S3-compatible storage. They cover tenant/role isolation, sessions/CSRF, approvals/concurrency, API keys, upload boundaries and pre-buffer quotas, migrations, job fencing and eight simultaneous SSE connections with ninth-connection rejection and cleanup.

**58 Playwright tests** pass across desktop and mobile Chromium. Twenty-four checks exercise the real Docker application; 34 explicitly mock responses for UI, custom validation, draft/reconnect races, personal timezone, confidence display and keyboard focus. Supplier notification delivery is checked against Mailpit. Tests use disposable/demo data and only reset demo login-rate counters.

## Fresh installation and scale

A separate stack with empty database/storage volumes passed startup, migrations, repeatable seed, PDF upload and local extraction. This exposed and fixed a MySQL readiness race: readiness now requires an authenticated TCP query against the application database.

The final indexed schema previously loaded 200,000 additional invoices in 10.9 seconds. Latest measurements: 200,230 dated invoices, first page 10 ms, next page 8 ms, reports 1,004 ms; a 21,385,731-byte CSV with 200,240 rows was ready in 2,038 ms. CSV includes undated invoices excluded by date-filtered reports. These are local measurements, not hardware-independent guarantees.

## Environment and limits

Verification uses macOS/Apple Silicon and Linux containers, Node 24 and Docker Compose. Ubuntu 24.04 GitHub Actions is configured; its actual result must be checked separately. This does not establish a direct clean x86_64/Engine 27 machine run. Security evidence consists of automated checks, dependency audit and source review, not an independent penetration test. Production infrastructure, secret rotation, backups, retention and monitoring remain deployment responsibilities described in SECURITY.md.

The frontend and backend are published separately. The backend is the full-system Docker entrypoint and pins the frontend source revision. Optional rule previews, invoice mentions and a metrics endpoint are outside the delivered scope.

## Final UI regression

All roles use the shared custom dropdown. Shared fields show custom inline validation with accessible descriptions and clear errors on edits. Fresh login opens the dashboard; authenticated refresh preserves the current page. Clear filters resets all invoice filters, sorting and pagination. PDF.js renders authenticated documents through a bundled worker; worker modules are served with JavaScript MIME types. Shared modals lock background scrolling, retain internal scrolling and restore focus/page position. Demo logins use Yopmail addresses; email capture remains local Mailpit.

The final local browser verification used exact-lock host-built frontend assets in nginx after the Docker dependency download stalled. Earlier empty-volume Docker-only startup passed; the final pinned GitHub CI result is the separate release gate for a clean Linux build.

Timezone controls share the custom dropdown and enumerate all canonical IANA zones supported by the browser, with UTC and the saved timezone retained. Personal preferences, organisation settings and user administration all use the same control.

Missing test-document references were repaired without deleting invoice history. New integration fixtures use stored sample PDFs, and missing objects return 404 without storage internals. Query changes retain the visible list while new results arrive; a delayed-response browser regression verifies the table does not disappear.

A complete clean Ubuntu 24.04 GitHub run passed for revision 5e93fe0: https://github.com/Nainil1412/Heron-Payables-Backend/actions/runs/49998790402 . The latest branch check remains visible in GitHub Actions and the README badge.
