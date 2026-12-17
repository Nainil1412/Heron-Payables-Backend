# System architecture

## Current design

A modular TypeScript application with separate React frontend and Express backend workspaces. Two API instances share MySQL and Redis behind nginx. Background workers process a durable MySQL outbox/jobs table. Redis provides distributed limits, live fan-out and temporary presence; it is not the durable invoice database. AWS SDK adapters use private S3-compatible storage. Local SMTP is Mailpit.

```mermaid
flowchart LR
  U[Finance users] --> W[React through nginx]
  P[Partner systems] --> W
  W --> A1[API instance 1]
  W --> A2[API instance 2]
  A1 --> DB[(MySQL 8)]
  A2 --> DB
  A1 --> R[(Redis)]
  A2 --> R
  A1 --> S[(Private S3 storage)]
  A2 --> S
  J[Background worker consumers] --> DB
  J --> R
  J --> S
  J --> PDF[Local bounded PDF process]
  J --> M[SMTP catcher or mail relay]
  J --> H[Validated public webhook destinations]
```

## Boundaries and ownership

- `frontend/src/app`: shell/navigation/session state.
- `frontend/src/features`: feature screens using shared components.
- `frontend/src/shared`: reusable UI, request client, hooks, constants, types and formatting.
- `backend/src/routes`: HTTP contracts and request handling. The admin router currently contains several domains and remains a refactoring candidate.
- `backend/src/services/invoices.service.ts`: invoice queries, authorization-sensitive workflow orchestration and transactional decisions.
- `backend/src/domain/invoice.ts`: pure rules, terms, money, extraction and state helpers.
- `backend/src/infrastructure`: database and storage adapters.
- `backend/src/middleware` and `security`: actor resolution, permissions, rate limits and cryptographic controls.
- `backend/src/worker.ts`: job delivery, retry and export orchestration.

## Core request sequence

Authenticate → derive tenant/role → validate input → authorize resource → lock/version-check where needed → apply business rules → persist changes, audit and jobs → commit → asynchronously deliver side effects. Check individual routes before assuming the sequence is universally enforced.

## Consistency model

Invoice mutations use MySQL transactions and row locks, with explicit optimistic versions for stale clients. Rates and rule decisions are snapshotted at submission. Email, webhooks and live events are asynchronous and at least once; duplicate delivery is possible. A worker lease/heartbeat does not by itself guarantee exactly-once processing. File storage and MySQL are separate systems and require compensation/reconciliation.

## Trust boundaries

Browser/API clients cannot choose their effective tenant. Documents and exports require server-side authorization. No browser code receives saved IBANs except the explicit payment-time Admin reveal. Webhook destinations are untrusted egress. PDF contents are untrusted parser input. Database administrators remain capable of editing the application audit store.

## Decisions to retain

Use the prescribed MySQL/Express/React stack; keep PDF extraction local; keep finance decisions deterministic; use minor-unit/fixed-point arithmetic; retain a shared database for atomic financial state changes. Do not introduce microservices or autonomous payment agents without a concrete requirement and failure model.
