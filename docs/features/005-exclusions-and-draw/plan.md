# Technical Plan: 005 — Exclusions, Secret Santa Draw & Re-Draw, Assignment Reveal & Opt-In Admin Match Graph

- **Status:** Approved
- **Product Specification:** [spec.md](spec.md)
- **Affected Packages:** `shared`, `backend`, `web` *(default-deny `firebase/firestore.rules` and `firebase/firestore.indexes.json` already cover all M3 collections and queries)*

## 1. Architecture & Design Summary

Feature `005` implements Milestone `M3` across `@ssanta/shared`, `@ssanta/backend`, and `@ssanta/web` while strictly enforcing Clean Architecture inward boundaries ([architecture-guidelines.md](../../architecture/architecture-guidelines.md)), Pragmatic SOLID & zero God Objects ([engineering-principles.md](../../architecture/engineering-principles.md)), and server-enforced secrecy invariants ([api-contract.md](../../architecture/api-contract.md), [data-model.md](../../architecture/data-model.md)).

```mermaid
flowchart TB
    subgraph Shared["@ssanta/shared (Pure Domain, Contracts & i18n — Zero IO/Framework Deps)"]
        Matcher["domain/draw-matcher.ts (Hopcroft-Karp feasibility + Hall diagnostics + CSPRNG derangement generator)"]
        Contracts["contracts/{exclusion,draw}.ts (.strict() Zod schemas + FeasibilitySummary)"]
        I18n["i18n/locales/{en,ru}.json (exclusions.*, draw.*, assignment.*, errors.*)"]
    end

    subgraph Web["@ssanta/web (React 19 + React Router v8 + firebase/auth ONLY)"]
        WebUI["ui/ (MyAssignmentCard, GroupExclusionsCard, GroupDrawCard + GroupDetailPage integration)"]
        WebState["state/ (useGroupExclusions, useGroupDraw [ephemeral graph], useMyAssignment)"]
        WebAdapters["adapters/groups-client.ts (7 M3 endpoints)"]
    end

    subgraph Backend["@ssanta/backend (Fastify 5 + firebase-admin)"]
        BackendHTTP["http/{exclusions,draw}-route.ts (Auth + Verified Email + no-store headers)"]
        BackendApp["application/{exclusion,draw}-use-cases.ts (Admin/member checks + CSPRNG randomInt)"]
        BackendPorts["ports/draw-repository.ts (Dedicated DrawRepository port — zero God Object)"]
        BackendAdapters["adapters/firestore-draw-repository.ts (Atomic Firestore transactions <= 404 writes)"]
    end

    subgraph Firebase["Cloud Firestore (Default-Deny Security Rules)"]
        Collections["groups/{id}, members/{uid}, exclusions/{id}, draws/{id}, assignments/{giverUid}, qaThreads/{id}, wishlistDigests/{id}, auditEvents/{id}"]
    end

    WebUI -->|"i18n keys & types"| Shared
    WebState --> WebAdapters
    WebState --> Shared
    WebAdapters -->|"HTTPS JSON + Bearer ID Token"| BackendHTTP

    BackendHTTP -->|"Zod validation"| Contracts
    BackendHTTP --> BackendApp
    BackendApp --> Matcher
    BackendApp --> BackendPorts
    BackendAdapters -.->|"implements"| BackendPorts
    BackendAdapters -->|"Single atomic runTransaction"| Collections
```

### Key Architectural & Boundary Decisions

- **Pure Matcher in `@ssanta/shared` (`zero` Node/framework imports):** `shared/src/domain/draw-matcher.ts` accepts an injectable `randomInt: (maxExclusive: number) => number` callback so `@ssanta/shared` never imports `node:crypto`, `@ssanta/backend` injects `crypto.randomInt`, and unit tests inject deterministic seeded PRNGs.
- **Dedicated `DrawRepository` Port (Preventing God Objects):** Instead of bloating `GroupRepository` (already 18 methods), Feature `005` introduces a focused `DrawRepository` port (`backend/src/ports/draw-repository.ts`) implemented by `FirestoreDrawRepository` (`backend/src/adapters/firestore-draw-repository.ts`). Both repositories share the same Firestore client instance and `firestore-group-mappers.ts` helpers (`parseStoredGroup`, `parseStoredMember`, `parseStoredDrawRound`, `isEffectivelyDrawn`, `queueAuditEvent`) without duplicating mapper logic.
- **Strict Firestore Transaction Read-Before-Write & Bounded Fan-Out:**
  - Initial Draw (`executeDraw`): reads group, members, exclusions; writes `1` group update + `1` draw + `N` assignments + `N` `qaThreads` + `1` audit event = `3 + 2N <= 203` writes.
  - Re-Draw (`executeRedraw`): reads group, members, exclusions, prior draw, prior `ACTIVE` `qaThreads`, and prior `PENDING` `wishlistDigests`; writes `1` group + `1` prior draw + `1` new draw + `1` audit + `<= N` archived `qaThreads` + `<= N` cancelled `wishlistDigests` + `N` new assignments + `N` new `qaThreads` = `4 + 4N <= 404` writes (comfortably below Firestore's 500-write transaction limit).
- **Strict Secrecy & Ephemeral UI State:**
  - `GET /exclusions`, `GET /my-assignment`, and `POST /draw/disclose` all emit **`Cache-Control: no-store`**, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.
  - `POST /draw/disclose` verifies group existence (`404`) and Admin role (`403`) **before** validating `{ confirmSpoilSurprise: true }` (`400 SPOILER_CONFIRMATION_REQUIRED`), preventing non-admins from probing confirmation semantics or group draw status.
  - On `web/`, `useGroupDraw` stores `disclosedGraph` strictly in component-local `useState` and clears it automatically on `hideMatchGraph()`, unmount, `groupId` change, re-draw, or when group status leaves effectively-drawn (`DRAWN` / `ARCHIVED`-from-`DRAWN`).

## 2. Documentation Updates Required First

Per [AGENTS.md](../../../AGENTS.md) §1.1 and [docs/workflow/development-workflow.md](../../workflow/development-workflow.md):

- [x] `docs/features/005-exclusions-and-draw/spec.md` & `plan.md` *(passed independent fresh-context spec review with zero open High/Medium findings; marked Approved)*.
- [x] `docs/features/README.md` & `docs/product/roadmap.md` *(updated to track M3 Feature `005` status)*.
- [x] `docs/architecture/api-contract.md` §2, §3.6 & §3.7: Documented the backwards-compatible optional `diagnostic` property on `FeasibilitySummary`, example `feasibility` payloads, and privacy-safe `422` `details` shapes (`zero` breaking changes to any existing route, field, or status code).
- [ ] Package-level docs updated inside their owning PRs:
  - `shared/README.md` & `shared/docs/architecture.md` (PR 1)
  - `backend/README.md` & `backend/docs/architecture.md` (PR 3)
  - `web/README.md` & `web/docs/architecture.md` (PR 5)
- [ ] Completion changelog entry in `docs/changelog/YYYY-MM-DD_HHMM-implement-feature-005-exclusions-and-draw.md` and Feature `005` status -> `Implemented` (PR 5).

## 3. Detailed Design by Module

### 3.1 Shared Domain, Validation & Contracts (`shared/` — `@ssanta/shared`)

- **Named Constants & Enums (`shared/src/domain/constants.ts`, `shared/src/domain/enums.ts`):**
  - Add `DRAW_STATUSES = ['ACTIVE', 'SUPERSEDED', 'INVALIDATED'] as const`, `DrawStatus`, `DrawStatusSchema`.
  - Add `FEASIBILITY_DIAGNOSTIC_KINDS = ['MIN_PARTICIPANTS_NOT_MET', 'NO_VALID_RECIPIENT', 'NO_VALID_GIVER', 'EXCLUSION_CONFLICT'] as const`, `FeasibilityDiagnosticKind`, `FeasibilityDiagnosticKindSchema`.
  - Add named matcher constant `MAX_REJECTION_SAMPLING_ATTEMPTS = 256` (zero magic numbers).
  - Existing constants reused verbatim: `MIN_PARTICIPANTS_FOR_DRAW = 3`, `MAX_GROUP_MEMBERS = 100`, `MAX_EXCLUSIONS_PER_GROUP = 250`, `EXCLUSION_DIRECTIONS = ['BIDIRECTIONAL', 'ONE_WAY']`, `FIRESTORE_COLLECTIONS` (`exclusions`, `draws`, `assignments`, `qaThreads`, `wishlistDigests`, `wishlists`, `auditEvents`), `AUDIT_EVENT_TYPES` (`DRAW_EXECUTED`, `REDRAW_EXECUTED`, `MATCH_GRAPH_DISCLOSED`).
- **Pure Exclusion-Aware Derangement Matcher (`shared/src/domain/draw-matcher.ts`):**
  - **Types:**
    - `ExclusionEdgeInput`: `{ readonly sourceUid: string; readonly targetUid: string; readonly direction: ExclusionDirection }`.
    - `RandomIntFn`: `(maxExclusive: number) => number` (must return integer in `[0, maxExclusive - 1]`).
    - `SecretSantaAssignmentPair`: `{ readonly giverUid: string; readonly receiverUid: string }`.
    - `DrawFeasibilityInput`: `{ readonly participantUids: readonly string[]; readonly exclusions: readonly ExclusionEdgeInput[] }`.
    - `GenerateAssignmentsInput`: `DrawFeasibilityInput & { readonly randomInt: RandomIntFn }`.
    - `GenerateAssignmentsResult`: `{ readonly ok: true; readonly assignments: readonly SecretSantaAssignmentPair[] } | { readonly ok: false; readonly feasibility: FeasibilitySummary }`.
  - **Canonical Exclusion Normalization Helper (`normalizeExclusionRule`):**
    - For `BIDIRECTIONAL`: returns `{ sourceUid: min(a, b), targetUid: max(a, b), direction: 'BIDIRECTIONAL', canonicalPairKey: `${min}::${max}` }`.
    - For `ONE_WAY`: returns `{ sourceUid: a, targetUid: b, direction: 'ONE_WAY', canonicalPairKey: `${a}->${b}` }`.
    - Shared by `backend/` so overlap detection and canonical pair keys have a single pure source of truth.
  - **Exact Feasibility Algorithm (`checkDrawFeasibility`):**
    1. Deduplicate/validate `participantUids` (throws `RangeError` if duplicates or empty strings are supplied).
    2. If `N < MIN_PARTICIPANTS_FOR_DRAW` (`3`), return `{ feasible: false, participatingCount: N, minRequired: 3, reasonCode: 'MIN_PARTICIPANTS_NOT_MET', diagnostic: { kind: 'MIN_PARTICIPANTS_NOT_MET', affectedMemberUids: [] } }`.
    3. Build directed allowed adjacency list `adj[i]` (`0 <= i < N`) excluding self-loops (`i === j`) and expanded directed exclusion edges (`BIDIRECTIONAL` -> both directions; `ONE_WAY` -> `source -> target`; exclusions referencing non-participating UIDs ignored defensively).
    4. Check degree-0 diagnostics:
       - If any giver has `adj[i].length === 0`, return `DRAW_INFEASIBLE` with `diagnostic: { kind: 'NO_VALID_RECIPIENT', affectedMemberUids }` (all blocked giver UIDs).
       - If any recipient has `inDegree[j] === 0`, return `DRAW_INFEASIBLE` with `diagnostic: { kind: 'NO_VALID_GIVER', affectedMemberUids }` (all unreachable recipient UIDs).
    5. Run **Hopcroft-Karp** maximum bipartite matching (`findMaximumBipartiteMatching(adj, N)`):
       - If `matchedCount === N`, return `{ feasible: true, participatingCount: N, minRequired: 3, reasonCode: null, diagnostic: null }`.
       - Else pick the first unmatched left vertex `uStart` and run alternating BFS (`L -> R` over unmatched edges, `R -> L` over matched edges) to collect reachable left set `S` (`extractHallConflictSubset`), guaranteed by König/Hall's theorem to satisfy `|N(S)| = |S| - 1 < |S|`. Return `DRAW_INFEASIBLE` with `diagnostic: { kind: 'EXCLUSION_CONFLICT', affectedMemberUids: S.map((i) => participantUids[i]) }`.
  - **Randomized Assignment Algorithm (`generateSecretSantaAssignments`):**
    1. Run `checkDrawFeasibility` (reusing the computed adjacency list and Hopcroft-Karp perfect matching `matchL`/`matchR`). If `!feasible`, return `{ ok: false, feasibility }`.
    2. **Fast Path (Exact-Uniform Rejection Sampling):** Run up to `MAX_REJECTION_SAMPLING_ATTEMPTS` (`256`) Fisher-Yates shuffles using `randomInt`. If a shuffle has zero self-gifts and zero forbidden edges, verify invariants and return immediately (exact uniform distribution; succeeds in microseconds for sparse/typical graphs).
    3. **Guaranteed Polynomial Fallback (Randomized Residual Perfect-Matching Construction):**
       - Maintain a valid residual perfect matching `(matchL, matchR)` initially seeded from Hopcroft-Karp.
       - Order unassigned givers by **MRV** (fewest remaining available recipients, breaking ties uniformly at random via `randomInt`).
       - For the chosen giver `u`, Fisher-Yates shuffle its remaining allowed recipients via `randomInt`.
       - For each candidate `v` in shuffled order:
         - If `matchL[u] === v`: accept `(u, v)` directly and mark `u` and `v` assigned.
         - Else let `vPrime = matchL[u]` and `uPrime = matchR[v]`. Run a single BFS/DFS in the remaining unassigned graph excluding `{u, v}` for an alternating augmenting path from `uPrime` to `vPrime` (Berge's theorem). If found, flip the path to update `(matchL, matchR)`, accept `(u, v)`, and mark `u` and `v` assigned.
       - Because `(matchL, matchR)` is preserved as a valid residual perfect matching at every step, at least `matchL[u]` is guaranteed to pass — **zero exponential backtracking ever**, completing in `< 2 ms` even on adversarial `N = 100` graphs!
    4. Run final invariant assertion (`assertValidAssignmentSet`: length `N`, bijection over `participantUids`, zero self-gifts, zero violated exclusions) before returning `{ ok: true, assignments }`.
  - **Function-Length Discipline:** Split into focused helpers (`normalizeExclusionRule`, `buildAllowedGraph`, `findMaximumBipartiteMatching`, `extractHallConflictSubset`, `tryRejectionSampling`, `tryAugmentExcludingPair`, `constructRandomizedMatching`, `assertValidAssignmentSet`), keeping every function strictly `< 60` physical lines.
- **Zod Contracts (`shared/src/contracts/exclusion.ts` & `shared/src/contracts/draw.ts`, re-exported from `shared/src/index.ts` — all `.strict()`):**
  - `exclusion.ts`:
    - `GroupExclusionParamsSchema`: `{ groupId: FirestoreDocIdSchema, exclusionId: FirestoreDocIdSchema }`.
    - `DrawFeasibilityDiagnosticSchema`: `{ kind: FeasibilityDiagnosticKindSchema, affectedMemberUids: z.array(NonEmptyId) }`.
    - `FeasibilitySummarySchema`: `{ feasible: z.boolean(), participatingCount: NonNegativeInt, minRequired: PositiveInt, reasonCode: z.enum(['MIN_PARTICIPANTS_NOT_MET', 'DRAW_INFEASIBLE']).nullable(), diagnostic: DrawFeasibilityDiagnosticSchema.nullable().optional() }`.
    - `ExclusionRuleSchema`: `{ id: NonEmptyId, sourceUid: NonEmptyId, targetUid: NonEmptyId, direction: ExclusionDirectionSchema, createdAt: IsoTimestamp }`.
    - `ListExclusionsResponseSchema`: `{ exclusions: z.array(ExclusionRuleSchema), feasibility: FeasibilitySummarySchema }`.
    - `CreateExclusionRequestSchema`: `{ sourceUid: FirestoreDocIdSchema, targetUid: FirestoreDocIdSchema, direction: ExclusionDirectionSchema.default('BIDIRECTIONAL') }` with `.refine((v) => v.sourceUid !== v.targetUid, { message: 'errors.selfExclusionNotAllowed', path: ['targetUid'] })`.
    - `CreateExclusionResponseSchema`: `{ exclusion: ExclusionRuleSchema, feasibility: FeasibilitySummarySchema }`.
    - `DeleteExclusionResponseSchema`: `{ deletedId: NonEmptyId, feasibility: FeasibilitySummarySchema }`.
  - `draw.ts`:
    - `ExecuteRedrawRequestSchema`: `{ confirmRedraw: z.literal(true, { errorMap: () => ({ message: 'errors.confirmRedrawRequired' }) }) }`.
    - `DrawRoundSummarySchema`: `{ drawId: NonEmptyId, roundNumber: PositiveInt, status: z.literal('DRAWN'), participatingCount: PositiveInt, inviteEnabled: z.literal(false), drawnAt: IsoTimestamp }`.
    - `GifteeSummarySchema`: `{ uid: NonEmptyId, displayName: z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH), avatarUrl: HttpsUrlSchema.nullable() }`.
    - `GifteeWishlistSummarySchema`: `{ itemCount: NonNegativeInt, visibility: WishlistVisibilitySchema, updatedAt: IsoTimestamp }`.
    - `MyAssignmentResponseSchema`: `{ drawId: NonEmptyId, roundNumber: PositiveInt, giftee: GifteeSummarySchema, gifteeWishlistSummary: GifteeWishlistSummarySchema.nullable(), qaThreadId: NonEmptyId }`.
    - `DiscloseMatchGraphRequestSchema`: `{ confirmSpoilSurprise: z.literal(true) }` *(used alongside explicit `SPOILER_CONFIRMATION_REQUIRED` validation in backend use case)*.
    - `MatchGraphMemberSchema`: `{ uid: NonEmptyId, displayName: z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH) }`.
    - `MatchGraphPairSchema`: `{ giver: MatchGraphMemberSchema, receiver: MatchGraphMemberSchema }`.
    - `DiscloseMatchGraphResponseSchema`: `{ drawId: NonEmptyId, roundNumber: PositiveInt, pairs: z.array(MatchGraphPairSchema) }`.
- **i18n Resource Bundles (`shared/src/i18n/locales/en.json` & `ru.json`):**
  - Add synchronized 1:1 keys for `exclusions.*`, `draw.*`, `assignment.*`, and new `errors.*` keys listed in [spec.md](spec.md) §6.

### 3.2 Backend API & Trusted Server Logic (`backend/` — `@ssanta/backend`)

- **Logging Redaction (`backend/src/config/logger.ts`):**
  - Append `'exclusion'`, `'exclusions'`, `'sourceUid'`, `'targetUid'`, `'recipientUid'`, `'giftee'`, `'giver'`, and `'receiver'` to `SENSITIVE_LOG_FIELDS` (in addition to existing `'assignments'`, `'pairs'`, `'giverUid'`, `'receiverUid'`, `'santaUid'`, `'gifteeUid'`).
- **Error Helpers (`backend/src/application/app-error.ts`):**
  - Add `STATUS_UNPROCESSABLE_ENTITY = 422`.
  - Add factory helpers:
    - `minParticipantsNotMetError(participatingCount: number)`: `422 MIN_PARTICIPANTS_NOT_MET`, `'errors.minParticipantsNotMet'`, `details: { participatingCount, minRequired: MIN_PARTICIPANTS_FOR_DRAW }`.
    - `drawInfeasibleError(diagnostic?: DrawFeasibilityDiagnostic | null)`: `422 DRAW_INFEASIBLE`, `'errors.drawInfeasible'`, optional privacy-safe `details` (`diagnostic ? { diagnostic } : undefined` — zero emails, zero display names, zero exclusion pairs).
    - `spoilerConfirmationRequiredError()`: `400 SPOILER_CONFIRMATION_REQUIRED`, `'errors.spoilerConfirmationRequired'`.
- **Dedicated `DrawRepository` Port (`backend/src/ports/draw-repository.ts`):**
  - `listExclusions(groupId: string, actorUid: string): Promise<ListExclusionsResponse>`
  - `createExclusion(groupId: string, actorUid: string, input: CreateExclusionRequest, now: Date): Promise<CreateExclusionResponse>`
  - `deleteExclusion(groupId: string, actorUid: string, exclusionId: string): Promise<DeleteExclusionResponse>`
  - `executeDraw(groupId: string, actorUid: string, randomInt: RandomIntFn, now: Date): Promise<DrawRoundSummary>`
  - `executeRedraw(groupId: string, actorUid: string, randomInt: RandomIntFn, now: Date): Promise<DrawRoundSummary>`
  - `getMyAssignment(groupId: string, callerUid: string): Promise<MyAssignmentResponse>`
  - `discloseMatchGraph(groupId: string, actorUid: string, confirmSpoilSurprise: boolean, now: Date): Promise<DiscloseMatchGraphResponse>` *(passing `confirmSpoilSurprise` into the repository or checking role in a helper ensures Admin role `403` / missing group `404` ALWAYS runs BEFORE `400 SPOILER_CONFIRMATION_REQUIRED`!)*
- **Application Use Cases (`backend/src/application/exclusion-use-cases.ts`, `backend/src/application/draw-use-cases.ts`):**
  - `listExclusions`, `createExclusion`, `deleteExclusion`: validate params/body with `.strict()` Zod schemas, delegate to `DrawRepository`, validate outputs.
  - `executeDraw`: validates `GroupIdParamsSchema` and optional empty body (rejecting unexpected extra keys), injects `node:crypto`'s `(max) => randomInt(0, max)` (overridable in tests via `ServerDependencies.randomInt`), delegates to `DrawRepository.executeDraw`, validates `DrawRoundSummarySchema`.
  - `executeRedraw`: validates `GroupIdParamsSchema` and `ExecuteRedrawRequestSchema` (`confirmRedraw: true`), injects CSPRNG `randomInt`, delegates to `DrawRepository.executeRedraw`, validates `DrawRoundSummarySchema`.
  - `getMyAssignment`: validates `GroupIdParamsSchema`, delegates to `DrawRepository.getMyAssignment`, validates `MyAssignmentResponseSchema`.
  - `discloseMatchGraph`: validates `GroupIdParamsSchema`, checks that body (if provided) is a plain object with no unexpected keys besides `confirmSpoilSurprise` (extracting `confirmSpoilSurprise === true` as boolean), and delegates to `DrawRepository.discloseMatchGraph(groupId, actorUid, confirmed, now)` so missing group (`404`) and non-Admin (`403`) ALWAYS fail before `400 SPOILER_CONFIRMATION_REQUIRED`!
- **HTTP Routes (`backend/src/http/exclusions-route.ts`, `backend/src/http/draw-route.ts`, wired in `backend/src/http/build-server.ts`):**
  - All 7 endpoints guarded by `preHandler: [createRequireAuthenticatedUser(d.tokenVerifier), requireVerifiedEmail]`:
    1. `GET /api/v1/groups/:groupId/exclusions` -> `200 OK`, **`Cache-Control: no-store`**
    2. `POST /api/v1/groups/:groupId/exclusions` -> `201 Created`, `Cache-Control: private, no-cache`
    3. `DELETE /api/v1/groups/:groupId/exclusions/:exclusionId` -> `200 OK`, `Cache-Control: private, no-cache`
    4. `POST /api/v1/groups/:groupId/draw` -> `201 Created`, `Cache-Control: private, no-cache`
    5. `POST /api/v1/groups/:groupId/redraw` -> `201 Created`, `Cache-Control: private, no-cache`
    6. `GET /api/v1/groups/:groupId/my-assignment` -> `200 OK`, **`Cache-Control: no-store`**
    7. `POST /api/v1/groups/:groupId/draw/disclose` -> `200 OK`, **`Cache-Control: no-store`**
  - Register `drawRepository` (with `UNCONFIGURED_DRAW_REPOSITORY` default) and optional `randomInt` on `ServerDependencies` in `build-server.ts`, and wire `new FirestoreDrawRepository(firestore)` in `backend/src/index.ts`.
- **Firestore Repository Implementation (`backend/src/adapters/firestore-draw-repository.ts` & mapper extensions in `firestore-group-mappers.ts`):**
  - **Stored Document Schemas:**
    - `StoredExclusionSchema`: `{ id, sourceUid, targetUid, direction, canonicalPairKey, participantUids: z.array(Str).length(2), createdByUid, createdAt }`.
    - `StoredAssignmentSchema`: `{ giverUid, receiverUid, drawId, qaThreadId, createdAt }`.
    - `StoredWishlistSummarySchema`: `{ visibility: WishlistVisibilitySchema, items: z.array(z.unknown()), updatedAt: Ts }` (used read-only by `getMyAssignment` to build `gifteeWishlistSummary` when a wishlist exists, returning `null` if absent).
  - **Exclusion Overlap Rules (Transactional in `createExclusion`):**
    - Read `group`, `members/*`, and `exclusions/*` inside `runTransaction`.
    - Verify `group.adminUid === actorUid` (`403`), `group.status !== 'ARCHIVED'` (`409 GROUP_ARCHIVED`), both `sourceUid` and `targetUid` exist in `members` with `isParticipating === true` (`400 VALIDATION_ERROR` `'errors.exclusionMemberInvalid'`).
    - Verify `existingExclusions.length < MAX_EXCLUSIONS_PER_GROUP` (`409 CONFLICT` `'errors.exclusionLimitReached'`).
    - Normalize rule via `normalizeExclusionRule(sourceUid, targetUid, direction)`.
    - Reject with `409 CONFLICT` (`'errors.exclusionDuplicate'`) if any existing exclusion:
      - has the same `canonicalPairKey`, OR
      - is `BIDIRECTIONAL` covering `{sourceUid, targetUid}`, OR
      - incoming is `BIDIRECTIONAL` and any existing `ONE_WAY` rule exists between `{sourceUid, targetUid}` (`data-model.md` §4.5).
    - Write `exclusions/{id}` with `participantUids: [norm.sourceUid, norm.targetUid]` and compute live `feasibility` on participating member UIDs + updated exclusions list.
  - **Atomic `executeDraw` Transaction:**
    - Read `group`, `members/*`, `exclusions/*`.
    - Verify Admin (`403`), not `ARCHIVED` (`409 GROUP_ARCHIVED`), `group.status === 'OPEN'` (`409 CONFLICT` `'errors.drawAlreadyRun'`).
    - Run `generateSecretSantaAssignments` on participating UIDs (`isParticipating === true`); map `MIN_PARTICIPANTS_NOT_MET` / `DRAW_INFEASIBLE` to `422` errors.
    - Write `draws/{drawId}` (`roundNumber: 1`, `status: 'ACTIVE'`), `N` `draws/{drawId}/assignments/{giverUid}` + `N` `qaThreads/{qaThreadId}` (each `qaThreadId = randomUUID()`), update `groups/{groupId}` (`status: 'DRAWN'`, `activeDrawId: drawId`, `drawCount: 1`, `inviteEnabled: false`, `updatedAt: ts`), and append `DRAW_EXECUTED` audit event (`{ drawId, roundNumber: 1, participantCount: N }`).
  - **Atomic `executeRedraw` Transaction:**
    - Read `group`, `members/*`, `exclusions/*`, prior `draws/{activeDrawId}` (if non-null), prior `qaThreads` where `drawId == activeDrawId && status == 'ACTIVE'`, and prior `wishlistDigests` where `drawId == activeDrawId && status == 'PENDING'`.
    - Verify Admin (`403`), not `ARCHIVED` (`409 GROUP_ARCHIVED`), `group.status === 'DRAWN' || group.status === 'REDRAW_REQUIRED'` (`409 CONFLICT` `'errors.drawNotRunYet'`).
    - Run `generateSecretSantaAssignments` on participating UIDs (`A-14` independent sampling); map failure to `422`.
    - Write Phase: mark prior draw `'SUPERSEDED'` (`supersededAt: ts`), archive prior `ACTIVE` `qaThreads` (`status: 'ARCHIVED'`), cancel prior `PENDING` `wishlistDigests` (`status: 'CANCELLED'`, `updatedAt: ts`), create `draws/{newDrawId}` (`roundNumber: group.drawCount + 1`, `status: 'ACTIVE'`), create `N` new assignments + `N` fresh `qaThreads`, update `groups/{groupId}` (`status: 'DRAWN'`, `activeDrawId: newDrawId`, `drawCount: group.drawCount + 1`, `inviteEnabled: false`, `updatedAt: ts`), and append `REDRAW_EXECUTED` audit event (`{ drawId: newDrawId, roundNumber, participantCount: N }`).
  - **`getMyAssignment`:**
    - Read `groups/{groupId}` and `members/{callerUid}` (`404` if group missing; `403` if non-member; `404` if `!member.isParticipating`).
    - Verify `isEffectivelyDrawn(group) && group.activeDrawId !== null` (`409 CONFLICT` `'errors.assignmentUnavailable'` otherwise).
    - Read `draws/{activeDrawId}` and defensively assert `draw.status === 'ACTIVE'` (`409 CONFLICT` `'errors.assignmentUnavailable'` otherwise), then read `draws/{activeDrawId}/assignments/{callerUid}` (`404` if missing) and read `members/{assignment.receiverUid}` and `wishlists/{assignment.receiverUid}` in parallel.
    - Return `{ drawId, roundNumber, giftee: { uid, displayName, avatarUrl }, gifteeWishlistSummary, qaThreadId }`.
  - **`discloseMatchGraph`:**
    - **Mandatory `runTransaction`:** Read `groups/{groupId}` (`404` if missing; `403` if `group.adminUid !== actorUid`).
    - Check `confirmSpoilSurprise === true` -> else throw `spoilerConfirmationRequiredError()` (`400 SPOILER_CONFIRMATION_REQUIRED`).
    - Verify `isEffectivelyDrawn(group) && group.activeDrawId !== null` -> else throw `conflictError('errors.assignmentUnavailable')` (`409 CONFLICT`).
    - Read `draws/{activeDrawId}`, defensively assert `draw.status === 'ACTIVE'` (`409 CONFLICT` `'errors.assignmentUnavailable'` otherwise), and read `draws/{activeDrawId}/assignments/*` and `members/*`.
    - Atomically append `MATCH_GRAPH_DISCLOSED` audit event (`{ drawId: draw.id, roundNumber: draw.roundNumber }` — zero pairs!).
    - Map each assignment to `{ giver: { uid, displayName }, receiver: { uid, displayName } }`, sort deterministically by `giver.displayName` then `giver.uid`, and return `{ drawId, roundNumber, pairs }`.

### 3.3 Web Frontend (`web/` — `@ssanta/web`)

- **API Client (`web/src/adapters/groups-client.ts`):**
  - Add 7 methods to `GroupsApiClient` & `createGroupsApiClient`:
    - `listExclusions(groupId, signal?)` (`GET /groups/:groupId/exclusions`)
    - `createExclusion(groupId, input, signal?)` (`POST /groups/:groupId/exclusions`)
    - `deleteExclusion(groupId, exclusionId, signal?)` (`DELETE /groups/:groupId/exclusions/:exclusionId`)
    - `runDraw(groupId, signal?)` (`POST /groups/:groupId/draw`)
    - `runRedraw(groupId, signal?)` (`POST /groups/:groupId/redraw`, body `{ confirmRedraw: true }`)
    - `getMyAssignment(groupId, signal?)` (`GET /groups/:groupId/my-assignment`)
    - `discloseMatchGraph(groupId, signal?)` (`POST /groups/:groupId/draw/disclose`, body `{ confirmSpoilSurprise: true }`)
- **State Hooks (`web/src/state/` — each hook `< 100` physical lines):**
  - `use-group-exclusions.ts`:
    - Enabled strictly when `group !== null && group.currentUser.role === 'ADMIN'`.
    - Tracks `status` (`'idle' | 'loading' | 'ready' | 'error'`), `exclusions`, `feasibility`, `isMutating`, `errorKey`, `actionErrorKey`.
    - Re-fetches automatically when `group.id`, `group.participatingCount`, or participating member UIDs change (so auto-cleaned exclusions after member removal or Admin opt-out refresh immediately).
    - Exposes `addExclusion(input)`, `removeExclusion(exclusionId)`, `reload()`.
  - `use-group-detail.ts` (additive helper):
    - Add `applyDrawCompleted(summary: DrawRoundSummary)` to `useGroupDetail` (`web/src/state/use-group-detail.ts`) that atomically updates `group.status = 'DRAWN'`, `group.activeDrawRound = { drawId: summary.drawId, roundNumber: summary.roundNumber, drawnAt: summary.drawnAt }`, `group.invite.inviteEnabled = false` (when `group.invite` is present), AND `inviteCredentials.inviteEnabled = false` (when loaded) in a single state transition — eliminating any full-page reload flash after draw or re-draw.
  - `use-group-draw.ts`:
    - Enabled strictly for Admin actions; manages `isDrawing`, `drawErrorKey`, `isDisclosing`, `discloseErrorKey`, and strictly ephemeral `disclosedGraph: DiscloseMatchGraphResponse | null`.
    - Uses a synchronous ref-based in-flight guard (`inFlightRef`) across `runDraw()`, `runRedraw()`, and `discloseMatchGraph()` so rapid double-clicks cannot dispatch concurrent draw/re-draw/disclosure requests before React state re-renders.
    - Exposes `runDraw()`, `runRedraw()`, `discloseMatchGraph()`, and `hideMatchGraph()`.
    - Automatically resets `disclosedGraph` to `null` whenever `groupId` changes, `activeDrawId` changes (Re-Draw), group leaves effectively-drawn state (`REDRAW_REQUIRED`), or the hook unmounts.
    - Invokes `onDrawCompleted(summary)` callback wired to `useGroupDetail.applyDrawCompleted(summary)` so group state and invite credentials update atomically without a full-page reload flash.
  - `use-my-assignment.ts`:
    - Enabled strictly when `group !== null && group.currentUser.isParticipating && (group.status === 'DRAWN' || (group.status === 'ARCHIVED' && group.preArchiveStatus === 'DRAWN'))`.
    - Re-fetches automatically when `group.id` or `group.activeDrawRound?.drawId` changes; clears immediately when group leaves effectively-drawn state or Admin opts out.
    - Tracks `status` (`'idle' | 'loading' | 'ready' | 'error'`), `assignment`, `errorKey`, `reload()`.
- **Stateless UI Components (`web/src/ui/` — every component `< 100` physical lines, zero hardcoded strings, zero `adapters/` imports):**
  - `MyAssignmentCard.tsx`:
    - Festive holiday card (`border-emerald-200 bg-gradient-to-br from-emerald-50 via-amber-50/40 to-rose-50/40`) with recipient avatar (or initials circle), recipient display name, round badge, and localized reveal copy.
    - When `isAdmin && !isParticipating && isEffectivelyDrawn`, displays a warm organizer-only notice without triggering any API call.
    - Handles loading, error + Retry, and archived read-only notice cleanly.
  - `GroupExclusionsCard.tsx`:
    - Admin-only card rendering:
      1. Live feasibility badge/banner (`FeasibilityBanner` subcomponent resolving `diagnostic.affectedMemberUids` to member display names from `group.members` for actionable feedback).
      2. Current exclusion list showing `Source ↔ Target` (`BIDIRECTIONAL`) or `Source → Target` (`ONE_WAY`) and a Remove button (disabled when `ARCHIVED` or mutating).
      3. Add Exclusion form with two participating-member `<select>` controls, Bidirectional/One-Way direction selector (default `BIDIRECTIONAL`), and Add button (disabled when `ARCHIVED`, fewer than 2 participating members, self-selected, or `>= 250` exclusions).
      4. Subtle post-draw hint when `group.status === 'DRAWN'` noting changes apply on the next Re-Draw.
  - `GroupDrawCard.tsx`:
    - Admin-only card rendering:
      1. Status-appropriate primary controls: **Run Draw** (`OPEN`), round metadata + **Run Re-Draw** + **View all assignments** (`DRAWN`), prominent warning + **Run Re-Draw** (`REDRAW_REQUIRED`), or archived read-only notice + optional **View all assignments** (`ARCHIVED` from `DRAWN`).
      2. Disables **Run Draw** / **Run Re-Draw** whenever `feasibility && !feasibility.feasible` (or `participatingCount < 3` while feasibility is loading) or `ARCHIVED`.
      3. Ephemeral `MatchGraphPanel` (rendered ONLY when `disclosedGraph !== null`): displays `Giver → Receiver` pairs table, localized ephemeral notice, and **Hide assignments** button.
  - `GroupDetailPage.tsx` & `web/src/routes/group-routes.tsx`:
    - `GroupDetailRoute` composes `useGroupDetail`, `useGroupExclusions`, `useGroupDraw`, and `useMyAssignment` cleanly (keeping every route/component `< 100` lines).
    - `GroupDetailPage` adds three confirmation flows to `ConfirmActionDialog` (passing `isBusy={s.isBusy || drawState.isDrawing || drawState.isDisclosing}` so confirm/cancel actions remain locked while draw, re-draw, or disclosure requests are in flight):
      - `run-draw` (`primary`): confirms running the initial draw and pausing new joins.
      - `run-redraw` (`warning`): warns that all existing assignments and prior Q&A threads will be replaced.
      - `disclose-match-graph` (`warning`): explicitly warns that proceeding will reveal who is buying for whom — including who is buying for the Admin if participating — and triggers `discloseMatchGraph()` strictly on confirm.

### 3.4 Firebase Rules, Indexes & Emulator Config (`firebase/`)

- **`firebase/firestore.rules`:** Remains 100% global default-deny (`allow read, write: if false;`) — already covers `exclusions`, `draws`, `assignments`, `qaThreads`, `wishlistDigests`, and `auditEvents` across all 13 canonical collections.
- **`firebase/firestore.indexes.json`:** Already defines the exact composite indexes required by `executeRedraw`:
  - `qaThreads` (`COLLECTION`): `drawId ASC`, `status ASC`
  - `wishlistDigests` (`COLLECTION`): `drawId ASC`, `status ASC`
  - Plus built-in single-field index on `exclusions.participantUids` (`array-contains`) already used by Feature `003`.
- Zero changes required in `firebase/` (re-verify `npm run test:rules` stays 100% green).

### 3.5 Infrastructure & Deployment (`infra/`)

- Zero new environment variables, Cloud Run secrets, DNS records, or Dockerfile changes required.

## 4. Testing Strategy

- **Unit Tests (`shared/` — Vitest, PR 1):**
  - `shared/tests/draw-matcher.test.ts`:
    - Feasibility edge cases: `N = 0, 1, 2` (`MIN_PARTICIPANTS_NOT_MET`), `N = 3` with 0 exclusions (feasible) vs. 1 bidirectional exclusion (infeasible — `NO_VALID_RECIPIENT` / `NO_VALID_GIVER` / `EXCLUSION_CONFLICT`), `N = 3` with 1 one-way exclusion (feasible — unique cycle!), blocked giver (`NO_VALID_RECIPIENT`), unreachable recipient (`NO_VALID_GIVER`), Hall's-theorem subset conflict (`EXCLUSION_CONFLICT` verifying `|N(S)| < |S|` and exact minimal witness), non-participating UIDs in exclusions ignored defensively, duplicate `participantUids` rejected.
    - Assignment generation: verifies bijection, zero self-gifts, zero excluded edges across `N = 3, 4, 5, 10, 50, 100`; verifies **unique-solution / dense forced graphs** exercising the residual perfect-matching fallback (`N = 4` single cycle, `N = 100` tight 2-regular/cycle graphs completing in `< 50 ms`).
    - **Statistical randomness & zero-bias check:** runs `1,000` trials on `N = 4` (9 derangements) and `N = 5` (44 derangements) verifying all valid derangements are visited and no pair appears with degenerate bias toward sorted UID order.
  - `shared/tests/draw-contracts.test.ts`: `.strict()` validation for all exclusion, draw, re-draw, assignment, and match-graph schemas; `normalizeExclusionRule` bidirectional sorting; `en.json`/`ru.json` 1:1 key parity.
- **Backend HTTP Contract, Secrecy & Zero-Leak Tests (`backend/` — Vitest, PR 2):**
  - Covers `api-contract.md` §4 matrix **`T-05` through `T-10`, `T-13`, `T-14`**:
    - `T-05`: `MEMBER` gets `403 FORBIDDEN` on `GET/POST/DELETE /exclusions`; Admin gets `200`/`201`/`200` (`Cache-Control: no-store` on `GET`).
    - `T-06`: Draw/Re-Draw with `< 3` participating members (e.g., 2 members + 1 non-participating Admin) returns `422 MIN_PARTICIPANTS_NOT_MET`; infeasible exclusions return `422 DRAW_INFEASIBLE`; group remains `OPEN`.
    - `T-07`: `GET /groups`, `GET /groups/:groupId`, `POST /draw`, `POST /redraw` NEVER include `pairs`, `assignments`, `giftee`, `santaUid`, or `exclusions`.
    - `T-08`: `POST /draw/disclose`: `MEMBER` -> `403 FORBIDDEN` (even without body); Admin omitting `confirmSpoilSurprise` or passing `false` -> `400 SPOILER_CONFIRMATION_REQUIRED`; Admin passing `{ confirmSpoilSurprise: true }` -> `200 OK` with **`Cache-Control: no-store`** and privacy-safe `MATCH_GRAPH_DISCLOSED` audit event (zero pairs).
    - `T-09`: `GET /my-assignment`: participating member in `DRAWN` (and `ARCHIVED` from `DRAWN`) -> `200 OK` with **`Cache-Control: no-store`** returning strictly their single giftee; non-participating Admin -> `404 NOT_FOUND`; `OPEN` or `REDRAW_REQUIRED` -> `409 CONFLICT`.
    - `T-10`: Post-draw roster mutation -> `REDRAW_REQUIRED` -> `POST /redraw { confirmRedraw: true }` -> `DRAWN` (round 2, `inviteEnabled: false`, new assignments).
    - `T-13`: `ARCHIVED` rejects `POST/DELETE /exclusions`, `POST /draw`, `POST /redraw` with `409 GROUP_ARCHIVED`, while permitting `GET /my-assignment` and confirmed `POST /draw/disclose` when `preArchiveStatus === 'DRAWN'`.
    - `T-14`: Pino logger spy confirms zero raw assignments, pairs, exclusion pairs, `giverUid`/`receiverUid`/`sourceUid`/`targetUid`, or PII across all M3 routes and error paths.
- **Backend Firestore Transaction & Atomicity Tests (`backend/` — Deterministic Fake Firestore, PR 3):**
  - Verifies `FirestoreDrawRepository` against the in-memory transactional Fake Firestore:
    - Exclusion normalization, bidirectional/one-way overlap rejection (`409`), `MAX_EXCLUSIONS_PER_GROUP` cap, `participantUids` storage, and integration with Feature `003` member-removal / self-leave / Admin-opt-out `array-contains` cleanup.
    - `executeDraw` atomically creates `draws/{drawId}`, `N` `assignments/{giverUid}`, `N` opaque-ID `qaThreads/{threadId}` (`threadId` not equal to or derived from UIDs), pauses `inviteEnabled: false`, and writes `DRAW_EXECUTED` audit event.
    - `executeRedraw` atomically supersedes prior draw (`SUPERSEDED` + `supersededAt`), archives all prior `ACTIVE` `qaThreads` (`ARCHIVED`), cancels all prior `PENDING` `wishlistDigests` (`CANCELLED`), preserves `wishlists/{uid}`, creates round `drawCount + 1` assignments + fresh `qaThreads`, and writes `REDRAW_EXECUTED` audit event.
    - `getMyAssignment` reads strictly caller's own assignment and returns `gifteeWishlistSummary` when a wishlist doc exists or `null` when absent.
    - `discloseMatchGraph` enforces role -> confirmation -> drawn state order and atomically appends `MATCH_GRAPH_DISCLOSED` with zero pairs.
- **Web Client, Hooks & UI/Secrecy Tests (`web/` — Vitest + Testing Library, PRs 4 & 5):**
  - PR 4: `groups-client.test.ts` (all 7 M3 endpoints + `AbortSignal` + Zod parsing); hook tests for `useGroupExclusions` (Admin-only gating, roster-change auto-reload), `useGroupDraw` (draw, re-draw, ephemeral `disclosedGraph` cleared on unmount/groupId change/re-draw/hide, zero web-storage writes), and `useMyAssignment` (fetches only when participating & effectively drawn, reloads on new `drawId`).
  - PR 5: Component & integration tests for `MyAssignmentCard` (festive reveal, non-participating Admin note, hidden pre-draw/in `REDRAW_REQUIRED`), `GroupExclusionsCard` (Admin-only, feasibility diagnostics resolving member names, bidirectional/one-way add/remove, archived disabled), `GroupDrawCard` (Draw/Re-Draw confirmation dialogs, Admin Match Graph confirmation dialog required every time, Hide button & unmount reset), and `GroupDetailPage` (`MEMBER` sees zero exclusion/draw/match-graph UI; `en`/`ru` localization parity).

## 5. Planned Commit Stack

All 5 stacked PRs stay strictly under **750 hand-written changed lines** each, with every PR independently compilable and 100% green across `npm run lint`, `npm run typecheck`, `npm run build`, and `npm test`:

1. **PR 1 (`feat/005-pr01-shared-draw-matcher-and-contracts`, ~600 code+test lines):** `@ssanta/shared` `DrawStatus` & `FeasibilityDiagnosticKind` enums, `MAX_REJECTION_SAMPLING_ATTEMPTS` constant, pure `shared/src/domain/draw-matcher.ts` (Hopcroft-Karp feasibility + Hall diagnostics + exact-uniform rejection & residual perfect-matching CSPRNG solver + `normalizeExclusionRule`), `.strict()` `shared/src/contracts/exclusion.ts` & `shared/src/contracts/draw.ts`, synchronized `en`/`ru` i18n keys (`exclusions.*`, `draw.*`, `assignment.*`, `errors.*`), unit + statistical + `N=100` tests, and `shared/` docs.
2. **PR 2 (`feat/005-pr02-backend-exclusions-and-draw-api`, ~640 code+test lines):** `backend/` Pino `SENSITIVE_LOG_FIELDS` additions, `AppError` 422/400 helpers, dedicated `DrawRepository` port (`backend/src/ports/draw-repository.ts`), `exclusion-use-cases.ts` & `draw-use-cases.ts`, `exclusions-route.ts` & `draw-route.ts`, `build-server.ts` wiring (`UNCONFIGURED_DRAW_REPOSITORY`, optional `randomInt`), and full HTTP contract/secrecy/zero-leak test suite (`T-05`–`T-10`, `T-13`, `T-14`) backed by `InMemoryDrawRepository`.
3. **PR 3 (`feat/005-pr03-backend-firestore-draw-repository`, ~580 code+test lines):** `backend/` `FirestoreDrawRepository` (`backend/src/adapters/firestore-draw-repository.ts` + stored document parsers in `firestore-group-mappers.ts`), live `backend/src/index.ts` wiring, deterministic Fake Firestore atomic transaction & cleanup tests (exclusions, draw, re-draw, prior Q&A archival, pending digest cancellation, my-assignment, match-graph disclosure), and `backend/` docs.
4. **PR 4 (`feat/005-pr04-web-draw-client-and-hooks`, ~520 code+test lines):** `web/` `GroupsApiClient` (7 new M3 endpoints + `groups-client.test.ts`), `useGroupDetail.applyDrawCompleted(summary)` atomic state updater (`group.status`, `group.activeDrawRound`, `group.invite.inviteEnabled`, and `inviteCredentials.inviteEnabled` — zero reload flash), `useGroupExclusions`, `useGroupDraw` (ephemeral match graph + synchronous ref-based in-flight guard), and `useMyAssignment` hooks + comprehensive hook unit tests.
5. **PR 5 (`feat/005-pr05-web-exclusions-draw-and-reveal-ui`, ~660 code+test lines):** `web/` festive `MyAssignmentCard.tsx`, `GroupExclusionsCard.tsx`, `GroupDrawCard.tsx` (including Draw, Re-Draw, and Admin Match-Graph confirmation dialogs + ephemeral pairs panel), `GroupDetailPage.tsx` (wiring `isBusy={s.isBusy || drawState.isDrawing || drawState.isDisclosing}` to `ConfirmActionDialog`) & `GroupDetailRoute` integration, UI/secrecy/ephemerality tests, `web/` docs, Feature `005` status -> `Implemented`, and M3 completion changelog.

## 6. Risks & Open Questions

- **Risk 1 — Firestore 500-Write Transaction Cap on Re-Draw at `N = 100`:** Re-Draw atomically updates the group, prior draw, new draw, audit event, up to `N` prior `qaThreads`, up to `N` pending `wishlistDigests`, `N` new assignments, and `N` new `qaThreads`.
  - *Mitigation:* `MAX_GROUP_MEMBERS = 100` bounds total writes to `4 + 4N <= 404 < 500`, and `wishlistDigests` uses deterministic ID `${drawId}_${gifteeUid}` guaranteeing at most `N` pending digest docs per draw.
- **Risk 2 — Accidental Persistence or Leak of Disclosed Match Graph:** Browser disk caches, `localStorage`, React Router `history.state`, or error logs could accidentally retain full pairings.
  - *Mitigation:* Server emits `Cache-Control: no-store`, redacts `assignments`/`pairs`/`giver`/`receiver`/`giftee` in Pino, writes zero pairs to `auditEvents`; client stores `disclosedGraph` strictly in component-local `useState` and clears it on unmount, navigation, re-draw, or Hide action.
- **Risk 3 — Dense Exclusion Graphs Causing Backtracking Timeouts:** Naive recursive backtracking on `N = 100` graphs with dense exclusions can hang the Node event loop.
  - *Mitigation:* Exact-uniform rejection sampling is strictly bounded (`256` fast attempts), and the fallback uses Berge's-theorem single-augmenting-path residual matching updates with zero backtracking, guaranteed polynomial runtime (`< 2 ms` at `N = 100`).
- **Risk 4 — Confirmation-Order Information Disclosure on `POST /draw/disclose`:** Checking `{ confirmSpoilSurprise: true }` before Admin authorization could let a non-admin distinguish missing confirmation from forbidden access.
  - *Mitigation:* Backend verifies group existence (`404`) and Admin role (`403`) strictly before checking `confirmSpoilSurprise` (`400 SPOILER_CONFIRMATION_REQUIRED`) and draw status (`409 CONFLICT`).
