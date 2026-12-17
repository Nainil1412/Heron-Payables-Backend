# Background work, delivery and recovery

## Current job kinds

`extract`, `email`, `event`, `webhook`, and `export` are handled by `backend/src/worker.ts`. Jobs are persisted in MySQL, claimed with `FOR UPDATE SKIP LOCKED`, leased, heartbeated, retried with backoff, and eventually marked failed. Admins can inspect/retry failed jobs. A process heartbeat supports container health checks.

## Recovery plan

1. Model queued/running/done/failed states and immutable business event IDs.
2. Preserve transaction boundaries between invoice mutation, audit and initial outbox insert.
3. Distinguish delivery attempts from business mutations; receivers deduplicate event IDs.
4. Add fencing/ownership where an expired lease could let two workers perform the same job.
5. Test crashes before/after external send, object upload, export completion and database acknowledgment.
6. Add retention/cleanup for completed jobs, expired sessions, temporary exports and orphaned objects.
7. Monitor queue age, retries, permanent failures and consumer liveness.

## Acceptance

- [ ] Lost worker resumes or fails work visibly without corrupting invoice state.
- [ ] A stale consumer cannot acknowledge or overwrite another consumer's claim.
- [ ] Replays preserve event identity, respect current tenant permissions and avoid secret leakage.
- [ ] Export streams clean up temporary files and propagate disk/stream errors.
- [ ] Shutdown stops new claims and drains or safely relinquishes in-flight work.

Do not infer exactly-once behavior from SQL locks or heartbeat checks alone.
