# Implement Feature 001: TypeScript Monorepo Scaffold, Emulator Rules & CI Baseline

- **Date (UTC):** 2026-12-10 21:31 UTC
- **Scope:** `shared`, `backend`, `firebase`, `web`, `infra`, `changelog`
- **Related Docs:** [001-monorepo-scaffold/spec.md](../features/001-monorepo-scaffold/spec.md) · [001-monorepo-scaffold/plan.md](../features/001-monorepo-scaffold/plan.md) · [tech-stack.md](../architecture/tech-stack.md) · [data-model.md](../architecture/data-model.md) · [api-contract.md](../architecture/api-contract.md)

## What Changed
- **PR 1 (`feat/001-pr1-workspace-and-shared`):** Added root `npm` workspace config, strict ESM `tsconfig.base.json`, ESLint 9 flat config with Clean Architecture layer import-boundary bans and strict 100-line function enforcement, Prettier config, and `@ssanta/shared` (domain enums, all 13 canonical limits, all 12 Firestore collection constants, 14 API error codes, `ApiErrorEnvelopeSchema`, `HealthResponseSchema`, `en`/`ru` locale bundles with `I18nMessageKeySchema`, unit tests, and package docs).
- **PR 2 (`feat/001-pr2-backend`):** Added `@ssanta/backend` (Fastify 5, Pino 16-field redaction config, global `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer` headers, `NotificationSender` port + privacy-safe `ConsoleNotificationSender` stub, `GET /api/v1/health` with `Cache-Control: no-store`, sanitized i18n error mapper, Fastify `inject()` and Pino redaction tests, and package docs).
- **PR 3 (`feat/001-pr3-firebase-rules`):** Added `@ssanta/firebase-rules` (`firebase.json`, `.firebaserc`, global default-deny `firestore.rules`, `firestore.indexes.json` matching `data-model.md` §5, 53-test `@firebase/rules-unit-testing` Emulator Suite deny matrix across all 12 collections and 2 `collectionGroup` queries, and package docs).
- **PR 4 (`feat/001-pr4-web-shell`):** Added `@ssanta/web` (React 19 + Vite 7 + Tailwind CSS v4 `@theme` custom breakpoints `600px`/`840px` + `i18next`/`react-i18next` `en`/`ru` bootstrap shell + `/api/v1/health` connectivity status badge + Vitest/RTL tests + package docs).
- **PR 5 (`feat/001-pr5-infra-and-ci`):** Added multi-stage Cloud Run/VPS-portable `infra/Dockerfile`, `.dockerignore`, `.github/workflows/ci.yml` (Node 22 + Temurin Java 21 running format check, build, lint, typecheck, unit/contract/component tests, Firestore Emulator security-rules tests, and Docker build), `infra/` operational/GoDaddy/Resend runbooks, and enabled package-level doc links in [docs/README.md](../README.md).

## Why
- Establishes a fully compilable, linted, tested, secrecy-enforced M1 foundation split into 5 independently green, reviewable stacked Pull Requests (each under 750 hand-written changed lines).
- Deduplicated Vite cleanly to `^7.3.0` (matching `vitest@3.2` and `@tailwindcss/vite@4.3` peer trees so a single Vite instance resolves under strict `exactOptionalPropertyTypes`).
- Ordered `npm run build` before `npm run lint` and `npm run typecheck` in CI so `@ssanta/shared`'s compiled `./dist/index.d.ts` exists before downstream workspace type-checking on fresh runners.
