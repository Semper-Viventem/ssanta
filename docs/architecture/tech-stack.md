# Tech Stack & Hosting Specification

- **Status:** `Authoritative Spec (Locked in Milestone M1)`
- **Related Docs:** [overview.md](overview.md) · [architecture-guidelines.md](architecture-guidelines.md) · [data-model.md](data-model.md) · [api-contract.md](api-contract.md) · [requirements.md](../product/requirements.md) · [roadmap.md](../product/roadmap.md) · [Changelog](../changelog/README.md)

This document records the locked technology stack, package boundaries, hosting topology, and quality toolchain for **Secret Santa (`ssanta`)**. Every selection satisfies the fixed platform constraints (privacy-first, open-source, ad-free, and tracking-free by design; monorepo code sharing, responsive web first, Firebase Auth + Cloud Firestore, GoDaddy custom domain, container portability, transactional email, and v1 i18n) and directly governs [data-model.md](data-model.md), [api-contract.md](api-contract.md), and all Milestone M1+ implementation plans.

---

## 1. Monorepo & Toolchain

| Concern | Locked Choice | Notes & Enforcement |
| --- | --- | --- |
| **Runtime** | **Node.js 22 LTS** | Single runtime across local tooling, `backend/`, and CI (`engines` enforced in root `package.json`). |
| **Package Manager & Workspaces** | **`npm` (v10+) Workspaces** | Native workspaces (`@ssanta/shared`, `@ssanta/web`, `@ssanta/backend`, `@ssanta/firebase-rules`) with zero extra package-manager ceremony. |
| **Language** | **TypeScript 5.x (Strict Mode, ESM)** | `strict: true`, `noUncheckedIndexedAccess`, native ESM across all workspace packages; eliminates runtime/language translation overhead between `shared/`, `web/`, and `backend/`. |
| **Linting** | **ESLint 9 (Flat Config)** | Strict TypeScript rules plus automated import-boundary rules enforcing [architecture-guidelines.md](architecture-guidelines.md) §1 (e.g., `shared/` zero framework/IO imports; `web/` never imports `firebase/firestore` or `backend/`). |
| **Formatting** | **Prettier** | Canonical formatting enforced in CI across `.ts`, `.tsx`, `.json`, `.mjs`, `.css`, and `.yml` files (`.md` files are intentionally excluded via `.prettierignore` so documentation prose keeps manual markdown table formatting). |
| **Privacy & Dependencies** | **Open-Source, Zero Ad / Tracking SDKs** | Privacy-first, ad-free, and tracking-free by design: no third-party ad networks, behavioral analytics SDKs, or tracking scripts are permitted in any workspace package. |

---

## 2. Shared Package (`shared/` -> `@ssanta/shared`)

| Concern | Locked Choice | Responsibility |
| --- | --- | --- |
| **Implementation** | **Pure TypeScript + `zod`** | Runtime validation schemas, typed API request/response DTO contracts (aligned with [api-contract.md](api-contract.md)), and core domain models (`Group`, `Participant`, `ExclusionRule`, `Assignment`, `Wishlist`, `AnonymousThread`). |
| **Matching Engine** | **Pure TypeScript Derangement Solver** | Deterministic-seedable, exclusion-aware Secret Santa derangement matcher and feasibility validator usable authoritatively by `backend/` and for non-authoritative admin previews in `web/`. |
| **Internationalization (i18n)** | **Typed i18n Key Registry + JSON Bundles** | Canonical message key registry and launch locale JSON bundles for **English (`en`, base fallback)** and **Russian (`ru`)**, extensible to additional ISO 639-1 locales via JSON bundles without code changes (`PR-8`, `A-5`). |
| **Dependency Boundary** | **Zero Framework / IO Dependencies** | Strictly forbids DOM/browser APIs, React, Fastify, Node-only I/O, or Firebase Client/Admin SDK imports so `shared/` remains portable to future mobile clients. |

---

## 3. Web Frontend (`web/` -> `@ssanta/web`)

| Concern | Locked Choice | Responsibility |
| --- | --- | --- |
| **UI Framework & Build** | **React 19 + Vite 7 + TypeScript** | Fast SPA dev server, lean production static bundle, and clean container/presentational component split (`ui → state/use-cases → data adapters → shared`). |
| **Styling & Responsive Layout** | **Tailwind CSS v4** | Utility-first styling with named design tokens and responsive Compact (`< 600px`), Medium (`600px–839px`), and Expanded (`>= 840px`) breakpoints; accessible confirmation dialogs (including the admin match-graph confirmation dialog, `PR-3`). |
| **Routing** | **React Router v8** | Client-side routing for authenticated dashboard, invite links (`/invite/:token`), group views, wishlists, and dual anonymous Q&A threads. |
| **Internationalization** | **`i18next` + `react-i18next`** | Loads `@ssanta/shared` typed locale bundles (`en` + `ru` at launch), auto-detects browser locale on first visit, supports instant UI locale switching, and formats locale-aware dates/currencies (`Intl`). |
| **Authentication Client** | **Official Firebase Web SDK (`firebase/auth` only)** | Handles Google Sign-In, Email/Password registration, email verification, password reset, and ID token refresh. **Zero direct client Firestore access** across the entire database; all application data flows exclusively through the `backend/` HTTP API (`/api/v1/*`). |
| **Analytics & Ads** | **None (Strict Zero-Tracking Policy)** | Ad-free and tracking-free by design: no third-party ad networks, behavioral analytics SDKs, or tracking scripts/pixels are bundled in `web/`. |

---

## 4. Backend API (`backend/` -> `@ssanta/backend`)

| Concern | Locked Choice | Responsibility |
| --- | --- | --- |
| **HTTP Server** | **Fastify 5 + TypeScript** | High-throughput, stateless HTTP API serving `/api/v1/*` with clean plugin encapsulation, strict `zod` request/response validation, and fast in-process `fastify.inject()` contract testing. |
| **Firebase Admin Integration** | **Official `firebase-admin` SDK** | Verifies Firebase Auth ID tokens on every protected route and mediates all Cloud Firestore reads, atomic transactions (draw/re-draw, exclusion cleanup, wishlist access transfer), and opt-in match-graph disclosures ([data-model.md](data-model.md), [api-contract.md](api-contract.md)). |
| **Structured Logging & Redaction** | **Pino (Fastify built-in)** | Structured JSON logging with mandatory redaction/allowlisting preventing PII (emails, display names), Auth tokens, invite tokens, admin-only exclusion pairs, private `SANTA_ONLY` wishlists, anonymous Q&A content/sender UIDs, and match assignments from ever appearing in logs or error payloads. |
| **Transactional Email** | **Resend SDK (`resend`) behind `NotificationSender` port** | Sends localized HTML + plain-text emails (`en` + `ru`) for optional Admin-triggered group invites, draw/re-draw alerts, debounced wishlist updates, and anonymous Q&A alerts (`PR-8`). Uses a local console/in-memory `NotificationSender` implementation for local dev and automated tests. |
| **Invite Token Encryption** | **Node `crypto` AES-256-GCM (`INVITE_TOKEN_ENCRYPTION_KEY`)** | Encrypts active group invite tokens at rest (`groups/{groupId}.inviteTokenCiphertext`) using a 32-byte server-side secret (`INVITE_TOKEN_ENCRYPTION_KEY`, injected via Secret Manager / environment) with `groupId` bound as Additional Authenticated Data (AAD) to prevent cross-group ciphertext transplant ([data-model.md](data-model.md) §4.2). |

---

## 5. Firebase Perimeter (`firebase/` -> `@ssanta/firebase-rules`)

| Concern | Locked Choice | Responsibility |
| --- | --- | --- |
| **Identity Provider** | **Firebase Authentication** | Google Sign-In (verified by provider) and Email/Password (requiring verified email before creating or joining groups per `PR-1` / `A-12`). |
| **Database** | **Cloud Firestore** | Persistent store for user profiles, groups, memberships, exclusions, draw rounds, private assignments, per-group wishlists, anonymous Q&A threads/messages, and notification jobs ([data-model.md](data-model.md)). |
| **Security Rules & Indexes** | **Global Default-Deny `firestore.rules` + `firestore.indexes.json`** | Enforces a global default-deny ruleset (`allow read, write: if false`) across all Cloud Firestore collections, ensuring 100% of reads and writes flow exclusively through `backend/` via the Admin SDK. |
| **Local Development & Rules Testing** | **Firebase Emulator Suite (`firebase-tools` devDependency)** | Runs local Auth and Firestore emulators configured in `firebase.json`, paired with `@firebase/rules-unit-testing` inside the `@ssanta/firebase-rules` workspace for automated 100%-deny security-rule verification in local dev and CI. |

---

## 6. Hosting, Domain & Infrastructure (`infra/`)

| Concern | Locked Choice | Responsibility |
| --- | --- | --- |
| **Production Hosting Topology** | **Google Cloud + Firebase (Firebase Hosting + Cloud Run)** | Firebase Hosting serves the static `web/` SPA bundle over CDN and rewrites `/api/**` requests to a stateless **Cloud Run** service running the containerized `backend/` HTTP API in the same GCP region as Cloud Firestore. |
| **Scheduled Background Jobs** | **Cloud Scheduler (GCP) / Cron (VPS)** | Invokes an internal authenticated job endpoint on `backend/` (`POST /internal/jobs/flush-wishlist-digests`) every **5 minutes** to flush due `A-7` debounced wishlist digest emails reliably even when Cloud Run scales to zero, avoiding multi-instance in-process timer races. The route lives strictly outside Firebase Hosting's public `/api/**` rewrite and is secured via Cloud Run IAM OIDC token (GCP) or an internal secret header (VPS). |
| **Custom Domain & TLS** | **GoDaddy Custom Domain + Google-Managed TLS** | Production web app and `/api/v1/*` share the project owner's GoDaddy custom domain via Firebase Hosting DNS verification (`A`/`TXT` records) with automated Google-managed HTTPS/TLS certificates (avoiding cross-origin cookie/CORS complexity). |
| **Email Authentication DNS** | **GoDaddy SPF / DKIM / DMARC for Resend** | Configured in Milestone M5 prior to production launch so transactional emails achieve high inbox deliverability under the custom domain. |
| **VPS Container Portability** | **Standard Stateless `backend/` Dockerfile** | `backend/` compiles to a standard OCI/Docker container with zero Cloud Run–specific runtime lock-in; migrating to a personal VPS behind Caddy/Nginx with Let's Encrypt requires only swapping the edge proxy and deployment target. |
| **CI/CD Automation** | **GitHub Actions** | Runs on every PR and push: formatting check (`Prettier`), lint + boundary checks (`ESLint 9`), strict `tsc` typecheck across all workspaces, `Vitest` unit/contract/component suites, and Firebase Emulator Firestore rules tests. |

---

## 7. Testing & Quality Toolchain

| Layer / Scope | Locked Tooling | What It Verifies |
| --- | --- | --- |
| **`shared/` Unit & Contract Tests** | **Vitest** | Exclusion-aware derangement solver (small groups, bidirectional & one-way exclusions, impossible graphs, seeded determinism), `zod` validation schemas, DTO round-trips, and i18n key parity across `en` and `ru`. |
| **`backend/` Use-Case & API Contract Tests** | **Vitest + `fastify.inject()`** | Application use cases with in-memory repository/`NotificationSender` fakes, HTTP status & payload contract compliance against [api-contract.md](api-contract.md), and mandatory secrecy/authorization negative tests (match-disclosure confirmation check, `Cache-Control: no-store`, Q&A Santa-identity stripping, `SANTA_ONLY` wishlist lockout). |
| **`firebase/` Security Rules Tests** | **Vitest + `@firebase/rules-unit-testing` + Firebase Emulator Suite** | Automated 100%-deny verification matrix proving direct client reads and writes across every Firestore collection are rejected (`PERMISSION_DENIED`) for unauthenticated users, non-members, regular members, and group admins alike. |
| **`web/` Component & State Tests** | **Vitest (+ Testing Library)** | Stateless presentational components, screen state controllers, admin match-graph confirmation dialog, and `en`/`ru` locale switching. |
| **End-to-End Browser Tests** | **Playwright** *(introduced in later UI milestones)* | Full responsive desktop + mobile browser journeys against local emulators and `backend/` (sign-in, invite join, exclusions, draw/re-draw, wishlists, dual anonymous Q&A threads). |

---

## 8. Rationale & Key Trade-Offs

1. **Single-Language TypeScript Monorepo (`npm` Workspaces + `zod`):**
   - *Why:* Sharing pure domain models, the exclusion-aware derangement solver, `zod` validation schemas, API DTOs, and typed i18n key registries directly from `@ssanta/shared` into both `@ssanta/web` and `@ssanta/backend` eliminates cross-language schema drift and codegen ceremony while staying light enough for fast local dev and CI.
   - *Trade-off:* Slightly higher Node memory footprint than a Go binary; acceptable for stateless Cloud Run / VPS seasonal workloads and outweighed by zero-duplication contract safety.
2. **React 19 + Vite 7 SPA (vs. Next.js SSR):**
   - *Why:* Every authenticated screen is private and user-specific (`PR-1`, `A-17`), so public SEO/SSR adds complexity without product value. A pure static Vite SPA deploys trivially to Firebase Hosting CDN (or any VPS reverse proxy) with zero SSR server surface.
   - *Trade-off:* No server-rendered marketing pages; mitigated because all group/invite routes intentionally render only a generic sign-in prompt when unauthenticated (`A-17`).
3. **Fastify 5 Stateless HTTP Container on Cloud Run (vs. Firebase Cloud Functions or VPS-first):**
   - *Why:* Cloud Run co-locates `backend/` in the same GCP region as Cloud Firestore with managed scaling, zero OS maintenance, and clean `/api/**` rewrites from Firebase Hosting under a single GoDaddy custom domain — while packaging `backend/` as a standard Fastify Docker container preserves 100% portability to a personal VPS at any time.
   - *Trade-off:* Scale-to-zero can introduce occasional cold starts; acceptable for seasonal gift-exchange usage and configurable with `min-instances=1` during peak holiday windows if desired.
4. **Resend Behind `NotificationSender` Port:**
   - *Why:* Clean TypeScript SDK, straightforward GoDaddy SPF/DKIM/DMARC setup, and strong deliverability for low-volume transactional email. Isolating it behind `NotificationSender` keeps local development offline-friendly and allows swapping providers without touching use cases.
5. **Firebase Web SDK Limited Strictly to `firebase/auth`:**
   - *Why:* Routing all domain data through `backend/` (`/api/v1/*`) and locking Firestore behind default-deny `firestore.rules` guarantees defense-in-depth for assignment secrecy, opt-in match-graph disclosure, `SANTA_ONLY` wishlists, and anonymous Q&A identity masking — even if someone inspects browser DevTools or invokes Firestore directly.

---

## 9. Related Milestone M1 Specifications

- **Data Model & Firestore Security Rules:** [data-model.md](data-model.md)
- **Backend REST API Contract:** [api-contract.md](api-contract.md)
- **Feature 001 (Monorepo Scaffold & CI Baseline):** [docs/features/001-monorepo-scaffold/spec.md](../features/001-monorepo-scaffold/spec.md) · [plan.md](../features/001-monorepo-scaffold/plan.md)
