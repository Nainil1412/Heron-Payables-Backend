# Authentication and users

## Scope and status

Brief requirement: 1. Implemented baseline identified in source on 17 December 2026. This is a functionality/acceptance plan, not a claim that every scenario below has already been tested. Consult the architecture review for gaps.

## Actors and permissions

All roles sign in; Admin provisions and manages organisation users.

## Workflow

1. Enter email/password using the shared custom Form; reject invalid inputs inline before sending a request.
2. Validate credentials server-side; store a hash of an opaque session token; issue an HttpOnly cookie.
3. Resolve role and organisation from the session on each request; reject disabled users and expired sessions.
4. Allow personal timezone updates; restrict user provisioning, role changes, disabling and password reset to Admins.

## Data and implementation

users, sessions; backend/src/middleware/auth.ts; backend/src/security/cryptography.ts; frontend/src/features/auth/Login.tsx; frontend/src/features/settings/SettingsPage.tsx

## Interfaces

POST /api/auth/login; POST /api/auth/logout; GET/PATCH /api/me; GET/POST /api/manage/users; PATCH /api/manage/users/:id

## Acceptance and failure scenarios

- [ ] Reject missing/incorrect credentials without revealing whether an email exists.
- [ ] Protect browser mutations with exact Origin and custom header checks.
- [ ] Keep an active Admin; invalidate sessions after sensitive account changes.
- [ ] Test rate limiting, cookie flags, disabled accounts, role escalation and timezone validation.

## Verification evidence

Historical counts are recorded in [../docs/VERIFICATION.md](../docs/VERIFICATION.md). Relevant checks live in `backend/tests` and `tests/e2e`. Re-run affected checks after implementing changes; unchecked acceptance items are not evidence of a failure or a pass.
