# Tech Stack Decision Framework

- **Status:** `TBD — Scheduled for Milestone M1` (No language or framework is locked yet)
- **Related Docs:** [overview.md](overview.md) · [architecture-guidelines.md](architecture-guidelines.md) · [requirements.md](../product/requirements.md) · [roadmap.md](../product/roadmap.md) · [Changelog](../changelog/README.md)

This document captures the fixed platform constraints established at project inception and defines the evaluation criteria and decision areas that will be resolved in **Milestone M1**. Keeping the tech stack formally `TBD` during repository bootstrap ensures our product specs, architecture boundaries, and engineering craft standards remain clean and unbiased before we commit to concrete tooling.

---

## 1. Fixed Architectural Constraints (Inputs to M1)

Any stack selected in Milestone M1 **must** satisfy the following non-negotiable constraints:

1. **Web + Backend + Shared Monorepo:** Single repository containing `shared/`, `web/`, `backend/`, `firebase/`, and `infra/`, with shared domain logic, validation schemas, matching/derangement algorithm, API contracts, and i18n keys consumed across platforms.
2. **Responsive Web First (No Native Mobile Yet):** v1 ships as a responsive web application supporting both desktop and mobile browsers, while keeping business logic decoupled so a future mobile client remains practical.
3. **Firebase for Auth, Profiles & Data Storage:**
   - **Firebase Authentication** (Google Sign-In + Email/Password)
   - **Cloud Firestore** for user profiles, groups, exclusions, private assignments, wishlists, and anonymous Q&A
   - **Firebase Emulator Suite** for local development and automated Firestore Security Rules testing
4. **Custom Domain on GoDaddy:** Production web app and API will be served under the project owner's GoDaddy custom domain with automated HTTPS/TLS (and custom-domain email DNS records).
5. **Flexible Hosting Target:** Deployable cleanly either on a **personal VPS** or **fully on Google Cloud + Firebase** (e.g., Firebase Hosting + Cloud Run / Cloud Functions) without lock-in that prevents switching later.
6. **Transactional Email Delivery:** Reliable email notifications for invites, draw results, wishlist updates, and anonymous Q&A messages.
7. **Internationalization (i18n) from v1:** First-class localized string management in both the web UI and backend-rendered emails.

---

## 2. Evaluation Criteria

Candidate technologies in M1 will be evaluated against six weighted priorities:

| Criterion | What We Optimize For |
| --- | --- |
| **1. Type-Safe Monorepo Code Sharing** | Sharing domain models, the derangement/exclusion solver, validation schemas, and API DTOs between `web/` and `backend/` with minimal boilerplate or codegen drift. |
| **2. Firebase Ecosystem Ergonomics** | Official, well-maintained Firebase Client SDK (Web Auth) and Firebase Admin SDK (Backend token verification & Firestore), plus seamless Emulator Suite integration. |
| **3. Simplicity & Low Ceremony** | Fast onboarding for human contributors and AI agents; clean local dev loop (`one command` to start emulators, backend, and web). |
| **4. Operational Simplicity & Portability** | Stateless backend packaging that deploys easily to either a personal VPS or Google Cloud / Firebase with automated TLS and minimal maintenance. |
| **5. Cost Efficiency** | Comfortable fit within free or low-cost tiers suitable for seasonal/community Secret Santa traffic bursts. |
| **6. Testing, Security & i18n Maturity** | Fast unit tests, straightforward Firestore rules emulator tests, reliable E2E browser testing, and typed i18n workflows. |

---

## 3. Decision Areas to Resolve in Milestone M1

Each area below lists the primary candidate options to weigh during M1. Final selections will be recorded in this document and logged in [docs/changelog/](../changelog/README.md).

### 3.1 Shared Language & Monorepo Workspace Tooling
- **Decision:** Choose the primary language for `shared/` and how `web/` and `backend/` consume it.
- **Candidate Approaches:**
  - *Single-language TypeScript monorepo* (e.g., pnpm/npm workspaces + lightweight task runner such as Turborepo): enables direct compile-time sharing of `shared/` domain code, derangement solver, runtime validation schemas, and DTO types between `web/` and `backend/` with zero translation layer.
  - *Multi-language monorepo* (e.g., TypeScript `web/` + Go/Python/JVM `backend/` with OpenAPI/JSON Schema contract generation in `shared/`): viable if a specific backend runtime is strongly preferred, at the cost of either duplicating or code-generating shared validation/matching logic.
- **Key Question for M1:** Is direct zero-duplication sharing of `shared/` (including the matching algorithm and validation schemas) across `web/` and `backend/` decisive enough to standardize on a single language?

### 3.2 Web Framework, Styling & i18n Library
- **Decision:** Choose the frontend framework, CSS/styling approach, client state pattern, and i18n library for `web/`.
- **Candidate Options:**
  - **Frameworks:** React (Vite SPA or Next.js), Vue / Nuxt, SvelteKit (evaluated on Firebase Auth client ergonomics, bundle size, routing simplicity, and AI/contributor familiarity).
  - **Styling & Responsive Layout:** Utility-first CSS (e.g., Tailwind CSS) or lightweight component primitives supporting mobile + desktop responsive breakpoints and accessible dialogs (critical for the spoiler-warning gate).
  - **i18n:** Mature library supporting typed message keys, pluralization, date/currency formatting (for gift budgets), and runtime locale switching.

### 3.3 Backend Runtime, API Framework & Firebase Admin Integration
- **Decision:** Choose the HTTP server framework, request validation pipeline, and Firebase Admin SDK integration for `backend/`.
- **Candidate Options:**
  - **Node.js / TypeScript HTTP API** (e.g., Fastify, Hono, or Express) with official `firebase-admin` SDK — runs identically in a Docker container on a VPS, on Cloud Run, or wrapped in Firebase Functions.
  - **Firebase Cloud Functions (v2) HTTP/Callable API** — tightest Firebase CLI deployment integration, though slightly more coupled to Firebase hosting mechanics than a standalone HTTP container.
  - **Alternative Runtimes** (Go or Python with official Firebase Admin SDK) — strong standalone performance/simplicity, trading off direct `shared/` code sharing with `web/`.

### 3.4 Deployment & Hosting Target: Personal VPS vs. Google Cloud / Firebase
Because either option works well for `ssanta`, M1 will compare them directly before committing:

| Dimension | Option A: Personal VPS (Containerized) | Option B: Google Cloud + Firebase (Managed) |
| --- | --- | --- |
| **Architecture** | Reverse proxy (e.g., Caddy/Nginx with Let's Encrypt TLS) serving `web/` static bundle and proxying `/api/*` to `backend/` container | Firebase Hosting serving `web/` static assets + rewrites to Cloud Run (or Cloud Functions v2) running `backend/` |
| **GoDaddy Domain & TLS** | Standard GoDaddy `A`/`AAAA` (and `CNAME`) records pointing to VPS; automatic Let's Encrypt certificates | GoDaddy `A`/`TXT` verification records per Firebase Hosting custom domain setup; Google-managed TLS certificates |
| **Cold Starts & Latency** | Always-warm process (zero cold starts); slightly higher network hop to Firestore depending on VPS region | Minimal latency to Cloud Firestore in the same GCP region; optional scale-to-zero (small cold start) or min-instances |
| **Ops & Maintenance** | Owner manages OS security patches, Docker updates, backups, and uptime monitoring | Near-zero server/OS maintenance; managed HTTPS, CDN caching, and integrated logging |
| **Cost Profile** | Fixed existing VPS cost ($0 incremental if already owned) | Generous Firebase/Cloud Run free tiers; usage-based scaling for seasonal December spikes |
| **Portability** | High — standard container runs anywhere | High if `backend/` is packaged as a standard HTTP container for Cloud Run |

*Portability Note:* Designing `backend/` as a standard stateless HTTP service (and `web/` as a static or standard web build) keeps migration between Option A and Option B low-effort regardless of which is chosen first.

### 3.5 Transactional Email Provider
- **Decision:** Choose the email delivery service integrated behind `backend/`'s `NotificationSender` interface.
- **Candidate Options:** Resend, Postmark, Brevo, AWS SES, or an authenticated SMTP relay.
- **Key Criteria:** Clean DNS configuration on GoDaddy (SPF, DKIM, DMARC), high inbox deliverability (avoiding spam folders for draw notifications), generous free/low-volume tier, and clean API ergonomics for localized HTML + plain-text templates.

### 3.6 Testing, Linting & Formatting Toolchain
- **Decision:** Select the exact test runners, type-checkers, linters, and formatters enforced in CI and pre-submission checks:
  - Fast unit test runner for `shared/` (matching/derangement edge cases) and `backend/` (use cases + secrecy negative tests)
  - Firebase Emulator Suite test harness for `firebase/` Firestore Security Rules
  - Component test runner and E2E browser test runner (e.g., Playwright) for `web/`
  - Strict type-checker, linter, and formatter enforcing the coding standards in [architecture-guidelines.md](architecture-guidelines.md) §5

---

## 4. Milestone M1 Exit Criteria

This document moves from `TBD` to `Authoritative Spec` when all of the following are completed in Milestone M1:

1. Each decision area (§3.1–§3.6) has a single chosen technology with pinned baseline versions and brief rationale.
2. The project owner approves the hosting target (VPS vs. Google Cloud / Firebase) and email provider.
3. The decision is logged as an architectural decision entry in [docs/changelog/](../changelog/README.md).
4. Follow-up M1 architecture specs — `data-model.md` *(Planned — M1)* and `api-contract.md` *(Planned — M1)* — are authored against the locked stack.
