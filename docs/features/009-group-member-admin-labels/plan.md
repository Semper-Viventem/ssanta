# Technical Plan: 009 — Group-Scoped Admin Member Labels

- **Status:** Approved
- **Product Specification:** [spec.md](spec.md)
- **Affected Packages:** `shared`, `backend`, `web` *(Cloud Firestore default-deny `firebase/firestore.rules`, `firebase/firestore.indexes.json`, and `infra/` require zero changes — `adminLabel` is an additive field on existing `groups/{groupId}/members/{uid}` documents with no new collection or index needed)*

## 1. Architecture & Design Summary

Feature `009` adds optional group-scoped Admin member labels (`adminLabel`) end-to-end across `@ssanta/shared`, `@ssanta/backend`, and `@ssanta/web`, adhering strictly to Clean Architecture inward boundaries ([architecture-guidelines.md](../../architecture/architecture-guidelines.md)), Pragmatic SOLID & zero God Objects ([engineering-principles.md](../../architecture/engineering-principles.md)), `< 100` physical lines per function, `< 750` hand-written changed lines per PR, and secrecy-by-design invariants ([api-contract.md](../../architecture/api-contract.md), [data-model.md](../../architecture/data-model.md)).

```mermaid
flowchart TB
    subgraph Shared["@ssanta/shared (Pure Domain, Contracts & i18n)"]
        MemberFormatter["domain/member-name.ts (resolveMemberNameParts, formatMemberDisplayName)"]
        LabelContracts["contracts/{member,draw,wishlist}.ts (MemberAdminLabelSchema, UpdateMemberLabel*)"]
        EmailTemplates["domain/email-templates.ts (Santa-only gifteeAdminLabel formatting)"]
        ConstantsEnums["domain/{constants,enums}.ts (MAX_MEMBER_ADMIN_LABEL_LENGTH, MEMBER_LABEL_UPDATED)"]
        Locales["i18n/locales/{en,ru}.json (members.editLabel*, errors.memberAdminLabelInvalid)"]
    end

    subgraph Web["@ssanta/web (React 19 + Tailwind v4)"]
        InlineEditor["ui/MemberLabelInlineEditor.tsx + ui/GroupMemberList.tsx"]
        GroupSurfaces["ui/{MyAssignmentCard,GroupWishlistsCard,GroupExclusionsCard,GroupDrawCard,AnonymousQaCard,GroupDetailPage}.tsx"]
        Reconciler["state/reconcile-member-labels.ts (pure memoized cross-card sync in group-routes.tsx)"]
        DetailState["state/use-group-detail.ts (updateMemberLabel + in-flight guard)"]
        WebAdapter["adapters/groups-client.ts (PATCH /groups/:groupId/members/:memberUid/label)"]
    end

    subgraph Backend["@ssanta/backend (Fastify 5 + firebase-admin)"]
        MembersRoute["http/members-route.ts (PATCH .../members/:memberUid/label, Cache-Control: no-store)"]
        MemberUseCase["application/member-use-cases.ts (updateGroupMemberLabel)"]
        LoggerConfig["config/logger.ts (redact adminLabel, gifteeAdminLabel)"]
        GroupRepo["adapters/firestore-group-{mappers,invite-member-ops,repository}.ts"]
        ReadMappers["adapters/firestore-{draw,wishlist,qa}-mappers.ts + application/wishlist-ordering.ts"]
        EmailAdapters["adapters/firestore-{notification-target,wishlist-digest}-repository.ts"]
    end

    subgraph Firestore["Cloud Firestore (Default-Deny Rules)"]
        MembersDoc["groups/{groupId}/members/{uid} (+ adminLabel: string | null)"]
        AuditDoc["groups/{groupId}/auditEvents/{eventId} (MEMBER_LABEL_UPDATED: { hasLabel })"]
    end

    InlineEditor --> Shared
    GroupSurfaces --> Shared
    Reconciler --> GroupSurfaces
    DetailState --> WebAdapter
    WebAdapter -->|"PATCH + Bearer Token"| MembersRoute
    MembersRoute --> MemberUseCase
    MemberUseCase --> GroupRepo
    GroupRepo --> MembersDoc
    GroupRepo --> AuditDoc
    ReadMappers --> MembersDoc
    EmailAdapters --> MembersDoc
    EmailAdapters --> EmailTemplates
    LoggerConfig -.->|"redacts"| MembersRoute
```

### Key Architectural & Boundary Decisions

- **Single Pure Name-Resolution Authority in `@ssanta/shared` (`shared/src/domain/member-name.ts`):** Placing `resolveMemberNameParts(displayName, adminLabel)` and `formatMemberDisplayName(displayName, adminLabel)` in `@ssanta/shared` guarantees identical trimming, case-insensitive deduplication (`"Alex"` vs. `"Alex (Alex)"`), and `"${adminLabel} (${displayName})"` formatting across `web/` UI components, `backend/` sorting, `backend/` email templates, and any future mobile clients — zero copy-paste drift.
- **Zero-Migration Additive Firestore Field (`groups/{groupId}/members/{uid}.adminLabel`):**
  - `StoredMemberSchema` in `backend/src/adapters/firestore-group-mappers.ts` parses `adminLabel: Shared.MemberAdminLabelSchema.nullable().optional().default(null)`. Existing documents without `adminLabel` deserialize cleanly to `null`.
  - `createGroup` and `joinGroupByHash` explicitly write `adminLabel: null`.
  - `FirestoreUserProfileRepository.commitProfileFanoutBatches` updates strictly `{ displayNameSnapshot, avatarUrlSnapshot, updatedAt }` — leaving every group's `adminLabel` untouched when a user edits their global profile.
- **Strict Secrecy & Anonymity by Construction:**
  - `GifteeQaThreadSummarySchema` (`asGiftee`) and the `recipientRole: 'GIFTEE'` branch of `AnonymousQaEmailInput` and `QaNotificationContext` have **no** `adminLabel` or `displayName` fields at the TypeScript and Zod schema levels — making Santa label leakage a compile-time and runtime impossibility.
  - `'adminLabel'` and `'gifteeAdminLabel'` are added to `SENSITIVE_LOG_FIELDS` in `backend/src/config/logger.ts`.
  - `MEMBER_LABEL_UPDATED` audit events record strictly `{ hasLabel: boolean }` — zero PII or label text.
- **Zero-Refetch Pure Cross-Card Synchronization (`web/src/state/reconcile-member-labels.ts`):**
  - Rather than adding `adminLabel` to `memberSyncKey` (which would trigger redundant `GET /exclusions` and `GET /wishlists` requests on every edit) or mutating unrelated hook internals, `useGroupDetailModules` in `web/src/routes/group-routes.tsx` builds a memoized `ReadonlyMap<string, string | null>` from `detail.group.members` and applies four tiny pure reconcilers to `assignmentState`, `wishlistsState`, `qaState` (`asSanta` only), and `drawState` (`disclosedGraph` only).
  - Benefits: instant synchronous UI update across all 7 group surfaces, zero extra HTTP calls, zero stale-fetch races, and an open `MatchGraphPanel` stays open and live-updated without forcing re-disclosure.
- **Coordination With In-Flight Feature `008` (`UserAvatar` & `AvatarUrlSchema`):**
  - Feature `008` consolidates `MemberAvatar` and `GifteeAvatar` into `web/src/ui/UserAvatar.tsx` and upgrades `avatarUrl` schemas from `HttpsUrlSchema` to `AvatarUrlSchema`.
  - On `master`, `MemberAvatar` and `GifteeAvatar` pass `primary` to `deriveInitials` and `formatMemberDisplayName(...)` to `alt`/`aria-label`. When composing on top of Feature `008`, `<UserAvatar>` accepts an optional `ariaLabel?: string` prop (defaulting to `displayName`) so initials use `displayName={primary}` while image `alt` / initials `aria-label` use `ariaLabel={formatMemberDisplayName(...)}`. Feature `009` leaves `avatarUrl` schemas completely untouched.

## 2. Documentation Updates Required First

Per [AGENTS.md](../../../AGENTS.md) §1.1 and [docs/workflow/development-workflow.md](../../workflow/development-workflow.md):

- [x] `docs/features/009-group-member-admin-labels/spec.md` & `plan.md` *(authored with `Status: In Review`; must pass independent fresh-context `inherit` spec review loop with zero open High/Medium findings before coding begins)*.
- [ ] **Root architecture & roadmap docs** *(deferred cleanly until Feature `008`'s review completes, then synchronized prior to Feature `009` PR 1)*:
  - `docs/architecture/api-contract.md` (§1.6 `Cache-Control: no-store` list, §1.7 `MAX_MEMBER_ADMIN_LABEL_LENGTH = 60`, §3.3 `GroupMember` DTO, §3.5 new `PATCH /api/v1/groups/:groupId/members/:memberUid/label` endpoint, §3.7 `GifteeSummary` & `MatchGraphMember` DTOs, §3.8 `WishlistOwnerSummary` DTO, §3.9 `SantaQaThreadSummary` DTO, §3.10 wishlist digest email note, and `T-18` in §4).
  - `docs/architecture/data-model.md` (§3 `MAX_MEMBER_ADMIN_LABEL_LENGTH = 60`, §4.4 `groups/{groupId}/members/{uid}` `adminLabel` field & profile-fanout preservation invariant, §4.12 `MEMBER_LABEL_UPDATED` audit event, and §7 State Transition Matrix row for Update Member Label).
  - `docs/features/README.md` and `docs/product/roadmap.md` *(add Feature `009` under Milestone `M6`)*.
- [ ] **Package-level docs** updated inside their owning PRs:
  - `shared/README.md` & `shared/docs/architecture.md` (PR 1)
  - `backend/README.md` & `backend/docs/architecture.md` (PR 2)
  - `web/README.md` & `web/docs/architecture.md` (PR 3b)
- [ ] **Completion changelog** in `docs/changelog/YYYY-MM-DD_HHMM-implement-feature-009-group-member-admin-labels.md` and Feature `009` status → `Implemented` (PR 3b).

## 3. Detailed Design by Module

### 3.1 Shared Domain, Validation & Contracts (`shared/` — `@ssanta/shared`)

- **Named Constants & Enums (`shared/src/domain/constants.ts`, `shared/src/domain/enums.ts`):**
  - `constants.ts`: export `MAX_MEMBER_ADMIN_LABEL_LENGTH = 60`.
  - `enums.ts`: append `'MEMBER_LABEL_UPDATED'` to `AUDIT_EVENT_TYPES`.
- **Pure Member Name Formatter (`shared/src/domain/member-name.ts`):**
  - Export:
    ```ts
    export interface ResolvedMemberNameParts {
      readonly primary: string;
      readonly secondary: string | null;
    }

    export function resolveMemberNameParts(
      displayName: string,
      adminLabel?: string | null,
    ): ResolvedMemberNameParts;

    export function formatMemberDisplayName(
      displayName: string,
      adminLabel?: string | null,
    ): string;
    ```
  - Rules:
    1. `trimmedName = displayName.trim()` (fallback `displayName` if already empty).
    2. `trimmedLabel = typeof adminLabel === 'string' ? adminLabel.trim() : ''`.
    3. If `trimmedLabel === ''` → `{ primary: trimmedName, secondary: null }`.
    4. If `trimmedName === '' || trimmedLabel.toLowerCase() === trimmedName.toLowerCase()` → `{ primary: trimmedLabel, secondary: null }`.
    5. Otherwise → `{ primary: trimmedLabel, secondary: trimmedName }`.
    6. `formatMemberDisplayName` returns `secondary !== null ? `${primary} (${secondary})` : primary`.
- **Member Label Validation & Wire Contracts (`shared/src/contracts/`):**
  - `member.ts`:
    - `const LABEL_ERR = 'errors.memberAdminLabelInvalid';`
    - `export const MemberAdminLabelSchema`:
      ```ts
      export const MemberAdminLabelSchema = z
        .string({ required_error: LABEL_ERR, invalid_type_error: LABEL_ERR })
        .refine((v) => !ASCII_CONTROL_CHAR_PATTERN.test(v), LABEL_ERR)
        .pipe(
          z
            .string()
            .trim()
            .min(1, LABEL_ERR)
            .max(MAX_MEMBER_ADMIN_LABEL_LENGTH, LABEL_ERR),
        );
      ```
    - `export const NullableMemberAdminLabelInputSchema`:
      - Rejects control chars **before** whitespace normalization so `"\n"`, `"\t"`, `"\u0000"` fail with `LABEL_ERR` instead of normalizing to `null`:
        ```ts
        const normalizeAdminLabelInput = (v: unknown): unknown => {
          if (v === null) return null;
          if (typeof v !== 'string') return v;
          if (ASCII_CONTROL_CHAR_PATTERN.test(v)) return v;
          const trimmed = v.trim();
          return trimmed === '' ? null : trimmed;
        };

        export const NullableMemberAdminLabelInputSchema = z.preprocess(
          normalizeAdminLabelInput,
          MemberAdminLabelSchema.nullable(),
        );
        ```
        *(Note: `required_error: LABEL_ERR` and `invalid_type_error: LABEL_ERR` on `MemberAdminLabelSchema` guarantee omitted `adminLabel`, `undefined`, numbers, booleans, and objects all emit `'errors.memberAdminLabelInvalid'` instead of Zod's default `'Required'`.)*
    - Add `adminLabel: MemberAdminLabelSchema.nullable()` to `GroupMemberSchema`.
    - Export `UpdateMemberLabelRequestSchema = z.object({ adminLabel: NullableMemberAdminLabelInputSchema }).strict()`.
    - Export `UpdateMemberLabelResponseSchema = z.object({ member: GroupMemberSchema }).strict()`.
    - Export explicit request input type `export type UpdateMemberLabelRequestInput = { readonly adminLabel: string | null };` (instead of `z.input<typeof UpdateMemberLabelRequestSchema>`, which widens through `z.preprocess` to `{ adminLabel?: unknown }`) so `GroupsApiClient.updateMemberLabel` enforces strict compile-time typing, alongside `export type UpdateMemberLabelRequest = z.output<typeof UpdateMemberLabelRequestSchema>` and `export type UpdateMemberLabelResponse = z.output<typeof UpdateMemberLabelResponseSchema>`.
  - `draw.ts`:
    - Import `MemberAdminLabelSchema` from `./member.js`.
    - Add `adminLabel: MemberAdminLabelSchema.nullable()` to `GifteeSummarySchema` (automatically inherited by `SantaQaThreadSummarySchema` in `qa.ts`) and `MatchGraphMemberSchema`.
  - `wishlist.ts`:
    - Import `MemberAdminLabelSchema` from `./member.js`.
    - Add `adminLabel: MemberAdminLabelSchema.nullable()` to `WishlistOwnerSummarySchema`.
  - `qa.ts`:
    - `GifteeQaThreadSummarySchema` remains **completely unchanged** (zero Santa identity fields).
- **Email Templates (`shared/src/domain/email-templates.ts`):**
  - Sanitize both `gifteeDisplayName` and `gifteeAdminLabel` via `stripControlChars` **before** calling `formatMemberDisplayName` (so control-char-only labels degrade cleanly to `null` and deduplication compares sanitized strings):
    ```ts
    const cleanGifteeDisplayName = stripControlChars(input.gifteeDisplayName);
    const cleanGifteeAdminLabel =
      typeof input.gifteeAdminLabel === 'string'
        ? stripControlChars(input.gifteeAdminLabel)
        : null;
    const gifteeName = formatMemberDisplayName(
      cleanGifteeDisplayName,
      cleanGifteeAdminLabel,
    );
    ```
  - `WishlistUpdatedEmailInput`: add optional `readonly gifteeAdminLabel?: string | null;` and compute `gifteeName` via the pre-sanitized formatter above.
  - `AnonymousQaEmailInput`: add optional `readonly gifteeAdminLabel?: string | null;` **strictly** on the `recipientRole: 'SANTA'` union member and compute `gifteeName` via the pre-sanitized formatter above. The `recipientRole: 'GIFTEE'` union member remains unchanged with zero Santa identity fields.
  - `GroupInviteEmailInput`, `DrawReadyEmailInput`, and `RedrawReadyEmailInput` remain unchanged.
- **i18n Resource Bundles (`shared/src/i18n/locales/en.json` & `ru.json`):**
  - Add the 11 `members.*` keys and 1 `errors.memberAdminLabelInvalid` key defined in [spec.md](spec.md) §6 to both `en.json` and `ru.json`.
- **Barrel Exports (`shared/src/index.ts`):**
  - Re-export `MAX_MEMBER_ADMIN_LABEL_LENGTH`, `resolveMemberNameParts`, `formatMemberDisplayName`, `ResolvedMemberNameParts`, `MemberAdminLabelSchema`, `NullableMemberAdminLabelInputSchema`, `UpdateMemberLabelRequestSchema`, `UpdateMemberLabelResponseSchema`, and their inferred types.

### 3.2 Backend API & Trusted Server Logic (`backend/` — `@ssanta/backend`)

- **Pino Log Redaction (`backend/src/config/logger.ts`):**
  - Add `'adminLabel'` and `'gifteeAdminLabel'` to `SENSITIVE_LOG_FIELDS`.
- **Repository Port (`backend/src/ports/group-repository.ts`):**
  - Add method to `GroupRepository`:
    ```ts
    updateMemberLabel(
      groupId: string,
      actorUid: string,
      targetUid: string,
      adminLabel: string | null,
      now: Date,
    ): Promise<UpdateMemberLabelResponse>;
    ```
- **Firestore Group Persistence & Mappers (`backend/src/adapters/`):**
  - `firestore-group-mappers.ts`:
    - Add `adminLabel: Shared.MemberAdminLabelSchema.nullable().optional().default(null)` to `StoredMemberSchema`.
    - Extract helper `toGroupMember(m: StoredMemberDocument): Shared.GroupMember` returning `{ uid, displayName: m.displayNameSnapshot, adminLabel: m.adminLabel, avatarUrl: m.avatarUrlSnapshot, role, isParticipating, joinedAt }`, and reuse it in `sortGroupMembers` and `updateMemberLabel`.
  - `firestore-group-repository.ts`:
    - In `createGroup`: initialize `admin.adminLabel = null` when writing `groups/{groupId}/members/{adminUid}`.
    - Delegate `updateMemberLabel` to `Ops.updateMemberLabel(this.opsCtx(), ...)`.
  - `firestore-group-invite-member-ops.ts`:
    - In `joinGroupByHash`: initialize `adminLabel: null` when creating `groups/{groupId}/members/{uid}`.
    - Add `updateMemberLabel(ctx, groupId, actorUid, targetUid, adminLabel, now)`:
      - Runs inside `runActiveAdminTx(ctx, groupId, actorUid, ...)` (verifies group exists → `404`, `group.adminUid === actorUid` → `403`, `group.status !== 'ARCHIVED'` → `409 GROUP_ARCHIVED`).
      - Reads `mRef = ref.collection(C.members).doc(targetUid)`; if missing → `throw Errors.notFoundError()`.
      - Parses `existing = M.parseStoredMember(raw)`.
      - If `existing.adminLabel === adminLabel`: returns `{ member: M.toGroupMember(existing) }` idempotently (no redundant write or audit event).
      - Otherwise: updates `tx.update(mRef, { adminLabel, updatedAt: Timestamp.fromDate(now) })`, queues audit event `M.queueAuditEvent(tx, ref, g.id, 'MEMBER_LABEL_UPDATED', actorUid, { hasLabel: adminLabel !== null }, now)`, and returns `{ member: M.toGroupMember({ ...existing, adminLabel, updatedAt: now.toISOString() }) }`.
  - `firestore-user-profile-repository.ts`:
    - No write changes needed (`commitProfileFanoutBatches` already writes strictly `{ displayNameSnapshot, avatarUrlSnapshot, updatedAt }` to `members/{uid}`, preserving `adminLabel`). Add explicit regression test confirming `adminLabel` survives global profile `displayName` updates!
- **Propagation Across Read Repositories & Deterministic Sorting:**
  - `firestore-draw-repository.ts` (`getMyAssignment`): include `adminLabel: gf.adminLabel` in `giftee`.
  - `firestore-draw-mappers.ts` (`sortMatchGraphPairs`): include `adminLabel: g.adminLabel` / `r.adminLabel` on `giver` and `receiver`, and sort by `M.compareLex(S.formatMemberDisplayName(a.giver.displayName, a.giver.adminLabel), S.formatMemberDisplayName(b.giver.displayName, b.giver.adminLabel)) || M.compareLex(a.giver.uid, b.giver.uid)`.
  - `firestore-wishlist-mappers.ts` (`toOtherWishlist`): include `adminLabel: owner.adminLabel` in `owner`.
  - `application/wishlist-ordering.ts` (`sortOtherWishlists`): after `isAssignedGiftee`, sort by `compareCodePoints(S.formatMemberDisplayName(a.owner.displayName, a.owner.adminLabel), S.formatMemberDisplayName(b.owner.displayName, b.owner.adminLabel)) || compareCodePoints(a.owner.uid, b.owner.uid)`.
  - `firestore-qa-mappers.ts` (`toSantaQaThreadSummary`): include `adminLabel: gifteeMember.adminLabel` in `giftee`. (`toGifteeQaThreadSummary` stays untouched — zero Santa identity fields!)
- **Santa-Only Transactional Email Wiring:**
  - `ports/notification-target-repository.ts`: add `readonly gifteeAdminLabel: string | null` **strictly** to the `recipientRole: 'SANTA'` branch of `QaNotificationContext`.
  - `adapters/firestore-notification-target-repository.ts`: populate `gifteeAdminLabel: gifteeMember.adminLabel` in `findQaNotificationContext` when `senderRole === 'GIFTEE'` (`recipientRole: 'SANTA'`); leave `senderRole === 'SANTA'` (`recipientRole: 'GIFTEE'`) completely untouched (never reads `members/{santaUid}`).
  - `application/notification-dispatch.ts`: pass `gifteeAdminLabel: context.gifteeAdminLabel` to `S.renderAnonymousQaMessageEmail` in the `recipientRole === 'SANTA'` branch only.
  - `ports/wishlist-digest-sweeper-repository.ts`: add `readonly gifteeAdminLabel: string | null` to `ClaimedWishlistDigestPayload`.
  - `adapters/firestore-wishlist-digest-repository.ts`: populate `gifteeAdminLabel: gifteeMember.adminLabel` in `claimDueWishlistDigest`.
  - `application/wishlist-digest-use-cases.ts`: pass `gifteeAdminLabel: payload.gifteeAdminLabel` to `S.renderWishlistUpdatedEmail`.
- **Use Case & HTTP Route (`backend/src/application/member-use-cases.ts`, `backend/src/http/members-route.ts`):**
  - `member-use-cases.ts`: add `updateGroupMemberLabel(p: MemberMutationParams & { readonly memberUid: string }): Promise<S.UpdateMemberLabelResponse>`:
    - Parses `p.input` with `S.UpdateMemberLabelRequestSchema.safeParse(p.input)`.
    - If parsing fails and any issue has `issue.path[0] === 'adminLabel'`, throws `Errors.validationError('errors.memberAdminLabelInvalid', { fields: [{ path: 'adminLabel', messageKey: 'errors.memberAdminLabelInvalid' }] })` so top-level `error.messageKey` is `'errors.memberAdminLabelInvalid'`; otherwise throws `parsed.error` (e.g., unrecognized `.strict()` keys → `'errors.validationFailed'`).
    - Invokes `p.groupRepository.updateMemberLabel(p.groupId, p.authUser.uid, p.memberUid, parsed.data.adminLabel, p.clock.now())` and validates response with `assertResponseSchema(S.UpdateMemberLabelResponseSchema, res, 'update member label')`.
  - `members-route.ts`: register `PATCH ${itemPath}/members/:memberUid/label` with existing `preHandler` (`[createRequireAuthenticatedUser(d.tokenVerifier), requireVerifiedEmail]`):
    - Validates params via `S.GroupMemberParamsSchema.parse(req.params)`.
    - Calls `UC.updateGroupMemberLabel(...)` and responds via `sendJson(reply, HTTP_OK, res, CACHE_NO_STORE)` (`200 OK`, `Cache-Control: no-store`).
  - `http/build-server.ts` & Backend Test Support / Contract Suites:
    - Update `UNCONFIGURED_GROUP_REPOSITORY` in `backend/src/http/build-server.ts` to implement `updateMemberLabel` (throwing the unconfigured repository error).
    - Update in-memory repositories and existing test suites to match the updated ports and deterministic ordering: `backend/tests/support/in-memory-group-repository.ts` (`updateMemberLabel`), `backend/tests/support/in-memory-draw-repository.ts` (code-point `formatMemberDisplayName` + `uid` tiebreaker), `backend/tests/support/in-memory-notification-target-repository.ts` (`gifteeAdminLabel`), `backend/tests/wishlist-digest-job-api.test.ts`, and `backend/tests/firestore-{notification-target,wishlist-digest}-repository.test.ts`.

### 3.3 Web Frontend (`web/` — `@ssanta/web`)

- **API Client (`web/src/adapters/groups-client.ts`):**
  - Extend `GroupsApiClient` with:
    ```ts
    updateMemberLabel(
      groupId: string,
      memberUid: string,
      input: S.UpdateMemberLabelRequestInput,
      signal?: AbortSignal,
    ): Promise<S.UpdateMemberLabelResponse>;
    ```
  - Implementation: `json('PATCH', `${groupPath(id)}/members/${encodeURIComponent(uid)}/label`, S.UpdateMemberLabelResponseSchema, s, inpt)`.
- **Group Detail State (`web/src/state/use-group-detail.ts`):**
  - Add dedicated `useMemberLabelAction(id, c, liveRef, setSnap)` (mirroring `useInviteEmailAction` so label edits stay cleanly isolated from top-level page `actionErrorKey` and never conflict with `sendInviteEmails`):
    - Render-time reset when `trackedId !== id` clears `updatingMemberLabelUid` to `null` (and `refs.current.updatingMemberLabel = false` on `groupId` switch).
    - Synchronous `liveRef.current.updatingMemberLabel` guard (also blocks if `liveRef.current.busy` is active) returning `{ ok: false, errorKey: 'errors.conflict' }` on concurrent double-submits.
    - Tracks `updatingMemberLabelUid: string | null` for row-scoped disabled/saving state.
    - On `200 OK` `{ member }`, validates `isCurrent()` (`mounted && activeGroupId === actionGroupId && groupGen === actionGen`) and patches strictly `group.members` (`g.members.map((m) => (m.uid === member.uid ? member : m))`), returning `{ ok: true, member }`.
    - On failure, returns `{ ok: false, errorKey, code }` without polluting the page-level `actionErrorKey` banner so the inline row editor renders the error directly where the Admin is working.
- **Pure Cross-Card Live Sync (`web/src/state/reconcile-member-labels.ts` & `web/src/routes/group-routes.tsx`):**
  - Create `web/src/state/reconcile-member-labels.ts` exporting 5 small pure functions (`< 30` lines each):
    1. `buildMemberLabelMap(members: readonly GroupMember[]): ReadonlyMap<string, string | null>`
    2. `reconcileAssignmentMemberLabels(state: MyAssignmentState, labels: ReadonlyMap<string, string | null>): MyAssignmentState`
    3. `reconcileWishlistsMemberLabels(state: GroupWishlistsState, labels: ReadonlyMap<string, string | null>): GroupWishlistsState` *(when any wishlist owner's `adminLabel` changes, re-sorts `otherWishlists` using the exact same deterministic order as backend `sortOtherWishlists`: `isAssignedGiftee` first, then code-point comparison (`<` / `>`) of `formatMemberDisplayName(owner.displayName, owner.adminLabel)`, then code-point `owner.uid`)*
    4. `reconcileQaMemberLabels(state: GroupQaState, labels: ReadonlyMap<string, string | null>): GroupQaState` *(strictly updates `asSanta.giftee.adminLabel` ONLY; never reads or touches `asGiftee`)*
    5. `reconcileDrawMemberLabels(state: GroupDrawState, labels: ReadonlyMap<string, string | null>): GroupDrawState` *(updates disclosed `pairs` giver/receiver `adminLabel` in place and re-sorts `pairs` using code-point comparison (`<` / `>`) of `formatMemberDisplayName(giver.displayName, giver.adminLabel)` then code-point `giver.uid`, matching `firestore-draw-mappers.ts`, without clearing `disclosedGraph`)*
  - **Null-Clearing & Reference-Stability Invariant:** Every reconciler checks `if (!labels.has(uid)) return existing;` **first** before reading `const nextLabel = labels.get(uid) ?? null;` (never `labels.get(uid) ?? existing.adminLabel`, so clearing a label to `null` always propagates), and returns the original object/array references unchanged whenever no member's `adminLabel` actually changed.
  - In `useGroupDetailModules` (`web/src/routes/group-routes.tsx`):
    - Keep `memberSyncKey` unchanged (keyed on participating member count & UIDs only — zero extra network fetches when a label changes!).
    - Memoize `memberLabelsByUid = useMemo(() => buildMemberLabelMap(g?.members ?? []), [g?.members])` and return the memoized reconciled views for `assignmentState`, `wishlistsState`, `qaState`, and `drawState`.
- **Inline Label Editor & Group UI Surfaces (`web/src/ui/`):**
  - `web/src/ui/MemberLabelInlineEditor.tsx` *(new cohesive component keeping `GroupMemberList.tsx` clean and every function `< 100` lines)*:
    - Controlled draft input (`maxLength={MAX_MEMBER_ADMIN_LABEL_LENGTH}`), live counter (`members.labelCharCount`), localized placeholder & hint, client-side validation via `UpdateMemberLabelRequestSchema.safeParse`, inline `role="alert"` error banner, **Save label** / **Clear label** / **Cancel** buttons (`min-h-12 medium:min-h-9`), `Enter` to submit, `Escape` to cancel, auto-focus on open.
    - Computes `isUnchanged` via:
      ```ts
      const parsed = UpdateMemberLabelRequestSchema.safeParse({
        adminLabel: draft,
      });
      const isUnchanged =
        parsed.success && parsed.data.adminLabel === member.adminLabel;
      ```
      so invalid drafts (e.g., pasted control characters or `> 60`-char input) never falsely match `member.adminLabel`, remain submittable, and surface inline validation errors cleanly.
  - `web/src/ui/GroupMemberList.tsx`:
    - Accepts optional `updatingMemberLabelUid?: string | null` and `onUpdateMemberLabel?: (memberUid: string, adminLabel: string | null) => Promise<UpdateMemberLabelActionResult>`.
    - Tracks `{ groupId, uid }` for the single active inline editor (automatically invalidates at render time when `group.id` changes, `group.status === 'ARCHIVED'`, or `!visibleMembers.some((m) => m.uid === editingUid)` — including member removal and collapsing `GroupMemberList` via "Show fewer", which also clears the active inline editor) and polite feedback `{ groupId, noticeKey }` (`members.labelSavedNotice` / `members.labelClearedNotice`, rendered with `role="status"` and `aria-live="polite"`).
    - Renders prominent `primary` + muted secondary `(${secondary})` via `resolveMemberNameParts(m.displayName, m.adminLabel)`.
    - On `master`, `MemberAvatar` passes `primary` to `deriveInitials` and `formatMemberDisplayName(m.displayName, m.adminLabel)` to `alt`/`aria-label`; when composing with Feature `008`, `<UserAvatar>` accepts an optional `ariaLabel?: string` prop (defaulting to `displayName`) and receives `displayName={primary}` plus `ariaLabel={formatMemberDisplayName(m.displayName, m.adminLabel)}`.
    - Renders subtle `Pencil` icon button (`h-12 w-12 medium:h-9 medium:w-9`, `aria-label={t('members.editLabelAriaLabel', { name: formatMemberDisplayName(m.displayName, m.adminLabel) })}`) for Admins when `group.status !== 'ARCHIVED'`, alongside `RemoveMemberIcon` on non-Admin rows (and alone on the Admin's own row).
  - `web/src/ui/MyAssignmentCard.tsx`:
    - Uses `resolveMemberNameParts(giftee.displayName, giftee.adminLabel)` to render `primary` prominently inside `data-testid="assigned-giftee-name"` with muted `(${secondary})` when distinct; on `master`, `GifteeAvatar` passes `primary` to `deriveInitials` and `formatMemberDisplayName(giftee.displayName, giftee.adminLabel)` to `alt`/`aria-label` (or `displayName={primary}` + `ariaLabel={formatMemberDisplayName(giftee.displayName, giftee.adminLabel)}` on Feature `008`'s `<UserAvatar>`).
  - `web/src/ui/GroupWishlistsCard.tsx`:
    - Renders `formatMemberDisplayName(w.owner.displayName, w.owner.adminLabel)` in `OtherWishlistEntry`.
  - `web/src/ui/GroupExclusionsCard.tsx`:
    - Builds `byUid` map using `formatMemberDisplayName(m.displayName, m.adminLabel)` and renders `<option>` labels with `formatMemberDisplayName(m.displayName, m.adminLabel)`.
  - `web/src/ui/GroupDrawCard.tsx`:
    - Renders `MatchGraphPanel` giver and receiver cells using `formatMemberDisplayName(pair.giver.displayName, pair.giver.adminLabel)` and `formatMemberDisplayName(pair.receiver.displayName, pair.receiver.adminLabel)`.
  - `web/src/ui/AnonymousQaCard.tsx`:
    - Uses `formatMemberDisplayName(qa.asSanta.giftee.displayName, qa.asSanta.giftee.adminLabel)` for `santaLabel` and `QaThreadPanel` (`role="SANTA"`).
    - Leaves `gifteeLabel` and `QaThreadPanel` (`role="GIFTEE"`) 100% untouched (uses `t(qa.asGiftee.counterpartAliasKey)` only).
  - `web/src/ui/GroupDetailPage.tsx`:
    - Passes `updatingMemberLabelUid={s.updatingMemberLabelUid}` and `onUpdateMemberLabel={s.updateMemberLabel}` into `GroupMemberList`.
    - Formats `remove-member` confirmation dialog lead via `formatMemberDisplayName(p.member.displayName, p.member.adminLabel)`.

### 3.4 Firebase Rules, Indexes & Emulator Config (`firebase/`)

- **Firestore Security Rules (`firebase/firestore.rules`):** No changes required. Global default-deny (`allow read, write: if false`) already blocks all direct client SDK reads/writes on `groups/{groupId}/members/{uid}` and `auditEvents/{eventId}`.
- **Composite Indexes (`firebase/firestore.indexes.json`):** No changes required. `PATCH .../members/:memberUid/label` performs an O(1) direct document read/update on `groups/{groupId}/members/{memberUid}`.

### 3.5 Infrastructure & Deployment (`infra/`)

- No new environment variables, secrets, Cloud Run config changes, or Dockerfile updates required.

## 4. Testing Strategy

- **Unit Tests (`shared/tests/`):**
  - `member-name.test.ts`: `resolveMemberNameParts` & `formatMemberDisplayName` across `null`, `undefined`, `""`, whitespace-only, empty `displayName` with non-empty `adminLabel` (`{ primary: adminLabel, secondary: null }`), distinct label (`"Alexey (Fukidid)"`), trimmed whitespace, case-insensitive ASCII match (`"Alex"` vs `"alex"`), case-insensitive Cyrillic match (`"Алексей"` vs `"алексей"`), and Unicode/punctuation.
  - `member.test.ts` / contracts tests: `MemberAdminLabelSchema`, `NullableMemberAdminLabelInputSchema`, `UpdateMemberLabelRequestSchema`, `UpdateMemberLabelResponseSchema` — `1..60` chars, `60`-char boundary pass, `61`-char reject (`errors.memberAdminLabelInvalid`), `""` & `"   "` → `null`, `null` → `null`, ASCII control chars (`\n`, `\r`, `\t`, `\u0000`, `\u007F`) rejected even when otherwise blank, missing `adminLabel` rejected with `'errors.memberAdminLabelInvalid'`, unknown `.strict()` key rejected (`errors.validationFailed`), round-trips for `GroupMemberSchema`, `GifteeSummarySchema`, `MatchGraphMemberSchema`, `WishlistOwnerSummarySchema`, and negative assertion that `GifteeQaThreadSummarySchema` rejects any Santa name/label fields.
  - `email-templates.test.ts`: `renderWishlistUpdatedEmail` & `renderAnonymousQaMessageEmail` (`recipientRole: 'SANTA'`) with `gifteeAdminLabel` set, null, control-char-only (sanitized prior to formatting so fallback yields `gifteeDisplayName`), case-insensitive duplicate, and HTML-special characters (`<script>` escaped); verify `recipientRole: 'GIFTEE'`, `renderDrawReadyEmail`, `renderRedrawReadyEmail`, and `renderGroupInviteEmail` contain zero `adminLabel` data.
  - `i18n.test.ts`: automatic `en.json` / `ru.json` key parity and non-empty strings for all 12 new keys.
- **Backend Unit, Repository & HTTP API Contract Tests (`backend/tests/`):**
  - **Contract & Authorization (`T-18`, `members-route.test.ts` / `member-use-cases.test.ts`):**
    - `401 UNAUTHENTICATED` without token; `403 EMAIL_NOT_VERIFIED` for unverified user; `404 NOT_FOUND` for unknown group or unknown `memberUid`; `403 FORBIDDEN` for non-Admin `MEMBER` and non-member; `409 GROUP_ARCHIVED` on archived group.
    - `400 VALIDATION_ERROR` (`errors.memberAdminLabelInvalid`) for `> 60` chars, control chars (`"\n"`, `"Alex\u0000"`, `"\t"`), missing `adminLabel`, non-string; `400 VALIDATION_ERROR` (`errors.validationFailed`) for extra `.strict()` key.
    - `200 OK` (`Cache-Control: no-store`) setting, editing, and clearing (`null`, `""`, `"   "`) label on another member AND on the Admin themselves (both participating and non-participating Admin) in `OPEN`, `DRAWN`, and `REDRAW_REQUIRED` states.
    - Verifies `group.status`, `activeDrawId`, `drawCount`, exclusions, wishlists, Q&A threads, and pending wishlist digests are **completely untouched** (updating a label in `DRAWN` never transitions to `REDRAW_REQUIRED`), and zero emails are sent.
    - Verifies `MEMBER_LABEL_UPDATED` audit event contains strictly `{ hasLabel: boolean }` (zero label text/displayName/email), and idempotent no-op writes zero redundant audit events.
  - **Persistence & Profile Fan-Out Preservation (`firestore-group-repository.test.ts`, `firestore-user-profile-repository.test.ts`):**
    - Backward-compatible read of legacy `members/{uid}` document lacking `adminLabel` field → `adminLabel: null`.
    - `createGroup` and `joinGroupByHash` initialize `adminLabel: null`.
    - `updateWithMemberSnapshotFanout` updates `displayNameSnapshot` / `avatarUrlSnapshot` while **preserving** existing `adminLabel` untouched.
  - **Propagation, Sorting & Strict Santa Anonymity (`draw-route.test.ts`, `wishlists-route.test.ts`, `qa-route.test.ts`, `notifications.test.ts`):**
    - `GET /groups/:groupId`, `GET /my-assignment`, `POST /draw/disclose` (sorted by formatted giver name), `GET /wishlists` (sorted by formatted owner name after `isAssignedGiftee`), and `GET /qa/threads` (`asSanta`) all return `adminLabel`.
    - **Mandatory Negative Secrecy Tests:** `GET /qa/threads` (`asGiftee`), `GET/POST /qa/threads/:threadId/messages`, `POST /draw`, `POST /redraw`, `GET /invites/:token`, `POST /invites/code/preview`, and outbound `ANONYMOUS_QA_MESSAGE` emails to `GIFTEE` contain **zero** Santa `adminLabel` or `displayName`.
    - Outbound `WISHLIST_UPDATED` digest emails and `ANONYMOUS_QA_MESSAGE` emails to `SANTA` include `formatMemberDisplayName(gifteeDisplayName, gifteeAdminLabel)`.
    - Pino logger spy verifies `'adminLabel'` and `'gifteeAdminLabel'` are redacted to `'[REDACTED]'`.
- **Web Unit, Component & Live Cross-Card Sync Tests (`web/tests/`):**
  - `reconcile-member-labels.test.ts`: pure reconciliation across assignment, wishlists (including deterministic code-point re-sorting of `otherWishlists` keeping `isAssignedGiftee` first), Q&A (`asSanta` updated, `asGiftee` untouched), and open match graph (stays open, giver & receiver updated, re-sorted by code-point formatted giver name + `giver.uid`), plus `labels.has(uid)` unknown-UID preservation, clearing to `null`, and reference stability when unchanged.
  - `groups-client.test.ts` & `use-group-detail.test.ts`: `PATCH .../members/:memberUid/label` contract, in-flight double-submit guard, group-switch stale-response rejection, error isolation from page-level banner.
  - `GroupMemberList.test.tsx`: Admin vs. Member vs. `ARCHIVED` edit-icon visibility, formatted `editLabelAriaLabel` (`formatMemberDisplayName`), self-labeling Admin, inline save / clear / cancel / `Enter` / `Escape`, collapsing "Show fewer" closes active editor for hidden rows, `isUnchanged` keeps invalid drafts (control chars / `> 60` chars) submittable to surface inline validation errors, API error inline display, prominent `adminLabel` + secondary `(displayName)`, case-insensitive dedup, initials derived from `primary`, `en` & `ru` localization.
  - `MyAssignmentCard.test.tsx`, `GroupWishlistsCard.test.tsx`, `GroupExclusionsCard.test.tsx`, `GroupDrawCard.test.tsx`, `AnonymousQaCard.test.tsx`: verify formatted display across all group surfaces and verify `AnonymousQaCard` (`role="GIFTEE"`) NEVER displays Santa's `adminLabel` or `displayName`.
  - `GroupDetailPage.test.tsx` / `group-routes.test.tsx`: end-to-end UI flow verifying that saving an Admin label in `GroupMemberList` immediately updates `MyAssignmentCard`, `GroupWishlistsCard`, `GroupExclusionsCard`, `AnonymousQaCard` (`asSanta`), an already-open `MatchGraphPanel`, and the remove-member confirmation dialog — with **zero** redundant `GET` refetches!

## 5. Planned Commit & Stacked PR Plan

Every PR in the stack stays strictly under **750 hand-written non-`.md` changed lines**, compiles cleanly across all workspaces (`shared`, `backend`, `web`), and passes 100% of automated tests independently (`master <- PR 1 <- PR 2 <- PR 3a <- PR 3b`):

| Stack PR | Conventional Commit / Scope | Primary Files | Est. Hand-Written Non-`.md` Lines |
| --- | --- | --- | --- |
| **Docs (direct to `master`)** | `docs(features): author Feature 009 admin member labels spec, plan & sync architecture docs` | `docs/features/009-group-member-admin-labels/{spec,plan}.md`, plus (once Feature `008` review completes) `docs/architecture/{api-contract,data-model}.md`, `docs/features/README.md`, `docs/product/roadmap.md` | Docs only |
| **PR 1** | `feat(shared): add member adminLabel contracts, formatter, email support & en/ru i18n keys` | `shared/src/domain/{constants,enums,member-name,email-templates}.ts`, `shared/src/contracts/{member,draw,wishlist}.ts`, `shared/src/i18n/locales/{en,ru}.json`, `shared/src/index.ts`, `shared/tests/*`, compile-blocking `adminLabel` mapper/fixture defaults across `backend/src/adapters/{firestore-group-repository,firestore-group-mappers,firestore-group-invite-member-ops,firestore-draw-repository,firestore-draw-mappers,firestore-wishlist-mappers,firestore-qa-mappers}.ts`, 4 in-memory test repos (`backend/tests/support/in-memory-{group,draw,wishlist,qa}-repository.ts`), 6 backend test files (`backend/tests/{groups-api,invites-members-api,exclusions-draw-api,wishlists-qa-api,seed-group-members,draw-qa-notifications}.test.ts`), and 12 web test files (`web/tests/{draw-hooks,AnonymousQaUi,InvitePage,WishlistsUi,wishlist-qa-client,wishlist-qa-hooks,GroupDetailComponents,GroupDetailPage,GroupDetailWishlistsQa,GroupDrawAndExclusions,groups-client,use-group-detail}.test.{ts,tsx}`), `shared/{README.md,docs/architecture.md}` | ~460–550 |
| **PR 2** | `feat(backend): implement PATCH member label endpoint, Firestore persistence, Pino redaction & Santa email wiring` | `backend/src/config/logger.ts`, `backend/src/ports/{group-repository,notification-target-repository,wishlist-digest-sweeper-repository}.ts`, `backend/src/adapters/firestore-{group-mappers,group-invite-member-ops,group-repository,draw-mappers,wishlist-mappers,qa-mappers,notification-target-repository,wishlist-digest-repository}.ts`, `backend/src/application/{member-use-cases,wishlist-ordering,notification-dispatch,wishlist-digest-use-cases}.ts`, `backend/src/http/{members-route,build-server}.ts` (`UNCONFIGURED_GROUP_REPOSITORY.updateMemberLabel`), `backend/tests/support/in-memory-{group,draw,notification-target}-repository.ts`, `backend/tests/{wishlist-digest-job-api,firestore-notification-target-repository,firestore-wishlist-digest-repository}.test.ts` + new Feature `009` backend test suites, `backend/{README.md,docs/architecture.md}` | ~490 |
| **PR 3a** | `feat(web): add member label API client, state action & pure cross-card label reconciliation` | `web/src/adapters/groups-client.ts`, `web/src/state/{use-group-detail,reconcile-member-labels}.ts`, `web/src/routes/group-routes.tsx`, `web/tests/{groups-client,use-group-detail,reconcile-member-labels}.test.ts` | ~360 |
| **PR 3b** | `feat(web): add inline Admin member label editor & render labels across all group surfaces` | `web/src/ui/{MemberLabelInlineEditor,GroupMemberList,MyAssignmentCard,GroupWishlistsCard,GroupExclusionsCard,GroupDrawCard,AnonymousQaCard,GroupDetailPage}.tsx`, `web/tests/*`, `web/{README.md,docs/architecture.md}`, `docs/changelog/*`, Feature `009` status → `Implemented` | ~520 |

## 6. Risks & Open Questions

- **Risk 1 — Monorepo Compile Breakage When Adding Required `adminLabel` to Shared DTO Schemas:**
  - *Mitigation:* PR 1 adds `adminLabel` to `GroupMemberSchema`, `GifteeSummarySchema`, `MatchGraphMemberSchema`, and `WishlistOwnerSummarySchema` AND updates every compile-blocking file in the same PR (~460–550 lines total, strictly `< 750`): `backend/src/adapters/firestore-group-repository.ts` (initial `adminLabel: null`) plus the backend DTO mappers, 4 in-memory test repos (`backend/tests/support/in-memory-{group,draw,wishlist,qa}-repository.ts`), 6 backend test files (`backend/tests/{groups-api,invites-members-api,exclusions-draw-api,wishlists-qa-api,seed-group-members,draw-qa-notifications}.test.ts`), and 12 web test files (`web/tests/{draw-hooks,AnonymousQaUi,InvitePage,WishlistsUi,wishlist-qa-client,wishlist-qa-hooks,GroupDetailComponents,GroupDetailPage,GroupDetailWishlistsQa,GroupDrawAndExclusions,groups-client,use-group-detail}.test.{ts,tsx}`). PR 2 similarly updates `backend/src/http/build-server.ts` (`UNCONFIGURED_GROUP_REPOSITORY.updateMemberLabel`), `backend/tests/support/in-memory-{group,draw,notification-target}-repository.ts`, `backend/tests/wishlist-digest-job-api.test.ts`, and `backend/tests/firestore-{notification-target,wishlist-digest}-repository.test.ts` alongside the endpoint and port changes, guaranteeing every commit in the stack compiles and passes 100% of monorepo checks cleanly.
- **Risk 2 — Accidental Santa Anonymity Leakage in Anonymous Q&A or Emails:**
  - *Mitigation:* `GifteeQaThreadSummarySchema`, `AnonymousQaEmailInput` (`recipientRole: 'GIFTEE'`), and `QaNotificationContext` (`recipientRole: 'GIFTEE'`) structurally omit all Santa identity fields at the TypeScript and Zod schema levels; `findQaNotificationContext` never reads `members/{santaUid}` when notifying a Giftee; dedicated negative tests assert zero Santa label/name leakage across HTTP DTOs, UI rendering, and emails.
- **Risk 3 — Merge Sequencing With Feature `008` (`UserAvatar` & `AvatarUrlSchema`):**
  - *Mitigation:* Feature `009` leaves `avatarUrl` validation untouched and interacts only with the `displayName` / `alt` / `aria-label` arguments passed to avatar components in `GroupMemberList` and `MyAssignmentCard` (adding an optional `ariaLabel?: string` prop defaulting to `displayName` on `<UserAvatar>` when composing with Feature `008`). Root architecture docs (`api-contract.md`, `data-model.md`, `features/README.md`, `roadmap.md`) remain untouched until Feature `008`'s review completes.
- **Risk 4 — Stale Label Rendering Across Sibling Group Cards or Wiping Disclosed Match Graph:**
  - *Mitigation:* Pure memoized reconciliation in `web/src/state/reconcile-member-labels.ts` derives live labels from `detail.group.members` synchronously on render with zero network refetches and without resetting `drawState.disclosedGraph`.
- **Open Questions:** None — all product, formatting, API, privacy, UX, and PR-slicing decisions are locked in [spec.md](spec.md).
