# Feature Specification: 001 — Monorepo Scaffold, Shared Contracts, Emulator Rules & CI Baseline

- **Status:** Implemented
- **Related Product Requirements:** Technical Foundation enabling `PR-1`–`PR-8`, with direct early foundation for `PR-8` (multi-language i18n) and Non-Functional Requirements (**Open-Source, Ad-Free & Tracking-Free**, **Security & Secrecy**, **Responsive Web Usability**, **Internationalization**, **Testability**) in [docs/product/requirements.md](../../product/requirements.md)
- **Target Milestone:** `M1`
- **Technical Plan:** [plan.md](plan.md)

## 1. Problem Statement & User Value

Currently, **Secret Santa (`ssanta`)** exists only as Milestone M0 documentation and specifications. Before product features — Firebase Auth, groups, invite links, exclusion-aware draws, per-group wishlists, anonymous Q&A, and transactional emails (`M2`–`M5`) — can be implemented safely, the repository requires a clean, compilable, linted, and automatically tested full-stack TypeScript monorepo baseline.

Establishing this technical foundation up front delivers direct value to both contributors and end users:

- **Secrecy & Privacy by Default:** Locking down Cloud Firestore with default-deny security rules (verified by automated Firebase Emulator Suite tests) and configuring Pino log redaction from commit 1 ensures no downstream feature can accidentally expose Secret Santa assignments, anonymous Q&A identities, or PII.
- **Zero Duplicated Domain Logic:** Creating a pure, framework-free `@ssanta/shared` package establishes a single source of truth for domain enums, constants, Zod runtime contracts, and localized `en`/`ru` message bundles shared across `@ssanta/backend` and `@ssanta/web` (and ready for future mobile clients).
- **Verified End-to-End Platform Wiring:** Delivering a minimal, responsive localized web shell connected to the backend health endpoint proves workspace builds, live multi-language switching, API contract validation, and CI checks work end-to-end before product complexity is added.

## 2. User Stories

- As a **contributor (human developer or AI agent)**, I want a unified `npm` workspaces TypeScript monorepo with strict linting, layer import-boundary checks, formatting, and single-command test/build scripts so that I can build M2–M5 features rapidly without violating architectural boundaries or duplicating domain logic.
- As a **security reviewer**, I want strict default-deny Firestore Security Rules tested against the local Firebase Emulator Suite and structured backend logging with PII/secret redaction active from the first code commit so that client access and diagnostic logs are safe by construction.
- As an **early visitor or stakeholder**, I want to open the responsive web bootstrap shell on either a desktop or mobile browser, switch live between English (`en`) and Russian (`ru`) with zero hardcoded strings, and see real-time backend connectivity status so that I can verify the platform foundation is live and localized.
- As a **project maintainer / operator**, I want automated GitHub Actions CI verification, a portable production backend container (`Dockerfile`), and clear deployment/DNS runbooks so that every Pull Request is validated automatically and deployment remains portable between Google Cloud / Firebase and a personal VPS.

## 3. Functional Requirements & Acceptance Criteria

- [x] **AC-1 (Unified Monorepo Toolchain & Green Baseline):** Given a clean repository checkout on Node.js 22 LTS with workspace dependencies installed (`npm ci`), when a contributor runs `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run build`, and `npm test`, then all four npm workspaces (`@ssanta/shared`, `@ssanta/backend`, `@ssanta/firebase-rules`, `@ssanta/web`) typecheck cleanly in TypeScript 5.x strict ESM mode, build cleanly (`@ssanta/shared`, `@ssanta/backend`, `@ssanta/web`), satisfy ESLint (including Clean Architecture layer import-boundary rules) and Prettier formatting, and pass all unit, contract, and component smoke tests with zero errors.
- [x] **AC-2 (Shared Pure Domain Contracts & `en`/`ru` i18n Registry):** Given `@ssanta/shared`, when imported by `@ssanta/backend` and `@ssanta/web`, then it exports core domain enums/types (`GroupStatus`, `WishlistVisibility` = `"SANTA_ONLY" | "EVERYONE"`, `ExclusionDirection`, `Locale` = `"en" | "ru"`), all 13 canonical named domain constants aligned with [data-model.md](../../architecture/data-model.md) §3 (`MIN_PARTICIPANTS_FOR_DRAW = 3`, `MAX_GROUP_MEMBERS = 100`, `MAX_EXCLUSIONS_PER_GROUP = 250`, `MAX_WISHLIST_ITEMS = 50`, `MAX_WISHLIST_ITEM_NOTES_LENGTH = 1000`, `MAX_QA_MESSAGE_LENGTH = 2000`, `DEFAULT_QA_PAGE_SIZE = 50`, `MAX_QA_PAGE_SIZE = 100`, `INVITE_TOKEN_BYTES = 32`, `MAX_INVITE_EMAILS_PER_GROUP = 100`, `MAX_INVITE_EMAILS_PER_REQUEST = 20`, `WISHLIST_DIGEST_DEBOUNCE_MINUTES = 15`, `MAX_BUDGET_AMOUNT = 1_000_000_000`, with zero magic numbers), runtime Zod schemas (`HealthResponseSchema`, `ApiErrorCodeSchema` covering all 14 canonical error codes from [api-contract.md](../../architecture/api-contract.md) §1.5, `ApiErrorEnvelopeSchema` = `{ error: { code, messageKey, details? } }`, and `LocaleSchema`), and a typed i18n message key registry with complete `en` and `ru` JSON locale bundles whose 1:1 key parity and non-empty values are enforced by automated Vitest unit tests.
- [x] **AC-3 (Layered Backend API, Health Endpoint, Security Headers, Log Redaction & Notification Port):** Given `@ssanta/backend` organized into strict inward layers (`src/http/`, `src/application/`, `src/ports/`, `src/adapters/`, `src/config/`), when `GET /api/v1/health` is invoked via HTTP or Fastify `inject()`, then it responds with `200 OK`, `Cache-Control: no-store`, security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, emitted on all responses), and a JSON payload conforming strictly to `@ssanta/shared`'s `HealthResponseSchema` (`{ status: 'ok', service: 'ssanta-backend', timestamp }`); invalid/unknown routes and unexpected errors return sanitized payloads matching `ApiErrorEnvelopeSchema` (`{ error: { code, messageKey, details? } }` using typed `errors.*` i18n keys); Pino structured logging redacts all canonical `REDACTED_LOG_PATHS` fields (`req.headers.authorization`, `req.headers.cookie`, `email`, `emails`, `inviteToken`, `inviteUrl`, `inviteTokenHash`, `inviteTokenCiphertext`, `assignments`, `pairs`, `giverUid`, `receiverUid`, `santaUid`, `gifteeUid`, `password`, `token`, top-level and nested equivalents); and outbound notifications are abstracted behind a `NotificationSender` port interface with a non-network `ConsoleNotificationSender` stub.
- [x] **AC-4 (Localized Responsive Web Bootstrap Shell & Live Health Status):** Given `@ssanta/web` built with React 19, Vite 7, TypeScript, Tailwind CSS v4, and `i18next`/`react-i18next` consuming `@ssanta/shared`'s `en` and `ru` bundles, when loaded on Compact (`< 600px`), Medium (`600px–839px`), or Expanded (`>= 840px`) viewports, then it renders the localized app title, a live `en`/`ru` language switcher updating all visible text and `<html lang>` immediately (with zero hardcoded user-facing strings), and a `/api/v1/health` connectivity status badge that cleanly handles loading, healthy, and unreachable/error states (verified by Vitest + React Testing Library tests).
- [x] **AC-5 (Default-Deny Firestore Security Rules & Emulator Verification):** Given `@ssanta/firebase-rules` (`firebase/firebase.json`, `firebase/.firebaserc` with `default: "ssanta-local-dev"`, `firebase/firestore.rules` with `allow read, write: if false;`, and `firebase/firestore.indexes.json` aligned with [data-model.md](../../architecture/data-model.md)), when `npm run test:rules` executes the `@firebase/rules-unit-testing` + Vitest suite against the local Firestore Emulator, then direct client read and write attempts from both unauthenticated visitors and authenticated users are denied across all 12 canonical collections (`users`, `groups`, `inviteTokens`, `members`, `exclusions`, `wishlists`, `draws`, `assignments`, `qaThreads`, `messages`, `wishlistDigests`, `auditEvents`) as well as `collectionGroup` queries on `members` and `wishlistDigests`.
- [x] **AC-6 (Portable Backend Container, CI Pipeline & Deployment Runbook):** Given `infra/Dockerfile`, `.dockerignore`, `.github/workflows/ci.yml`, and `infra/README.md`, then: (a) `.github/workflows/ci.yml` automatically executes format check, build, lint, typecheck, unit/contract/component tests, Firestore Emulator security-rules tests, and Docker build verification on Pull Requests (including stacked PRs) and pushes to `master`; (b) `infra/Dockerfile` builds a production multi-stage container for `@ssanta/backend` portable across Google Cloud Run and a personal VPS; and (c) `infra/README.md` documents Firebase Hosting + Cloud Run + GoDaddy custom domain DNS/TLS + Resend SPF/DKIM/DMARC setup.
- [x] **AC-7 (Complete Package-Level Documentation):** Given the monorepo boundary rules in [AGENTS.md](../../../AGENTS.md) §3, when Feature 001 is complete, then each scaffolded package (`shared/`, `backend/`, `web/`, `firebase/`, `infra/`) contains an up-to-date `README.md` and `docs/architecture.md` aligned with [tech-stack.md](../../architecture/tech-stack.md), [data-model.md](../../architecture/data-model.md), and [api-contract.md](../../architecture/api-contract.md).

## 4. UX & Interaction States

The M1 web interface is intentionally minimal: a single responsive bootstrap shell page that verifies localization, styling tokens, responsive ergonomics, and backend `/api/v1/health` connectivity across desktop (`>= 840px`), tablet/split (`600px–839px`), and mobile (`< 600px`) viewports using CSS breakpoints only (never `User-Agent` sniffing).

- **Default / Loaded (Healthy) State:**
  - Displays a centered, max-width-capped card/shell containing the localized **Secret Santa (`ssanta`)** application title, a concise localized M1 foundation subtitle, an accessible language switcher (`EN` / `RU` with active visual indicator and `aria-pressed`), and a positive/green localized health badge indicating the backend API is reachable (plus a localized **Refresh** action to re-verify health on demand).
  - On mobile viewports (`< 600px`), interactive controls (language toggle buttons and refresh/retry button) maintain touch targets of at least `48px` height/width and stack cleanly without horizontal overflow.
- **Loading State:**
  - On initial mount and during manual refresh, the health status badge displays a neutral localized loading indicator (`Checking service status...` / Russian equivalent) announced politely via `aria-live="polite"`.
  - The language switcher remains immediately interactive while the health request is in flight.
- **Empty State:**
  - Because no user accounts, groups, or wishlists exist in M1, the shell displays a concise localized informational notice stating that Secret Santa group exchanges and sign-in workflows are coming in the next milestone so visitors never encounter a blank or broken screen.
- **Error / Unreachable State:**
  - If `GET /api/v1/health` fails due to network unavailability, timeout, non-2xx HTTP status, or a response payload failing `@ssanta/shared` Zod validation, the badge transitions to a clear localized error/warning state (`Backend unreachable` / Russian equivalent) with a localized **Retry** button (`>= 48px` target).
  - Error copy never leaks raw URLs, stack traces, or internal backend diagnostics to the user.
- **Edge Cases:**
  - **Unsupported browser locale:** Visitors whose browser reports an unsupported locale (e.g., `fr-FR`, `de-DE`) automatically fall back to canonical English (`en`) without console errors.
  - **Longer Cyrillic copy on narrow mobile viewports (`320px`–`375px`):** Russian translations wrap gracefully inside buttons, headings, and status badges without text clipping or horizontal scrolling.
  - **Rapid language toggling:** Switching rapidly between `en` and `ru` updates every visible string synchronously (including in-flight loading or error status messages) with zero stale or mixed-language text.
  - **Unmount or overlapping refresh requests:** An in-flight health check is aborted via `AbortController` when the component unmounts or a new manual check starts, preventing stale responses from overwriting newer state.

## 5. Privacy & Security Requirements

Even though M1 introduces no user accounts, groups, or draws, it establishes the non-negotiable privacy and security perimeter for the entire platform:

- **Ad-Free & Tracking-Free Baseline:** Neither `@ssanta/web` nor `@ssanta/backend` includes any third-party advertising scripts, behavioral analytics SDKs, or tracking pixels in M1 or any subsequent milestone.
- **Assignment Secrecy:** `firebase/firestore.rules` enforces global default-deny (`allow read, write: if false;`) on all paths (`match /{document=**}`). Automated Firebase Emulator tests explicitly confirm that neither unauthenticated visitors nor authenticated users can read or write any of the 12 canonical collections (`users`, `groups`, `inviteTokens`, `members`, `exclusions`, `wishlists`, `draws`, `assignments`, `qaThreads`, `messages`, `wishlistDigests`, `auditEvents`) or run `collectionGroup` queries (`members`, `wishlistDigests`) directly via client SDKs.
- **Admin Match-Graph Access Control:** No match-graph endpoints or admin disclosure UI exist in M1 (deferred to `M3`). ESLint import-boundary rules statically prevent `web/` from importing `backend/` internals, `firebase-admin`, or `firebase/firestore`, reinforcing server-side control from commit 1.
- **Anonymity Guarantees:** No anonymous Q&A or wishlist endpoints exist in M1 (deferred to `M4`), and direct client access to `qaThreads`, `messages`, and `wishlists` is locked down by default-deny Firestore Security Rules.
- **Logging, Security Headers & Telemetry Redaction:**
  - `@ssanta/backend` initializes Pino with a unified `REDACTED_LOG_PATHS` list censoring `req.headers.authorization`, `req.headers.cookie`, `email`, `emails`, `inviteToken`, `inviteUrl`, `inviteTokenHash`, `inviteTokenCiphertext`, `assignments`, `pairs`, `giverUid`, `receiverUid`, `santaUid`, `gifteeUid`, `password`, and `token` (top-level and nested wildcard paths) to `"[REDACTED]"`, verified by an automated backend unit test.
  - `@ssanta/backend` emits `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer` on all responses, plus `Cache-Control: no-store` on `GET /api/v1/health`.
  - `GET /api/v1/health` returns only non-sensitive operational metadata (`status`, `service`, `timestamp`) and zero version strings, environment secrets, host credentials, or internal stack traces.
  - `ConsoleNotificationSender` logs only privacy-safe stub metadata (`{ transport: 'console-stub', kind, locale, subjectKey }`) — never recipient email addresses or message contents.

## 6. Internationalization (i18n) & Notifications Impact

- **User-Facing Strings (`web/` via `@ssanta/shared`):**
  - Introduces the canonical i18n message key registry and initial JSON locale bundles (`en.json` and `ru.json`) inside `@ssanta/shared` under cohesive namespaces:
    - `app.*` (application title, foundation subtitle, milestone status note)
    - `language.*` (switcher accessible label, English/Russian locale labels)
    - `health.*` (status label, loading/healthy/unreachable copy, refresh/retry action labels)
    - `errors.*` (`errors.validationFailed`, `errors.notFound`, `errors.internalError` — typed i18n keys emitted in `ApiErrorEnvelope.error.messageKey` by `@ssanta/backend`)
    - `common.*` (shared accessible labels and generic error fallback copy)
  - Zero hardcoded user-facing strings are permitted in `web/src/` components or hooks.
  - Automated unit tests in `@ssanta/shared` verify exact deep key parity between `en.json` and `ru.json` and forbid empty translations.
- **Email Notifications (`backend/`):**
  - No live transactional emails are triggered in M1.
  - Defines the `NotificationSender` port interface (`backend/src/ports/`) and `ConsoleNotificationSender` stub (`backend/src/adapters/`) so M2–M5 use cases depend only on the port abstraction and Resend plugs in cleanly in M5.
- **Locale & Formatting:**
  - Defines `SUPPORTED_LOCALES = ["en", "ru"]` and `DEFAULT_LOCALE = "en"` in `@ssanta/shared` along with a pure `resolveSupportedLocale` helper (mapping `ru*` → `"ru"` and defaulting all other locales to `"en"`).
  - Updates `<html lang="...">` on initial detection and whenever the user switches languages in the shell. Locale-aware date and currency formatting helpers will be added in `M2` when group budgets and exchange dates are introduced.

## 7. Documented Assumptions & Rationale

- **Assumption 1 (Ship Both `en` and `ru` Bundles in M1):** Include complete English (`en`) and Russian (`ru`) locale bundles and a working language switcher in the M1 bootstrap shell rather than English-only — *Rationale:* Validating multi-language switching, key-parity unit tests, and longer Cyrillic copy layout on mobile from commit 1 prevents hardcoded strings and i18n retrofitting across M2–M5 (building directly on `PR-8` and `A-5`).
- **Assumption 2 (Strict Global Default-Deny Firestore Rules in M1):** Lock down the entire Firestore database with `allow read, write: if false;` in M1 rather than prematurely opening client read rules — *Rationale:* All sensitive reads and writes in `ssanta` flow through `@ssanta/backend` via the Firebase Admin SDK (which bypasses client security rules). Starting fully closed guarantees defense-in-depth by default; any future narrowly scoped client rule requires explicit spec justification and allow/deny emulator tests.
- **Assumption 3 (Native `npm` Workspaces Without Extra Monorepo Orchestrators):** Use Node.js 22 LTS built-in `npm` workspaces with explicit root scripts instead of Turborepo, Nx, or Bazel — *Rationale:* With four npm workspaces (`@ssanta/shared`, `@ssanta/backend`, `@ssanta/firebase-rules`, `@ssanta/web`) plus `infra/`, native `npm` workspaces deliver the lowest ceremony, zero extra daemon/cache failure modes, and effortless onboarding while keeping migration to a task runner trivial if the monorepo ever grows significantly.
- **Assumption 4 (Same-Origin `/api/*` Routing via Vite Dev Proxy & Production Rewrites):** `@ssanta/web` issues relative `/api/v1/health` requests, proxied by Vite during local development to the local Fastify port (`http://127.0.0.1:3001` by default) and rewritten by Firebase Hosting (or VPS reverse proxy) to `@ssanta/backend` in production — *Rationale:* Eliminates production CORS complexity, matches the production edge topology in [overview.md](../../architecture/overview.md), and keeps `web/` free of hardcoded backend origins.
- **Assumption 5 (Credential-Free Local & CI Smoke Execution in M1):** M1 build, unit, contract, component, and Firestore Emulator rules tests run 100% locally and in GitHub Actions without live Google Cloud / Firebase credentials or paid API keys — *Rationale:* Keeps contributor onboarding instant and CI deterministic; Firebase Admin Auth/Firestore runtime wiring against emulators and staging projects begins in `M2`.

## 8. Out of Scope (Non-Goals)

Feature 001 strictly builds the M1 technical foundation and explicitly excludes all M2–M5 product functionality:

- Firebase Authentication sign-in/registration UI, Google Sign-In, Email/Password verification, password reset, and user profile CRUD (`M2` / `PR-1`).
- Group creation, editing, dashboard listing, shareable invite links, and membership management (`M2` / `PR-2`, `PR-3`).
- Gift exclusions, Secret Santa derangement/matching algorithm implementation, atomic draws/re-draws, and the opt-in Admin match-graph disclosure flow (`M3` / `PR-3`, `PR-4`, `PR-5`).
- Per-group wishlists and `SANTA_ONLY` vs. `EVERYONE` visibility controls (`M4` / `PR-6`).
- Anonymous Q&A messaging threads (`M4` / `PR-7`).
- Live transactional email delivery via Resend and localized email template rendering (`M5` / `PR-8`).
- Provisioning live production GCP/Firebase projects, deploying to Cloud Run/VPS, or configuring live GoDaddy DNS records (`M5`).
- Playwright end-to-end browser test suite (introduced in `M2` once multi-screen authenticated user journeys exist; M1 verifies the shell via Vitest + React Testing Library).
