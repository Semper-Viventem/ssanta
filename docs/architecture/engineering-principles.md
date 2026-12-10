# Engineering & Code Craft Principles

- **Status:** Authoritative Engineering Spec (Applies to All Contributors & AI Agents)
- **Applies To:** All production and test code across `shared/`, `web/`, `backend/`, `firebase/`, and `infra/`
- **Related Docs:** [AGENTS.md](../../AGENTS.md) · [architecture-guidelines.md](architecture-guidelines.md) · [development-workflow.md](../workflow/development-workflow.md) · [Changelog](../changelog/README.md)

These principles define the software-design craft expected across the **Secret Santa (`ssanta`)** codebase. They complement the repository's Clean Architecture boundaries (see [architecture-guidelines.md](architecture-guidelines.md)) and apply regardless of the final programming language and frameworks selected in Milestone M1 (see [tech-stack.md](tech-stack.md)).

> **Note on Code Examples:** Because the exact tech stack is intentionally `TBD` until Milestone M1, all code snippets below are **illustrative pseudocode** demonstrating structure, naming, and decomposition rather than syntax locked to a specific language.

---

## 1. Reduce Code Duplication (Pragmatic DRY)

If domain logic, validation rules, mapping, or a UI pattern is needed in more than one place, **extract a single reusable function, domain module, or UI component** rather than copying it across screens or services.

- **Shared Domain & Validation (`shared/`):** Place core rules — Secret Santa derangement/matching, exclusion-graph feasibility checks, budget and invite validation schemas, API DTO contracts, and i18n message keys — in `shared/` so `web/` and `backend/` never drift apart.
- **Reusable Web UI Components (`web/`):** Build cohesive, stateless UI building blocks (e.g., `GroupSummaryCard`, `ParticipantStatusBadge`, `WishlistItemCard`, `ConfirmationDialog`, `EmptyStateBanner`) instead of duplicating markup and styling across pages.
- **Pragmatic Guardrail (Avoid Wrong Abstractions):** Deduplicate **shared domain concepts and true repeated behavior**, not two unrelated flows that merely happen to look similar today. Wait until the shared contract is clear rather than forcing brittle boolean-flag abstractions.

---

## 2. Self-Contained, Single-Responsibility Functions & Pipeline Decomposition

Every function should declare and do **one clear thing**.

- **Decompose Multi-Step Pipelines:** When a workflow consists of distinct stages (such as executing a Secret Santa draw or relaying an anonymous Q&A message), represent **each stage as its own dedicated, self-contained function**. The orchestrating function should read like a clear high-level summary without burying low-level mechanics inline.
- **Explicit Inputs & Outputs:** Helper functions should take explicit parameters and return clear values rather than communicating through hidden mutable state.
- **Size Discipline:** Keep every function under **100 physical lines** (see [architecture-guidelines.md](architecture-guidelines.md) §5) — achieved naturally through clean decomposition, never through mechanical line-splitting.

```text
// Illustrative pseudocode (tech stack TBD in M1)

// ❌ Bad — one monolithic function mixing loading, graph checks, random matching, DB writes, and email formatting
function executeDraw(groupId, adminUid):
    // 140 lines of permission checks + Firestore queries + backtracking solver + batch writes + email rendering...

// ✅ Good — orchestrator reads as a clear pipeline; each stage is self-contained and independently testable
function executeDraw(groupId, adminUid):
    group = groupRepository.loadRequired(groupId)
    membershipPolicy.assertCanExecuteDraw(group, adminUid)
    participants = participantRepository.listConfirmed(groupId)
    exclusions = exclusionRepository.listRules(groupId)
    exclusionGraphValidator.assertSolvable(participants, exclusions)
    assignments = secretSantaMatcher.solveDerangement(participants, exclusions, randomSource)
    drawResult = assignmentRepository.commitAtomically(groupId, assignments)
    drawNotifier.enqueueResultEmails(group, drawResult)
    return drawResult.summary
```

---

## 3. Pragmatic SOLID Principles (Guiding Compass, Not Dogma)

SOLID is **not** a rigid law — nothing in software design is absolute, and pragmatic exceptions are welcome when simpler code is genuinely clearer — but it is a strong default guide that prevents architectural rot:

| Principle | Practical Meaning in `ssanta` |
| --- | --- |
| **S — Single Responsibility** | A class or module should have one cohesive reason to change (e.g., `ExclusionGraphValidator` checks whether a valid draw exists; `SecretSantaMatcher` computes a derangement; `NotificationSender` delivers emails). |
| **O — Open / Closed** | Extend behavior via interfaces and composition (`NotificationSender`, `GroupRepository`, `WishlistVisibilityPolicy`) instead of scattering central conditionals across the codebase. |
| **L — Liskov Substitution** | Every implementation (`FirestoreGroupRepository` and `InMemoryGroupRepository`, or `TransactionalEmailSender` and `FakeNotificationSender`) honors the exact contract and error semantics without surprise runtime failures. |
| **I — Interface Segregation** | Prefer focused, cohesive interfaces (`GroupRepository`, `AssignmentRepository`, `WishlistRepository`, `AnonymousThreadRepository`) over one bloated `SecretSantaRepository`. |
| **D — Dependency Inversion** | High-level domain logic and backend use cases depend on abstractions (`GroupRepository`, `NotificationSender`, `Clock`, `RandomSource`); `backend/` adapters supply concrete Firestore, Firebase Admin, and email provider integrations. |

*When to bend SOLID:* If introducing an interface with only one permanent trivial implementation adds indirection without improving testability, secrecy isolation, or extensibility (e.g., a small internal mapping function used in one module), prefer straightforward code.

---

## 4. Avoid God Objects — One Purpose per Class or Module

Every class or module must serve **one clear, cohesive purpose**. Never let a component turn into a "God Object" that owns unrelated state, orchestrates half the application, or accumulates a dozen dependencies.

### Warning Signs of a God Object
- Constructor or module setup takes more than ~5–7 unrelated dependencies.
- One module mixes distinct concerns (e.g., HTTP request parsing + matching math + Firestore queries + email templates + match-disclosure checks).
- Unrelated features constantly modify the same class or file.
- Unit tests for one small rule require mocking 6 unrelated collaborators.

### Remedy
Split by **responsibility**, not arbitrarily by line count. For example, instead of one `GroupManager`, build focused collaborators:
- `GroupMembershipPolicy` — enforces admin privileges, join-deadline locks, and membership invariants
- `ExclusionGraphValidator` — validates minimum participant counts and verifies at least one valid derangement exists
- `SecretSantaMatcher` — computes a valid, exclusion-respecting assignment derangement
- `DrawExecutor` — orchestrates validation, matching, atomic assignment storage, and notification enqueueing
- `AdminMatchDisclosureGate` — enforces admin authorization and explicit confirmation checks before returning the full match graph

---

## 5. Avoid Vague Naming (`Manager`, `Delegate`, `Helper`, `Utils`, `Handler`)

A class, module, or function name must clearly describe **what it actually does in the domain**.

Vague, generic names like **`Manager`**, **`Delegate`**, **`Helper`**, **`Utils`**, **`Handler`**, or overly broad **`Processor`** / **`Service`** are design smells — they usually indicate that a component's responsibility is either unclear or too broad. *(Narrow exceptions are acceptable only when mirroring a framework's exact convention, such as an HTTP route handler required by a web framework — in domain and application code, always choose a concrete domain name.)*

| ❌ Vague Name (Smell) | ✅ Accurate, Intention-Revealing Name |
| --- | --- |
| `DrawManager` | `DrawExecutor`, `DerangementSolver` |
| `WishlistHelper` | `WishlistVisibilityFilter` |
| `ChatHandler` | `AnonymousMessageRelay` |
| `InviteUtils` | `InviteTokenGenerator`, `InviteLinkValidator` |
| `GroupManager` | `GroupMembershipPolicy`, `GroupLifecycleUseCase` |
| `EmailDelegate` | `TransactionalEmailDispatcher` |

---

## 6. Single-Action Function Naming (The `"And"` Red Flag)

Name every function after the **single action** it performs.

- **The `"And"` Red Flag:** If an honest name requires `"And"` or chains two unrelated actions — such as **`drawAndEmailParticipants`**, **`validateAndSaveWishlistAndNotify`**, or **`fetchGroupAndRevealMatches`** — that is a clear signal the function is doing too much and should be split into separate functions.
- **Command-Query Separation:** Prefer separating pure lookups (**queries** like `findActiveGroup(groupId)`, `checkExclusionFeasibility(participants, exclusions)`) from state-changing operations (**commands** like `commitAssignments(groupId, assignments)`, `enqueueDrawNotifications(group, drawResult)`).
- **Workflow Orchestrators:** When a higher-level use case legitimately composes multiple steps, name it after the **single cohesive domain goal** (`executeGroupDraw(...)`), and have it call dedicated single-action functions (`solveDerangement(...)`, `commitAssignments(...)`, `enqueueDrawNotifications(...)`).

```text
// Illustrative pseudocode (tech stack TBD in M1)

// ❌ Red flag — two unrelated responsibilities chained in one name and body
function drawAndEmailParticipants(groupId): ...

// ✅ Good — focused functions composed by a cohesive domain use case
function solveDerangement(participants, exclusions, randomSource): Assignments
function commitAssignments(groupId, assignments): DrawRecord
function enqueueDrawNotifications(group, drawRecord): void
function executeGroupDraw(groupId, adminUid): DrawSummary
```

---

## 7. Quick Self-Review & Subagent Audit Checklist

Before committing or opening a Pull Request, verify:
- [ ] Repeated domain logic, validation schemas, or UI patterns were extracted into reusable modules or components (no copy-paste drift across `web/` and `backend/`).
- [ ] Every function does one clear thing and stays under 100 physical lines; multi-step pipelines delegate each stage to a dedicated named function.
- [ ] No function name contains an `"And"` red flag chaining unrelated actions.
- [ ] No God Object classes or modules; every component has one clear purpose and a lean dependency list.
- [ ] No vague `Manager` / `Delegate` / `Helper` / `Utils` / `Handler` names where a concrete domain name fits.
- [ ] SOLID is applied pragmatically — clean boundaries and testability without needless ceremony.
