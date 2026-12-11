# AGENTS.md — Contributor & AI Agent Guide

This file defines the non-negotiable engineering rules, workflow, and repository map for all contributors and AI coding agents working in `ssanta` (**Secret Santa**).

## 1. Core Principles

1. **Documentation Is the Source of Truth.**
   - Never implement undocumented behavior.
   - Whenever behavior, contracts, data models, security rules, or architecture change, update the relevant documentation **first**, then update the code.
   - There must be zero discrepancy between documentation and implementation at the end of every task.
2. **Spec Before Plan Before Code.**
   - Every feature requires a product specification (`docs/features/<NNN>-<slug>/spec.md`) and a technical implementation plan (`docs/features/<NNN>-<slug>/plan.md`) before production code is written.
3. **Tests Are Mandatory.**
   - Every behavioral change ships with automated tests (unit, Firebase emulator / integration, backend API contract, and UI/E2E tests as appropriate).
   - No commit may leave the build broken or tests failing.
4. **Small, Reviewable Commits & Stacked Pull Requests.**
   - Keep commits small, focused, human-readable, self-contained, compilable, and green.
   - Break large features into a logical stack of small commits, each representing one clear change.
   - **PR Review Policy:** Submit all production and test **code changes** via feature branches and stacked Pull Requests (`master <- PR 1 <- PR 2 ...`) for human review; direct commits to `master` are permitted for documentation and specifications.
5. **Mandatory Task Changelog (Decision History).**
   - At the end of every task, create a short changelog file in `docs/changelog/YYYY-MM-DD_HHMM-<short-slug>.md` (UTC timestamp, e.g., `date -u +"%Y-%m-%d_%H%M"`) describing **what** changed and **why** (decision context and rationale).
   - Commit the changelog entry alongside the task's changes so decision history stays in Git and can be linked directly from specifications and architecture docs. See [docs/changelog/README.md](docs/changelog/README.md).
6. **Clean Architecture, Privacy & Secrecy-by-Design Discipline.**
   - Code follows strict inward layer boundaries (`ui → state/use-cases → data adapters → shared` on `web/`; `http/transport → application/use-cases → ports ← adapters` on `backend/`), with shared pure domain logic and contracts in `shared/` ready for future mobile clients.
   - **Zero hardcoded user-facing strings** (multi-language i18n is required from v1 across UI and notifications) and **zero magic numbers**.
   - **Privacy-first, ad-free, and tracking-free:** Zero third-party ad networks, behavioral tracking/analytics SDKs, or tracking pixels anywhere in `web/` or `backend/`, and **zero PII, credentials, or Secret Santa assignments in logs or error payloads.** Assignment secrecy, admin match-graph confirmation gating, and anonymous Q&A identity masking are enforced server-side and reinforced by Firestore security rules — never merely hidden in the UI.
   - Functions stay under **100 physical lines**, and PRs stay under **750 hand-written changed lines**. See [docs/architecture/architecture-guidelines.md](docs/architecture/architecture-guidelines.md).
7. **Code Craft & Engineering Principles.**
   - **Pragmatic DRY:** Extract reusable domain functions, validation rules, backend helpers, and UI building blocks instead of copy-pasting across flows.
   - **Self-contained single-purpose functions:** Each function does one thing; multi-step pipelines delegate each stage to its own dedicated function.
   - **Pragmatic SOLID & zero God Objects:** Use SOLID as a strong default guide (not rigid dogma) and ensure every module, class, or service serves one clear purpose.
   - **Accurate, single-action naming:** Avoid vague names (`Manager`, `Delegate`, `Helper`, `Utils`, `Handler`) when a clear domain role exists, and treat multi-action function names with `"And"` (e.g., `runDrawAndNotifyParticipants`) as a red flag to split into separate functions.
   - Full specification & examples: [docs/architecture/engineering-principles.md](docs/architecture/engineering-principles.md).
8. **Team-Lead Orchestration & Parallel Subagent Delegation.**
   - The primary user-facing agent MUST act strictly as a **team lead / orchestrator**, delegating non-trivial codebase/doc investigation, specification/plan authoring, multi-file implementation, test authoring, and independent reviews to subagents rather than saturating its own context window with low-level work.
   - **Mandatory Parallelization:** Whenever work spans independent, non-overlapping files, modules, or review scopes, the orchestrator MUST dispatch subagents in parallel with explicit, disjoint file ownership.
   - **Strict Same-Model (`inherit`) Policy:** ALL subagents — across investigation, spec/plan drafting, architecture, coding, testing, review, and fix passes — MUST use `inherit` (matching the primary lead agent's model and effort level). Never silently downgrade to weaker models unless explicitly requested by the user.
   - **Mandatory Iterative Review-and-Fix Loop (Specs & Code):** Both non-trivial specifications/plans AND code changes MUST undergo independent fresh-context `inherit` subagent review classifying findings as `High`, `Medium`, or `Low`. The orchestrator MUST run an iterative fix + re-review loop resolving **100% of `High` and `Medium` priority issues** until a clean re-review confirms zero open `High` or `Medium` findings.
   - **Git Ownership:** Only the primary orchestrator agent commits, branches, pushes, and opens Pull Requests — subagents must never commit or push. The orchestrator remains fully responsible for running final builds/tests and enforcing the review + fix loop.

## 2. Mandatory Development Workflow

Follow this exact sequence for every feature or non-trivial change (full details in [docs/workflow/development-workflow.md](docs/workflow/development-workflow.md)):

1. **Product Specification:** Write or update the product specification (root `docs/product/` and/or `docs/features/<NNN>-<slug>/spec.md`), parallelizing multi-doc research and authoring across disjoint `inherit` subagents whenever work partitions cleanly.
2. **Technical Plan & Spec Review Loop:** Write or update the technical implementation plan (`docs/features/<NNN>-<slug>/plan.md`) and any impacted docs in `docs/architecture/` or package `docs/`. Before writing code, run independent fresh-context `inherit` review subagent(s) (parallelized across disjoint doc scopes where applicable) classifying findings as `High`, `Medium`, or `Low`, and iterate fixes + re-reviews until **zero open `High` or `Medium` findings** remain.
3. **Implementation:** Implement the change according to the plan, partitioning disjoint files/modules across parallel `inherit` subagents while adhering strictly to module boundaries.
4. **Tests:** Write automated tests covering happy paths, edge cases, privacy, access control, security rules, and failure modes, parallelizing test authoring across disjoint `inherit` subagents whenever modules or layers partition cleanly.
5. **Validation & Subagent Code Review:** Run all relevant builds and tests (including Firebase emulators where applicable), then invoke independent fresh-context `inherit` **review subagent(s)** (parallelized across disjoint modules/scopes for multi-module changes) to audit spec alignment, correctness, privacy/secrecy invariants, edge cases, test coverage, and code quality, classifying findings as `High`, `Medium`, or `Low`.
6. **Fix Loop (Zero Open High/Medium Gate):** Address **100% of `High` and `Medium` findings** (plus all test failures and valid `Low` improvements), re-running tests and fresh re-review passes until builds/tests are green and a clean re-review confirms **zero open `High` or `Medium` findings**.
7. **Changelog & Stacked Pull Request Submission:** Write a short dated changelog entry in `docs/changelog/YYYY-MM-DD_HHMM-<short-slug>.md` explaining what changed and why, organize code changes into a clean stack of small, compilable, green branches/Pull Requests (`master <- PR 1 <- PR 2 ...`, each under 750 hand-written lines), and hand the PR stack to the user for review (direct commits to `master` are reserved for documentation and specifications).

## 3. Architecture & Module Boundaries

The locked **Milestone M1** stack ([docs/architecture/tech-stack.md](docs/architecture/tech-stack.md)) is a **Node.js 22 LTS + `npm` workspaces + TypeScript 5.x (strict, ESM)** monorepo (`@ssanta/shared`, `@ssanta/web`, `@ssanta/backend`, `@ssanta/firebase-rules`) using React 19 / Vite 7 / Tailwind CSS v4 on `web/`, Fastify 5 / `zod` / `firebase-admin` / Pino / Resend on `backend/`, Firebase Auth + Cloud Firestore + Emulator Suite in `firebase/`, and Firebase Hosting + Cloud Run + GoDaddy custom domain DNS/TLS in `infra/` (with VPS container portability). The monorepo enforces these package boundaries:

| Path | Ownership & Responsibility | Status |
| --- | --- | --- |
| `docs/` | Cross-cutting product specs, architecture, data model, API contract, workflow, feature specs/plans, changelog ([docs/README.md](docs/README.md)) | Active |
| `shared/` | `@ssanta/shared` — pure TypeScript + `zod` domain models, validation rules, exclusion-aware derangement matcher, API contract schemas, typed i18n keys & `en`/`ru` locale bundles (zero framework/IO deps; web + future mobile reuse) | *(Scaffolded in Feature 001)* |
| `web/` | `@ssanta/web` — React 19 + Vite 7 + Tailwind CSS v4 + `i18next` ad-free, tracking-free, privacy-first responsive web SPA (all app data via `/api/v1/*`). Feature `001` (M1) scaffolds the package structure and `en`/`ru` i18n shell; React Router v8 multi-screen routing and `firebase/auth` client UI land in M2 | *(Scaffolded in Feature 001)* |
| `backend/` | `@ssanta/backend` — Fastify 5 + `zod` + Pino (redacted logging) trusted API for atomic draw/re-draw, privacy and access control, anonymous Q&A relay, and email notifications. Feature `001` (M1) scaffolds the package structure, `/api/v1/health` endpoint, and `NotificationSender` port; `firebase-admin` runtime wiring lands in M2 and Resend delivery lands in M5 | *(Scaffolded in Feature 001)* |
| `firebase/` | `@ssanta/firebase-rules` — Cloud Firestore default-deny `firestore.rules`, `firestore.indexes.json`, `firebase.json`, and Firebase Emulator Suite (`Auth` + `Firestore`) config & `@firebase/rules-unit-testing` harness scaffolded in Feature `001` (M1); live Firebase Auth UI and `firebase-admin` token verification land in M2 | *(Scaffolded in Feature 001)* |
| `infra/` | Firebase Hosting + Cloud Run deployment configs, portable `backend/` Dockerfile (VPS-ready), GoDaddy custom domain DNS/TLS & Resend DNS docs, GitHub Actions CI pipelines | *(Scaffolded in Feature 001)* |

### Boundary Rules

- **Server-enforced secrecy and authorization.** Draw execution, assignment retrieval, admin match-graph confirmation gating, anonymous Q&A sender masking, and transactional email delivery MUST happen in `backend/` and be reinforced by `firebase/` security rules. Never leak unauthorized assignments or anonymous message sender identities to `web/`.
- **No duplicate domain logic between `web/` and `backend/`.** Pure domain types, validation rules, exclusion-aware derangement matching, API contracts, and i18n key registries belong in `shared/` so `web/`, `backend/`, and future mobile clients stay consistent.
- **No direct client reads or writes on sensitive/privileged Firestore collections.** Sensitive collections (draw assignments, raw anonymous Q&A documents/identity maps, `SANTA_ONLY` wishlists, admin-only exclusion rules, and audit records) are locked down via default-deny `firebase/` security rules and mediated strictly by `backend/` via the Firebase Admin SDK.
- **No hardcoded user-facing strings.** All UI copy (`web/`) and notification templates (`backend/`) must resolve through i18n keys from v1 (`en` + `ru` launch locales, extensible via JSON bundles).
- **Each package maintains its own docs.** Once scaffolded in Feature 001+, changes affecting `shared/`, `web/`, `backend/`, `firebase/`, or `infra/` must update that package's `README.md` and local `docs/architecture.md` alongside root docs.

## 4. Commit Conventions

Use [Conventional Commits](https://www.conventionalcommits.org/):

- `feat(<scope>): <imperative summary>` — new user-facing or API functionality
- `fix(<scope>): <imperative summary>` — bug fix
- `docs(<scope>): <imperative summary>` — specification, architecture, or guide updates
- `test(<scope>): <imperative summary>` — test additions or refactors
- `refactor(<scope>): <imperative summary>` — behavior-preserving structural improvement
- `chore(<scope>): <imperative summary>` — build, tooling, or repository maintenance

Common scopes: `product`, `arch`, `workflow`, `changelog`, `features`, `shared`, `web`, `backend`, `firebase`, `infra`.

Every commit in a stack must satisfy:
- Focused on one logical unit of work.
- Compiles cleanly (once build system is present).
- All tests pass (once test suite is present).
- No undocumented contract, schema, or security-rule drift.

## 5. Quick Reference Links

- Product Vision: [docs/product/vision.md](docs/product/vision.md)
- Product Requirements: [docs/product/requirements.md](docs/product/requirements.md)
- Product Roadmap: [docs/product/roadmap.md](docs/product/roadmap.md)
- System Architecture: [docs/architecture/overview.md](docs/architecture/overview.md)
- Tech Stack & Hosting Specification: [docs/architecture/tech-stack.md](docs/architecture/tech-stack.md)
- Architecture & Secrecy-by-Design Guidelines: [docs/architecture/architecture-guidelines.md](docs/architecture/architecture-guidelines.md)
- Engineering & Code Craft Principles: [docs/architecture/engineering-principles.md](docs/architecture/engineering-principles.md)
- Data Model: [docs/architecture/data-model.md](docs/architecture/data-model.md)
- API Contract: [docs/architecture/api-contract.md](docs/architecture/api-contract.md)
- Development Workflow: [docs/workflow/development-workflow.md](docs/workflow/development-workflow.md)
- Feature Specs & Plans Index: [docs/features/README.md](docs/features/README.md)
- Changelog & Decision History: [docs/changelog/README.md](docs/changelog/README.md)
- Feature Spec Template: [docs/workflow/templates/product-spec.md](docs/workflow/templates/product-spec.md)
- Technical Plan Template: [docs/workflow/templates/technical-plan.md](docs/workflow/templates/technical-plan.md)
