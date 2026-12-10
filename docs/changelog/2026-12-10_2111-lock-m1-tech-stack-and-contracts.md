# Lock Milestone M1 Tech Stack, Data Model, API Contract & Feature 001 Spec/Plan

- **Date (UTC):** 2026-12-10 21:11 UTC
- **Scope:** `arch`, `features`, `product`, `changelog`
- **Related Docs:** [tech-stack.md](../architecture/tech-stack.md) · [data-model.md](../architecture/data-model.md) · [api-contract.md](../architecture/api-contract.md) · [001-monorepo-scaffold/spec.md](../features/001-monorepo-scaffold/spec.md) · [001-monorepo-scaffold/plan.md](../features/001-monorepo-scaffold/plan.md)

## What Changed
- Locked the Milestone M1 full-stack TypeScript monorepo stack in [docs/architecture/tech-stack.md](../architecture/tech-stack.md): Node.js 22 LTS + `npm` workspaces (`@ssanta/shared`, `@ssanta/web`, `@ssanta/backend`, `@ssanta/firebase-rules`), React 19 + Vite 6 + Tailwind CSS v4 + `i18next` on `web/`, Fastify 5 + `zod` + `firebase-admin` + Pino redacted logging + Resend behind `NotificationSender` on `backend/`, Firebase Hosting + Cloud Run + GoDaddy custom domain (containerized for VPS portability), and Vitest + `@firebase/rules-unit-testing` + Playwright + ESLint 9 + Prettier.
- Locked v1 launch locales to English (`en`) and Russian (`ru`) in [docs/product/requirements.md](../product/requirements.md) (`PR-8`, `A-5`).
- Authored the authoritative Cloud Firestore schema, composite indexes, transactional invariants, and global default-deny security rules strategy in [docs/architecture/data-model.md](../architecture/data-model.md).
- Authored the authoritative REST HTTP API contract (`/api/v1/*`, error envelopes, spoiler-safe `POST /draw/disclose`, `SANTA_ONLY` wishlists, anonymous Q&A isolation, invite link management, and secrecy test matrix) in [docs/architecture/api-contract.md](../architecture/api-contract.md).
- Authored and approved Feature `001` ([spec.md](../features/001-monorepo-scaffold/spec.md) and [plan.md](../features/001-monorepo-scaffold/plan.md)) with an incremental 5-PR scaffold plan keeping each PR under 750 hand-written lines, and updated [AGENTS.md](../../AGENTS.md), [README.md](../../README.md), [docs/README.md](../README.md), [docs/features/README.md](../features/README.md), and [docs/product/roadmap.md](../product/roadmap.md).

## Why
- **Direct Monorepo Sharing:** Standardizing on TypeScript + `npm` workspaces lets `web/` and `backend/` share domain types, all 13 canonical limits, Zod contracts, the exclusion-aware derangement solver, and `en`/`ru` i18n keys directly from `@ssanta/shared` without codegen drift.
- **Defense-in-Depth Secrecy:** Routing all app data through `backend/` (`/api/v1/*`) while locking Cloud Firestore with global default-deny `firestore.rules` eliminates any client-SDK bypass of spoiler-gated match graphs, `SANTA_ONLY` wishlists, admin-only exclusions, or anonymous Q&A identity masking.
- **Spec-First Verification Gate:** Passed two independent fresh-context review-and-fix iterations across all M1 specs, resolving 10 High and 18 Medium cross-document findings down to `0 High, 0 Medium` prior to writing scaffold code.
