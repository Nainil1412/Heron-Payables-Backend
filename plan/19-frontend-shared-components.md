# Shared frontend components and custom validation

## Current structure

Use one implementation of `Form`/`Field` in `frontend/src/shared/components/forms.tsx`, `Modal.tsx`, and feedback components in `feedback.tsx`. Features import shared exports from `frontend/src/shared/index.ts`. Invoice list/table UI also has one reusable feature implementation. Request logic, hooks and formatters belong in their respective shared folders.

## Rules for changes

- Reuse an existing component before creating a new one; avoid copying a form or feature screen.
- Extract a component when behavior/semantics repeat, not merely because two HTML elements share a class.
- Keep domain-specific state in its feature; keep shared components free of tenant/business decisions.
- Use `noValidate` and accessible inline errors, labels, descriptions and invalid-state attributes. Server-side Zod/domain checks remain authoritative.
- Do not embed backend credentials or private infrastructure configuration in frontend assets.

## Acceptance

- [ ] Required/email/number/date/length failures show clear custom messages and focus the relevant input.
- [ ] Invalid forms send no API request and display no browser-native validation popup.
- [ ] Field errors clear consistently after correction, with accessible feedback.
- [ ] Dialogs support focus management, keyboard escape, mobile scrolling and restoration of focus.
- [ ] API error/expiry, stale drafts and asynchronous list races have deliberate UI states.
- [ ] Numeric types are narrow enough to prevent financial formatting errors; reduce broad `any` incrementally.

Inspect current behavior before marking these acceptance items complete; shared components alone do not prove accessibility or full constraint coverage.
