# Technical Plan: 010 — Admin Wishlist Status Indicator, Empty-Wishlist Blocking & 24-Hour Cooldown Wishlist Reminders

- **Status:** Implemented
- **Product Specification:** [spec.md](spec.md)
- **Affected Packages:** `shared`, `backend`, `web` *(Cloud Firestore default-deny `firebase/firestore.rules`, `firebase/firestore.indexes.json`, and `infra/` require zero changes — `wishlistReminderLastSentAt` is an additive nullable field on `groups/{groupId}`, and reminder queries use direct collection reads within the group document)*

## 1. Architecture & Design Summary

Feature `010` spans `@ssanta/shared`, `@ssanta/backend`, and `@ssanta/web` while adhering strictly to Clean Architecture inward boundaries ([architecture-guidelines.md](../../architecture/architecture-guidelines.md)), Pragmatic SOLID & zero God Objects ([engineering-principles.md](../../architecture/engineering-principles.md)), `< 100` physical lines per function, `< 750` hand-written changed lines per PR, and secrecy-by-design invariants ([api-contract.md](../../architecture/api-contract.md), [data-model.md](../../architecture/data-model.md)).

```mermaid
flowchart TB
    subgraph Shared["@ssanta/shared (Pure Domain, Contracts & i18n)"]
        ConstantsEnums["domain/{constants,enums}.ts (WISHLIST_REMINDER_COOLDOWN_MS, WISHLIST_REMINDER_SENT)"]
        Contracts["contracts/{common,member,group,notifications}.ts (hasWishlist, GroupWishlistReminderMeta, SendWishlistRemindersResponse)"]
        EmailTemplate["domain/email-templates.ts (renderWishlistReminderEmail)"]
        Locales["i18n/locales/{en,ru}.json (wishlists.status*, wishlists.reminder*, errors.*, emails.wishlistReminder.*)"]
    end

    subgraph Web["@ssanta/web (React 19 + Tailwind v4)"]
        MemberList["ui/GroupMemberList.tsx (Admin-only Ready / Missing pill)"]
        ReminderPanel["ui/GroupWishlistReminderPanel.tsx + ui/GroupDetailPage.tsx (Admin Controls card)"]
        DetailHooks["state/{use-group-detail,use-group-wishlists}.ts + routes/group-routes.tsx (live sync & empty normalization)"]
        WebClient["adapters/groups-client.ts + adapters/wishlist-qa-client.ts (POST .../wishlists/reminders)"]
    end

    subgraph Backend["@ssanta/backend (Fastify 5 + firebase-admin)"]
        WishlistsRoute["http/wishlists-route.ts (PUT .../wishlists/me, POST .../wishlists/reminders)"]
        ReminderUseCase["application/wishlist-reminder-use-cases.ts (rate limit, tx reserve, batch dispatch, rollback)"]
        WishlistRepo["adapters/firestore-wishlist-repository.ts (empty-wishlist block, delete & digest cancel)"]
        GroupRepo["adapters/firestore-group-{mappers,repository,invite-member-ops}.ts (Admin-only hasWishlist & cooldown meta)"]
        DrawRepo["adapters/firestore-draw-repository.ts (0-item legacy wishlist -> null summary)"]
        ReminderRepo["adapters/firestore-wishlist-reminder-repository.ts (atomic cooldown tx, user lookup & conditional rollback)"]
        EmailDispatch["application/email-batch-dispatcher.ts + adapters/resend-notification-sender.ts"]
    end

    subgraph Firestore["Cloud Firestore (Default-Deny Rules)"]
        GroupDoc["groups/{groupId} (+ wishlistReminderLastSentAt: Timestamp | null)"]
        WishlistsCol["groups/{groupId}/wishlists/{uid} (published iff exists and items.length > 0)"]
        DigestsCol["groups/{groupId}/wishlistDigests/{drawId_uid} (CANCELLED when last item removed)"]
        UsersCol["users/{uid} (recipient email & locale lookup)"]
        AuditCol["groups/{groupId}/auditEvents/{eventId} (WISHLIST_REMINDER_SENT: recipientCount only)"]
    end

    MemberList --> Shared
    ReminderPanel --> Shared
    DetailHooks --> WebClient
    WebClient -->|"POST /api/v1/groups/:groupId/wishlists/reminders"| WishlistsRoute
    WishlistsRoute --> ReminderUseCase
    ReminderUseCase --> ReminderRepo
    ReminderUseCase --> EmailDispatch
    EmailDispatch --> EmailTemplate
    ReminderRepo --> GroupDoc
    ReminderRepo --> WishlistsCol
    ReminderRepo --> UsersCol
    ReminderRepo --> AuditCol
    WishlistRepo --> WishlistsCol
    WishlistRepo --> DigestsCol
    GroupRepo --> GroupDoc
    GroupRepo --> WishlistsCol
    DrawRepo --> WishlistsCol
```

### Key Architectural & Boundary Decisions

- **Zero Circular Dependency Between Group and Wishlist Mappers:** `firestore-wishlist-mappers.ts` already imports `firestore-group-mappers.ts`. To evaluate wishlist publication (`items.length > 0`) inside `firestore-group-mappers.ts`, `firestore-group-repository.ts`, `firestore-group-invite-member-ops.ts`, and `firestore-wishlist-reminder-repository.ts` without introducing a circular dependency, define a tiny self-contained helper `hasPublishedWishlistDoc(raw: Record<string, unknown> | undefined): boolean` in `backend/src/adapters/firestore-group-mappers.ts` (checking `raw !== undefined && Array.isArray(raw['items']) && raw['items'].length > 0`).
- **Strict Secrecy-by-Construction on `hasWishlist` & `wishlistReminder`:**
  - `toGroupDetail` accepts `publishedWishlistUids: ReadonlySet<string> | null` and `now: Date`.
  - For non-Admin callers (`cur.role !== 'ADMIN'`), `findGroupDetail` **never** reads `groups/{groupId}/wishlists` and passes `publishedWishlistUids = null`, forcing `hasWishlist: null` on every member and `wishlistReminder: null` on `GroupDetail`.
  - For Admin callers, `toGroupMember` sets `hasWishlist = !m.isParticipating ? null : publishedWishlistUids.has(m.uid)` — strictly boolean, never reading or forwarding `visibility` or `items`.
- **Dedicated Port & Adapter for Wishlist Reminders (`WishlistReminderRepository`):**
  - Following the exact Clean Architecture pattern established by `InviteEmailRepository` / `FirestoreInviteEmailRepository` / `invite-email-use-cases.ts`, wishlist reminder reservation, recipient lookup, and conditional cooldown rollback live in a dedicated port (`backend/src/ports/wishlist-reminder-repository.ts`), Firestore adapter (`backend/src/adapters/firestore-wishlist-reminder-repository.ts`), and application use case (`backend/src/application/wishlist-reminder-use-cases.ts`).
  - Keeps `FirestoreWishlistRepository` and `FirestoreGroupRepository` small, cohesive, and free of God Object bloat.
- **Transactional Cooldown First, Outbound I/O Outside Transaction:**
  - Consistent with Firestore best practices and `invite-email-use-cases.ts`, outbound email delivery NEVER executes inside a Firestore transaction.
  - Transaction atomically verifies auth/status/cooldown, finds `missingUids`, stamps `wishlistReminderLastSentAt = now` (only when `missingUids.length > 0`), and queues `WISHLIST_REMINDER_SENT`.
  - Outside the transaction, `resolveRecipients` fetches `users/{uid}` via `firestore.getAll(...)`, renders localized emails via `renderWishlistReminderEmail`, and dispatches via `dispatchBoundedEmailBatch` + `notificationSender`.
  - If `deliveredCount === 0` (either total delivery failure with `attemptedCount > 0`, or zero valid email targets), a conditional transactional rollback restores `wishlistReminderLastSentAt` back to `previousLastSentAt` **only if** the persisted timestamp still matches `stampedAtIso`.
- **Zero-Migration Additive Firestore Field:**
  - `StoredGroupSchema` in `backend/src/adapters/firestore-group-mappers.ts` parses `wishlistReminderLastSentAt: OptTs` (`Ts.nullable().optional().default(null)`). All existing production group documents deserialize cleanly to `null` with zero database migration. `createGroup` explicitly writes `wishlistReminderLastSentAt: null`.
- **Deterministic Clock-Injected Cooldown Calculation:**
  - `findGroupDetail` accepts `now: Date` (passed from `deps.clock.now()` in `groups-route.ts` / `group-lifecycle-use-cases.ts`) so `toGroupDetail` computes `nextAvailableAt` deterministically across unit tests and production (`null` when elapsed or never sent; `lastSentAt + 24h` ISO string while active).

## 2. Documentation Updates Required First

Per [AGENTS.md](../../../AGENTS.md) §1.1 and [docs/workflow/development-workflow.md](../../workflow/development-workflow.md):

- [x] `docs/features/010-admin-wishlist-status-and-reminders/spec.md` & `plan.md` *(authored and verified through independent fresh-context `inherit` spec review loop with zero open High/Medium findings before coding begins)*.
- [x] `docs/features/README.md` *(Feature `010` row added)*.
- [x] **Root architecture & roadmap docs** *(updated upfront alongside the specification prior to coding)*:
  - `docs/architecture/api-contract.md` (empty-wishlist `PUT /wishlists/me` semantics + `errors.wishlistEmptyNotAllowed`, `GroupMember.hasWishlist`, `GroupDetail.wishlistReminder`, `WISHLIST_REMINDER_COOLDOWN` error code, `errors.wishlistReminderDeliveryFailed`, new `POST /api/v1/groups/:groupId/wishlists/reminders` endpoint, `Cache-Control: no-store` list, rate-limit table).
  - `docs/architecture/data-model.md` (`WISHLIST_REMINDER_COOLDOWN_MS` / `WISHLIST_REMINDER_COOLDOWN_HOURS` constants, `groups/{groupId}.wishlistReminderLastSentAt`, published-wishlist storage invariant on `wishlists/{uid}`, `WISHLIST_REMINDER_SENT` audit event, state transition matrix).
  - `docs/product/roadmap.md` *(Milestone `M7` / Feature `010` `Planned` entry added)*.
- [ ] **Package-level docs** updated inside their owning PRs:
  - `shared/README.md` & `shared/docs/architecture.md` (PR 1, if needed)
  - `backend/README.md` & `backend/docs/architecture.md` (PR 3)
  - `web/README.md` & `web/docs/architecture.md` (PR 5)
- [ ] **Completion changelog & status update** in `docs/changelog/YYYY-MM-DD_HHMM-implement-feature-010-admin-wishlist-status-and-reminders.md`, plus Feature `010` status -> `Implemented` across `spec.md`, `plan.md`, `docs/features/README.md`, and `docs/product/roadmap.md` (PR 5).

## 3. Detailed Design by Module

### 3.1 Shared Domain, Contracts, Email Template & i18n (`shared/` — `@ssanta/shared`)

- **Constants (`shared/src/domain/constants.ts`):**
  - Export:
    - `WISHLIST_REMINDER_COOLDOWN_HOURS = 24`
    - `WISHLIST_REMINDER_COOLDOWN_MS = WISHLIST_REMINDER_COOLDOWN_HOURS * 60 * 60 * 1000` (`86_400_000`)
    - `WISHLIST_REMINDER_RATE_LIMIT_MAX = 5`
    - `WISHLIST_REMINDER_RATE_LIMIT_WINDOW_MS = 600_000`
- **Enums (`shared/src/domain/enums.ts`):**
  - Append `'WISHLIST_REMINDER_SENT'` to `AUDIT_EVENT_TYPES`.
- **Error Codes (`shared/src/contracts/common.ts`):**
  - Append `'WISHLIST_REMINDER_COOLDOWN'` to `API_ERROR_CODES`.
- **Member Contract (`shared/src/contracts/member.ts`):**
  - Add `hasWishlist: z.boolean().nullable()` to `GroupMemberSchema`.
- **Group Contract (`shared/src/contracts/group.ts`):**
  - Export `GroupWishlistReminderMetaSchema`:
    ```ts
    export const GroupWishlistReminderMetaSchema = z
      .object({
        lastSentAt: V.IsoTimestamp.nullable(),
        nextAvailableAt: V.IsoTimestamp.nullable(),
      })
      .strict();
    export type GroupWishlistReminderMeta = z.infer<typeof GroupWishlistReminderMetaSchema>;
    ```
  - Add `wishlistReminder: GroupWishlistReminderMetaSchema.nullable()` to `GroupDetailSchema`.
- **Notifications Contract (`shared/src/contracts/notifications.ts`):**
  - Append `'WISHLIST_REMINDER'` to `NOTIFICATION_KINDS`.
  - Export `SendWishlistRemindersResponseSchema`:
    ```ts
    export const SendWishlistRemindersResponseSchema = z
      .object({
        attemptedCount: NonNegativeInt,
        sentCount: NonNegativeInt,
        failedCount: NonNegativeInt,
        lastSentAt: IsoTimestamp.nullable(),
        nextAvailableAt: IsoTimestamp.nullable(),
      })
      .strict();
    export type SendWishlistRemindersResponse = z.infer<typeof SendWishlistRemindersResponseSchema>;
    ```
    *(Importing `IsoTimestamp` from `./group-validation.js` alongside `NonNegativeInt`.)*
- **Email Template (`shared/src/domain/email-templates.ts`):**
  - Export `WishlistReminderEmailInput` (`{ readonly locale: Locale; readonly groupName: string; readonly groupUrl: string }`) and `renderWishlistReminderEmail(input: WishlistReminderEmailInput): RenderedEmail`:
    - Reads `I18N_RESOURCES[input.locale].translation.emails.wishlistReminder`.
    - Delegates to `renderEmailDocument(...)` with `ctaUrl: input.groupUrl` (enforcing `isValidHttpOrHttpsUrl`) and `params: { groupName: stripControlChars(input.groupName) }`.
    - Contains zero assignment, Santa, giftee, or member PII data.
- **i18n Resource Bundles (`shared/src/i18n/locales/en.json` & `ru.json`):**
  - Add all 16 `wishlists.*` keys, 3 `errors.*` keys (`errors.wishlistEmptyNotAllowed`, `errors.wishlistReminderCooldown`, `errors.wishlistReminderDeliveryFailed`), and 4 `emails.wishlistReminder.*` keys listed in [spec.md](spec.md) §6 with exact parity between `en.json` and `ru.json`.
- **Barrel Exports (`shared/src/index.ts`):**
  - Already re-exports `*` from `./domain/constants.js`, `./domain/enums.js`, `./domain/email-templates.js`, `./contracts/common.js`, `./contracts/member.js`, `./contracts/group.js`, `./contracts/notifications.js`. Verify all new exports are exposed cleanly from `@ssanta/shared`.

### 3.2 Backend API & Trusted Server Logic (`backend/` — `@ssanta/backend`)

- **App Errors & Log Redaction (`backend/src/application/app-error.ts`, `backend/src/config/logger.ts`):**
  - `app-error.ts`:
    - Export `wishlistEmptyNotAllowedError = (): AppError => validationError('errors.wishlistEmptyNotAllowed', { fields: [{ path: 'items', messageKey: 'errors.wishlistEmptyNotAllowed' }] })`.
    - Export `wishlistReminderCooldownError(nextAvailableAt: string, retryAfterSeconds: number): AppError`:
      ```ts
      const clampedSeconds = Math.max(MIN_RETRY_AFTER_SECONDS, Math.ceil(retryAfterSeconds));
      return new AppError(
        STATUS_TOO_MANY_REQUESTS,
        'WISHLIST_REMINDER_COOLDOWN',
        'errors.wishlistReminderCooldown',
        { nextAvailableAt },
        clampedSeconds,
      );
      ```
      *(Automatically sets HTTP `429`, `Retry-After` header, `Cache-Control: no-store`, and `error.details.nextAvailableAt` via `error-mapper.ts`.)*
    - Export `wishlistReminderDeliveryFailedError = (): AppError => new AppError(STATUS_INTERNAL_SERVER_ERROR, 'INTERNAL_ERROR', 'errors.wishlistReminderDeliveryFailed')`.
  - `logger.ts`: add `'missingUids'` to `SENSITIVE_LOG_FIELDS` as defense-in-depth.
- **Empty-Wishlist Invariant (`backend/src/adapters/firestore-wishlist-repository.ts` & `firestore-draw-repository.ts`):**
  - `FirestoreWishlistRepository.putMyWishlist`:
    1. After validating group exists (`404`), caller is participating member (`403`), and `group.status !== 'ARCHIVED'` (`409 GROUP_ARCHIVED`):
    2. Parse `existingItems = wRaw !== undefined ? WM.parseStoredWishlist(wRaw).items : []`.
    3. **Block empty publish:** If `input.items.length === 0 && existingItems.length === 0`: `throw E.wishlistEmptyNotAllowedError()`.
    4. **Delete on clearing last item:** If `input.items.length === 0 && existingItems.length > 0`:
       - Before writes, if `group.activeDrawId !== null`, read `digestRef = ref.collection(C.wishlistDigests).doc("${group.activeDrawId}_${callerUid}")` via `tx.get(digestRef)`.
       - `tx.delete(wishlistRef)`.
       - If `digestSnap` exists and `WM.parseStoredWishlistDigest(digestRaw).status === 'PENDING'`: `tx.update(digestRef, { status: 'CANCELLED', updatedAt: Timestamp.fromDate(now) })`.
       - Return `{ ownerUid: callerUid, visibility: input.visibility, items: [], updatedAt: now.toISOString() }`.
    5. **Non-empty save (`input.items.length > 0`):** Existing merge, `tx.set(wishlistRef, ...)`, and digest upsert unchanged.
  - `FirestoreWishlistRepository.listWishlists`:
    - Filter `storedWishlists` to published wishlists only: `.filter((w) => w.items.length > 0)` so legacy 0-item documents yield `ownWishlist: null` and are excluded from `otherWishlists`.
  - `FirestoreDrawRepository.getMyAssignment`:
    - Check `const w = wRaw !== undefined ? DM.parseStoredWishlistSummary(wRaw) : null;` and set `gifteeWishlistSummary = w !== null && w.items.length > 0 ? { itemCount: w.items.length, visibility: w.visibility, updatedAt: w.updatedAt } : null`.
- **Admin-Only `hasWishlist` & `wishlistReminder` Meta (`backend/src/adapters/firestore-group-mappers.ts`, `firestore-group-repository.ts`, `firestore-group-invite-member-ops.ts`, `ports/group-repository.ts`, `application/group-lifecycle-use-cases.ts`, `http/groups-route.ts`):**
  - `firestore-group-mappers.ts`:
    - Add `wishlistReminderLastSentAt: OptTs` to `StoredGroupSchema`.
    - Export `hasPublishedWishlistDoc(raw: Record<string, unknown> | undefined): boolean`: returns `raw !== undefined && Array.isArray(raw['items']) && raw['items'].length > 0`.
    - Export `computeWishlistReminderMeta(lastSentAt: string | null, now: Date): Shared.GroupWishlistReminderMeta`:
      - If `lastSentAt === null`: return `{ lastSentAt: null, nextAvailableAt: null }`.
      - Compute `nextMs = Date.parse(lastSentAt) + Shared.WISHLIST_REMINDER_COOLDOWN_MS`.
      - Return `{ lastSentAt, nextAvailableAt: Number.isFinite(nextMs) && now.getTime() < nextMs ? new Date(nextMs).toISOString() : null }`.
    - Update `toGroupMember(m: StoredMemberDocument, hasWishlist: boolean | null = null): Shared.GroupMember` to include `hasWishlist`.
    - Update `sortGroupMembers(members: readonly StoredMemberDocument[], publishedWishlistUids: ReadonlySet<string> | null = null): Shared.GroupMember[]` so each member receives `publishedWishlistUids === null || !m.isParticipating ? null : publishedWishlistUids.has(m.uid)`.
    - Update `toGroupDetail(g, cur, members, draw, options?: { readonly publishedWishlistUids?: ReadonlySet<string> | null; readonly now?: Date })`:
      - `isAdmin = cur.role === 'ADMIN'`.
      - Passes `isAdmin ? (options?.publishedWishlistUids ?? new Set<string>()) : null` to `sortGroupMembers`.
      - Sets `wishlistReminder: isAdmin ? computeWishlistReminderMeta(g.wishlistReminderLastSentAt, options?.now ?? new Date()) : null`.
  - `ports/group-repository.ts`:
    - Update `findGroupDetail(groupId: string, uid: string, now?: Date): Promise<FindGroupDetailResult>`.
  - `application/group-lifecycle-use-cases.ts` & `http/groups-route.ts`:
    - Pass `clock: Clock` into `getGroupDetail` and forward `clock.now()` to `groupRepository.findGroupDetail(groupId, authUser.uid, clock.now())`.
  - `firestore-group-repository.ts`:
    - `createGroup`: include `wishlistReminderLastSentAt: null` on the new group document; pass `{ publishedWishlistUids: new Set(), now: i.now }` to `toGroupDetail`.
    - `findGroupDetail`: when `caller.role === 'ADMIN'`, fetch `ref.collection(C.wishlists).get()` in parallel with `members` and `draw` and build `publishedWishlistUids = new Set(wSnap.docs.filter((d) => M.hasPublishedWishlistDoc(d.data())).map((d) => d.id))`. When `caller.role !== 'ADMIN'`, do **not** read `wishlists` at all and pass `publishedWishlistUids: null`. Pass `now` to `toGroupDetail`.
    - `updateGroup`: read `tx.get(ref.collection(C.wishlists))` inside the Admin transaction in parallel with `members` (and `draw`), build `publishedWishlistUids`, and pass `{ publishedWishlistUids, now }` to `toGroupDetail`.
  - `firestore-group-invite-member-ops.ts`:
    - `updateMemberLabel`: read `tx.get(ref.collection(C.wishlists).doc(input.targetUid))` in parallel with `tx.get(mRef)`, compute `hasWishlist = existing.isParticipating ? M.hasPublishedWishlistDoc(snapData(wSnap)) : null`, and pass `hasWishlist` to `M.toGroupMember(...)` in both the idempotent no-op branch and the update branch.
- **Wishlist Reminder Port, Adapter & Use Case:**
  - **Port (`backend/src/ports/wishlist-reminder-repository.ts`):**
    ```ts
    export interface ReserveWishlistReminderInput {
      readonly groupId: string;
      readonly actorUid: string;
      readonly now: Date;
    }
    export type ReserveWishlistReminderResult =
      | {
          readonly kind: 'none-missing';
          readonly groupId: string;
          readonly lastSentAt: string | null;
        }
      | {
          readonly kind: 'reserved';
          readonly groupId: string;
          readonly groupName: string;
          readonly missingUids: readonly string[];
          readonly previousLastSentAt: string | null;
          readonly stampedAtIso: string;
        };
    export interface WishlistReminderRecipient {
      readonly uid: string;
      readonly email: string;
      readonly locale: S.Locale;
    }
    export interface WishlistReminderRepository {
      reserveWishlistReminderBatch(
        input: ReserveWishlistReminderInput,
      ): Promise<ReserveWishlistReminderResult>;
      resolveReminderRecipients(uids: readonly string[]): Promise<readonly WishlistReminderRecipient[]>;
      rollbackWishlistReminderCooldown(
        groupId: string,
        expectedStampedAtIso: string,
        previousLastSentAt: string | null,
        now: Date,
      ): Promise<void>;
    }
    ```
  - **Firestore Adapter (`backend/src/adapters/firestore-wishlist-reminder-repository.ts`):**
    - `reserveWishlistReminderBatch`: single `firestore.runTransaction`:
      1. Read `groupRef` -> missing throws `notFoundError()`.
      2. Parse `group`; `group.adminUid !== input.actorUid` throws `forbiddenError()`.
      3. `group.status === 'ARCHIVED'` throws `groupArchivedError()`.
      4. Cooldown check: if `group.wishlistReminderLastSentAt !== null`:
         - `cooldownEndMs = Date.parse(group.wishlistReminderLastSentAt) + S.WISHLIST_REMINDER_COOLDOWN_MS`.
         - If `input.now.getTime() < cooldownEndMs`: compute `retryAfterSeconds = Math.ceil((cooldownEndMs - input.now.getTime()) / MS_PER_SECOND)` and throw `E.wishlistReminderCooldownError(new Date(cooldownEndMs).toISOString(), retryAfterSeconds)`.
      5. In parallel inside the tx, read `tx.get(groupRef.collection(C.members).where('isParticipating', '==', true))` and `tx.get(groupRef.collection(C.wishlists))`.
      6. Build `publishedUids = new Set(wSnap.docs.filter((d) => M.hasPublishedWishlistDoc(d.data())).map((d) => d.id))`.
      7. Collect `missingUids = mSnap.docs.map((d) => M.parseStoredMember(d.data()).uid).filter((uid) => !publishedUids.has(uid))`.
      8. If `missingUids.length === 0`: return `{ kind: 'none-missing', groupId: group.id, lastSentAt: group.wishlistReminderLastSentAt }` (zero writes, zero audit event).
      9. Otherwise: `ts = Timestamp.fromDate(input.now)`, `tx.update(groupRef, { wishlistReminderLastSentAt: ts, updatedAt: ts })`, `M.queueAuditEvent(tx, groupRef, group.id, 'WISHLIST_REMINDER_SENT', input.actorUid, { recipientCount: missingUids.length }, input.now)`, return `{ kind: 'reserved', groupId: group.id, groupName: group.name, missingUids, previousLastSentAt: group.wishlistReminderLastSentAt, stampedAtIso: input.now.toISOString() }`.
    - `resolveReminderRecipients`: if `uids.length === 0` return `[]`; fetch via `firestore.getAll(...uids.map((uid) => usersCol.doc(uid)))`, validate `email` via `S.NormalizedEmailAddressSchema.safeParse` and `locale` via `S.LocaleSchema.safeParse` (defaulting to `S.DEFAULT_LOCALE`), skipping docs with missing/invalid email.
    - `rollbackWishlistReminderCooldown`: `firestore.runTransaction` reading `groupRef`; if group exists and `group.wishlistReminderLastSentAt === expectedStampedAtIso`, updates `{ wishlistReminderLastSentAt: previousLastSentAt !== null ? Timestamp.fromDate(new Date(previousLastSentAt)) : null, updatedAt: Timestamp.fromDate(now) }`.
  - **Use Case (`backend/src/application/wishlist-reminder-use-cases.ts`):**
    - `sendGroupWishlistReminders(params)`:
      1. Consume inbound rate-limit token on key `wishlist-reminders:${authUser.uid}:${groupId}` with `(WISHLIST_REMINDER_RATE_LIMIT_MAX, WISHLIST_REMINDER_RATE_LIMIT_WINDOW_MS)` -> `429 RATE_LIMITED` on reject.
      2. Call `wishlistReminderRepository.reserveWishlistReminderBatch({ groupId, actorUid: authUser.uid, now })`.
      3. If `reserved.kind === 'none-missing'`: validate & return `{ attemptedCount: 0, sentCount: 0, failedCount: 0, lastSentAt: reserved.lastSentAt, nextAvailableAt: null }`.
      4. Call `resolveReminderRecipients(reserved.missingUids)`.
      5. If `recipients.length === 0`: best-effort rollback cooldown (catching & logging `{ groupId, errorName }` only), validate & return `{ attemptedCount: 0, sentCount: 0, failedCount: 0, lastSentAt: reserved.previousLastSentAt, nextAvailableAt: null }`.
      6. Build `groupUrl = buildGroupUrl(params.appBaseUrl, reserved.groupId)` and dispatch via `dispatchBoundedEmailBatch(recipients, ...)` using `S.renderWishlistReminderEmail({ locale: r.locale, groupName: reserved.groupName, groupUrl })`, `category: 'WISHLIST_REMINDER'`, and idempotency key `wishlist-reminder:${reserved.groupId}:${now.getTime()}:${hashIdempotencyComponent(r.uid)}`.
      7. Log `{ groupId: reserved.groupId, category: 'WISHLIST_REMINDER', ...summary }` (zero PII).
      8. If `summary.deliveredCount === 0 && summary.attemptedCount > 0`: best-effort rollback cooldown and `throw wishlistReminderDeliveryFailedError()`.
      9. Compute `nextAvailableAt = new Date(now.getTime() + S.WISHLIST_REMINDER_COOLDOWN_MS).toISOString()` and return `assertResponseSchema(S.SendWishlistRemindersResponseSchema, { attemptedCount: summary.attemptedCount, sentCount: summary.deliveredCount, failedCount: summary.failedCount, lastSentAt: reserved.stampedAtIso, nextAvailableAt }, 'send wishlist reminders')`.
- **Route & Server Wiring (`backend/src/http/wishlists-route.ts`, `backend/src/http/build-server.ts`, `backend/src/index.ts`):**
  - `wishlists-route.ts`:
    - Extend `WishlistsRouteDependencies` with `appBaseUrl`, `wishlistReminderRepository`, `notificationSender`, `rateLimiter`.
    - Register `POST ${basePath}/reminders` with `preHandler = [createRequireAuthenticatedUser(d.tokenVerifier), requireVerifiedEmail]`:
      - Validate `GroupIdParamsSchema.parse(req.params)` and `EMPTY_BODY_SCHEMA.parse(req.body === undefined ? {} : req.body)`.
      - Call `sendGroupWishlistReminders({ ...d, authUser: requireAuthUser(req), groupId, logger: req.log })`.
      - Return `sendJson(reply, HTTP_OK, res, CACHE_NO_STORE)`.
  - `build-server.ts`:
    - Add `UNCONFIGURED_WISHLIST_REMINDER_REPOSITORY`, `ServerDependencies.wishlistReminderRepository`, Fastify decoration `wishlistReminderRepository`, and pass `{ appBaseUrl, wishlistReminderRepository, notificationSender, rateLimiter }` into `registerWishlistRoutes`.
  - `index.ts`:
    - Instantiate `wishlistReminderRepository: new FirestoreWishlistReminderRepository(firestore)` and pass to `buildServer`.

### 3.3 Web Frontend (`web/` — `@ssanta/web`)

- **API Client (`web/src/adapters/wishlist-qa-client.ts` & `web/src/adapters/groups-client.ts`):**
  - Add `sendWishlistReminders(groupId: string, signal?: AbortSignal): Promise<S.SendWishlistRemindersResponse>` on `WishlistQaApiClient` (inherited by `GroupsApiClient`):
    - Calls `json('POST', groupPath(groupId) + '/wishlists/reminders', S.SendWishlistRemindersResponseSchema, signal)`.
- **Wishlist State Normalization (`web/src/state/use-group-wishlists.ts`):**
  - Helper `normalizeOwnWishlist = (w: S.OwnWishlist | null): S.OwnWishlist | null => (w !== null && w.items.length > 0 ? w : null)`.
  - In `useWishlistSaveAction`: update `ownWishlist: normalizeOwnWishlist(wishlist)` when `putMyWishlist` resolves, and call `refs.current.onSaved?.(wishlist)` so callers can read `wishlist.items.length > 0` to sync `hasWishlist`.
  - In `useWishlistFetcher`: update `ownWishlist: normalizeOwnWishlist(res.ownWishlist)` on `getGroupWishlists` completion, and invoke optional `onOwnWishlistSynced?.(nextOwn !== null)` (so if an Admin toggles `isParticipating` from `false` back to `true` and their preserved wishlist reloads, their own `hasWishlist` pill syncs accurately!).
- **Group Detail State (`web/src/state/use-group-detail.ts`):**
  - Add `sendingWishlistReminders: boolean` to `LiveRefs` (reset on `groupId` change).
  - Export `SendWishlistRemindersActionResult`:
    ```ts
    export type SendWishlistRemindersActionResult =
      | ({ readonly ok: true } & S.SendWishlistRemindersResponse)
      | {
          readonly ok: false;
          readonly errorKey: S.I18nMessageKey;
          readonly code?: S.ApiErrorCode;
          readonly nextAvailableAt?: string;
          readonly retryAfterSeconds?: number;
        };
    ```
  - Add `useWishlistReminderAction(id, c, liveRef, setSnap)` mirroring `useInviteEmailAction`:
    - Render-time reset when `trackedId !== id`.
    - Synchronous `liveRef.current.sendingWishlistReminders` guard (also checks `liveRef.current.busy`).
    - Calls `c.sendWishlistReminders(id)`; on `200 OK`, patches `group.wishlistReminder = { lastSentAt: res.lastSentAt, nextAvailableAt: res.nextAvailableAt }` if `isCurrent()`.
    - On `ApiClientError` with `code === 'WISHLIST_REMINDER_COOLDOWN'`: extracts `const raw = e.details?.['nextAvailableAt']` and validates `const nextAvailableAt = typeof raw === 'string' && Number.isFinite(Date.parse(raw)) ? raw : undefined`. Whenever `nextAvailableAt !== undefined`, checks **`if (isCurrent())`** before calling `setSnap(...)` to patch `group.wishlistReminder = { lastSentAt: prev.group.wishlistReminder?.lastSentAt ?? null, nextAvailableAt }` so a stale error from a prior group never clobbers the active group's state and valid server cooldown truth updates immediately.
  - Add `applyOwnWishlistSaved(hasWishlist: boolean): void` callback in `useDetailActions`:
    - Patches `prev.group.members` for `m.uid === prev.group.currentUser.uid` ONLY when `prev.group.currentUser.role === 'ADMIN' && prev.group.currentUser.isParticipating` (no-op otherwise, preserving reference stability when unchanged).
  - In `updateAdminParticipation` local updater: when `p === false`, set `hasWishlist: null` on the Admin's member row; when `p === true` (`false -> true`), keep `hasWishlist: null` until `onOwnWishlistSynced` resolves with authoritative state (avoiding a transient amber `"No wishlist"` flash for an Admin who already has a preserved wishlist).
- **Route Wiring (`web/src/routes/group-routes.tsx`):**
  - In `useGroupDetailModules`: pass object-literal callbacks `onWishlistSaved: useCallback((w) => detail.applyOwnWishlistSaved(w.items.length > 0), [detail.applyOwnWishlistSaved])` and `onOwnWishlistSynced: detail.applyOwnWishlistSaved` inside `useGroupWishlists({ ... })`.
- **Member List Badge (`web/src/ui/GroupMemberList.tsx`):**
  - Define compact pill styles matching existing badges:
    - `WL_READY`: `PILL` + `' border border-emerald-200 bg-emerald-50 text-emerald-900'`
    - `WL_MISSING`: `PILL` + `' border border-amber-200 bg-amber-50 text-amber-900'`
  - Extract a dedicated **`MemberWishlistStatusPill`** component (keeping `MemberListRow` strictly `< 100` physical lines) rendered inside `MemberListRow`'s badge row (`flex flex-wrap items-center gap-1.5`):
    ```tsx
    function MemberWishlistStatusPill({
      uid,
      hasWishlist,
      t,
    }: {
      readonly uid: string;
      readonly hasWishlist: boolean;
      readonly t: TranslateFn;
    }): ReactElement {
      return (
        <span
          data-testid={`member-wishlist-status-${uid}`}
          className={hasWishlist ? WL_READY : WL_MISSING}
        >
          {t(hasWishlist ? 'wishlists.statusReady' : 'wishlists.statusMissing')}
        </span>
      );
    }
    ```
    Rendered only when `adminV && m.isParticipating && m.hasWishlist !== null`.
- **Admin Wishlist Reminder Panel (`web/src/ui/GroupWishlistReminderPanel.tsx` & `web/src/ui/GroupDetailPage.tsx`):**
  - Create cohesive `GroupWishlistReminderPanel.tsx` (`< 100` lines per function):
    - Props: `group: GroupDetail`, `isBusy: boolean`, `isSending: boolean`, `onSendReminders: () => Promise<SendWishlistRemindersActionResult>`, `locale: Locale`, `t: TranslateFn`, `nowMs?: number` (optional deterministic clock override defaulting to `Date.now()` for cooldown boundary rendering and unit tests).
    - Root card class includes `expanded:col-span-2` so it spans cleanly across both columns inside `GroupAdminControlsSection`'s 2-column `expanded:grid-cols-2` layout.
    - Tracks per-group feedback state `{ groupId, feedback }` (reset automatically at render time when `group.id` changes, matching `GroupMemberList`).
    - Computes:
      - `participatingCount = group.members.filter((m) => m.isParticipating).length`
      - `missingCount = group.members.filter((m) => m.isParticipating && m.hasWishlist === false).length`
      - `nextAvailableAt = group.wishlistReminder?.nextAvailableAt ?? null`
      - `effectiveNowMs = nowMs ?? Date.now()`
      - `isCooldownActive = nextAvailableAt !== null && Date.parse(nextAvailableAt) > effectiveNowMs`
      - `isArchived = group.status === 'ARCHIVED'`
      - `canSend = !isArchived && !isBusy && !isSending && missingCount > 0 && !isCooldownActive`
    - Renders localized heading, subtitle, missing/all-ready summary, active cooldown or last-sent timestamp (`formatIsoTimestamp(..., locale)`), archived notice if archived, feedback alert/status banner (success / partial / none-needed / error), and `"Send wishlist reminder"` button (`min-h-12 medium:min-h-9`).
  - In `GroupDetailPage.tsx`:
    - Render `<GroupWishlistReminderPanel ... />` inside `GroupAdminControlsSection`'s grid (Admin-only, automatically hidden for regular members), using clean helper decomposition so `GroupDetailPage` stays strictly `< 100` physical lines.

### 3.4 Firebase Rules, Indexes & Emulator Config (`firebase/`)

- **Firestore Security Rules (`firebase/firestore.rules`):** No changes required. Global default-deny (`allow read, write: if false`) already blocks all direct client SDK reads/writes on `groups`, `members`, `wishlists`, `wishlistDigests`, `users`, and `auditEvents`.
- **Composite Indexes (`firebase/firestore.indexes.json`):** No changes required. All queries in `FirestoreWishlistReminderRepository` (`members.where('isParticipating', '==', true)` and direct `wishlists` collection scan) use single-field built-in indexes only.

### 3.5 Infrastructure & Deployment (`infra/`)

- No new environment variables, secrets, Cloud Run config changes, or Dockerfile updates required.

## 4. Testing Strategy

- **Shared Unit Tests (`shared/tests/`):**
  - Constants & enums: `WISHLIST_REMINDER_COOLDOWN_MS === 86_400_000`, `WISHLIST_REMINDER_COOLDOWN_HOURS === 24`, `WISHLIST_REMINDER_RATE_LIMIT_MAX === 5`, `WISHLIST_REMINDER_RATE_LIMIT_WINDOW_MS === 600_000`, `'WISHLIST_REMINDER_SENT'` in `AUDIT_EVENT_TYPES`, `'WISHLIST_REMINDER'` in `NOTIFICATION_KINDS`, `'WISHLIST_REMINDER_COOLDOWN'` in `API_ERROR_CODES`.
  - Schemas: `GroupMemberSchema` (`hasWishlist: true | false | null`, rejects missing/non-boolean), `GroupDetailSchema` (`wishlistReminder` object vs `null`), `SendWishlistRemindersResponseSchema` validation & `.strict()` rejection.
  - Email template (`email-templates.test.ts`): `renderWishlistReminderEmail` for both `en` and `ru`, HTML escaping (`<script>` in `groupName`), control-char stripping, invalid CTA URL throws `RangeError`, and negative assertion that no assignment/match text appears.
  - i18n parity (`i18n.test.ts`): all 23 new `en.json` / `ru.json` keys exist, match identically, and are non-empty.
- **Backend Unit, Repository & HTTP API Contract Tests (`backend/tests/`):**
  - **Empty-Wishlist Invariant (`wishlists-qa-api.test.ts`, `firestore-wishlist-repository.test.ts`, `firestore-draw-repository.test.ts`):**
    - `PUT /wishlists/me` with `items: []` when no wishlist exists -> `400 VALIDATION_ERROR` (`errors.wishlistEmptyNotAllowed`, `details.fields[0].path === 'items'`), zero Firestore doc created.
    - `PUT /wishlists/me` with `items: []` when a legacy 0-item doc exists -> `400 VALIDATION_ERROR` (`errors.wishlistEmptyNotAllowed`).
    - `PUT /wishlists/me` with `items: []` when a 1+-item wishlist exists -> `200 OK` `{ ownerUid, visibility, items: [], updatedAt }`, Firestore wishlist doc is **deleted**, and any `PENDING` `wishlistDigest` for `(activeDrawId, callerUid)` transitions to `CANCELLED` (while `SENT` digests are untouched).
    - `GET /wishlists` treats legacy 0-item docs as `ownWishlist: null` and excludes them from `otherWishlists` (even for `EVERYONE` or assigned giftee).
    - `GET /my-assignment` treats legacy 0-item giftee wishlist doc as `gifteeWishlistSummary: null`.
  - **Admin-Only `hasWishlist` & `wishlistReminder` Secrecy (`groups-api.test.ts`, `member-labels-api.test.ts`, `firestore-group-repository.test.ts`):**
    - Non-Admin `GET /groups/:groupId`: every member has `hasWishlist: null`, `wishlistReminder: null`, and spy/assertion confirms Firestore `wishlists` subcollection was **never** read!
    - Admin `GET /groups/:groupId`: participating member with 1+ items (`SANTA_ONLY` or `EVERYONE`) -> `hasWishlist: true`; participating member with no doc or legacy 0-item doc -> `hasWishlist: false`; non-participating Admin -> `hasWishlist: null`; `wishlistReminder` shows active `nextAvailableAt` within 24h and `null` once `now >= lastSentAt + 24h`.
    - `POST /groups`: participating Admin has `hasWishlist: false`; non-participating Admin has `hasWishlist: null`; `wishlistReminder: { lastSentAt: null, nextAvailableAt: null }`.
    - `PATCH /groups/:groupId` & `PATCH /groups/:groupId/members/:memberUid/label`: preserve accurate `hasWishlist` (and `wishlistReminder` on `updateGroup`).
    - Legacy group doc lacking `wishlistReminderLastSentAt` deserializes cleanly to `null`.
  - **Wishlist Reminders Endpoint & Repository (`wishlist-reminders-api.test.ts`, `firestore-wishlist-reminder-repository.test.ts`):**
    - Auth/authz/state: `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `404 NOT_FOUND` (missing group), `403 FORBIDDEN` (regular member or non-member), `409 GROUP_ARCHIVED`, `400 VALIDATION_ERROR` on unexpected body fields, `429 RATE_LIMITED` on exceeding `5 / 10 min`.
    - Works in `OPEN`, `DRAWN`, and `REDRAW_REQUIRED` states.
    - Sends localized `WISHLIST_REMINDER` emails (`en` & `ru` per recipient's `users/{uid}.locale`) **only** to participating members missing a wishlist (excluding members with published wishlists and non-participating members), with deterministic idempotency keys and zero assignment info.
    - Emits `WISHLIST_REMINDER_SENT` audit event containing strictly `{ recipientCount }` (zero PII) and `Cache-Control: no-store`.
    - Enforces 24-hour cooldown: second call at `t + 23h59m` returns `429 WISHLIST_REMINDER_COOLDOWN` with `Retry-After` header and `details.nextAvailableAt`; call at `t + 24h` succeeds!
    - Zero missing wishlists (`missingUids.length === 0`): returns `200 OK` `{ attemptedCount: 0, sentCount: 0, failedCount: 0, lastSentAt, nextAvailableAt: null }`, does **not** stamp cooldown, does **not** write audit event, and sends zero emails.
    - Partial failure (`sentCount > 0, failedCount > 0`): returns `200 OK` with counts and keeps 24h cooldown active.
    - Total failure (`attemptedCount > 0, deliveredCount === 0`): conditionally rolls back `wishlistReminderLastSentAt` to `previousLastSentAt` (only if still equal to stamped `now`) and returns `500 INTERNAL_ERROR` (`errors.wishlistReminderDeliveryFailed`), allowing retry!
    - Pino log redaction test confirms `'missingUids'` is redacted and reminder logs emit zero PII.
- **Web Unit, Hook & Component Tests (`web/tests/`):**
  - `wishlist-qa-client.test.ts` / `groups-client.test.ts`: `POST /api/v1/groups/:groupId/wishlists/reminders` request/response contract.
  - `wishlist-qa-hooks.test.tsx`: `useGroupWishlists` normalizes `items: []` response from `putMyWishlist` to `ownWishlist: null` and invokes `onWishlistSaved(wishlist)`.
  - `use-group-detail.test.tsx`: `sendWishlistReminders` success, partial delivery, `429 WISHLIST_REMINDER_COOLDOWN` syncing `nextAvailableAt`, in-flight double-submit guard, group-switch stale-response guard, and `applyOwnWishlistSaved(true/false)` patching only a participating Admin's row.
  - `GroupDetailComponents.test.tsx`: `GroupMemberList` shows emerald `Wishlist ready` / amber `No wishlist` pills strictly for Admins on participating members, hides pills for non-Admins and non-participating members.
  - `GroupWishlistReminderPanel.test.tsx`: renders missing count (singular/plural), all-ready state, no-participants state, active cooldown notice with localized formatted timestamp, archived disabled state, full success / partial success / none-needed / error banners, button disabled conditions, and `en` / `ru` localization.
  - `GroupDetailPage.test.tsx` / `GroupDetailWishlistsQa.test.tsx`: end-to-end UI sync verifying that when a participating Admin adds their first wishlist item or removes their last item, their own badge in `GroupMemberList` and the missing count in `GroupWishlistReminderPanel` update immediately with zero extra `GET` requests.

## 5. Planned Commit & Stacked PR Plan

Every PR in the stack stays comfortably under **750 hand-written non-`.md` changed lines**, compiles cleanly across all workspaces (`shared`, `backend`, `web`), and passes 100% of automated tests independently (`master <- PR 1 <- PR 2 <- PR 3 <- PR 4 <- PR 5`):

| Stack PR | Conventional Commit / Scope | Primary Files | Est. Hand-Written Non-`.md` Lines |
| --- | --- | --- | --- |
| **Docs (direct to `master`)** | `docs(features): author Feature 010 admin wishlist status & reminders spec, plan & sync architecture docs` | `docs/features/010-admin-wishlist-status-and-reminders/{spec,plan}.md`, `docs/features/README.md`, `docs/architecture/{api-contract,data-model}.md`, `docs/product/roadmap.md` | Docs only |
| **PR 1 (`shared`)** | `feat(shared): add hasWishlist, wishlist reminder contracts, cooldown constants, email template & en/ru i18n keys` | `shared/src/domain/{constants,enums,email-templates}.ts`, `shared/src/contracts/{common,member,group,notifications}.ts`, `shared/src/i18n/locales/{en,ru}.json`, `shared/tests/*`, minimal compile-blocking `hasWishlist` / `wishlistReminder` defaults in `backend/` and `web/tests/`, `shared/{README.md,docs/architecture.md}` *(if needed)* | ~380–520 |
| **PR 2 (`backend` part 1)** | `feat(backend): enforce empty-wishlist invariant and admin-only hasWishlist & cooldown metadata` | `backend/src/application/{app-error,group-lifecycle-use-cases}.ts`, `backend/src/ports/group-repository.ts`, `backend/src/adapters/{firestore-group-mappers,firestore-group-repository,firestore-group-invite-member-ops,firestore-wishlist-repository,firestore-draw-repository}.ts`, `backend/src/http/groups-route.ts`, `backend/tests/support/in-memory-{group,wishlist}-repository.ts`, `backend/tests/{wishlists-qa-api,firestore-wishlist-repository,firestore-draw-repository,groups-api,member-labels-api,firestore-group-repository}.test.ts` | ~420–560 |
| **PR 3 (`backend` part 2)** | `feat(backend): add 24h-cooldown wishlist reminders endpoint, repository, use case & log redaction` | `backend/src/application/{app-error,wishlist-reminder-use-cases}.ts`, `backend/src/ports/wishlist-reminder-repository.ts`, `backend/src/adapters/firestore-wishlist-reminder-repository.ts`, `backend/src/http/{wishlists-route,build-server}.ts`, `backend/src/index.ts`, `backend/src/config/logger.ts`, `backend/tests/support/in-memory-wishlist-reminder-repository.ts`, `backend/tests/{wishlist-reminders-api,firestore-wishlist-reminder-repository,logger-redaction}.test.ts`, `backend/{README.md,docs/architecture.md}` | ~460–600 |
| **PR 4 (`web` part 1)** | `feat(web): normalize empty wishlists, live-sync admin wishlist status & render MemberWishlistStatusPill` | `web/src/state/{use-group-wishlists,use-group-detail}.ts`, `web/src/routes/group-routes.tsx`, `web/src/ui/GroupMemberList.tsx`, `web/tests/{wishlist-qa-hooks,use-group-detail,GroupDetailComponents,GroupDetailWishlistsQa}.test.tsx` | ~300–450 |
| **PR 5 (`web` part 2)** | `feat(web): add wishlist reminders client, useWishlistReminderAction & GroupWishlistReminderPanel` | `web/src/adapters/wishlist-qa-client.ts`, `web/src/state/use-group-detail.ts`, `web/src/ui/{GroupWishlistReminderPanel,GroupDetailPage}.tsx`, `web/tests/{wishlist-qa-client,use-group-detail,GroupWishlistReminderPanel,GroupDetailPage}.test.{ts,tsx}`, `web/{README.md,docs/architecture.md}`, `docs/features/010-admin-wishlist-status-and-reminders/{spec,plan}.md`, `docs/features/README.md`, `docs/product/roadmap.md`, `docs/changelog/YYYY-MM-DD_HHMM-implement-feature-010-admin-wishlist-status-and-reminders.md` | ~380–540 |

## 6. Risks & Open Questions

- **Risk 1 — Monorepo Compile Breakage When Adding Required `hasWishlist` and `wishlistReminder` to Shared Schemas:**
  - *Mitigation:* PR 1 updates `GroupMemberSchema` and `GroupDetailSchema` alongside minimal compile-blocking defaults in `backend/` mappers, in-memory test repos, and `web/tests/` fixtures within the same PR (comfortably `< 750` lines), ensuring every commit in the 5-PR stack compiles and passes all workspace checks cleanly.
- **Risk 2 — Accidental `SANTA_ONLY` Leakage to Non-Admin Members:**
  - *Mitigation:* `FirestoreGroupRepository.findGroupDetail` skips reading the `wishlists` subcollection completely whenever `caller.role !== 'ADMIN'`, and `toGroupDetail` forces `hasWishlist: null` and `wishlistReminder: null` for non-Admins. Dedicated negative backend and web tests verify both the HTTP payload and the absence of any `wishlists` read for non-Admins.
- **Risk 3 — Stale `PENDING` Wishlist Digest Sent After User Deletes Last Item:**
  - *Mitigation:* `FirestoreWishlistRepository.putMyWishlist` reads `wishlistDigests/{activeDrawId}_{callerUid}` inside the same transaction when `input.items.length === 0 && existingItems.length > 0`, deleting `wishlists/{uid}` and transitioning any `PENDING` digest to `CANCELLED` atomically.
- **Risk 4 — Diff Size Exceeding 750 Hand-Written Non-`.md` Lines Per PR:**
  - *Mitigation:* Feature `010` is explicitly partitioned upfront into a **5-PR stack** (`PR 1` shared contracts/i18n, `PR 2` backend empty-wishlist invariant & Admin `hasWishlist`/`wishlistReminder`, `PR 3` backend reminder endpoint/repo/use-case/redaction, `PR 4` web wishlist normalization & `MemberWishlistStatusPill`, `PR 5` web reminder client/hook/`GroupWishlistReminderPanel` & completion changelog), keeping every PR comfortably under `< 750` hand-written lines and focused on a single cohesive reviewable unit.
- **Risk 5 — Concurrent Reminder Requests & Cooldown Rollback Race:**
  - *Mitigation:* Cooldown reservation runs inside a single Firestore transaction on `groups/{groupId}`, so concurrent requests serialize and only one passes the 24-hour gate. Total-failure rollback runs in a conditional transaction that checks `group.wishlistReminderLastSentAt === expectedStampedAtIso` before restoring `previousLastSentAt`, ensuring it can never overwrite a later timestamp.
- **Open Questions:** None — all storage invariants, privacy rules, cooldown/rollback semantics, i18n keys, UI states, and PR-slicing decisions are locked in [spec.md](spec.md).
