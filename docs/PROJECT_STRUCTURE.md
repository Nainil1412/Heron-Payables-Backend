# Project structure

- frontend/src/app: application shell and navigation.
- frontend/src/features: authentication, dashboard, invoices, suppliers, rules, reports, exports, integrations, audit and settings.
- frontend/src/shared/components: single reusable implementations of forms, fields, modals and feedback UI.
- frontend/src/shared/api, hooks, utils, constants and types: shared non-UI logic.
- frontend/src/styles: application styles.
- src/config: environment validation.
- src/routes: HTTP routing and request/response handling.
- src/services: invoice workflow, queries and business orchestration.
- src/validation: request schemas.
- src/domain: financial calculations, rules and extraction logic.
- src/middleware: authentication, authorisation and shared rate limiting.
- src/security: password hashing, encryption, cursor signatures and webhook URL protection.
- src/infrastructure: MySQL and object-storage adapters.
- tests: domain/security unit tests and database integration tests.
- tests/e2e: cross-application desktop/mobile browser tests.
- infra: schema and container infrastructure.
- docs: brief, API contract, security and verification records.

Each repository owns its package.json, lockfile and TypeScript configuration. Frontend paths above refer to the separate frontend repository. This backend repository owns Docker Compose, which builds that frontend at a pinned public revision and coordinates integration tests. Versioned database changes belong in migrations/. Browser-native validation popups are disabled; shared forms show accessible inline validation, and the backend independently validates requests.
