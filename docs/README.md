# Documentation Index

> **Rule:** Documentation in `docs/` (and each package's `docs/` folder once scaffolded) is the **single source of truth** for the `ssanta` platform. Specifications are updated *before* code is written, and code must never diverge from documentation.

## Root Documentation Map

### Product (`docs/product/`)
- [vision.md](product/vision.md) — Product vision, target user experience, and privacy/spoiler-safety principles
- [requirements.md](product/requirements.md) — Core v1 product requirements (`PR-1` through `PR-8`) and acceptance criteria
- [roadmap.md](product/roadmap.md) — Phased milestones from documentation foundation (`M0`) and tech-stack selection (`M1`) to v1 launch and future mobile readiness

### Architecture (`docs/architecture/`)
- [overview.md](architecture/overview.md) — High-level system architecture, trust boundaries, secrecy-by-design flow, and monorepo topology
- [tech-stack.md](architecture/tech-stack.md) — Locked M1 TypeScript + Firebase stack (Node.js 22 LTS + `npm` workspaces, React 19 + Vite 6 + Tailwind v4, Fastify 5 + `zod` + `firebase-admin` + Resend, Firebase Hosting + Cloud Run + GoDaddy DNS, Vitest + Playwright)
- [architecture-guidelines.md](architecture/architecture-guidelines.md) — Authoritative clean architecture boundaries, secrecy & spoiler-safety rules, i18n-first discipline, logging/PII rules, and sizing limits
- [engineering-principles.md](architecture/engineering-principles.md) — Code craft principles: pragmatic DRY, single-responsibility functions/pipelines, pragmatic SOLID, avoiding God Objects, and accurate single-action naming
- [data-model.md](architecture/data-model.md) — Firestore collections, document schemas, security-rule ownership, and indexing strategy
- [api-contract.md](architecture/api-contract.md) — Backend REST endpoints (`/api/v1/*`), authentication headers, error codes, and spoiler-safe payload guarantees

### Workflow & Templates (`docs/workflow/`)
- [development-workflow.md](workflow/development-workflow.md) — Mandatory 7-stage spec-first workflow, parallel `inherit` subagent orchestration, High/Medium spec & code review-fix loops, commit discipline, and PR checklist
- [templates/product-spec.md](workflow/templates/product-spec.md) — Template for feature product specifications (including spoiler-safety, i18n/notifications, and documented assumptions)
- [templates/technical-plan.md](workflow/templates/technical-plan.md) — Template for feature technical implementation plans

### Feature Specifications (`docs/features/`)
- [features/README.md](features/README.md) — Index and conventions for per-feature `spec.md` and `plan.md` documents

### Changelog & Decision History (`docs/changelog/`)
- [changelog/README.md](changelog/README.md) — Chronological, date-sortable (`YYYY-MM-DD_HHMM-<slug>.md`) task changelogs recording what changed and why

## Package-Level Documentation (Scaffolded in Feature 001)

Once Feature `001` lands, each package will own its focused `README.md` and `docs/architecture.md` (links will be enabled once the Feature 001 code PR merges):

- **Shared Domain & Matching Layer (`shared/README.md`):** *(Scaffolded in Feature 001)* Pure TypeScript + `zod` domain models, exclusion-aware derangement algorithm, validation rules, API contracts, i18n key registry & `en`/`ru` bundles
- **Responsive Web Frontend (`web/README.md`):** *(Scaffolded in Feature 001)* React 19 + Vite 6 + Tailwind v4 architecture, `firebase/auth` integration, `i18next` setup, responsive desktop/mobile UX
- **Trusted Backend API (`backend/README.md`):** *(Scaffolded in Feature 001)* Fastify 5 + `firebase-admin` wiring, atomic draw/re-draw service, spoiler-safe authorization, anonymous Q&A relay, Resend email notifications
- **Firebase Configuration (`firebase/README.md`):** *(Scaffolded in Feature 001)* Default-deny Firestore security rules, composite indexes, Firebase Emulator Suite & rules test guide
- **Infrastructure & Deployment (`infra/README.md`):** *(Scaffolded in Feature 001)* Firebase Hosting + Cloud Run topology (with VPS container portability), GoDaddy DNS/TLS runbook, GitHub Actions CI pipelines

## Source-of-Truth Policy

1. **Before coding a feature:** Create or update the relevant product spec and technical plan (parallelizing multi-doc authoring across `inherit` subagents where disjoint), and pass an independent fresh-context `inherit` spec/plan review-and-fix loop with **zero open `High` or `Medium` findings**.
2. **When changing contracts, schemas, or security rules:** Update [api-contract.md](architecture/api-contract.md), [data-model.md](architecture/data-model.md), and relevant architecture docs **prior to** coding (or in the first commit of the stack).
3. **During code review:** Independent fresh-context `inherit` review subagent(s) explicitly verify that code, tests, security rules, and documentation match with zero drift, iterating fixes and re-reviews until **zero open `High` or `Medium` findings** remain.
4. **Contributor operating rules:** See [AGENTS.md](../AGENTS.md) for the complete contributor and AI agent rulebook.
