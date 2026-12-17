# Optional enhancements

These are separate from the 16 required functionality items.

## Draft rule preview — not implemented

Evaluate a draft against tenant-scoped invoice snapshots without saving or mutating approvals. Show match counts/examples, conversion assumptions and limits. Rate-limit expensive scans; test tenant isolation and first-match semantics.

## Delivery-log replay — partial baseline

A delivery log and generic failed-job retry exist. A dedicated replay action for a selected historical delivery needs a contract: event identity, destination changes, disabled endpoints, signatures, audit and receiver deduplication. Do not present generic retry as full replay.

## Processing failure administration — implemented baseline

Inspect and retry failed jobs. Expand with typed failure reasons, safe context, ownership/tenant checks, rate controls and successful recovery tests.

## Metrics endpoint — not implemented

Define internal-only counters/histograms for request errors, queue age, processing duration, retries and delivery failures. Avoid invoice/customer labels that expose data or create unbounded cardinality.

## Comments and mentions — not implemented

Model comments and mention recipients with invoice visibility checks, safe text rendering, audit/retention policy, notification preferences and edit/delete permissions. Prevent cross-tenant mentions and unauthorized email disclosure.
