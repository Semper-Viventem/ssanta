# Feature Specification: 010 — Admin Wishlist Status Indicator, Empty-Wishlist Blocking & 24-Hour Cooldown Wishlist Reminders

- **Status:** Implemented
- **Related Product Requirements:** `PR-2`, `PR-6`, `PR-8`, `A-4`, `A-6`, `A-12`, `A-13`, `A-16` (from [docs/product/requirements.md](../../product/requirements.md))
- **Target Milestone:** `M7` *(Post-v1 Enhancement)*
- **Technical Plan:** [plan.md](plan.md)

## 1. Problem Statement & User Value

In **Secret Santa (`ssanta`)**, Secret Santas rely heavily on their assigned recipient's wishlist to choose a thoughtful gift. Today, group organizers face three friction points:

1. **Zero Visibility Into Wishlist Readiness:** Because participants can mark wishlists as `SANTA_ONLY` (private to their Secret Santa), the group Admin has no way to tell who has filled out a wishlist and who still needs a nudge — without compromising the privacy of `SANTA_ONLY` wishlists.
2. **Empty Wishlists Polluting Storage & Status:** Previously, `PUT /api/v1/groups/:groupId/wishlists/me` accepted `items: []` even when creating a brand-new wishlist or removing the last item, persisting an empty `groups/{groupId}/wishlists/{uid}` document. An empty wishlist gives a Secret Santa zero gift ideas and would falsely mark a member as having a wishlist ready.
3. **Manual Off-Platform Chasing:** Admins currently have to message participants individually outside the app to remind them to fill out their wishlists, risking awkwardness, missed participants, or spamming people who already added gift ideas.

Feature `010` solves all three problems while strictly upholding **privacy-by-design** and **secrecy-by-design**:

1. **Empty Wishlist == No Wishlist Invariant:** A wishlist counts as published **if and only if** `groups/{groupId}/wishlists/{uid}` exists **and** `items.length > 0`. Direct API attempts to publish an empty wishlist when none exists are rejected with `400 VALIDATION_ERROR` (`errors.wishlistEmptyNotAllowed`). Removing the last gift idea from an existing published wishlist atomically deletes the Firestore wishlist document and cancels any `PENDING` wishlist digest for that round. Any legacy 0-item documents are treated identically to no wishlist across all reads.
2. **Admin-Only Wishlist Status Indicator (`hasWishlist`):** Group Admins see a clean, strictly boolean **Wishlist ready** vs. **No wishlist** pill on each participating member row in `GroupMemberList`. Non-Admin members receive `hasWishlist: null` on every member row (and the backend never even reads the `wishlists` subcollection for non-Admins), ensuring `SANTA_ONLY` wishlist existence is never leaked to peers. Even for Admins, `hasWishlist` is strictly boolean — never revealing visibility (`SANTA_ONLY` vs. `EVERYONE`), item count, or item contents.
3. **One-Click Admin Wishlist Reminders With 24-Hour Cooldown:** Inside the Admin Controls section of `GroupDetailPage`, Admins get a dedicated **Wishlist reminders** panel showing how many participating members still lack a wishlist and a **"Send wishlist reminder"** action (`POST /api/v1/groups/:groupId/wishlists/reminders`). The backend transactionally enforces a strict **24-hour (1-day) per-group cooldown** (plus an inbound rate limit of `5` requests per `10` minutes), emails **only** participating members without a published wishlist in each recipient's preferred locale (`en` / `ru`) with zero assignment data, avoids burning the cooldown when nobody is missing a wishlist, and rolls back the cooldown stamp if 100% of attempted deliveries fail.

## 2. User Stories

- As a **group Admin**, I want to see at a glance in the member list which participating members already have a wishlist and which do not, without seeing private `SANTA_ONLY` wishlist contents or visibility settings, so I can prepare the exchange smoothly.
- As a **group Admin**, I want to send a single localized email reminder to all participating members who have not yet added any gift ideas — limited to at most once every 24 hours — so participants are gently nudged without getting spammed.
- As a **group participant**, I want removing my last wishlist item to cleanly clear my wishlist (and prevent publishing an empty wishlist) so my Secret Santa and the Admin never think I have gift ideas ready when my list is empty.
- As a **group participant with a `SANTA_ONLY` wishlist**, I want regular group members never to learn whether I created a private wishlist, and I want the Admin to see only a binary ready/missing indicator without visibility or item details.

## 3. Functional Requirements & Acceptance Criteria

- [ ] **AC-1 (Empty Wishlist == No Wishlist Storage & API Invariant):**
  - A member is considered to have a published wishlist **iff** `groups/{groupId}/wishlists/{uid}` exists **and** `items.length > 0`.
  - **`PUT /api/v1/groups/:groupId/wishlists/me`:**
    - If `input.items.length === 0` **and** no existing wishlist document has `items.length > 0` (`wRaw === undefined` or legacy 0-item document with `existingItems.length === 0`): reject with **`400 VALIDATION_ERROR`**, `messageKey: 'errors.wishlistEmptyNotAllowed'`, `details: { fields: [{ path: 'items', messageKey: 'errors.wishlistEmptyNotAllowed' }] }`. Never write a 0-item wishlist document.
    - If `input.items.length === 0` **and** an existing wishlist document had `existingItems.length > 0` (the member is removing their final gift idea): atomically **`tx.delete(wishlistRef)`** so zero empty wishlist documents persist in Firestore, **and** if `group.activeDrawId !== null` and a `wishlistDigests/{activeDrawId}_{callerUid}` document exists with `status === 'PENDING'`, atomically update it to `status: 'CANCELLED'` (`updatedAt: now`). Return HTTP **`200 OK`** (`Cache-Control: no-store`) with the backward-compatible `OwnWishlist` DTO `{ ownerUid: callerUid, visibility: input.visibility, items: [], updatedAt: nowIso }`.
    - If `input.items.length > 0`: existing upsert and debounced `wishlistDigest` scheduling behavior remains unchanged.
  - **`GET /api/v1/groups/:groupId/wishlists` (`listWishlists`):**
    - Any legacy Firestore wishlist document with `items.length === 0` is treated identically to a missing document: `ownWishlist` is returned as `null`, and the document is excluded from `otherWishlists` (regardless of `visibility` or `isAssignedGiftee`).
  - **`GET /api/v1/groups/:groupId/my-assignment` (`getMyAssignment`):**
    - Any legacy Firestore wishlist document for the assigned giftee with `items.length === 0` is treated identically to a missing document: `gifteeWishlistSummary` is returned as `null`.
  - **Web Normalization (`useGroupWishlists`):**
    - Whenever `putMyWishlist` resolves with `wishlist.items.length === 0`, `useGroupWishlists` normalizes `ownWishlist` state to `null` (so `MyWishlistCard` returns to its empty state and subsequent visibility radio changes remain local until an item is added), while still invoking `onWishlistSaved?.(wishlist)` so sibling state updates live.
    - Defensively normalizes `getGroupWishlists` responses with `ownWishlist.items.length === 0` to `ownWishlist: null`.

- [ ] **AC-2 (Admin-Only Wishlist Status Indicator — `hasWishlist`):**
  - `@ssanta/shared` adds `hasWishlist: z.boolean().nullable()` to `GroupMemberSchema` (`shared/src/contracts/member.ts`).
  - **Server-Enforced Secrecy & Privacy Matrix:**
    - When `caller.role !== 'ADMIN'` (any regular `MEMBER`): `hasWishlist` is strictly **`null`** for **every** member in `GroupDetail.members`. `FirestoreGroupRepository.findGroupDetail` does **not** query the `wishlists` subcollection for non-Admin callers.
    - When `caller.role === 'ADMIN'`:
      - For any non-participating member (`isParticipating === false`): `hasWishlist` is strictly **`null`**.
      - For any participating member (`isParticipating === true`): `hasWishlist` is **`true`** iff `groups/{groupId}/wishlists/{uid}` exists with `items.length > 0`, otherwise **`false`**.
      - Strictly boolean — **never** exposes `visibility`, `items.length`, item titles, or wishlist `updatedAt`.
  - Backend populates `hasWishlist` consistently across every endpoint returning `GroupDetail` or `GroupMember`:
    - `GET /api/v1/groups/:groupId` (`findGroupDetail`)
    - `POST /api/v1/groups` (`createGroup` — Admin starts with `hasWishlist: false` when `isParticipating === true`, `null` when `isParticipating === false`)
    - `PATCH /api/v1/groups/:groupId` (`updateGroup` — reads `wishlists` inside its Admin transaction so editing group settings never drops `hasWishlist`)
    - `PATCH /api/v1/groups/:groupId/members/:memberUid/label` (`updateMemberLabel` — reads the target member's wishlist doc inside its Admin transaction so editing a member's label never drops `hasWishlist`)
  - **Live Client Sync (`web/`):**
    - `web/src/routes/group-routes.tsx` wires `onWishlistSaved` on `useGroupWishlists` to `detail.applyOwnWishlistSaved(wishlist.items.length > 0)` in `useGroupDetail`.
    - When a participating Admin adds their first gift idea or removes their last gift idea, their own `hasWishlist` pill in `GroupMemberList` and the missing-wishlist count in `GroupWishlistReminderPanel` update immediately with zero extra network requests.
    - When an Admin toggles `isParticipating` to `false`, their `hasWishlist` updates to `null`; when toggling back to `true`, `useGroupWishlists` reloads their preserved draft wishlist and syncs `hasWishlist` cleanly.
  - **Member List UI (`GroupMemberList.tsx`):**
    - When `group.currentUser.role === 'ADMIN' && member.isParticipating && member.hasWishlist !== null`, renders a compact localized pill on the member badge row:
      - `member.hasWishlist === true`: emerald pill displaying `wishlists.statusReady`.
      - `member.hasWishlist === false`: amber pill displaying `wishlists.statusMissing`.
    - Non-Admin members never see wishlist status pills; non-participating members never show a wishlist status pill.

- [ ] **AC-3 (Shared Constants, Enums, Error Code, Schemas & Email Template — `@ssanta/shared`):**
  - `shared/src/domain/constants.ts` defines:
    - `WISHLIST_REMINDER_COOLDOWN_HOURS = 24`
    - `WISHLIST_REMINDER_COOLDOWN_MS = 24 * 60 * 60 * 1000` (`86_400_000`)
    - `WISHLIST_REMINDER_RATE_LIMIT_MAX = 5`
    - `WISHLIST_REMINDER_RATE_LIMIT_WINDOW_MS = 600_000`
  - `shared/src/domain/enums.ts` adds `'WISHLIST_REMINDER_SENT'` to `AUDIT_EVENT_TYPES`.
  - `shared/src/contracts/notifications.ts` adds `'WISHLIST_REMINDER'` to `NOTIFICATION_KINDS` and defines `SendWishlistRemindersResponseSchema`:
    - `{ attemptedCount: NonNegativeInt, sentCount: NonNegativeInt, failedCount: NonNegativeInt, lastSentAt: IsoTimestamp.nullable(), nextAvailableAt: IsoTimestamp.nullable() }` (`.strict()`).
  - `shared/src/contracts/common.ts` adds `'WISHLIST_REMINDER_COOLDOWN'` to `API_ERROR_CODES`.
  - `shared/src/contracts/group.ts` defines `GroupWishlistReminderMetaSchema` (`{ lastSentAt: IsoTimestamp.nullable(), nextAvailableAt: IsoTimestamp.nullable() }`, `.strict()`) and adds `wishlistReminder: GroupWishlistReminderMetaSchema.nullable()` to `GroupDetailSchema`:
    - Non-null **only** for Admin callers (`caller.role === 'ADMIN'`); strictly `null` for non-Admin callers.
    - When `lastSentAt === null` or `now >= Date.parse(lastSentAt) + WISHLIST_REMINDER_COOLDOWN_MS`, `nextAvailableAt` is `null`; while cooldown is active, `nextAvailableAt` is `new Date(Date.parse(lastSentAt) + WISHLIST_REMINDER_COOLDOWN_MS).toISOString()`.
  - `shared/src/domain/email-templates.ts` exports `WishlistReminderEmailInput` (`{ locale, groupName, groupUrl }`) and `renderWishlistReminderEmail(input)` rendering localized HTML + plain text using `emails.wishlistReminder.*`, escaping all dynamic values, validating `groupUrl` via `isValidHttpOrHttpsUrl`, and containing **zero** assignment or match-graph data.

- [ ] **AC-4 (Admin Wishlist Reminder Endpoint — `POST /api/v1/groups/:groupId/wishlists/reminders`):**
  - Requires **Authenticated + Email-Verified** caller (`401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`).
  - Validates empty request body via `EMPTY_BODY_SCHEMA` (rejects unexpected body fields with `400 VALIDATION_ERROR`).
  - Enforces per-Admin + per-group inbound rate limit (`WISHLIST_REMINDER_RATE_LIMIT_MAX = 5` per `WISHLIST_REMINDER_RATE_LIMIT_WINDOW_MS = 600_000` ms) -> `429 RATE_LIMITED` with `Retry-After` header.
  - Executes a single atomic Firestore transaction:
    1. Group does not exist -> **`404 NOT_FOUND`**.
    2. Caller is not the group `ADMIN` (`group.adminUid !== actorUid`, including regular `MEMBER`s and non-members) -> **`403 FORBIDDEN`**.
    3. Group `status === 'ARCHIVED'` -> **`409 GROUP_ARCHIVED`** (`errors.groupArchived`). (Allowed in `OPEN`, `DRAWN`, and `REDRAW_REQUIRED`.)
    4. Cooldown active (`group.wishlistReminderLastSentAt !== null && now.getTime() < Date.parse(group.wishlistReminderLastSentAt) + WISHLIST_REMINDER_COOLDOWN_MS`) -> **`429 WISHLIST_REMINDER_COOLDOWN`**, `messageKey: 'errors.wishlistReminderCooldown'`, `Retry-After` header (seconds remaining, clamped `>= 1`), `details: { nextAvailableAt }`.
    5. Reads participating members (`isParticipating === true`) and `wishlists` subcollection inside the transaction -> computes `missingUids` (members with no wishlist doc or a legacy doc with `items.length === 0`).
    6. **Zero Missing Wishlists (`missingUids.length === 0`):** Does **NOT** update `wishlistReminderLastSentAt` (cooldown is NOT burned) and does **NOT** emit a `WISHLIST_REMINDER_SENT` audit event; returns `200 OK` (`Cache-Control: no-store`) `{ attemptedCount: 0, sentCount: 0, failedCount: 0, lastSentAt: group.wishlistReminderLastSentAt, nextAvailableAt: null }`.
    7. **One or More Missing Wishlists (`missingUids.length > 0`):** Atomically sets `wishlistReminderLastSentAt = Timestamp.fromDate(now)` (and `updatedAt = Timestamp.fromDate(now)`) on `groups/{groupId}` while capturing `previousLastSentAt`, and queues a zero-PII `WISHLIST_REMINDER_SENT` audit event with `metadata: { recipientCount: missingUids.length }`.
  - Resolves `{ uid, email, locale }` for `missingUids` from `users` via `firestore.getAll(...)` (skipping any missing/invalid email records), renders each recipient's localized `WISHLIST_REMINDER` email (`renderWishlistReminderEmail({ locale, groupName, groupUrl })`), and dispatches via `dispatchBoundedEmailBatch` + `notificationSender` (inheriting `OutboundRatePacer`, `429` retry, and suppressed test-domain handling) with idempotency key `wishlist-reminder:${groupId}:${now.getTime()}:${hashIdempotencyComponent(uid)}`.
  - **Total Delivery Failure Rollback:**
    - If `summary.deliveredCount === 0 && summary.attemptedCount > 0`: performs a best-effort transactional rollback restoring `wishlistReminderLastSentAt` back to `previousLastSentAt` **only if** the stored `wishlistReminderLastSentAt` still equals our stamped `now`, then throws `wishlistReminderDeliveryFailedError()` (`500 INTERNAL_ERROR`, `errors.wishlistReminderDeliveryFailed`).
    - If `recipients.length === 0` (e.g., degenerate test data where zero `missingUids` resolved to a valid user email): performs the same best-effort rollback and returns `200 OK` with `{ attemptedCount: 0, sentCount: 0, failedCount: 0, lastSentAt: previousLastSentAt, nextAvailableAt: null }`.
  - **Success / Partial Success:** Returns **`200 OK`** (`Cache-Control: no-store`) `{ attemptedCount: summary.attemptedCount, sentCount: summary.deliveredCount, failedCount: summary.failedCount, lastSentAt: nowIso, nextAvailableAt }`.
  - Firestore `groups/{groupId}.wishlistReminderLastSentAt` defaults to `null` in `StoredGroupSchema` (`.optional().default(null)`) for 100% zero-migration backward compatibility with existing groups.

- [ ] **AC-5 (Admin Wishlist Reminder Panel UX — `GroupWishlistReminderPanel`):**
  - Rendered **only** for group Admins inside `GroupAdminControlsSection` in `GroupDetailPage.tsx`.
  - Computes `missingCount` live from `group.members` (`m.isParticipating && m.hasWishlist === false`) and `participatingCount` from participating members.
  - Displays:
    - Localized section heading (`wishlists.reminderSectionTitle`) and concise description (`wishlists.reminderSubtitle`).
    - Live status summary:
      - When `participatingCount === 0`: `wishlists.reminderNoParticipants`.
      - When `missingCount === 0`: emerald/ready notice (`wishlists.reminderAllReady`).
      - When `missingCount === 1`: `wishlists.reminderMissingSummaryOne`.
      - When `missingCount > 1`: `wishlists.reminderMissingSummary` (`{{count}}`).
    - Cooldown / history line:
      - When cooldown is active (`nextAvailableAt !== null && Date.parse(nextAvailableAt) > nowMs`): amber notice displaying `wishlists.reminderCooldownNotice` with `nextAvailableAt` formatted in the user's active locale via `formatIsoTimestamp(nextAvailableAt, locale)`.
      - Otherwise, when `lastSentAt !== null`: muted caption displaying `wishlists.reminderLastSentNotice` with `lastSentAt` formatted via `formatIsoTimestamp(lastSentAt, locale)`.
    - Archived notice (`wishlists.reminderDisabledArchived`) when `group.status === 'ARCHIVED'`.
    - Primary action button **"Send wishlist reminder"** (`wishlists.reminderSendButton`, switching to `wishlists.reminderSendingButton` while in flight; `min-h-12 medium:min-h-9` touch target), disabled when `group.status === 'ARCHIVED'`, `missingCount === 0`, cooldown is active, `isSending`, or `isGroupBusy`.
    - Localized feedback banners (`role="status"` / `role="alert"`):
      - Full delivery success (`sentCount === attemptedCount && sentCount > 0`): emerald notice (`wishlists.reminderSentSuccess`).
      - Partial delivery (`sentCount > 0 && failedCount > 0`): amber notice (`wishlists.reminderSentPartial`).
      - Zero needed (`attemptedCount === 0`): neutral/emerald notice (`wishlists.reminderSentNoneNeeded`).
      - Cooldown (`429 WISHLIST_REMINDER_COOLDOWN`) or other API error (`429 RATE_LIMITED`, `409 GROUP_ARCHIVED`, `500`, network failure): inline `role="alert"` banner (and on `429 WISHLIST_REMINDER_COOLDOWN`, syncs `group.wishlistReminder.nextAvailableAt` so the cooldown indicator and disabled button state immediately reflect server truth).

## 4. UX & Interaction States

- **Default / Loaded State:**
  - **Non-Admin Member:** Sees the exact existing `GroupMemberList` without any wishlist status pills, and does not see `GroupAdminControlsSection` or `GroupWishlistReminderPanel`.
  - **Admin Member:**
    - In `GroupMemberList`, every participating member row displays a compact rounded pill beside their role badge: green **Wishlist ready** (`border-emerald-200 bg-emerald-50 text-emerald-900`) or amber **No wishlist** (`border-amber-200 bg-amber-50 text-amber-900`). Non-participating Admins show only the **Organizer only** pill (no wishlist status pill).
    - In `GroupAdminControlsSection`, `GroupWishlistReminderPanel` displays the current count of participating members missing a wishlist, any active cooldown timestamp or last-sent timestamp, and the **"Send wishlist reminder"** button.
- **Loading / In-Flight State:**
  - While `POST /api/v1/groups/:groupId/wishlists/reminders` is in flight: the button is disabled and shows `"Sending..."` (`wishlists.reminderSendingButton`); synchronous ref guard in `useGroupDetail` prevents double-clicks from dispatching duplicate requests.
  - Prior feedback banners clear when a new send begins.
- **Success / Partial Success State:**
  - Full delivery: shows emerald `role="status"` notice `"Wishlist reminders sent: N."`, updates `group.wishlistReminder` (`lastSentAt`, `nextAvailableAt`), displays the active cooldown window, and disables the send button until the 24-hour window elapses.
  - Partial delivery (`sentCount > 0 && failedCount > 0`): shows amber `role="status"` notice `"Sent X of Y wishlist reminders. Some emails could not be delivered."` and still locks the 24-hour cooldown (since emails were delivered).
  - Zero missing (`attemptedCount === 0`): shows `"Everyone already has a wishlist — no reminders were sent."` and leaves cooldown untouched.
- **Empty & Disabled States:**
  - All participating members have wishlists (`missingCount === 0`): shows `"Every participating member already has a wishlist."` and disables the button.
  - Archived group (`status === 'ARCHIVED'`): shows `"This group is archived and cannot send wishlist reminders."` and disables the button.
  - Active 24-hour cooldown: shows `"Next reminder available after <localized datetime>."` and disables the button.
- **Error State:**
  - Direct API `429 WISHLIST_REMINDER_COOLDOWN` (e.g., sent from another browser tab): syncs `nextAvailableAt` into group state and displays `errors.wishlistReminderCooldown` in `role="alert"`.
  - Total delivery failure (`500`, `errors.wishlistReminderDeliveryFailed`), `429 RATE_LIMITED`, `409 GROUP_ARCHIVED`, or network error: displays localized `role="alert"` inside `GroupWishlistReminderPanel` without overwriting the page-level error banner; because the backend rolled back the cooldown on total failure, the Admin can retry once delivery recovers.
- **Edge Cases:**
  - **Admin updates their own wishlist:** Adding the first gift idea flips the Admin's own badge from **No wishlist** to **Wishlist ready** and decrements `missingCount` live; removing the last gift idea flips it back to **No wishlist** and increments `missingCount` live — zero extra `GET` requests.
  - **Admin edits a member's label (`PATCH .../label`) or group settings (`PATCH /groups/:groupId`):** Returned member/group payload retains accurate `hasWishlist` and `wishlistReminder` metadata; badges and cooldown state never flicker or vanish.
  - **Admin removes a member without a wishlist:** `group.members` updates immediately and `missingCount` in `GroupWishlistReminderPanel` recalculates automatically.
  - **Switching between groups:** Render-time `trackedGroupId` reset clears any stale reminder status/error banners from Group A when navigating to Group B, and `isCurrent()` generation guard discards any in-flight response from Group A.
  - **Responsive layout (`< 600px`, `600px–839px`, `>= 840px`):** Badges wrap cleanly inside `flex-wrap` rows with zero horizontal overflow; action button maintains `>= 48px` (`min-h-12 medium:min-h-9`) touch target.

## 5. Privacy & Security Requirements

- **Server-Enforced Wishlist Status Secrecy (`PR-6`):**
  - Non-Admin callers **never** receive `hasWishlist` (`null` on every member) and `findGroupDetail` **never** queries the `wishlists` subcollection for non-Admins. This guarantees a regular member can never infer whether another member created a private `SANTA_ONLY` wishlist.
  - For Admin callers, `hasWishlist` is strictly boolean (`true` / `false` for participating members, `null` for non-participating members) — never exposing `visibility`, item count, item titles, URLs, prices, or notes.
  - `wishlistReminder` metadata on `GroupDetail` is strictly Admin-only (`null` for non-Admin callers).
- **Assignment Secrecy (`PR-2`, `PR-8`):**
  - `POST /api/v1/groups/:groupId/wishlists/reminders` never reads `draws` or `assignments`, and `renderWishlistReminderEmail` never includes any Secret Santa or giftee pairing information, member names, or wishlist details.
- **Admin-Only Authorization & Direct Firestore Lockout:**
  - `POST /api/v1/groups/:groupId/wishlists/reminders` enforces `Authenticated + Email-Verified` (`401`/`403`) and server-side `group.adminUid === actorUid` (`403 FORBIDDEN`).
  - Global default-deny `firebase/firestore.rules` continues blocking 100% of direct client SDK reads/writes on `groups`, `members`, `wishlists`, `wishlistDigests`, `users`, and `auditEvents`.
- **Rate Limiting, Cooldown Abuse Prevention & Idempotency:**
  - Two-layer protection: per-Admin+group inbound rate limit (`5` requests per `10` minutes) **plus** persistent transactional 24-hour per-group cooldown (`wishlistReminderLastSentAt`) inside Firestore (immune to multi-instance Cloud Run cold starts or concurrent clicks).
  - Deterministic per-recipient Resend idempotency key `wishlist-reminder:${groupId}:${now.getTime()}:${hashIdempotencyComponent(uid)}` prevents duplicate email sends on transient transport retries, and `OutboundRatePacer` + test-domain suppression (`ssanta.test` / `santa.test`) protect outbound delivery.
- **Logging, Audit & Error Redaction:**
  - `WISHLIST_REMINDER_SENT` audit events persist strictly `{ recipientCount: number }` — **zero** emails, UIDs, display names, or wishlist data.
  - Structured backend logs record strictly `{ groupId, category: 'WISHLIST_REMINDER', attemptedCount, deliveredCount, failedCount }` (and `{ groupId, errorName }` on rollback errors) — **zero** PII.
  - `'missingUids'` is added to Pino's `SENSITIVE_LOG_FIELDS` redaction list as defense-in-depth alongside `'email'`, `'emails'`, `'to'`, `'recipients'`, `'wishlists'`, and `'items'`.
  - All error responses emit `Cache-Control: no-store` and typed `I18nMessageKey` values only.
- **Ad-Free & Tracking-Free Compliance:** Zero third-party scripts, analytics, ads, or tracking pixels are introduced; reminder emails contain no tracking pixels or redirect trackers.

## 6. Internationalization (i18n) & Notifications Impact

- **User-Facing Strings (`shared/src/i18n/locales/{en,ru}.json` — zero hardcoded UI copy):**
  - New `wishlists.*` keys (16 keys in both `en` and `ru`):
    - `wishlists.statusReady` (`"Wishlist ready"` / `"Вишлист готов"`)
    - `wishlists.statusMissing` (`"No wishlist"` / `"Нет вишлиста"`)
    - `wishlists.reminderSectionTitle` (`"Wishlist reminders"` / `"Напоминания о вишлистах"`)
    - `wishlists.reminderSubtitle` (`"Nudge participating members who have not added any gift ideas yet. Available once every 24 hours."` / `"Напомните участникам, которые ещё не добавили идеи подарков. Доступно раз в 24 часа."`)
    - `wishlists.reminderMissingSummary` (`"{{count}} participating members have not added a wishlist yet."` / `"Участников без вишлиста: {{count}}."`)
    - `wishlists.reminderMissingSummaryOne` (`"1 participating member has not added a wishlist yet."` / `"1 участник ещё не добавил вишлист."`)
    - `wishlists.reminderAllReady` (`"Every participating member already has a wishlist."` / `"У всех участвующих уже заполнен вишлист."`)
    - `wishlists.reminderNoParticipants` (`"There are no participating members in this group yet."` / `"В этой группе пока нет участвующих в обмене."`)
    - `wishlists.reminderCooldownNotice` (`"Next reminder available after {{time}}."` / `"Следующее напоминание будет доступно после {{time}}."`)
    - `wishlists.reminderLastSentNotice` (`"Last reminder sent {{time}}."` / `"Последнее напоминание отправлено {{time}}."`)
    - `wishlists.reminderSendButton` (`"Send wishlist reminder"` / `"Отправить напоминание"`)
    - `wishlists.reminderSendingButton` (`"Sending..."` / `"Отправляем..."`)
    - `wishlists.reminderSentSuccess` (`"Wishlist reminders sent: {{count}}."` / `"Напоминания о вишлисте отправлены: {{count}}."`)
    - `wishlists.reminderSentPartial` (`"Sent {{sent}} of {{attempted}} wishlist reminders. Some emails could not be delivered."` / `"Отправлено напоминаний: {{sent}} из {{attempted}}. Часть писем не удалось доставить."`)
    - `wishlists.reminderSentNoneNeeded` (`"Everyone already has a wishlist — no reminders were sent."` / `"У всех уже есть вишлист — напоминания не отправлялись."`)
    - `wishlists.reminderDisabledArchived` (`"This group is archived and cannot send wishlist reminders."` / `"Эта группа находится в архиве и не может отправлять напоминания."`)
  - New `errors.*` keys (3 keys in both `en` and `ru`):
    - `errors.wishlistEmptyNotAllowed` (`"Add at least one gift idea before saving your wishlist."` / `"Добавьте хотя бы одну идею подарка, чтобы сохранить вишлист."`)
    - `errors.wishlistReminderCooldown` (`"A wishlist reminder was already sent recently. You can send another one every 24 hours."` / `"Напоминание о вишлисте уже отправлялось недавно. Повторная отправка доступна раз в 24 часа."`)
    - `errors.wishlistReminderDeliveryFailed` (`"We could not send the wishlist reminder emails right now. Please try again shortly."` / `"Не удалось отправить напоминания о вишлисте по почте. Пожалуйста, попробуйте чуть позже."`)
  - New `emails.wishlistReminder.*` keys (4 keys in both `en` and `ru`):
    - `emails.wishlistReminder.subject` (`"Reminder: add your wishlist for {{groupName}}"` / `"Напоминание: добавьте вишлист в группе «{{groupName}}»"`)
    - `emails.wishlistReminder.heading` (`"Add your gift ideas for {{groupName}}"` / `"Добавьте идеи подарков для «{{groupName}}»"`)
    - `emails.wishlistReminder.body` (`"The organizer of {{groupName}} sent a friendly reminder to add your wishlist. Even a few gift ideas make shopping much easier for your Secret Santa."` / `"Организатор группы «{{groupName}}» напоминает заполнить вишлист. Даже несколько идей подарков очень помогут вашему Тайному Санте с выбором."`)
    - `emails.wishlistReminder.ctaLabel` (`"Add my wishlist"` / `"Заполнить вишлист"`)
- **Email Notification Delivery (`backend/`):**
  - New `NotificationKind`: `'WISHLIST_REMINDER'`.
  - Rendered per-recipient in each missing participant's stored `users/{uid}.locale` (defaulting to `'en'` when missing/invalid) via `renderWishlistReminderEmail({ locale, groupName, groupUrl })`.
  - Direct CTA opens `/groups/:groupId` (sign-in protected if unauthenticated).
  - Organizer-triggered reminders are gated by the 24-hour group cooldown and are not suppressed by `notificationPrefs.wishlistUpdates` (which specifically controls automatic Santa-facing wishlist-change digests) or `notificationPrefs.anonymousQa`.
- **Locale & Formatting:** Cooldown (`nextAvailableAt`) and last-sent (`lastSentAt`) timestamps are formatted dynamically via `formatIsoTimestamp(iso, locale)` using `Intl.DateTimeFormat` for the active `en` or `ru` UI locale.

## 7. Documented Assumptions & Rationale

- **Assumption 1 (Backward-Compatible `200 OK` Response on Clearing Last Wishlist Item):** When a participant deletes their last remaining gift idea via `PUT /api/v1/groups/:groupId/wishlists/me` with `items: []`, the backend deletes `groups/{groupId}/wishlists/{uid}` from Firestore and cancels any `PENDING` digest, while still returning HTTP `200 OK` `{ ownerUid, visibility, items: [], updatedAt }` rather than `204 No Content`.
  - *Rationale:* Preserves strict wire compatibility with `OwnWishlistSchema` and existing API consumers while upholding the zero-empty-wishlist storage invariant; `web/` normalizes `items.length === 0` to `ownWishlist: null`.
- **Assumption 2 (Participating Admin Included in Missing-Wishlist Checks & Reminders):** If the group Admin is participating (`isParticipating === true`) and has no published wishlist, they show the **No wishlist** badge, count toward `missingCount`, and receive a reminder email if they trigger reminders. Non-participating Admins (`isParticipating === false`) have `hasWishlist: null` and are never included.
  - *Rationale:* Keeps `missingCount` in `GroupWishlistReminderPanel`, the badges in `GroupMemberList`, and `attemptedCount` returned by the API 100% consistent without special-case discrepancies.
- **Assumption 3 (Reminders Allowed Across All Active Group States):** Admins can send wishlist reminders in `OPEN`, `DRAWN`, and `REDRAW_REQUIRED` states, and only `ARCHIVED` blocks reminders (`409 GROUP_ARCHIVED`).
  - *Rationale:* Participants frequently forget to add gift ideas until after names are drawn; allowing post-draw reminders lets organizers help stuck Secret Santas.
- **Assumption 4 (Organizer Reminders Independent of Santa Digest Opt-Outs):** `WISHLIST_REMINDER` emails are dispatched to all participating members missing a wishlist regardless of `notificationPrefs.wishlistUpdates` or `notificationPrefs.anonymousQa`.
  - *Rationale:* `wishlistUpdates` opts a Secret Santa out of automated batched notifications about their giftee's edits; an Admin's manual, 24-hour-cooldown-capped reminder to add gift ideas is a distinct organizer nudge.
- **Assumption 5 (No Cooldown Burn on Zero Missing or Total Delivery Failure):** Calling `POST .../wishlists/reminders` when `missingUids.length === 0` returns `200 OK` (`0/0/0`) without stamping `wishlistReminderLastSentAt`, and if `attemptedCount > 0 && deliveredCount === 0`, the backend performs a conditional best-effort rollback of `wishlistReminderLastSentAt` before throwing `500` (`errors.wishlistReminderDeliveryFailed`).
  - *Rationale:* Prevents an accidental click or transient email-provider outage from locking out an organizer for 24 hours when zero recipients were notified, while conditional rollback (`stored === stamped`) prevents clobbering a newer timestamp under concurrent requests.
- **Assumption 6 (Per-Group Cooldown Stored as Optional Nullable Field on `groups/{groupId}`):** Storing `wishlistReminderLastSentAt: Timestamp | null` directly on `groups/{groupId}` (defaulting to `null` when absent) requires zero schema migration, zero new subcollections, and zero new Firestore composite indexes.
  - *Rationale:* Keeps cooldown enforcement atomic inside a single document transaction alongside group authorization and status checks.

## 8. Out of Scope (Non-Goals)

- Targeting individual specific members for per-person wishlist reminders (reminders always target all participating members currently missing a wishlist).
- Automatic scheduled/cron wishlist reminders (reminders are strictly Admin-triggered on demand).
- Configurable cooldown durations per group (cooldown is fixed at `24` hours / `86_400_000` ms).
- Exposing wishlist visibility (`SANTA_ONLY` vs. `EVERYONE`), item counts, or item contents to the group Admin via `GroupMember`.
- Push notifications, SMS, or in-app inbox notifications (email delivery via Resend / `NotificationSender` only).
