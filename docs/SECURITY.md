# Security implementation and verification

## Controls

| Threat | Control | Verification |
|---|---|---|
| Cross-company data access / IDOR | Tenant derived from session/API key; tenant-qualified reads/writes, attachments, keys, exports, audit and rules | Real database integration + Playwright cross-organisation attempts |
| Role escalation | Server-side guards; API keys have dedicated limited public routes | Integration checks Clerk/Approver restrictions and key scope |
| Credential disclosure | Salted scrypt passwords; SHA-256 opaque sessions/API keys; HttpOnly SameSite=Strict cookies | Cryptography unit tests + cookie integration checks |
| CSRF | Exact configured Origin and custom request header on every browser mutation | Integration + browser negative tests |
| Brute force / API abuse | Atomic Redis login limits and 120/minute/key limits shared across replicas | Authentication/API integration checks |
| Bank account exposure | AES-256-GCM at rest, no bank fields in lists/audit payloads; Admin reveal restricted to payment preparation | Encryption/tamper tests + Clerk/Admin integration checks |
| Double approval / stale edits | MySQL transaction and invoice row lock; required version; distinct approver PK; self-approval guard | Concurrent-decision integration test, stale-edit test |
| Unsafe file upload | PDF MIME/magic validation, 10 MB limit, private UUID object key; isolated parser process, heap/time/page bounds | Unit extraction + invalid-upload integration + real upload Playwright test |
| SQL injection | Parameterized queries; allowlisted sort columns/operators; validated IDs and dates | Injection-filter integration check |
| XSS | React escaping; CSP; no raw HTML rendering; PDF response sandbox; no user-supplied email HTML | Browser headers/security checks and code review |
| Webhook SSRF | Public HTTPS only, no credentials/unsafe ports, all DNS answers checked, pinned lookup per request, no redirects, timeout | Reserved/IPv4/IPv6/mapped-address unit tests + metadata URL integration check |
| Webhook spoof/replay | HMAC-SHA256 over timestamp + raw body, stable event IDs across retries | Signature unit tests; consumer verification documented |
| CSV formula injection | Prefix dangerous formula/control characters; standard CSV quoting | Formula-injection unit cases |
| Cursor manipulation | HMAC-signed cursor bound to tenant, actor and filters | Unit tamper tests + pagination integration |
| Secret leakage | No plaintext keys after creation; no saved bank values in audit; structured error sanitisation | Key response, audit and bank integration assertions |
| Lost asynchronous work | Transactional outbox, locked claims, lease renewal and retry/dead-letter state | Worker exercised by upload/export browser flows |

## Deployment boundary

The Compose environment is a local demonstration, bound to localhost. Demo credentials are public by design and must never be reused in production. Production startup rejects default bank-encryption/cursor secrets and insecure cookies. The Compose MinIO build uses the final official community release from source solely as local S3-compatible infrastructure; production should use a maintained object-storage service such as AWS S3.

For production, terminate HTTPS at a trusted ingress, set APP_ORIGIN exactly, keep only that ingress trusted by Express, use secure cookies, rotate secrets with a planned bank-data re-encryption migration, grant storage access only to the tenant-private bucket, restrict network egress, and move passwords/configuration to a secret store. Enable S3 bucket default encryption, versioning and retention. Back up MySQL and exercise restore. Use a production SMTP transport and monitoring for failed jobs. Internal dependency services are not exposed to the host by Compose.

Audit records are application-append-only; database operators can still modify them. For tamper-resistant retention, export audit events to separately controlled immutable storage. The application has no public account-registration or password-recovery endpoint. An Admin provisions users with strong initial passwords. Add identity-provider/MFA and a secure recovery flow for a production deployment where required.

Automated checks lower risk but do not establish that software is free of vulnerabilities. See the README for reproducible test commands and the verification report for actual results.

The requested field-specific sign-in messages distinguish an unknown email from an incorrect password. This reveals account existence; identical HTTP status codes, constant-cost dummy-password verification and rate limits remain in place. Use a generic credential error if account-enumeration resistance is required in production.
