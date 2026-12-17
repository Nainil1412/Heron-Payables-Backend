# Requirement implementation map

| Brief requirement | Implementation |
|---|---|
| 1. Sign-in and user timezone | Hashed MySQL sessions, scrypt passwords, role-aware UI; account management and personal timezone in Settings |
| 2. Suppliers and protected IBAN | Tenant-scoped supplier CRUD, IBAN checksum, AES-GCM, Admin-only payment-time reveal and notifications |
| 3. PDF upload and S3 | MIME/magic/size checks, UUID keys, AWS SDK, private bucket, tenant-authorised document proxy |
| 4. Local extraction and confidence | `domain.ts` extraction heuristics; isolated `pdf-child.ts`; durable `extract` job; correction form and processing state |
| 5. Workflow | Transactional `act` service; row locks/version checks; distinct eligible approvals; self-approval block; reassign/hold/reject/resubmit/schedule/pay |
| 6. Configurable rules | Admin visual condition builder, AND/OR/operators, groups/count/priority/reject, reorder/edit/disable/delete, deciding-rule snapshot |
| 7. Currencies | Dated rates; latest eligible historical rate; fixed-point conversion and submission snapshot; clear missing-rate refusal |
| 8. Terms and overdue | Net/discount parser, weekend due dates, cent rounding, scheduling discount, organisation-local overdue calculation |
| 9. Invoice list/detail | Role-aware keyset pagination, state/approver/supplier/date filters, sorting/search, PDF/approvals/history detail |
| 10. Live collaboration | Redis fan-out to SSE across both replicas, expiring viewer presence, optimistic edit/action conflicts |
| 11. Public API | Scoped/revocable hashed keys, shared atomic 120/minute rate limit, signed cursors, upload/external reference/payment, OpenAPI |
| 12. Webhooks | Durable outbox, event IDs/signatures, DNS-pinned public HTTPS, timeout/backoff and delivery logs |
| 13. Email | Local SMTP catcher; approval requests, rejection/hold and supplier-bank-change notifications |
| 14. Reporting/export | SQL aged buckets, month/category spend, payment turnaround; date filters; bounded asynchronous streamed CSV |
| 15. Audit | Transactional actor/key identity and changes for invoices, rules, keys and bank metadata; dedicated Admin history |
| 16. Organisation settings | Timezone, base currency, default terms; base-currency history protection |
| Required infrastructure | Express/React/TypeScript/MySQL 8, Compose-only startup, two API instances + nginx, worker, Redis, S3 and SMTP |
| Required demo and scale seeds | Two organisations, all roles, meaningful workflow data; separate batched 200,000-invoice loader |
| Tests | Vitest domain/security; real DB/API integration; desktop/mobile Playwright real flows and separate explicit UI fixtures |

Optional scope included: delivery logs and processing-failure inspection/retry. Rule previews, @mentions and metrics are left out.

See `VERIFICATION.md` for measured outcomes, rather than inferring that a test passed from its presence in the repository.
