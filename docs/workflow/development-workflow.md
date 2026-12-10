# Development Workflow

This document defines the mandatory end-to-end engineering workflow for **Secret Santa (`ssanta`)**. Every contributor and AI agent must follow these steps in order.

## Team-Lead Orchestration & Subagent Policy

Every non-trivial task in `ssanta` follows a strict **team-lead orchestration** model:

- **Default Delegation:** The primary user-facing agent acts strictly as a **team lead / orchestrator**, keeping its context focused on product alignment, architecture, integration, verification, and Git/PR coordination. Delegate non-trivial codebase/doc research, specification and plan authoring, multi-file coding, test authoring, independent reviews, and fix passes to subagents.
- **Mandatory Parallelization:** Whenever work spans independent, non-overlapping files, modules, documents, or review scopes, dispatch subagents **in parallel** with explicit, disjoint file ownership.
- **Strict `inherit`-Only Model Policy:** ALL subagents (research, spec/plan drafting, architecture, coding, testing, review, and fix passes) MUST run with `inherit` — matching the primary lead agent's model and effort level. Do **not** silently downgrade to weaker models unless explicitly requested by the user.
- **Mandatory Severity Triage & Iterative Review-Fix Loop (Specs & Code):** Both non-trivial specifications/plans AND code changes MUST pass independent fresh-context `inherit` subagent review classifying every finding as `High`, `Medium`, or `Low`. Run an iterative fix + fresh re-review loop resolving **100% of `High` and `Medium` issues** until a clean re-review confirms **zero open `High` or `Medium` findings**.
- **Orchestrator-Exclusive Git Ownership:** Subagents may only read and edit their assigned files; only the primary orchestrator runs final build/test gates, commits, branches, pushes, and opens Pull Requests.

## 1. The Spec-First Lifecycle

```mermaid
flowchart LR
    S1["1. Product Spec"] --> S2["2. Technical Plan"]
    S2 --> SR["Spec & Plan Review"]
    SR -->|"High/Medium issues"| SF["Spec & Plan Fix Cycle"]
    SF --> SR
    SR -->|"Zero High/Medium"| S3["3. Code"]
    S3 --> S4["4. Tests"]
    S4 --> S5["5. Test & Subagent Review"]
    S5 -->|"Tests fail or High/Medium issues"| S6["6. Fix Cycle"]
    S6 --> S5
    S5 -->|"All green & zero High/Medium"| S7["7. Prepare PR"]
```

### Step 1 — Write or Update the Product Specification
- Create `docs/features/<NNN>-<slug>/spec.md` using [templates/product-spec.md](templates/product-spec.md) (or update an existing spec).
- If the change alters top-level product behavior, update [docs/product/requirements.md](../product/requirements.md) and/or [docs/product/roadmap.md](../product/roadmap.md).
- For multi-document specification efforts, delegate research and drafting in parallel across `inherit` subagents with explicit, disjoint file ownership.
- Define concrete user stories, acceptance criteria, responsive UX states (desktop & mobile web, loading, empty, error, edge cases), privacy & security guarantees, i18n/notification impact, documented assumptions with rationale, and explicit non-goals.
- **No production code is written before the product specification is written.**

### Step 2 — Write or Update the Technical Plan (with Spec & Plan Review Gate)
- Create `docs/features/<NNN>-<slug>/plan.md` using [templates/technical-plan.md](templates/technical-plan.md).
- Update any affected architecture documents **before** coding (parallelizing disjoint docs across `inherit` subagents where applicable):
  - System topology or trust-boundary changes → [docs/architecture/overview.md](../architecture/overview.md)
  - Tech stack or hosting decisions → [docs/architecture/tech-stack.md](../architecture/tech-stack.md)
  - Firestore schema & security-rule changes → `docs/architecture/data-model.md` *(Planned — M1)*
  - API endpoint or contract changes → `docs/architecture/api-contract.md` *(Planned — M1)*
  - Package-level changes → `shared/docs/`, `web/docs/`, `backend/docs/`, `firebase/docs/`, `infra/docs/` *(once scaffolded in M1)*
- Explicitly break the feature down into a planned **commit stack** (each commit small, self-contained, compilable, and green) and list the required tests.
- **Mandatory Spec & Plan Review + Fix Loop:** Before writing production code, invoke independent fresh-context `inherit` review subagent(s) (parallelized across disjoint doc scopes for multi-doc suites) to audit completeness, internal consistency, privacy & security invariants, edge cases, contract alignment, and feasibility, classifying every finding as `High`, `Medium`, or `Low`. Iterate fixes and fresh re-reviews until **zero open `High` or `Medium` findings** remain.

### Step 3 — Write the Code (Orchestrate & Parallelize via `inherit` Subagents)
- The primary user-facing agent acts strictly as a **team lead**: partition non-conflicting files, modules, or layers into explicit, disjoint ownership slices and delegate deep research, coding, and test authoring to `inherit` subagents **in parallel**. Every subagent MUST use `inherit` (matching the lead agent's model and effort level) unless the user explicitly requests otherwise.
- Implement strictly according to the technical plan and module boundaries in [AGENTS.md](../../AGENTS.md).
- Keep shared domain logic, validation rules, matching algorithms, contracts, and i18n keys in `shared/`; keep trusted draw, authorization & access control, anonymous Q&A relay, and notification dispatch in `backend/`; lock down Firestore collections in `firebase/`; keep `web/` cleanly layered and localized with zero hardcoded user-facing strings.
- **Git Boundary:** Subagents only read/edit their assigned files; only the primary orchestrator agent runs final build/test gates, commits, branches, pushes, and opens Pull Requests.
- If implementation reveals a necessary design change, **pause and update the spec/plan first** (re-verifying impacted spec sections) so documentation stays the source of truth.

### Step 4 — Write Automated Tests
Tests are mandatory for every feature and bug fix:
- **`shared/`:** Pure unit tests for domain models, validation rules, exclusion-aware derangement matching (including unsatisfiable exclusion graphs, small groups, bidirectional/one-way exclusions, and randomness/fairness properties), and API contract serialization.
- **`backend/`:** Unit and API contract/integration tests covering auth enforcement, atomic draw/re-draw transactions, authorization & access control (blocking unauthorized assignment reads and requiring explicit admin match-graph confirmation), anonymous Q&A identity masking, wishlist visibility rules, and email notification triggers (with mocked mail transport).
- **`firebase/`:** Firebase Emulator Suite security-rules tests verifying direct client reads/writes cannot bypass assignment secrecy, anonymous Q&A sender anonymity, `SANTA_ONLY` wishlist visibility, admin-only exclusion rule access, or admin-only mutations.
- **`web/`:** Component, state/store, i18n completeness, and end-to-end (E2E) tests across desktop and mobile web viewports (including the admin match-graph confirmation flow, loading/empty/error states, and locale switching).

### Step 5 — Validate Through Tests and Subagent Code Review
1. Run the full relevant test suite, linters, type checks, and Firebase emulator tests; verify zero failures and zero new warnings.
2. Invoke independent fresh-context `inherit` **code-review subagent(s)** with the spec, technical plan, and diff. For multi-module or multi-layer changes, run parallel scoped reviewers across disjoint modules or audit lenses. Every reviewer classifies findings strictly as **`High`**, **`Medium`**, or **`Low`** across:
   - **Spec Fidelity:** Does implementation match `spec.md`, `plan.md`, `data-model.md` *(M1+)*, and `api-contract.md` *(M1+)* with zero drift?
   - **Privacy & Security:** Can any user read another participant's Secret Santa assignment? Can a giftee uncover who sent an anonymous Q&A message? Is admin match-graph disclosure gated behind explicit confirmation every time? Are PII, secrets, and assignments completely absent from logs and error messages? Are there no ads or third-party tracking scripts?
   - **Correctness & Edge Cases:** Exclusion feasibility checks, re-draw concurrency/idempotency, non-participating vs. participating admin edge cases, wishlist visibility toggles, invite-link expiration/re-use, missing i18n keys, responsive viewport layouts.
   - **Architecture & Code Craft:** Strict inward layer boundaries, zero hardcoded strings or magic numbers, zero PII/secrets/assignments in logs, functions < 100 physical lines ([architecture-guidelines.md](../architecture/architecture-guidelines.md)), plus pragmatic DRY, single-step pipeline decomposition, pragmatic SOLID, zero God Objects, and accurate single-action naming without vague `Manager`/`Delegate`/`Helper`/`Utils`/`Handler` or `"And"` red flags ([engineering-principles.md](../architecture/engineering-principles.md)).
   - **Test Quality:** Do tests verify real behavior, security rules, and failure paths rather than tautologies?
   - **Commit Hygiene:** Is each commit focused, readable, compilable, and self-contained?

### Step 6 — Fix Cycle (Iterative — Zero Open High/Medium Gate)
- Resolve **100% of `High` and `Medium` review findings** and all test failures (parallelizing fixes across disjoint `inherit` subagents when multiple independent files are affected), plus any valid `Low` improvements.
- Update specs/docs if any behavioral clarification emerged during review.
- Re-run all relevant builds/tests and invoke fresh-context `inherit` re-review pass(es) until builds/tests are 100% green and a clean re-review confirms **zero open `High` or `Medium` findings**.

### Step 7 — Write Changelog & Open Stacked Pull Requests
- Add a concise, UTC-dated changelog entry under `docs/changelog/YYYY-MM-DD_HHMM-<short-slug>.md` (following [docs/changelog/README.md](../changelog/README.md)) summarizing **what** changed and **why**, and commit it alongside the task's changes.
- **Branch & PR Policy:** All production and test **code changes** MUST be pushed on feature branches and opened as **stacked Pull Requests** (`master <- PR 1 <- PR 2 ...`) for human review rather than pushed directly to `master`. Direct commits to `master` are permitted only for pure documentation and specification updates.
- Verify each PR stays under **750 changed lines** of hand-written source + test code (documenting any justified exception).
- Verify the commit stack is clean, linear, human-readable, and each commit compiles and passes tests independently.
- Ensure all affected documentation (root `docs/` and package `README.md` / `docs/`) is up to date, linking to the changelog entry where preserving decision history is useful.
- Write a clear PR description linking:
  - Product specification (`docs/features/<NNN>-<slug>/spec.md`)
  - Technical plan (`docs/features/<NNN>-<slug>/plan.md`)
  - Changelog entry (`docs/changelog/YYYY-MM-DD_HHMM-<short-slug>.md`)
  - Summary of the commit stack
  - Test verification evidence (including emulator / security-rule test results where relevant)

## 2. Commit Stack Standards

Large features must **never** be landed as a single monolithic commit. Split work into a clean stack of small commits where **every single commit**:
1. Represents one coherent, human-readable change (e.g., `docs(features)`, `feat(shared)`, `feat(firebase)`, `feat(backend)`, `feat(web)`, `test(backend)`).
2. Compiles cleanly on its own.
3. Passes all tests on its own.
4. Follows [Conventional Commits](https://www.conventionalcommits.org/) (`type(scope): imperative summary`) using canonical scopes: `product`, `arch`, `workflow`, `changelog`, `features`, `shared`, `web`, `backend`, `firebase`, `infra`.

### Example Feature Commit Stack
1. `docs(features): add spec and plan for exclusion-aware draw and re-draw`
2. `docs(arch): document draw assignments schema and draw endpoints`
3. `feat(shared): implement exclusion-aware derangement matcher and feasibility validator`
4. `feat(firebase): lock down assignments collection in Firestore security rules`
5. `feat(backend): add atomic draw and re-draw endpoints with admin match-graph confirmation`
6. `feat(web): add draw trigger, re-draw confirmation, and match-disclosure confirmation modal`

## 3. Definition of Done

A feature is **Done** only when all boxes are checked:
- [ ] Product spec (`spec.md`) and technical plan (`plan.md`) exist, passed independent fresh-context `inherit` subagent review with **zero open `High` or `Medium` findings**, and match the final implementation.
- [ ] Root and package-level docs reflect all schema, API, security-rule, and architectural changes.
- [ ] Dated task changelog entry created in `docs/changelog/` and committed alongside the change.
- [ ] All automated tests (unit, backend integration/contract, Firestore security rules, and web/E2E as applicable) pass cleanly.
- [ ] Independent fresh-context `inherit` subagent code review completed with **zero open `High` or `Medium` findings**.
- [ ] Commit history is a clean stack of small, compilable, green commits, with each PR under 750 hand-written changed lines.
- [ ] PR summary is ready for human review.
