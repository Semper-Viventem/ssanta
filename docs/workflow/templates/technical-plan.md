# Technical Plan: <NNN> — <Feature Title>

- **Status:** Draft | Approved | Implemented
- **Product Specification:** `spec.md` *(replace with relative link `[spec.md](spec.md)` once copied to `docs/features/<NNN>-<slug>/`)*
- **Affected Packages:** `shared`, `backend`, `web`, `firebase`, `infra` *(keep only impacted packages)*

## 1. Architecture & Design Summary
High-level technical approach, trust boundaries, and how this feature fits within [docs/architecture/overview.md](../../architecture/overview.md), [docs/architecture/architecture-guidelines.md](../../architecture/architecture-guidelines.md), and [docs/architecture/engineering-principles.md](../../architecture/engineering-principles.md).

## 2. Documentation Updates Required First
List all source-of-truth documents to update **prior to** coding (or in the first commit of the stack):
- [ ] `docs/architecture/data-model.md` *(once created in M1 — if Firestore collections, fields, or indexes change)*
- [ ] `docs/architecture/api-contract.md` *(once created in M1 — if Backend API routes or payloads change)*
- [ ] Package docs (`shared/docs/`, `backend/docs/`, `web/docs/`, `firebase/docs/`, `infra/docs/`)

## 3. Detailed Design by Module

### 3.1 Shared Domain, Validation & Contracts (`shared/`)
- Domain models & invariants:
- Matching / exclusion algorithm or validation rules:
- Shared API request/response DTOs & error codes:
- i18n key definitions:

### 3.2 Backend API & Trusted Server Logic (`backend/`)
- Endpoints added or modified (auth checks, role/membership verification):
- Firestore Admin SDK transactions & atomic state transitions (e.g., draw/re-draw, idempotency):
- Privacy, access control & anonymity enforcement (assignment filtering, admin match-graph confirmation payload, anonymous Q&A sender masking):
- Email notification triggers & localized templates:
- Logging/redaction notes (confirming zero PII/secrets/assignments in logs):

### 3.3 Web Frontend (`web/`)
- Routes, views, and responsive layout (desktop & mobile web):
- State management & API client integration:
- Firebase Auth & session handling impact:
- Confirmation dialogs, loading/empty/error states, and i18n resource files:

### 3.4 Firebase Rules, Indexes & Emulator Config (`firebase/`)
- Firestore security rule changes (least-privilege reads/writes, blocking direct client access to privileged collections):
- Composite indexes (`firestore.indexes.json`):
- Local emulator seed/test fixtures:

### 3.5 Infrastructure & Deployment (`infra/`)
- Environment variables, secrets, or email provider config:
- Hosting, GoDaddy DNS/TLS, or CI/CD pipeline changes (if any):

## 4. Testing Strategy
- **Unit Tests (`shared/`):** Pure domain, validation, and matching/exclusion edge cases.
- **Backend & Contract Tests (`backend/`):** Auth, role checks, atomic transactions, authorization & secrecy access control, Q&A anonymity, email dispatch (mocked provider).
- **Firebase Security Rules Tests (`firebase/`):** Emulator tests verifying allowed vs. denied direct Firestore reads/writes.
- **Web & E2E Tests (`web/`):** Component, state, i18n coverage, and desktop/mobile viewport E2E flows.

## 5. Planned Commit Stack
Break the work into small, self-contained, compilable, green commits (each PR under 750 hand-written changed lines):
1. `docs(...): ...`
2. `feat(shared): ...`
3. `feat(firebase): ...`
4. `feat(backend): ...`
5. `feat(web): ...`

## 6. Risks & Open Questions
Document trade-offs, security/privacy considerations, performance constraints, and unresolved questions.
