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
   - Code follows strict inward layer boundaries (`ui → domain ← data → contract` on the web client; `http/transport → application/use-case → domain ← persistence/integrations` on the backend), with shared domain logic in `shared/` ready for future mobile clients.
   - **Zero hardcoded user-facing strings** (multi-language i18n is required from v1 across UI and notifications) and **zero magic numbers**.
   - **Zero PII, credentials, or Secret Santa assignments in logs, error payloads, or analytics.** Assignment secrecy, admin spoiler gating, and anonymous Q&A identity masking are enforced server-side and reinforced by Firestore security rules — never merely hidden in the UI.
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
4. **Tests:** Write automated tests covering happy paths, edge cases, spoiler-safety/security rules, and failure modes, parallelizing test authoring across disjoint `inherit` subagents whenever modules or layers partition cleanly.
5. **Validation & Subagent Code Review:** Run all relevant builds and tests (including Firebase emulators where applicable), then invoke independent fresh-context `inherit` **review subagent(s)** (parallelized across disjoint modules/scopes for multi-module changes) to audit spec alignment, correctness, privacy/secrecy invariants, edge cases, test coverage, and code quality, classifying findings as `High`, `Medium`, or `Low`.
6. **Fix Loop (Zero Open High/Medium Gate):** Address **100% of `High` and `Medium` findings** (plus all test failures and valid `Low` improvements), re-running tests and fresh re-review passes until builds/tests are green and a clean re-review confirms **zero open `High` or `Medium` findings**.
7. **Changelog & Stacked Pull Request Submission:** Write a short dated changelog entry in `docs/changelog/YYYY-MM-DD_HHMM-<short-slug>.md` explaining what changed and why, organize code changes into a clean stack of small, compilable, green branches/Pull Requests (`master <- PR 1 <- PR 2 ...`, each under 750 hand-written lines), and hand the PR stack to the user for review (direct commits to `master` are reserved for documentation and specifications).

## 3. Architecture & Module Boundaries

The exact web/backend language, frameworks, and hosting topology (VPS vs. Google Cloud / Firebase Hosting) will be finalized in **Milestone M1** ([docs/architecture/tech-stack.md](docs/architecture/tech-stack.md)). Across all stack options, the monorepo enforces these package boundaries:

| Path | Ownership & Responsibility | Status |
| --- | --- | --- |
| `docs/` | Cross-cutting product specs, architecture, workflow, feature specs/plans, changelog ([docs/README.md](docs/README.md)) | Active |
| `shared/` | Shared domain models, validation rules, matching/derangement algorithm with exclusions, API contracts, i18n keys (designed for web + future mobile reuse) | *(Planned — M1)* |
| `web/` | Responsive Web frontend (desktop & mobile viewports), Firebase Auth client integration, i18n UI, explicit spoiler-warning UX | *(Planned — M1)* |
| `backend/` | Trusted Backend API (Firebase Admin SDK, atomic draw/re-draw execution, spoiler-safe assignment access control, anonymous Q&A relay, email notifications) | *(Planned — M1)* |
| `firebase/` | Firestore security rules, composite indexes, Firebase Emulator Suite & project configuration | *(Planned — M1)* |
| `infra/` | Deployment configs (VPS or Google Cloud / Firebase Hosting), GoDaddy custom domain DNS/TLS docs, CI/CD pipelines | *(Planned — M1)* |

### Boundary Rules

- **Server-enforced secrecy and authorization.** Draw execution, assignment retrieval, admin match-graph spoiler gating, anonymous Q&A sender masking, and transactional email delivery MUST happen in `backend/` and be reinforced by `firebase/` security rules. Never leak unauthorized assignments or anonymous message sender identities to `web/`.
- **No duplicate domain logic between `web/` and `backend/`.** Pure domain types, validation rules, exclusion-aware derangement matching, API contracts, and i18n key registries belong in `shared/` so `web/`, `backend/`, and future mobile clients stay consistent.
- **No direct client reads or writes on sensitive/privileged Firestore collections.** Sensitive collections (draw assignments, raw anonymous Q&A documents/identity maps, `SANTA_ONLY` wishlists, admin-only exclusion rules, and audit records) are locked down via default-deny `firebase/` security rules and mediated strictly by `backend/` via the Firebase Admin SDK.
- **No hardcoded user-facing strings.** All UI copy (`web/`) and notification templates (`backend/`) must resolve through i18n keys from v1.
- **Each package maintains its own docs.** Once scaffolded in M1+, changes affecting `shared/`, `web/`, `backend/`, `firebase/`, or `infra/` must update that package's `README.md` and local `docs/architecture.md` alongside root docs.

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
- Tech Stack & Hosting Decision Framework: [docs/architecture/tech-stack.md](docs/architecture/tech-stack.md)
- Architecture & Secrecy-by-Design Guidelines: [docs/architecture/architecture-guidelines.md](docs/architecture/architecture-guidelines.md)
- Engineering & Code Craft Principles: [docs/architecture/engineering-principles.md](docs/architecture/engineering-principles.md)
- Data Model: `docs/architecture/data-model.md` *(Planned — M1)*
- API Contract: `docs/architecture/api-contract.md` *(Planned — M1)*
- Development Workflow: [docs/workflow/development-workflow.md](docs/workflow/development-workflow.md)
- Feature Specs & Plans Index: [docs/features/README.md](docs/features/README.md)
- Changelog & Decision History: [docs/changelog/README.md](docs/changelog/README.md)
- Feature Spec Template: [docs/workflow/templates/product-spec.md](docs/workflow/templates/product-spec.md)
- Technical Plan Template: [docs/workflow/templates/technical-plan.md](docs/workflow/templates/technical-plan.md)
