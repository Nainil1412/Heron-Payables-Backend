# Security and data boundaries

## Assets and entry points

Protect organisation invoices/PDFs, supplier bank accounts, API keys, session tokens, webhook secrets, exports and financial history. Entry points include browser sessions, partner API keys, file uploads, SSE subscriptions, outbound webhooks, worker payloads and Admin settings.

## Control plan

- Derive tenant and role from authenticated identity; test every resource lookup and download.
- Use salted password hashing, opaque hashed sessions/keys, authenticated bank encryption and constant-time signature comparisons.
- Apply CSRF checks to browser writes and separate partner-key scope checks.
- Validate both the frontend interaction and the backend payload, including request/file limits.
- Restrict sensitive response fields, audit payloads and logs; review public invoice serialization.
- Bound parser memory/time and limit expensive work before buffering where possible.
- Validate/pin webhook destinations and define total request/response resource limits.
- Protect CSV consumers from formula injection and verify large aggregate money formatting.
- Back up private data; establish key rotation, encrypted production storage, TLS, least privilege and restricted egress.

## Evidence and gates

Current controls and historical tests are described in `docs/SECURITY.md` and `docs/VERIFICATION.md`. A dependency audit is not an application penetration test or an OS/container vulnerability scan. Validate authorization under concurrent role changes and consider tenant-qualified composite foreign keys as defense in depth. Production readiness requires evidence for restore, secret rotation, failure recovery and monitoring, not only passing happy-path tests.
