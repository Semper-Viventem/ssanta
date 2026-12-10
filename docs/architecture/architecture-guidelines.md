# Architecture Guidelines

- **Status:** Authoritative Engineering Spec (Stack-Agnostic — Language & Frameworks TBD in M1)
- **Applies To:** All monorepo modules (`shared/`, `web/`, `backend/`, `firebase/`, `infra/`)
- **Related Docs:** [overview.md](overview.md) · [tech-stack.md](tech-stack.md) · [engineering-principles.md](engineering-principles.md) · [requirements.md](../product/requirements.md) · [development-workflow.md](../workflow/development-workflow.md)

Every contributor — human or AI agent — working on **Secret Santa (`ssanta`)** **must** follow these guidelines. Because exact programming languages and frameworks will be finalized in Milestone M1 (see [tech-stack.md](tech-stack.md)), these rules are intentionally stack-agnostic and govern module boundaries, secrecy guarantees, state management, hygiene, testing, and PR discipline across the monorepo. Deviations require explicit, documented justification in the Pull Request.

---

## 1. Clean Architecture & Strict Inward Dependencies

`ssanta` is structured around **Clean Architecture** with strict inward dependencies. Pure domain models, validation rules, matching logic, and wire contracts live in `shared/`, while `web/` and `backend/` depend inward on `shared/` and isolate external I/O (HTTP, Firebase Auth, Firestore, transactional email) behind thin adapters.

```mermaid
flowchart TB
    subgraph Shared["shared/ (Pure Domain & Contracts — Zero Framework/IO Deps)"]
        SharedDomain["Domain Models, Exclusion Validator & Derangement Matcher"]
        SharedContracts["API DTO Contracts, Validation Schemas & i18n Keys"]
    end

    subgraph Web["web/ (Responsive Web Client)"]
        WebUI["Stateless Presentational UI & Responsive Layouts"]
        WebState["Screen State, Controllers & Unidirectional Actions"]
        WebAdapters["HTTP API Client & Firebase Auth Client"]
    end

    subgraph Backend["backend/ (Trusted API & Orchestration)"]
        BackendTransport["HTTP Transport, Auth Token Verification & Request Validation"]
        BackendUseCases["Application Use Cases (Draw, Match Disclosure, Anonymous Q&A, Wishlists)"]
        BackendPorts["Repository & Notification Interfaces (Ports)"]
        BackendAdapters["Firestore Admin Repositories & Email Provider Adapter"]
    end

    subgraph Firebase["firebase/ (Data Store & Security Perimeter)"]
        FirestoreRules["Firestore Security Rules & Composite Indexes"]
        FirestoreDB["Cloud Firestore Collections"]
    end

    WebUI -->|"renders state & emits actions"| WebState
    WebUI -->|"renders copy via i18n keys"| SharedContracts
    WebState -->|"invokes client adapters"| WebAdapters
    WebState -->|"uses domain models & validation"| SharedDomain
    WebAdapters -->|"serializes API DTOs"| SharedContracts
    WebAdapters -->|"HTTPS + Firebase ID Token"| BackendTransport

    BackendTransport -->|"validates DTOs"| SharedContracts
    BackendTransport -->|"dispatches commands & queries"| BackendUseCases
    BackendUseCases -->|"runs pure validation & matching"| SharedDomain
    BackendUseCases -->|"depends on ports"| BackendPorts
    BackendAdapters -.->|"implements ports"| BackendPorts
    BackendAdapters -->|"Admin SDK read/write"| FirestoreDB

    FirestoreRules -.->|"defense-in-depth access control"| FirestoreDB
```

### Layer Responsibilities

| Module / Layer | Contains | May Depend On | Must NOT Contain |
| --- | --- | --- | --- |
| **`shared/` (Domain & Contracts)** | Domain models (Group, Participant, ExclusionRule, Assignment, Wishlist, AnonymousMessage), exclusion-graph validator, Secret Santa derangement matcher, validation schemas, API request/response DTOs, i18n message keys | Language standard library (and lightweight pure schema/validation helpers approved in M1) | DOM/browser APIs, UI framework imports, HTTP clients/servers, Firebase Client/Admin SDKs, database queries, email SDKs |
| **`web/` (UI & State)** | Responsive screens, stateless presentational components, screen state/controllers, localization formatting, thin HTTP client and Firebase Auth client adapters | `shared/`, chosen web UI/routing/i18n libraries, Firebase Client Auth SDK | Secret Santa draw execution logic, full match-graph caching in default views, Firebase Admin SDK, secrets/API keys |
| **`backend/` (Transport, Use Cases & Adapters)** | Authenticated HTTP endpoints, Firebase ID token verification middleware, application use cases, repository/email interfaces, Firestore Admin and email provider adapters | `shared/`, chosen backend web framework, Firebase Admin SDK, transactional email SDK | Frontend UI code, browser globals, unverified client-supplied UIDs or roles |
| **`firebase/` (Rules & Config)** | Firestore Security Rules, composite indexes, Firebase project configuration, local emulator configuration and rules test suite | Firebase CLI & Emulator Suite | Application business logic or hardcoded production secrets |
| **`infra/` (Deployment & CI)** | Deployment manifests/scripts (VPS or Google Cloud / Firebase Hosting), GoDaddy custom domain DNS/TLS runbooks, CI/CD workflows | Build artifacts & environment secrets injected at deploy time | Committed credentials, private keys, or application domain logic |

### Core Boundary Rules
- **`shared/` is 100% pure and runtime-neutral.** Every matching algorithm, exclusion validator, and schema test runs instantaneously with zero browser, network, or Firebase dependencies.
- **Dependency inversion at I/O boundaries:** `backend/` use cases depend on repository and notification interfaces (e.g., `GroupRepository`, `AssignmentRepository`, `NotificationSender`), never directly on concrete Firestore or email SDK calls.
- **DTO mapping happens strictly at boundaries:** External wire payloads and raw Firestore documents are validated and mapped at the adapter boundary; core domain logic operates only on validated domain types.
- **No direct client reads or writes on privileged Firestore collections from `web/`:** Both direct client reads and direct client writes are forbidden for sensitive collections — specifically **draw assignments**, **raw anonymous Q&A documents and identity maps**, **`SANTA_ONLY` wishlists**, **admin-only exclusion rules**, and **audit records**. `firebase/` Security Rules default-deny client access to these collections, and all sensitive reads and writes (including draw execution, exclusion management, opt-in admin match-graph disclosure, restricted wishlist access, and anonymous Q&A identity stripping) flow strictly through `backend/` via the Firebase Admin SDK.

---

## 2. Monorepo Module Boundaries & Future Mobile Readiness

Even though v1 targets **Web + Backend + Firebase** (with no native mobile app yet), structuring the monorepo cleanly from day one eliminates duplicate logic and makes adding a future mobile client straightforward:

```text
ssanta/
├── docs/                  # Product specs, architecture docs, workflow, changelog
├── shared/                # Pure domain models, matching engine, validation, API contracts, i18n keys
├── web/                   # Responsive web client (desktop & mobile browsers), Firebase Auth client
├── backend/               # Trusted Backend API (Firebase Admin SDK, draw/Q&A/disclosure orchestration, email)
├── firebase/              # Firestore Security Rules, composite indexes, emulator config & rules tests
└── infra/                 # Hosting (VPS or Google Cloud/Firebase), GoDaddy domain/TLS config, CI/CD
```

| Concern | Canonical Owner | Rationale |
| --- | --- | --- |
| **Derangement Solver & Exclusion Validation** | `shared/` (executed authoritatively by `backend/`) | Single deterministic algorithm; `web/` can optionally run client-side feasibility previews for admins without duplicating rules, while `backend/` remains the sole authority for real draws. |
| **Validation Schemas & API DTO Contracts** | `shared/` | Guarantees compile-time / runtime contract alignment between `web/` and `backend/`, and prepares a clean contract for future mobile clients. |
| **Authentication & Session Identity** | Firebase Auth (`web/` obtains ID token; `backend/` verifies token via Admin SDK) | Eliminates custom password handling while keeping authorization strictly server-verified. |
| **Secrecy Enforcement & Orchestration** | `backend/` + `firebase/` Security Rules | Never trust the browser; business rules and privacy boundaries stay reusable across web and any future mobile app. |
| **Responsive UI & Localized Presentation** | `web/` (consuming i18n keys from `shared/`) | Thin presentation layer that adapts across desktop and mobile viewports without embedding business rules. |

---

## 3. Secrecy, Privacy & Trust Boundaries (CRITICAL)

In a privacy-first Secret Santa platform, **leaking an assignment or unmasking an anonymous Santa breaks participant privacy**. Browser DevTools, network inspection, and direct Firestore client SDK calls mean **UI hiding is NEVER a security control**. Every secrecy guarantee below must be enforced simultaneously by `backend/` authorization logic and `firebase/` Firestore Security Rules (defense in depth).

### 3.1 Server-Authoritative Draw & Private Assignment Isolation
- **Server-Only Execution:** Draws and re-draws are executed exclusively inside `backend/` using the Firebase Admin SDK. The client never computes or submits assignments.
- **Per-Recipient Isolation:** Each participant may query **only their own assignment** (the single giftee they were matched with).
- **Zero Full-Graph Leakage:** A regular participant's browser must **NEVER** receive the full assignment graph — neither embedded in a group overview HTTP response nor readable via direct Firestore client queries.

### 3.2 Admin Match-Graph Disclosure Gate
Group administrators often participate in their own Secret Santa exchange, so full match-graph access is opt-in rather than loaded by default:
- **Never Loaded Eagerly:** The full match graph must **NEVER** be included in normal group detail responses, participant rosters, or default admin settings payloads.
- **Dedicated Opt-In Endpoint with Server-Checked Confirmation:** Fetching the full match graph requires calling a dedicated, admin-only `POST` disclosure endpoint **only after** the admin explicitly confirms a match-disclosure confirmation dialog in the UI. The endpoint **MUST** validate an explicit server-checked confirmation flag/payload on every call and reject unconfirmed requests with `400 Bad Request` or `422 Unprocessable Entity` (even when invoked by a valid group Admin).
- **No HTTP or Persistent Client Caching:** The disclosure endpoint response **MUST** set `Cache-Control: no-store` so browsers, service workers, and intermediary proxies never cache the match graph. Once viewed in `web/`, the disclosed match graph must stay scoped to the active disclosure view (in transient memory only) and must **never** be persisted into default group state, browser storage (`localStorage`/`sessionStorage`), or pre-populated when navigating back to the group page.

### 3.3 Anonymous Q&A Identity Boundary
- **Santa → Giftee & Giftee → Santa Identity Masking:** When a Secret Santa asks their giftee an anonymous question (or replies in an anonymous thread), `backend/` records the authoritative sender internally for delivery/moderation, but **strips the Santa's UID, email, display name, and avatar** on all reads by the giftee — exposing only an opaque participant role (e.g., `SANTA` vs. `GIFTEE`). When the giftee submits a reply, the API accepts **only an opaque thread reference** (never `santaUid`), resolves the target `santaUid` strictly server-side for storage and notification delivery, and returns a sanitized DTO containing zero Santa identity fields.
- **Opaque Thread & Message Identifiers:** Thread IDs, message IDs, and deep-link URLs MUST be opaque random identifiers — never derived from or deterministically correlated to `santaUid` or `assignmentId`.
- **Email Notification Anonymity:** Outbound anonymous Q&A email notifications delivered to the giftee MUST omit the Secret Santa's identity from headers (`From`/`Reply-To`), subject, body, and deep links.
- **Draw-Round Scoping (`PR-7` / `A-4`):** Anonymous Q&A threads are strictly scoped to an active draw round so an Admin Re-Draw archives/isolates prior-round conversations without leaking previous pairings into new matches.
- **Strict Pair Isolation & Firestore Lockout:** Each Q&A thread is accessible **exclusively to the two participants in that pairing** (never to other group members or the group Admin inspecting the group), and `firebase/` Security Rules must default-deny direct client reads and writes of raw sender UIDs and identity maps so no client can inspect Firestore reads or network payloads via DevTools to unmask a Santa.

### 3.4 Wishlist Visibility Enforcement
- **Defense-in-Depth Enforcement Outside the Browser:** When a participant's per-group wishlist carries the restricted visibility setting (`SANTA_ONLY`, per `PR-6`), **both** `backend/` authorization filtering **and** `firebase/` Firestore Security Rules lockout MUST enforce visibility (defense in depth — never rely on a single layer).
- **Strict Pre-Draw & Post-Draw Access Boundaries:**
  - **Pre-draw:** A `SANTA_ONLY` wishlist is visible **only to its owner**.
  - **Post-draw:** A `SANTA_ONLY` wishlist is visible strictly **only to its owner and their assigned Secret Santa** — **never** to other group members and **never** to a non-Santa Admin (even when the Admin inspects the match graph).
- **No Client-Only Filtering:** Never send a restricted `SANTA_ONLY` wishlist in an API payload to unauthorized callers and hide it with a UI `if` check.

---

## 4. Frontend State Management, Unidirectional Data Flow & Responsive Web Design

Keep `web/` predictable, testable, and free of leaked business logic by separating state into three strict tiers:

1. **Global Application State:** Authenticated user identity/session (Firebase Auth observer), active UI locale/language, and global notification/toast queue. Observed via well-defined providers/stores — never by passing global mutable singletons into presentational components.
2. **Screen / Feature State (Unidirectional Data Flow):** Each route/screen owns an immutable state model (e.g., `GroupDashboardState`, `WishlistEditorState`, `AnonymousThreadState`) and accepts explicit user actions (`State -> View -> Action -> Controller -> State`).
   - **One-Off Side Effects:** Navigation redirects, confirmation dialogs, and transient toast messages are emitted/handled as discrete side effects — never left as stale boolean flags in persistent screen state.
   - **Stateful Container + Stateless Presentational Split:** Every screen pairs a thin **stateful container** (wires route params, auth context, and API calls) with pure **stateless presentational components** `(props, callbacks)` that are trivial to unit-test and preview.
   - **The Leak Test:** Before putting conditional logic inside a UI component, ask: *"Is this a domain or authorization rule that must hold even if the UI is bypassed or rebuilt on mobile?"* If yes, move it to `shared/` or `backend/`.
3. **Ephemeral UI State:** Local visual-only state (focused input, open dropdown, modal visibility, match-disclosure confirmation checkbox).

### Responsive Web Design (Desktop & Mobile Browsers)
Because v1 serves both desktop and mobile users through the web browser:
- **Breakpoint-Driven Layouts, Never Device-Sniffing:** Adapt layout using standard CSS media queries and measured viewport breakpoints — **Compact** (`< 600px`, mobile browsers), **Medium** (`600px–839px`, tablets / split windows), and **Expanded** (`>= 840px`, desktop browsers). **Never** inspect `User-Agent` strings to switch layouts or alter domain behavior.
- **Touch & Pointer Ergonomics:** Keep interactive touch targets at `>= 48px` on mobile viewports, ensure forms and confirmation modals work cleanly with both keyboard and touch, and cap single-column prose/form widths on ultra-wide monitors using named layout tokens.

---

## 5. Coding Standards & Hygiene Checklist

1. **No Hardcoded User-Facing Strings (i18n Required from v1):**
   - Every visible label, heading, button, validation error, confirmation warning, and email template must resolve through localized i18n message keys (defined in `shared/` or localized resource bundles) so multiple languages work cleanly from v1.
   - Engineering constants (API paths, Firestore collection names, HTTP header names, storage keys) must be declared as named constants in their owning module — never scattered as duplicate inline literals. *(Narrow exceptions: wire schema property names, non-user-facing diagnostic labels, and test fixtures.)*
2. **No Magic Numbers:**
   - Only `0`, `1`, `-1`, `1.5`, and `2` may appear as raw numeric literals.
   - All other numeric values (minimum/maximum group size, gift budget limits, invite token byte length, token expiry TTL, draw retry limits, rate-limit windows, pagination limits, layout spacing/breakpoints) must be purposefully named constants (e.g., `MIN_PARTICIPANTS_FOR_DRAW`, `INVITE_TOKEN_TTL_HOURS`, `MAX_BACKTRACKING_ATTEMPTS`).
3. **No PII, Secrets, or Match Assignments in Logs, Errors, or Diagnostics:**
   - **Never** expose user email addresses, Firebase Auth ID tokens, invite secrets/tokens, admin-only exclusion pairs, private (`SANTA_ONLY`) wishlist contents, anonymous Q&A message contents or sender UIDs, or **who-gifts-whom match assignments** in `backend/` logs, `web/` console output, **error payloads**, or **operational diagnostics / error reports**.
   - Record only privacy-safe operational metadata (`groupId`, `participantCount`, `drawAttemptCount`, `httpStatus`, `hasAuthToken`, `notificationStatus`).
4. **Small, Self-Explanatory Functions (< 100 Physical Lines):**
   - Use intention-revealing domain names (see [engineering-principles.md](engineering-principles.md) §5–§6).
   - Every function (UI components, controllers, route handlers, use cases, repository methods, and test cases) must stay under **100 physical lines**. Refactor into cohesive named helpers well before hitting the limit.
   - Comments explain **why** (invariants, secrecy constraints, external contracts), not **what**.
5. **Zero Ads, Behavioral Analytics, or Tracking Scripts (Ad-Free & Tracking-Free by Design):**
   - `ssanta` is privacy-first, open-source, ad-free, and tracking-free software. **Never** add third-party ad networks, behavioral analytics SDKs, marketing/tracking pixels, session-replay tools, fingerprinting scripts, or third-party tracking cookies to `web/`, `backend/`, or outbound emails.
   - Collect and retain only the minimal user identity and group state strictly required to operate the gift exchange.

---

## 6. Testing Expectations (Per Layer)

Every layer has focused, automated verification expectations (concrete test runners will be finalized in M1 per [tech-stack.md](tech-stack.md)):

- **`shared/`:** Fast, deterministic unit tests covering:
  - Secret Santa derangement/matching engine: zero self-assignments, symmetric and asymmetric exclusion rules, small groups (3–4 participants), cycles, disconnected components, impossible exclusion graphs (clean domain error, no infinite loop), re-draw constraints, and deterministic seeded execution.
  - Validation schemas, budget/date constraints, and API DTO contract serialization round-trips.
- **`backend/`:**
  - Use-case unit tests with fake repositories and fake email senders.
  - HTTP API contract tests (valid payloads, malformed payloads, unauthenticated/unauthorized rejections).
  - **Mandatory Secrecy & Authorization Negative Tests:** explicitly assert that:
    1. Regular participants cannot fetch the full assignment graph.
    2. Non-admin participants receive `403 Forbidden` on the admin match-graph disclosure endpoint.
    3. Default group detail endpoints never include match assignments for admins or members.
    4. Anonymous Q&A thread/message fetch responses, Giftee reply responses, opaque thread/message IDs (and deep links), and outbound Q&A email payloads to a giftee contain zero Santa identity fields (`santaUid`, email, display name, avatar) or leaking/correlatable IDs, and third-party group members and group Admins cannot read others' threads.
    5. `SANTA_ONLY` per-group wishlists deny access to other group members, non-Santa Admins (even when inspecting the match graph), and all non-owners pre-draw.
    6. Even a valid group Admin receives a `4xx` rejection (`400`/`422`) when explicit confirmation is omitted from the match-graph disclosure `POST` request (and confirmed disclosure responses set `Cache-Control: no-store`).
- **`firebase/`:** Automated Firestore Security Rules unit tests running against the local **Firebase Emulator Suite**, verifying both allow and deny matrices across users, groups, private assignments, wishlists, and anonymous Q&A collections.
- **`web/`:**
  - Component and screen-state unit tests (including the admin match-graph confirmation flow, i18n locale switching, and form validation).
  - End-to-end (E2E) browser tests covering critical user journeys (sign-in, create group, join via invite, configure exclusions, run draw, view own assignment, edit wishlist, exchange anonymous Q&A).

---

## 7. Pull Request Scope, Stacking & Pre-Submission Verification

- **PR Size Limit:** Keep Pull Requests under **750 changed lines** of hand-written source and test code (additions + deletions). Exceptions require explicit rationale and reviewer guidance in the PR description.
- **Stacked PRs for Large Features:** Break larger milestones into small, reviewable vertical slices stacked cleanly (`master <- PR 1 <- PR 2 <- PR 3`), where every PR compiles and passes all relevant automated checks on its own.
- **Pre-Submission Verification:** Every code PR must run and report its build, unit/integration tests, Firestore Security Rules emulator tests (whenever touching rules or Firestore access), static type-check, and linter/formatter results. Documentation-only PRs explicitly declare the doc-only exception and verify relative links, Mermaid diagram syntax, and clean diffs (`git diff --check`).
