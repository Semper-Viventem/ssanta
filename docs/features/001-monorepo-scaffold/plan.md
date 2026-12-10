# Technical Plan: 001 — Monorepo Scaffold, Shared Contracts, Emulator Rules & CI Baseline

- **Status:** Implemented
- **Product Specification:** [spec.md](spec.md)
- **Affected Packages:** `shared`, `backend`, `web`, `firebase`, `infra`

## 1. Architecture & Design Summary

Feature 001 turns `ssanta` from a documentation-only repository into a compilable, linted, and tested **full-stack TypeScript monorepo** aligned with [docs/architecture/overview.md](../../architecture/overview.md), [docs/architecture/tech-stack.md](../../architecture/tech-stack.md), [docs/architecture/data-model.md](../../architecture/data-model.md), [docs/architecture/api-contract.md](../../architecture/api-contract.md), [docs/architecture/architecture-guidelines.md](../../architecture/architecture-guidelines.md), and [docs/architecture/engineering-principles.md](../../architecture/engineering-principles.md).

```mermaid
flowchart TB
    subgraph Root["Monorepo Root (npm workspaces, Node 22 LTS, TS 5.x strict ESM, ESLint + Prettier)"]
        CI[".github/workflows/ci.yml"]
        Infra["infra/ (Multi-Stage Backend Dockerfile & Runbook)"]
    end

    subgraph Shared["shared/ (@ssanta/shared — Pure Domain & Contracts)"]
        SharedDomain["Enums & Named Constants"]
        SharedContracts["Zod Schemas (Health, Error Envelope, Locale)"]
        SharedI18n["Typed i18n Keys + en.json / ru.json"]
    end

    subgraph Web["web/ (@ssanta/web — React 19 + Vite 7 + Tailwind v4)"]
        WebApp["src/App.tsx (Container Wiring)"]
        WebUI["src/ui/ (BootstrapShellPage, LanguageSwitcher, HealthStatusBadge)"]
        WebState["src/state/ (useHealthCheck)"]
        WebAdapters["src/adapters/ (health-client, i18n)"]
    end

    subgraph Backend["backend/ (@ssanta/backend — Fastify 5 + Zod + Pino)"]
        BackendHTTP["src/http/ (build-server, GET /api/v1/health, error-mapper)"]
        BackendApp["src/application/ (get-health-status)"]
        BackendPorts["src/ports/ (NotificationSender, Clock)"]
        BackendAdapters["src/adapters/ (ConsoleNotificationSender)"]
        BackendConfig["src/config/ (env, Pino redaction logger)"]
    end

    subgraph Firebase["firebase/ (Rules, Indexes & Emulator Suite)"]
        Rules["firestore.rules (Default-Deny) & firestore.indexes.json"]
        RulesTests["@firebase/rules-unit-testing + Vitest"]
    end

    WebApp --> WebUI
    WebApp --> WebState
    WebUI --> SharedI18n
    WebState --> WebAdapters
    WebAdapters --> SharedContracts
    WebAdapters -->|"loads locale bundles"| SharedI18n
    WebAdapters -->|"GET /api/v1/health"| BackendHTTP

    BackendHTTP --> SharedContracts
    BackendHTTP --> BackendApp
    BackendApp --> BackendPorts
    BackendAdapters -.->|"implements"| BackendPorts
    BackendHTTP --> BackendConfig

    RulesTests -->|"Firestore Emulator"| Rules
```

### Key Architectural & Boundary Decisions

- **Strict Inward Layering Enforced by ESLint:** ESLint `no-restricted-imports` rules verify statically that:
  - `shared/` never imports `backend/`, `web/`, `firebase/`, React, Fastify, `firebase-admin`, or Node.js I/O modules.
  - `web/` never imports `backend/`, `firebase-admin`, `firebase/firestore`, or `firebase/firestore/*`, and `web/src/ui/` never imports `web/src/adapters/` directly (must flow through `src/state/`).
  - `backend/src/application/**` and `backend/src/ports/**` never import `backend/src/http/**`, `backend/src/adapters/**`, `fastify`, `firebase-admin`, or `resend`.
- **Secrecy-by-Design from Commit 1:** `firebase/firestore.rules` defaults to `allow read, write: if false;` across all documents, and `@ssanta/backend` configures Pino redaction paths at logger construction time (both verified by automated tests).
- **Clean Naming & Small Functions:** Every function remains well under 100 physical lines, uses domain-accurate single-action names (avoiding vague `Manager`/`Delegate`/`Helper`/`Utils`/`Handler` or `"And"` names per [engineering-principles.md](../../architecture/engineering-principles.md)), and eliminates magic numbers and hardcoded user-facing strings.

## 2. Documentation Updates Required First

Per [docs/workflow/development-workflow.md](../../workflow/development-workflow.md), the following source-of-truth documents must be finalized and pass independent spec/plan review **prior to** writing production code, and each scaffolded package ships with its own package docs in its introducing PR:

- [x] [docs/architecture/tech-stack.md](../../architecture/tech-stack.md) — Locked M1 full-stack TypeScript monorepo, Firebase Hosting + Cloud Run (VPS-portable), Resend, and testing/linting toolchain decisions.
- [x] [docs/architecture/data-model.md](../../architecture/data-model.md) — Authoritative Firestore collections, security-rule default-deny posture, and baseline composite indexes.
- [x] [docs/architecture/api-contract.md](../../architecture/api-contract.md) — Versioned `/api/v1/*` HTTP contract including `GET /api/v1/health` and standard `ApiErrorEnvelope`.
- [x] [docs/features/001-monorepo-scaffold/spec.md](spec.md) & [plan.md](plan.md) — Reviewed with zero open `High` or `Medium` findings.
- [x] Package-level docs created alongside each scaffolded package (per [AGENTS.md](../../../AGENTS.md) §3):
  - `shared/README.md` & `shared/docs/architecture.md`
  - `backend/README.md` & `backend/docs/architecture.md`
  - `web/README.md` & `web/docs/architecture.md`
  - `firebase/README.md` & `firebase/docs/architecture.md`
  - `infra/README.md` & `infra/docs/architecture.md`

## 3. Detailed Design by Module

### 3.1 Root Workspace Tooling & Shared Domain, Validation & Contracts (`/` + `shared/`)

#### Root Configuration
- **`package.json`:**
  - `"private": true`, `"type": "module"`, `"engines": { "node": ">=22.0.0" }`.
  - **Incremental `"workspaces"` Expansion Across Stacked PRs:** Root `"workspaces"` and workspace-scoped root scripts expand step by step as each package lands so **every PR in the stack** runs `npm ci`, `format:check`, `lint`, `typecheck`, `build`, and tests 100% independently:
    - PR 1: `["shared"]`
    - PR 2: `["shared", "backend"]`
    - PR 3: `["shared", "backend", "firebase"]`
    - PR 4 & PR 5 (final state): `["shared", "backend", "firebase", "web"]`
  - Unified scripts (final state after PR 4):
    - `build`: builds `@ssanta/shared` first, then `@ssanta/backend` and `@ssanta/web` (explicit topological order so `@ssanta/shared` declarations and ESM output are always up to date).
    - `typecheck`: pre-builds `@ssanta/shared` (`npm run build --workspace=@ssanta/shared`) for clean-checkout safety, followed by `tsc --noEmit` across `shared`, `backend`, `firebase`, and `web`.
    - `lint`: pre-builds `@ssanta/shared` (`npm run build --workspace=@ssanta/shared`) for clean-checkout safety, followed by `eslint .` across all workspace source and test files.
    - `format:check` / `format`: runs `prettier --check .` / `prettier --write .`.
    - `test`: runs Vitest suites in `shared`, `backend`, and `web` (runs fast with zero Java/emulator dependency).
    - `test:rules`: runs `npm run test:rules --workspace=@ssanta/firebase-rules` (executes `firebase emulators:exec --project ssanta-local-dev --only firestore` against `firebase/firestore.rules`).
- **`tsconfig.base.json`:** TypeScript 5.x strict baseline (`strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`, `noImplicitOverride: true`, `noUnusedLocals: true`, `noUnusedParameters: true`, `target: "ES2023"`, `skipLibCheck: true`). Node packages (`shared`, `backend`, `firebase`) use `"module": "NodeNext"` / `"moduleResolution": "NodeNext"`; `web` overrides to `"module": "ESNext"` / `"moduleResolution": "Bundler"` for Vite 7.
- **`eslint.config.mjs`:** ESLint v9 flat config with type-checked `typescript-eslint` strict rules explicitly scoped to `files: ['**/*.{ts,tsx}']` (so root JS/MJS config files such as `eslint.config.mjs` lint cleanly), Prettier compatibility (`eslint-config-prettier`), strict physical-line `max-lines-per-function` enforcement (`['error', { max: 100, skipBlankLines: false, skipComments: false }]`), and scoped `no-restricted-imports` blocks enforcing every package and internal layer boundary in §1 (including banning `firebase/firestore` and `firebase/firestore/*` in `web/`, and banning `fastify`, `firebase-admin`, and `resend` in `backend/src/application/**` and `backend/src/ports/**`).
- **`.prettierrc.json` & `.prettierignore`:** Consistent formatting across `.ts`, `.tsx`, `.json`, `.mjs`, `.css`, and `.yml` (ignoring `dist/`, `node_modules/`, `package-lock.json`, `coverage/`, `.firebase/`, and intentionally excluding `*.md` via `.prettierignore` so documentation prose keeps manual markdown table formatting).

#### Shared Package (`shared/` — `@ssanta/shared`)
Pure runtime-neutral TypeScript package (only runtime dependency: `zod`):
- **Domain Models & Constants:**
  - `src/domain/enums.ts`:
    - `GroupStatus`: `'OPEN' | 'DRAWN' | 'REDRAW_REQUIRED' | 'ARCHIVED'` (with `GROUP_STATUSES` const tuple + Zod schema).
    - `WishlistVisibility`: `'SANTA_ONLY' | 'EVERYONE'` (with `WISHLIST_VISIBILITIES` const tuple).
    - `ExclusionDirection`: `'BIDIRECTIONAL' | 'ONE_WAY'` (with `EXCLUSION_DIRECTIONS` const tuple).
    - `Locale`: `'en' | 'ru'` (with `SUPPORTED_LOCALES = ['en', 'ru'] as const` and `DEFAULT_LOCALE = 'en'`).
  - `src/domain/constants.ts`:
    - Canonical shared domain limits matching [data-model.md](../../architecture/data-model.md) §3:
      - `MIN_PARTICIPANTS_FOR_DRAW = 3` (per `A-1` in [requirements.md](../../product/requirements.md))
      - `MAX_GROUP_MEMBERS = 100`
      - `MAX_EXCLUSIONS_PER_GROUP = 250`
      - `MAX_WISHLIST_ITEMS = 50`
      - `MAX_WISHLIST_ITEM_NOTES_LENGTH = 1000`
      - `MAX_QA_MESSAGE_LENGTH = 2000`
      - `DEFAULT_QA_PAGE_SIZE = 50`
      - `MAX_QA_PAGE_SIZE = 100`
      - `INVITE_TOKEN_BYTES = 32`
      - `MAX_INVITE_EMAILS_PER_GROUP = 100`
      - `MAX_INVITE_EMAILS_PER_REQUEST = 20`
      - `WISHLIST_DIGEST_DEBOUNCE_MINUTES = 15`
      - `MAX_BUDGET_AMOUNT = 1_000_000_000`
    - `API_VERSION_PREFIX = '/api/v1'` and `HEALTH_ENDPOINT_PATH = '/api/v1/health'`.
    - `FIRESTORE_COLLECTIONS` named constants covering all 12 canonical collections from [data-model.md](../../architecture/data-model.md): `users`, `groups`, `inviteTokens`, `members`, `exclusions`, `wishlists`, `draws`, `assignments`, `qaThreads`, `messages`, `wishlistDigests`, `auditEvents`.
- **Shared API DTO Contracts & Error Codes:**
  - `src/contracts/common.ts`: `LocaleSchema`, `ApiErrorCodeSchema` covering all 14 canonical error codes (`UNAUTHENTICATED`, `EMAIL_NOT_VERIFIED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_ERROR`, `CONFLICT`, `DRAW_INFEASIBLE`, `MIN_PARTICIPANTS_NOT_MET`, `SPOILER_CONFIRMATION_REQUIRED`, `INVITE_DISABLED`, `INVITE_EMAIL_LIMIT_REACHED`, `GROUP_ARCHIVED`, `RATE_LIMITED`, `INTERNAL_ERROR`), and `ApiErrorEnvelopeSchema` (`{ error: { code: ApiErrorCode, messageKey: I18nMessageKey, details?: Record<string, unknown> } }` — zero English `message` prose field and no `requestId` field in the envelope), matching [api-contract.md](../../architecture/api-contract.md) §1.4–§1.5 verbatim.
  - `src/contracts/health.ts`: `HealthResponseSchema` (`{ status: z.literal('ok'), service: z.literal('ssanta-backend'), timestamp: z.string().datetime() }`) and exported `HealthResponse` type matching [api-contract.md](../../architecture/api-contract.md) §3.1 verbatim (no `version` field).
- **Typed i18n Key Definitions & Bundles:**
  - `src/i18n/locales/en.json` & `src/i18n/locales/ru.json`: Structured nested JSON covering `app.*`, `language.*`, `health.*`, `errors.*` (`errors.validationFailed`, `errors.notFound`, `errors.internalError`), and `common.*` copy for the M1 shell and backend error envelopes.
  - `src/i18n/keys.ts`: Recursive TypeScript dot-key type (`I18nMessageKey`) derived directly from `en.json` plus `I18N_RESOURCES` map and pure `resolveSupportedLocale(input?: string | null): Locale` function.
- **Package Entrypoint (`package.json`):** Explicit ESM `"exports"` pointing to compiled `./dist/index.js` and `./dist/index.d.ts` so both Node.js 22 (`backend`) and Vite 7 (`web`) resolve `@ssanta/shared` cleanly.

### 3.2 Backend API & Trusted Server Logic (`backend/` — `@ssanta/backend`)

Fastify 5 + TypeScript + Zod + Pino organized into strict inward layers:
- **`src/config/`:**
  - `env.ts`: `parseBackendConfig(rawEnv)` using Zod (`PORT` defaulting to `3001` in local dev so it never collides with Firestore Emulator `8080` — overridden to `8080` in `infra/Dockerfile`/Cloud Run; `HOST` defaulting to `'0.0.0.0'`; `NODE_ENV`; `LOG_LEVEL`).
  - `logger.ts`: `createLoggerOptions(config)` defining `Pino` structured logging with the canonical `REDACTED_LOG_PATHS` constant covering:
    - `req.headers.authorization`, `req.headers.cookie`
    - Top-level and nested wildcard paths (`<field>`, `*.<field>`, `*.*.<field>`) for: `email`, `emails`, `inviteToken`, `inviteUrl`, `inviteTokenHash`, `inviteTokenCiphertext`, `assignments`, `pairs`, `giverUid`, `receiverUid`, `santaUid`, `gifteeUid`, `password`, `token`
    - Configured with `censor: '[REDACTED]'`.
- **`src/ports/`:**
  - `clock.ts`: `Clock` interface (`now(): Date`) + `SystemClock` implementation.
  - `notification-sender.ts`: `NotificationSender` interface (`send(message: NotificationMessage): Promise<void>`) defining `kind`, `recipientEmail`, `locale`, `subjectKey`, and `templateParams` (keeping concrete Resend SDK decoupled until M5).
- **`src/adapters/`:**
  - `console-notification-sender.ts`: `ConsoleNotificationSender` implementing `NotificationSender`. Logs strictly privacy-safe operational metadata (`{ transport: 'console-stub', kind, locale, subjectKey }`) via the structured logger — never recipient email addresses or message content.
- **`src/application/`:**
  - `get-health-status.ts`: Pure single-purpose use case `buildHealthStatus({ clock }): HealthResponse` returning `{ status: 'ok', service: 'ssanta-backend', timestamp: clock.now().toISOString() }`.
- **`src/http/`:**
  - `routes/health.ts`: `registerHealthRoute(app, deps)` registering `GET /api/v1/health` (using `HEALTH_ENDPOINT_PATH` from `@ssanta/shared`), setting `Cache-Control: no-store`, and returning `200 OK` with validated `HealthResponse`.
  - `error-mapper.ts`: `mapErrorToEnvelope(error)` + `registerErrorHandling(app)` mapping Zod validation errors (`400 VALIDATION_ERROR` with `messageKey: 'errors.validationFailed'`), unknown routes (`404 NOT_FOUND` with `messageKey: 'errors.notFound'`), and unexpected errors (`500 INTERNAL_ERROR` with `messageKey: 'errors.internalError'`) into `ApiErrorEnvelope` (`@ssanta/shared`) without English prose messages, `requestId`, stack traces, or internal details.
  - `build-server.ts`: `buildBackendServer(dependencies)` assembling the Fastify instance with Pino redaction options, a global `onSend` hook setting security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`) on all responses, error handling, and health routes. Exposed separately from `listen()` so all contract tests run instantaneously via `app.inject()`.
- **`src/index.ts`:** Loads validated config, creates `ConsoleNotificationSender` and `SystemClock`, builds server, binds `HOST:PORT`, and handles `SIGTERM`/`SIGINT` graceful shutdown.

### 3.3 Web Frontend (`web/` — `@ssanta/web`)

React 19 + Vite 7 + TypeScript + Tailwind CSS v4 + `i18next`/`react-i18next` organized into strict inward layers:
- **`src/styles/theme.css`:** Imported in `src/main.tsx`; loads `@import "tailwindcss";` and defines Tailwind CSS v4 `@theme` custom breakpoints and layout tokens matching [architecture-guidelines.md](../../architecture/architecture-guidelines.md) §4:
  - `--breakpoint-medium: 37.5rem;` (`600px`)
  - `--breakpoint-expanded: 52.5rem;` (`840px`)
  - `--container-shell: 40rem;` (named shell max-width token)
- **`src/adapters/`:**
  - `i18n.ts`: `createWebI18n()` (and singleton `webI18n`) configuring `i18next` + `react-i18next` with `I18N_RESOURCES` from `@ssanta/shared`, initial locale resolved via `resolveSupportedLocale(navigator.language)`, `fallbackLng: DEFAULT_LOCALE`, and listener syncing `document.documentElement.lang` and `document.title` on every locale change.
  - `health-client.ts`: `fetchHealthStatus(signal?: AbortSignal, fetcher?: typeof fetch)` calling `HEALTH_ENDPOINT_PATH` (`/api/v1/health`) with named timeout constant (`HEALTH_REQUEST_TIMEOUT_MS = 5000`), parsing the response through `HealthResponseSchema.parse(...)`, and returning `Promise<HealthResponse>` (rejecting on non-2xx status, timeout, abort, or schema failure).
- **`src/state/`:**
  - `use-health-check.ts`: Unidirectional state hook managing `HealthCheckState` (`loading` | `healthy` | `error`) and exposing `{ state, retry }` (re-exporting `type { HealthFetcher }` so `App.tsx` never imports `src/adapters/` directly). Uses `AbortController` to cancel superseded or unmounted requests cleanly.
- **`src/ui/`:**
  - `LanguageSwitcher.tsx`: Stateless presentational component (`currentLocale`, `onSelectLocale`, `translate`) rendering `EN` / `RU` buttons with `min-h-12 min-w-12` (`>= 48px` mobile touch targets), `aria-pressed`, and localized labels.
  - `HealthStatusBadge.tsx`: Stateless presentational component (`state`, `locale`, `onRetry`, `translate`) rendering localized loading / healthy / unreachable badge states inside an `aria-live="polite"` region, with an accessible localized Refresh/Retry button (`min-h-12`).
  - `BootstrapShellPage.tsx`: Responsive single-page shell using Tailwind v4 `@theme` utilities (`medium:`, `expanded:`, and `max-w-shell` aligned with Compact `< 600px`, Medium `600px–839px`, Expanded `>= 840px`) displaying localized title, subtitle, `LanguageSwitcher`, `HealthStatusBadge`, and M1 milestone note. Zero hardcoded user-facing prose.
- **`src/App.tsx` & `src/main.tsx`:** Thin stateful container wiring `useHealthCheck()` + `useTranslation()` into `BootstrapShellPage`, importing `src/styles/theme.css`, initializing i18n, and mounting into `#root`.
- **`vite.config.ts`:** Configures `@vitejs/plugin-react`, `@tailwindcss/vite`, and local dev proxy forwarding `/api` → `process.env.VITE_API_PROXY_TARGET ?? 'http://127.0.0.1:3001'`.

### 3.4 Firebase Rules, Indexes & Emulator Config (`firebase/` — `@ssanta/firebase-rules`)

- **`firebase/firebase.json`:**
  - `firestore`: `{ "rules": "firestore.rules", "indexes": "firestore.indexes.json" }`.
  - `hosting`: serves `../web/dist`, rewrites `/api/**` to Cloud Run service (`serviceId: "ssanta-backend"`, `region: "europe-west1"` — configurable at M5), and rewrites `**` to `/index.html` for SPA routing.
  - `emulators`: Auth (`9099`), Firestore (`8080`), Emulator UI (`4000`), `singleProjectMode: true`.
- **`firebase/.firebaserc`:** `{ "projects": { "default": "ssanta-local-dev" } }` (local emulator alias; no live GCP project ID committed).
- **`firebase/tsconfig.json`:** Extends `../tsconfig.base.json` (`"module": "NodeNext"`, `"moduleResolution": "NodeNext"`, `"noEmit": true`) so `firebase/tests/**/*.ts` typechecks under root `npm run typecheck`.
- **`firebase/firestore.rules`:**
  ```
  rules_version = '2';

  service cloud.firestore {
    match /databases/{database}/documents {
      // Defense-in-depth: all reads and writes are mediated by @ssanta/backend via Firebase Admin SDK.
      match /{document=**} {
        allow read, write: if false;
      }
    }
  }
  ```
- **`firebase/firestore.indexes.json`:** Valid Firestore indexes manifest containing baseline composite indexes aligned with [docs/architecture/data-model.md](../../architecture/data-model.md) (so the emulator validates index syntax on every test run).
- **`firebase/package.json` & `firebase/tests/firestore.rules.test.ts`:** Workspace package `@ssanta/firebase-rules` whose `test:rules` script runs `firebase emulators:exec --project ssanta-local-dev --only firestore "vitest run"`, using `@firebase/rules-unit-testing` and Vitest to verify direct client `get`, `list`, `create`, `update`, and `delete` operations fail (`assertFails`) for both unauthenticated and authenticated users across all 12 canonical collections (`users`, `groups`, `inviteTokens`, `members`, `exclusions`, `wishlists`, `draws`, `assignments`, `qaThreads`, `messages`, `wishlistDigests`, `auditEvents`) plus `collectionGroup` queries on `members` and `wishlistDigests`.

### 3.5 Infrastructure & Deployment (`infra/` + `.github/`)

- **`infra/Dockerfile`:** Multi-stage Node.js 22 (`node:22-alpine`) production container for `@ssanta/backend`:
  - **Builder stage:** Copies root `package.json`, `package-lock.json`, `tsconfig.base.json`, and all four workspace `package.json` manifests (`shared/package.json`, `backend/package.json`, `web/package.json`, `firebase/package.json`); runs `npm ci --workspace=@ssanta/shared --workspace=@ssanta/backend --include-workspace-root`; copies `shared/` and `backend/` sources; builds `@ssanta/shared` then `@ssanta/backend`.
  - **Production runner stage:** Clean `node:22-alpine` image, non-root `node` user; copies root `package.json`, `package-lock.json`, and all four workspace `package.json` manifests (`shared/package.json`, `backend/package.json`, `web/package.json`, `firebase/package.json`); installs production-only workspace dependencies via `npm ci --omit=dev --workspace=@ssanta/shared --workspace=@ssanta/backend`; copies compiled `shared/dist` and `backend/dist` (so Node 22 ESM `"exports"` resolution for `@ssanta/shared` resolves cleanly via the workspace symlink); sets `NODE_ENV=production` and `PORT=8080`, exposes `8080`, and runs `node backend/dist/index.js`. Runs identically on Google Cloud Run and a personal VPS (behind Caddy/Nginx).
- **`.dockerignore`:** Excludes `.git`, `node_modules`, `dist`, `docs`, `.env*`, and test coverage files, plus excludes `web/*` with `!web/package.json` and `firebase/*` with `!firebase/package.json` so npm workspace manifests remain present for `npm ci` while unrelated source and test trees stay out of the Docker build context.
- **`.github/workflows/ci.yml`:** Triggered on `pull_request` (all target branches, including stacked PRs) and `push` to `master`:
  - Checks out repo, sets up Node.js 22 LTS (with `npm` cache) and Java 21 Temurin (required for Firestore Emulator).
  - Runs in sequence: `npm ci` → `npm run format:check` → `npm run build` → `npm run lint` → `npm run typecheck` → `npm test` → `npm run test:rules` → `docker build -f infra/Dockerfile -t ssanta-backend:ci .` (validating container buildability on every PR; root `lint` and `typecheck` also pre-build `@ssanta/shared` for clean-checkout safety).
- **`infra/README.md` & `infra/docs/architecture.md`:** Documents:
  - Primary deployment architecture (**Firebase Hosting + Cloud Run**) and portable **Personal VPS + Docker + Caddy/Nginx** alternative using `infra/Dockerfile`.
  - GoDaddy custom domain DNS & TLS configuration (`A`/`TXT` verification records for Firebase Hosting; `A`/`AAAA` + automatic Let's Encrypt for VPS).
  - Resend transactional email DNS authentication on GoDaddy (`SPF`, `DKIM`, `DMARC`).
  - Local port allocation map (Vite `5173`, Fastify dev `3001`, Firestore Emulator `8080`, Auth Emulator `9099`, Emulator UI `4000`) and required environment variables.

## 4. Testing Strategy

- **Unit Tests (`shared/` — Vitest):**
  - Domain enums & constants (`MIN_PARTICIPANTS_FOR_DRAW === 3`, canonical limit constants from `data-model.md` §3, `WishlistVisibility` = `'SANTA_ONLY' | 'EVERYONE'`, `SUPPORTED_LOCALES` = `['en', 'ru']`, and all 12 `FIRESTORE_COLLECTIONS` names).
  - Zod schema validation for `HealthResponseSchema` (strict `{ status: 'ok', service: 'ssanta-backend', timestamp }`), `ApiErrorCodeSchema` (all 14 canonical codes), `ApiErrorEnvelopeSchema` (`{ error: { code, messageKey, details? } }`), and `LocaleSchema` (valid payloads pass; missing/invalid/malformed fields fail).
  - `resolveSupportedLocale` edge cases (`'en'`, `'en-US'`, `'ru'`, `'ru-RU'`, `'fr-FR'`, `''`, `undefined`).
  - i18n key-parity test asserting `en.json` and `ru.json` (including `errors.*`) have identical nested key trees and zero empty string values.
- **Backend Contract & Security-Hygiene Tests (`backend/` — Vitest + Fastify `inject()`):**
  - `GET /api/v1/health` returns `200 OK`, parses cleanly through `HealthResponseSchema` (`{ status: 'ok', service: 'ssanta-backend', timestamp }` with no `version` field), and sets `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.
  - Unknown routes (`GET /api/v1/unknown`) return `404` conforming to `ApiErrorEnvelopeSchema` (`code: 'NOT_FOUND'`, `messageKey: 'errors.notFound'`, no stack trace, no `message`/`requestId`) with `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.
  - Unhandled error route (test-injected) returns `500` conforming to `ApiErrorEnvelopeSchema` (`code: 'INTERNAL_ERROR'`, `messageKey: 'errors.internalError'`, sanitized, no stack trace) with `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.
  - **Pino Redaction Test:** Writes structured log entries to an in-memory stream containing every field in `REDACTED_LOG_PATHS` (`req.headers.authorization`, `req.headers.cookie`, `email`, `emails`, `inviteToken`, `inviteUrl`, `inviteTokenHash`, `inviteTokenCiphertext`, `assignments`, `pairs`, `giverUid`, `receiverUid`, `santaUid`, `gifteeUid`, `password`, and `token` — both top-level and nested) and asserts none of the raw sensitive strings appear in the serialized output and all are replaced with `"[REDACTED]"`.
  - **`ConsoleNotificationSender` Test:** Verifies stub invocation succeeds and logged metadata omits recipient email addresses and message bodies.
- **Firebase Security Rules Tests (`firebase/` — Vitest + `@firebase/rules-unit-testing` + Firestore Emulator):**
  - Runs under `firebase emulators:exec --project ssanta-local-dev --only firestore` via `npm run test:rules`.
  - Asserts `assertFails` on `get`, `list`, `create`, `update`, and `delete` for both unauthenticated (`unauthenticatedContext()`) and authenticated (`authenticatedContext('user-1')`) clients across all 12 canonical collection paths:
    - `users/user-1`
    - `groups/group-1`
    - `inviteTokens/token-hash-1`
    - `groups/group-1/members/user-1`
    - `groups/group-1/exclusions/excl-1`
    - `groups/group-1/wishlists/user-1`
    - `groups/group-1/draws/draw-1`
    - `groups/group-1/draws/draw-1/assignments/user-1`
    - `groups/group-1/qaThreads/thread-1`
    - `groups/group-1/qaThreads/thread-1/messages/msg-1`
    - `groups/group-1/wishlistDigests/draw-1_user-1`
    - `groups/group-1/auditEvents/event-1`
  - Asserts `assertFails` for both unauthenticated and authenticated clients on `collectionGroup('members')` and `collectionGroup('wishlistDigests')` queries.
- **Web Component Smoke Tests (`web/` — Vitest + React Testing Library + jsdom):**
  - Renders initial loading badge, then transitions to localized healthy badge when mocked `GET /api/v1/health` resolves with a valid `HealthResponse`.
  - Renders localized unreachable/error badge on network rejection, non-200 status, or malformed JSON payload, and re-fetches when clicking the localized Retry button.
  - Clicking the language switcher toggles live between `en` and `ru`, verifying visible headings, status badges, and `document.documentElement.lang` update cleanly with zero raw i18n keys rendered.
  - Unmounting while a health request is in flight aborts the `AbortController` signal cleanly.

## 5. Planned Commit Stack & Stacked PR Plan

To strictly honor the **< 750 hand-written changed lines per PR** limit in [docs/architecture/architecture-guidelines.md](../../architecture/architecture-guidelines.md) §7 (excluding generated `package-lock.json` lockfile updates), Feature 001 is split into a clean **5-PR stack** (`master <- PR 1 <- PR 2 <- PR 3 <- PR 4 <- PR 5`), one PR per package boundary (~300–650 hand-written changed lines each). Root `package.json` `"workspaces"` and workspace-scoped root scripts expand incrementally with each PR so **every PR installs (`npm ci`), builds, typechecks, lints, and passes all active tests independently**.

### PR 1 — `feat/001-pr1-workspace-and-shared` *(Base: `master` · Est. ~450 hand-written lines)*
1. `chore(infra): initialize root npm workspace config (shared), strict tsconfig, eslint boundaries, and prettier`
2. `feat(shared): add core domain enums, constants, zod contracts, and en/ru i18n bundles`
3. `test(shared): add unit tests for zod contracts, domain constants, locale resolver, and i18n key parity`
4. `docs(shared): add package README and architecture documentation`

*PR 1 Verification Gate (`workspaces: ["shared"]`):* `npm ci && npm run format:check && npm run lint && npm run typecheck && npm run build && npm test`.

### PR 2 — `feat/001-pr2-backend` *(Base: `feat/001-pr1-workspace-and-shared` · Est. ~500 hand-written lines)*
1. `chore(infra): expand root npm workspaces and scripts for backend`
2. `feat(backend): scaffold layered fastify server, security headers, pino redaction, notification port, and health route`
3. `test(backend): add health contract, headers, error envelope, notification stub, and pino redaction tests`
4. `docs(backend): add package README and architecture documentation`

*PR 2 Verification Gate (`workspaces: ["shared", "backend"]`):* `npm ci && npm run format:check && npm run lint && npm run typecheck && npm run build && npm test`.

### PR 3 — `feat/001-pr3-firebase-rules` *(Base: `feat/001-pr2-backend` · Est. ~360 hand-written lines)*
1. `chore(infra): expand root npm workspaces and scripts for firebase rules`
2. `feat(firebase): add default-deny firestore security rules, indexes, tsconfig, and emulator configuration`
3. `test(firebase): add 12-collection and collectionGroup firestore emulator deny-matrix tests`
4. `docs(firebase): add package README and architecture documentation`

*PR 3 Verification Gate (`workspaces: ["shared", "backend", "firebase"]`):* `npm ci && npm run format:check && npm run lint && npm run typecheck && npm run build && npm test && npm run test:rules`.

### PR 4 — `feat/001-pr4-web-shell` *(Base: `feat/001-pr3-firebase-rules` · Est. ~520 hand-written lines)*
1. `chore(infra): expand root npm workspaces and scripts for web`
2. `feat(web): scaffold vite react tailwind v4 theme shell with en/ru i18n and health status badge`
3. `test(web): add component smoke tests for locale switching and health connectivity states`
4. `docs(web): add package README and architecture documentation`

*PR 4 Verification Gate (`workspaces: ["shared", "backend", "firebase", "web"]`):* `npm ci && npm run format:check && npm run lint && npm run typecheck && npm run build && npm test && npm run test:rules`.

### PR 5 — `feat/001-pr5-infra-and-ci` *(Base: `feat/001-pr4-web-shell` · Est. ~380 hand-written lines)*
1. `chore(infra): add multi-stage backend Dockerfile, dockerignore, and github actions CI workflow`
2. `docs(infra): add package README, architecture documentation, and GoDaddy/Resend deployment runbook`
3. `docs(changelog): add feature 001 changelog entry and update root docs package links`

*PR 5 Verification Gate:* Full monorepo check (`npm ci`, `format:check`, `lint`, `typecheck`, `build`, `test`, `test:rules`) + `docker build -f infra/Dockerfile .`.

## 6. Risks & Open Questions

- **Java Runtime Dependency for Firestore Emulator (`npm run test:rules`):** Firebase's local Firestore Emulator requires a local Java runtime (JDK 21+).
  - *Mitigation:* Pin Temurin Java 21 via `actions/setup-java@v4` in `.github/workflows/ci.yml`, document the local JDK prerequisite in `firebase/README.md`, and keep `npm test` (unit/contract/component tests) separate from `npm run test:rules` so fast unit loops work even on machines without Java installed.
- **Local Port Coordination (Fastify vs. Firestore Emulator vs. Vite):** By default, both Cloud Run containers and Firebase's Firestore Emulator prefer port `8080`, which causes local conflicts if both run simultaneously.
  - *Mitigation:* Set `@ssanta/backend`'s default local development `PORT` to `3001` (with Vite proxying `/api` → `http://127.0.0.1:3001`), keep Firestore Emulator on its standard `8080` (Auth `9099`, Emulator UI `4000`), and set `ENV PORT=8080` in `infra/Dockerfile` for Cloud Run / VPS production parity.
- **ESM Module Interop Between `@ssanta/shared`, Node.js 22 (`backend/`), and Vite 7 (`web/`):** Mixing `NodeNext` and Vite `Bundler` TypeScript settings can cause resolution errors if package exports or file extensions are misconfigured.
  - *Mitigation:* Compile `@ssanta/shared` to standard ESM (`dist/*.js` + `dist/*.d.ts`) with explicit `.js` relative import specifiers inside `shared/src/` and clean `"exports"` in `shared/package.json`; run `shared` build first in root `build` and `typecheck` scripts.
- **Contract & Collection Name Alignment with Sibling M1 Docs:** Because `tech-stack.md`, `data-model.md`, and `api-contract.md` are authored concurrently in this M1 design pass, minor field-name or collection-path adjustments may surface during the Spec & Plan Review gate.
  - *Mitigation:* Reconcile `HealthResponseSchema`, `ApiErrorEnvelopeSchema`, `FIRESTORE_COLLECTIONS`, and `firestore.indexes.json` against the reviewed `data-model.md` and `api-contract.md` before starting PR 1 implementation.
- **Generated `package-lock.json` Size vs. 750-Line PR Cap:** Installing npm workspace dependencies generates a multi-thousand-line `package-lock.json` lockfile.
  - *Mitigation:* Follow [architecture-guidelines.md](../../architecture/architecture-guidelines.md) §7 — the 750-line budget applies to hand-written source and test code; each PR description will report both hand-written line counts (under 750) and note generated `package-lock.json` changes transparently.
