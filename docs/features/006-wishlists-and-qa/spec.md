# Feature Specification: 006 — Per-Group Wishlists, Visibility Controls & Dual-Thread Anonymous Q&A Messaging

- **Status:** Implemented
- **Related Product Requirements:** `PR-6`, `PR-7`, `A-2`, `A-4`, `A-6`, `A-7`, `A-9`, `A-12`, `A-13`, `A-15`, `A-16` (from [docs/product/requirements.md](../../product/requirements.md))
- **Target Milestone:** `M4`
- **Technical Plan:** [plan.md](plan.md)

## 1. Problem Statement & User Value

With Milestones `M1`–`M3` complete, users can authenticate with verified accounts, manage private **Secret Santa (`ssanta`)** groups, configure Admin gift exclusions, execute atomic Secret Santa draws and re-draws, and view their assigned giftee with strict secrecy. However, participants still lack the two core gift-coordination features that make an exchange personal and stress-free:

1. **Per-Group Wishlists with Server-Enforced Visibility (`PR-6`, `A-2`, `A-6`, `A-7`):** Participants often belong to multiple exchanges (e.g., family and workplace) with different budgets and norms. Feature `006` lets every participating member curate a tailored wishlist per group — editable both before and after the draw with immediate auto-save on every item or visibility change — with a clear one-click visibility choice between **Visible to everyone in the group** (`EVERYONE`, default per `A-2`) and **Visible only to my assigned Secret Santa** (`SANTA_ONLY`). `SANTA_ONLY` wishlists are strictly withheld from everyone except the owner and their active Secret Santa (never visible to other members or a non-Santa Admin, even after match-graph disclosure). Across an Admin Re-Draw, wishlists persist intact while `SANTA_ONLY` access transfers atomically to the new Secret Santa, and post-draw item edits in `DRAWN` groups atomically upsert a debounced `PENDING` digest record (`WISHLIST_DIGEST_DEBOUNCE_MINUTES = 15`) ready for Milestone `M5` email delivery (`A-7`).
2. **Dual-Thread Anonymous Q&A Messaging (`PR-7`, `A-4`, `A-6`, `A-9`):** Secret Santas frequently need to clarify a giftee's preferences (sizing, colors, dietary restrictions, shipping details) without giving away their identity. Because every participating member simultaneously plays two roles — *Secret Santa* to one person and *Giftee* to another — Feature `006` presents two unmistakably separate, role-labeled conversations per active draw round:
   - **Your Giftee Thread (`Ask [Giftee Name]`):** You see your giftee's name and write anonymously as their Secret Santa.
   - **Your Secret Santa Thread (`Messages from Your Secret Santa`):** Your Secret Santa's identity is completely masked (zero `santaUid`, display name, avatar, or email in any API payload), and you reply safely as a giftee.
   Threads are strictly isolated to the matched `(Santa, Giftee)` pair (never readable by other members or by a non-pair group Admin), cleanly scoped to the active draw round (`A-4`), paused during `REDRAW_REQUIRED`, and read-only when `ARCHIVED`.

## 2. User Stories

- As a **participating member (or participating admin)**, I want to create, edit, and remove gift ideas (title, optional store link, notes, and approximate price) in a wishlist scoped to each group so that my Secret Santa knows what fits that exchange's theme and budget.
- As a **participating member**, I want my wishlist to default to **Everyone in the group** with one-click switching to **Only my Secret Santa** at any time, and to auto-save immediately on every edit, so I can share gift ideas effortlessly or keep them strictly private to my Secret Santa without losing changes.
- As an **assigned Secret Santa**, I want to see my giftee's wishlist highlighted prominently once the draw is active (whether `SANTA_ONLY` or `EVERYONE`) and ask anonymous follow-up questions in a clearly labeled **Ask [Giftee Name]** thread so that I can pick a thoughtful gift without revealing who I am.
- As a **giftee**, I want to read and reply to anonymous questions in a separately labeled **Messages from Your Secret Santa** thread without ever confusing it with the thread where I am writing to my own giftee, and with full confidence that my Santa's identity is never leaked.
- As a **non-participating admin**, I want to see any group wishlists explicitly marked **Everyone in the group** while remaining completely excluded from `SANTA_ONLY` wishlists, personal wishlist editing, and anonymous Q&A threads so that participant privacy stays intact (`A-6`).

## 3. Functional Requirements & Acceptance Criteria

- [ ] **AC-1 (Per-Group Wishlist Retrieval & Server-Side Visibility Filtering — `GET /api/v1/groups/:groupId/wishlists`):**
  - Requires Firebase Auth + verified email (`401 UNAUTHENTICATED` / `403 EMAIL_NOT_VERIFIED`) and verified group membership (`404 NOT_FOUND` if group missing; `403 FORBIDDEN` if non-member).
  - Emits **`Cache-Control: no-store`** (alongside `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`).
  - Returns `200 OK` `{ ownWishlist, otherWishlists }`:
    - `ownWishlist`: Caller's persisted wishlist (`{ ownerUid, visibility, items, updatedAt }`) when `caller.isParticipating === true` and a wishlist exists, or `null` if the caller has not saved one yet OR is a non-participating Admin (`A-6` — any preserved pre-draw draft wishlist is strictly withheld while `isParticipating === false`).
    - `otherWishlists`: Array of authorized **participating** other members' wishlists (`{ owner: { uid, displayName, avatarUrl }, visibility, isAssignedGiftee, items, updatedAt }`), filtered strictly server-side:
      - `visibility === 'EVERYONE'`: returned to all current group members (including a non-participating Admin) in every group status (`OPEN`, `DRAWN`, `REDRAW_REQUIRED`, `ARCHIVED`), provided the wishlist owner currently has `isParticipating === true`.
      - `visibility === 'SANTA_ONLY'`: returned **STRICTLY ONLY** when `caller.isParticipating === true`, the group is effectively drawn (`status === 'DRAWN'` or `status === 'ARCHIVED'` with `preArchiveStatus === 'DRAWN'`), the active draw has `status === 'ACTIVE'`, AND `draws/{activeDrawId}/assignments/{callerUid}.receiverUid === owner.uid`. Completely omitted for all other members, omitted in `OPEN` and `REDRAW_REQUIRED` (and `ARCHIVED` from those states), and omitted for a non-Santa Admin — even after `POST /draw/disclose` (`PR-6`).
      - A non-participating Admin's preserved draft wishlist is **never** returned in `otherWishlists`, even if its stored `visibility` was `'EVERYONE'` (`A-6`).
    - `isAssignedGiftee`: `true` strictly when the caller is participating, the group is effectively drawn (`draw.status === 'ACTIVE'`), and `owner.uid` is the caller's active assigned giftee (regardless of whether the giftee chose `SANTA_ONLY` or `EVERYONE`); `false` otherwise.
    - Deterministically sorted with `isAssignedGiftee === true` first (if present), followed by `owner.displayName` lexicographically (tie-breaking on `owner.uid`).
- [ ] **AC-2 (Per-Group Wishlist Create / Replace & Debounced Digest Queueing — `PUT /api/v1/groups/:groupId/wishlists/me`):**
  - Requires Firebase Auth + verified email and verified **participating** group membership (`404 NOT_FOUND` if group missing; `403 FORBIDDEN` for non-member or non-participating Admin per `A-6`).
  - Emits **`Cache-Control: no-store`**.
  - Rejects `ARCHIVED` groups with `409 GROUP_ARCHIVED` (`A-16`); allowed in `OPEN`, `DRAWN`, and `REDRAW_REQUIRED`.
  - Validates `.strict()` request body `{ visibility, items }`:
    - `visibility`: required `'SANTA_ONLY' | 'EVERYONE'`.
    - `items`: array of `0..MAX_WISHLIST_ITEMS` (`50`) items; rejects duplicate `item.id` values (when `id` is provided) within the same request with `400 VALIDATION_ERROR`.
    - Per item:
      - `id`: optional string (`FirestoreDocIdSchema`); when matching an existing item in `wishlists/{callerUid}.items`, preserves that item's `id` and `createdAt` (updating `updatedAt` when changed); otherwise generates a fresh opaque UUIDv4 `id` and timestamps.
      - `title`: required trimmed string, `1..MAX_WISHLIST_ITEM_TITLE_LENGTH` (`160`) chars.
      - `url`: optional nullable string (empty/whitespace-only normalized to `null`); when non-null, must be a valid `http://` or `https://` URL `<= MAX_WISHLIST_ITEM_URL_LENGTH` (`2048`) chars with non-empty hostname (rejects `javascript:`, `data:`, `file:`, `ftp:`, etc.).
      - `notes`: optional nullable string (empty/whitespace-only normalized to `null`); when non-null, trimmed `1..MAX_WISHLIST_ITEM_NOTES_LENGTH` (`1000`) chars.
      - `approxPrice`: optional nullable positive finite decimal (`> 0`, `<= MAX_BUDGET_AMOUNT`, max 2 decimal places).
      - `currency`: optional nullable ISO 4217 uppercase 3-letter code (`/^[A-Z]{3}$/`); empty/whitespace-only string is trimmed and normalized to `null` (matching `url`/`notes`), while non-empty invalid strings reject with `400 VALIDATION_ERROR` (`'errors.wishlistItemCurrencyInvalid'`). Rejected with `400 VALIDATION_ERROR` if `currency !== null` while `approxPrice === null` (whereas `approxPrice !== null && currency === null` is allowed and inherits `group.budgetCurrency` or displays as a plain number when the group has no budget per `PR-6`).
    - Explicitly excludes any purchase-claiming fields (`claimedBy`, `isPurchased`) — `.strict()` rejects unknown fields (`PR-6`).
  - **Atomic Debounced Wishlist Digest Upsert (`A-7`, `A-15`):**
    - Executes inside a single Firestore transaction with saving `wishlists/{callerUid}`.
    - Strictly when `group.status === 'DRAWN'`, `activeDrawId !== null`, `draw.status === 'ACTIVE'`, an `ACTIVE` `qaThreads` doc exists for `(activeDrawId, gifteeUid: callerUid)` resolving `santaUid`, the Santa's profile does not opt out (`users/{santaUid}.notificationPrefs.wishlistUpdates !== false`), AND the normalized `items` list actually changed (added, edited, removed, or reordered items — toggling `visibility` alone does not trigger a redundant alert):
      - Atomically upserts `groups/{groupId}/wishlistDigests/${activeDrawId}_${callerUid}` with `{ id, groupId, drawId: activeDrawId, gifteeUid: callerUid, santaUid, status: 'PENDING', changeCount, sendAfterAt: now + WISHLIST_DIGEST_DEBOUNCE_MINUTES (15 min), sentAt: null, updatedAt: now }` (incrementing `changeCount` if already `PENDING`, or resetting to `1` if new / previously `SENT` or `CANCELLED`).
    - Never creates or updates a digest in `OPEN`, `REDRAW_REQUIRED`, or for any non-participating member.
    - Returns `200 OK` with `OwnWishlist` DTO — **never** reveals who the caller's Secret Santa is or whether a digest was scheduled.
  - **Live `MyAssignment` Summary Integration:** Because `groups/{groupId}/wishlists/{uid}` conforms to `data-model.md` §4.6, `GET /api/v1/groups/:groupId/my-assignment` automatically reflects live `gifteeWishlistSummary` (`{ itemCount, visibility, updatedAt }` or `null`).
  - **Re-Draw & Lifecycle Preservation:** Re-Draw preserves all `wishlists/{uid}` documents untouched, transfers `SANTA_ONLY` visibility atomically via `group.activeDrawId`, and cancels all prior `PENDING` `wishlistDigests` (`PR-5`, `PR-6`, `A-7`); member removal / self-leave deletes the member's wishlist; Admin opt-out preserves the draft privately while hiding it until opt-in (`A-6`).
- [ ] **AC-3 (Dual-Thread Anonymous Q&A Listing — `GET /api/v1/groups/:groupId/qa/threads`):**
  - Requires Firebase Auth + verified email and verified **participating** group membership (`404 NOT_FOUND` if group missing; `403 FORBIDDEN` for non-member OR non-participating Admin per `api-contract.md` §3.9, `A-6`, `PR-7`).
  - Emits mandatory **`Cache-Control: no-store`**.
  - Behavior by `(group.status, group.preArchiveStatus)`:
    - `OPEN`, `REDRAW_REQUIRED`, `ARCHIVED` from `OPEN`, or `ARCHIVED` from `REDRAW_REQUIRED`: returns `200 OK` `{ asSanta: null, asGiftee: null }` (withholding invalidated pairings, aligned with `GET /my-assignment`).
    - `DRAWN` (wire `status: 'ACTIVE'`) or `ARCHIVED` from `DRAWN` (wire `status: 'ARCHIVED'`): returns `200 OK` `{ asSanta, asGiftee }` scoped strictly to `group.activeDrawId` and persisted `thread.status === 'ACTIVE'` (prior-round threads from superseded draws are never returned per `A-4`):
      - `asSanta`: `{ threadId, role: 'SANTA', giftee: { uid, displayName, avatarUrl }, status, lastMessageAt }`.
      - `asGiftee`: `{ threadId, role: 'GIFTEE', counterpartAliasKey: 'qa.yourSecretSanta', status, lastMessageAt }` — contains **ZERO** Santa identity fields (`uid`, `displayName`, `email`, `avatarUrl`).
- [ ] **AC-4 (Anonymous Q&A Paginated Message Reading — `GET /api/v1/groups/:groupId/qa/threads/:threadId/messages`):**
  - Requires Firebase Auth + verified email and verified group membership (`404 NOT_FOUND` if group missing; `403 FORBIDDEN` if non-member).
  - Emits mandatory **`Cache-Control: no-store`**.
  - Validates path params (`groupId`, `threadId` via `FirestoreDocIdSchema`) and optional query params (`limit`: strict base-10 positive integer `1..MAX_QA_PAGE_SIZE` = `100`, default `DEFAULT_QA_PAGE_SIZE` = `50`; `cursor`: optional opaque base64url pagination cursor string — malformed or non-existent cursor returns `400 VALIDATION_ERROR` with `'errors.invalidPaginationCursor'`).
  - **Strict Active-Round Participant Gate (evaluated BEFORE `cursor` lookup and BEFORE group-status checks):**
    - Must satisfy `caller.isParticipating === true`, `thread.exists`, `thread.groupId === groupId`, `group.activeDrawId !== null`, `thread.drawId === group.activeDrawId`, `thread.status === 'ACTIVE'`, AND `(callerUid === thread.santaUid || callerUid === thread.gifteeUid)`.
    - Every unauthorized caller (other participants, non-pair participating Admin, non-participating or post-draw opted-out Admin) AND every prior-round thread lookup (`thread.drawId !== group.activeDrawId` or persisted `status === 'ARCHIVED'`) strictly receives **`404 NOT_FOUND`** (preventing any thread-ID or message-existence oracle).
  - Derives `viewerRole` (`'SANTA' | 'GIFTEE'`) strictly server-side and wire `status` (`'ACTIVE'` in `DRAWN`, `'PAUSED'` in `REDRAW_REQUIRED`, `'ARCHIVED'` in `ARCHIVED`).
  - Returns messages in chronological ascending order (`createdAt ASC`, oldest first) with opaque `nextCursor` (`string | null`): each message contains strictly `{ id, senderRole, isOwnMessage, body, createdAt }` (**ZERO** sender UIDs, display names, avatars, or emails).
- [ ] **AC-5 (Anonymous Q&A Message Sending — `POST /api/v1/groups/:groupId/qa/threads/:threadId/messages`):**
  - Requires Firebase Auth + verified email and verified group membership (`404 NOT_FOUND` if group missing; `403 FORBIDDEN` if non-member).
  - Emits mandatory **`Cache-Control: no-store`**.
  - Enforces per-UID sliding-window rate limit (`QA_MESSAGE_RATE_LIMIT_MAX = 30` requests per `QA_MESSAGE_RATE_LIMIT_WINDOW_MS = 600_000` ms / 10 minutes), returning `429 RATE_LIMITED` with `Retry-After` header when exceeded (`api-contract.md` §1.7 & §3.9).
  - Validates `.strict()` body `{ body }` where `body` is a required trimmed non-empty string (`1..MAX_QA_MESSAGE_LENGTH` = `2000` chars); **never** accepts `santaUid`, `gifteeUid`, `recipientUid`, or `senderRole` from the client.
  - **Gate Order Inside Atomic Transaction:**
    1. Enforces strict active-round participant check **first** (`caller.isParticipating === true && thread.groupId === groupId && thread.drawId === group.activeDrawId && thread.status === 'ACTIVE' && (callerUid === thread.santaUid || callerUid === thread.gifteeUid)`); any failure (including non-pair Admin, post-draw opted-out Admin, or prior-round thread) returns **`404 NOT_FOUND`**.
    2. Enforces group write state **second**: rejects `ARCHIVED` with `409 GROUP_ARCHIVED` and rejects `REDRAW_REQUIRED` (or any non-`DRAWN` state) with `409 CONFLICT` (`'errors.qaThreadPaused'`).
  - Derives `senderRole` strictly server-side, generates opaque random UUIDv4 `messageId`, persists message without `senderUid`, updates `qaThreads/{threadId}.lastMessageAt`, and returns `201 Created` `{ id, senderRole, isOwnMessage: true, body, createdAt }`.
- [ ] **AC-6 (Festive Web UI for Per-Group Wishlists & Dual-Thread Anonymous Q&A):**
  - **`MyWishlistCard`** on `GroupDetailPage`:
    - Participating members (and participating Admins) view and edit their per-group wishlist before and after the draw with **immediate auto-save** (no separate `"Save wishlist"` button): choose visibility between `EVERYONE` (default) and `SANTA_ONLY` (second radio option), and add/edit/remove up to `50` items (title, optional `http://`/`https://` link, optional notes, optional approximate price & currency).
    - Adding an item (`"Add to list"`), updating an item (`"Update item"`), removing an item (`"Remove"`), or changing visibility when a wishlist already exists immediately persists via `PUT /api/v1/groups/:groupId/wishlists/me` and shows clear localized saving/saved/error feedback. Before a participant has saved their first item (`ownWishlist === null`), toggling the visibility radio updates the local selection without creating an empty 0-item wishlist document; the chosen visibility persists as soon as they add their first item.
    - Derives its displayed item list directly from authoritative `ownWishlist?.items ?? []` (no local unsaved multi-step item draft). Read-only when `ARCHIVED`.
    - Non-participating Admins see a concise organizer-only note and zero wishlist editor controls (no `PUT /wishlists/me` call).
    - Zero item-claiming / purchase-tracking controls anywhere (`PR-6`).
  - **`GroupWishlistsCard`** on `GroupDetailPage`:
    - Displays authorized `otherWishlists` with warm festive styling; pins the caller's assigned giftee's wishlist (`isAssignedGiftee === true`) at the top with a distinct **"Your assigned recipient"** badge and visibility label, followed by any other members' `EVERYONE` wishlists.
    - External item links open safely (`target="_blank" rel="noopener noreferrer"`) only for validated `http://`/`https://` URLs; prices format via locale-aware `Intl.NumberFormat` using `item.currency ?? group.budgetCurrency` or plain localized decimals when no currency is configured.
  - **`MyAssignmentCard`** enhancement:
    - Shows a concise localized wishlist status line from `assignment.gifteeWishlistSummary`: renders `assignment.wishlistEmptySummary` (`"No wishlist items yet"`) when `gifteeWishlistSummary === null || gifteeWishlistSummary.itemCount === 0`, and `assignment.wishlistItemsCount` when `itemCount > 0`.
  - **`AnonymousQaCard` + `QaThreadPanel`** on `GroupDetailPage`:
    - Omitted cleanly (zero `GET /qa/threads` calls) in `OPEN`, in `ARCHIVED` from `OPEN` or `REDRAW_REQUIRED`, and for non-participating Admins.
    - In `REDRAW_REQUIRED`: shows a clear localized paused notice without exposing invalidated pairings.
    - In `DRAWN` (and `ARCHIVED` from `DRAWN` as read-only): renders two unmistakably distinct, separately labeled tabs/panels with distinct holiday color coding and explicit role context banners:
      1. **Ask `[Giftee Name]`** (evergreen accent — writing anonymously **as Secret Santa** to `[Giftee Name]`).
      2. **Messages from Your Secret Santa** (crimson/gold accent — replying **as Giftee** to `"Your Secret Santa"`, zero Santa identity).
    - Supports viewing chronological transcripts, **"Load more messages"** pagination when `nextCursor !== null`, manual **"Refresh"**, and sending messages (with live character counter `N / 2000`, Enter/Submit ergonomics, disabled while sending or in `ARCHIVED`/`PAUSED` read-only states).

## 4. UX & Interaction States

All new components render inside `GroupDetailPage` (`AppShellLayout`) using Tailwind CSS v4 responsive breakpoints (**Compact** `< 600px`, **Medium** `600px–839px`, **Expanded** `>= 840px`), `>= 48px` (`min-h-12`) touch targets, accessible roles/labels/live regions, visible focus rings, and cohesive festive Christmas styling (warm evergreen, holly crimson, soft cream, and muted gold accents — never sterile B2B SaaS):

- **Default / Loaded State:**
  - **Participant View (`MEMBER`, `DRAWN`):** Sees `GroupHeaderCard`, festive `MyAssignmentCard` (with giftee wishlist count summary), `AnonymousQaCard` (two distinct tabs: **Ask `[Giftee Name]`** vs. **Messages from Your Secret Santa**), `GroupWishlistsCard` (with giftee's wishlist highlighted first, plus any `EVERYONE` wishlists), `MyWishlistCard` (editor + visibility toggle), and `GroupMemberList`.
  - **Participant View (`MEMBER`, `OPEN`):** Sees `GroupHeaderCard`, `MyWishlistCard`, `GroupWishlistsCard` (showing any `EVERYONE` wishlists), and `GroupMemberList`. Zero Q&A UI rendered or fetched.
  - **Non-Participating Admin View (`ADMIN`, `isParticipating: false`):** Sees `GroupHeaderCard`, `MyAssignmentCard` organizer-only notice (when effectively drawn), `GroupDrawCard`, `GroupExclusionsCard`, `GroupWishlistsCard` (showing only participating members' `EVERYONE` wishlists — never `SANTA_ONLY` wishlists), concise non-participating wishlist note, `GroupMemberList`, and Admin settings/invite/danger-zone cards. Zero Q&A UI rendered or fetched.
- **Loading State:**
  - Wishlists, Q&A threads, and Q&A messages display localized loading indicators (`role="status"`, `aria-live="polite"`).
  - Saving a wishlist or sending a Q&A message disables submit controls and shows localized progress labels (`"Saving..."` / `"Sending..."`) with synchronous in-flight guards to prevent duplicate submissions.
- **Empty State:**
  - **Own Wishlist Empty:** Displays a warm localized prompt encouraging the participant to add their first gift idea, defaulting visibility to **Everyone in the group** (`A-2`) with **Only my Secret Santa** as the second radio option (toggling visibility before saving the first item updates only the local choice without persisting an empty 0-item wishlist).
  - **No Other Visible Wishlists:** Displays a concise localized hint explaining that other members' shared wishlists (and your assigned recipient's wishlist after the draw) will appear here.
  - **Empty Santa Q&A Thread:** Invites the Secret Santa to send an anonymous question (e.g., sizing, favorite flavors, delivery notes) to `[Giftee Name]`.
  - **Empty Giftee Q&A Thread:** Explains that messages from `"Your Secret Santa"` will appear here once they write, and lets the giftee proactively share a helpful note with their Secret Santa if desired.
- **Error State:**
  - **Wishlist Load / Save Errors:** Inline `role="alert"` with Retry (on load) or field-level localized validation messages (e.g., missing title, invalid `http://`/`https://` URL, invalid price/currency, >50 items). On save error during item add/edit, the item editor stays open with typed values preserved and renders the localized inline error alert (`saveErrorKey`) so the user can retry immediately; on visibility/remove error, the UI stays aligned with authoritative server state and displays `saveErrorKey`.
  - **Q&A Load / Send Errors:** Inline `role="alert"` with Retry on load failure; send failures (including `429 RATE_LIMITED`, `409` paused/archived, or network error) preserve the user's drafted message text so nothing is lost.
- **Edge Cases:**
  - **Non-Participating Admin Toggle (`A-6`):** If a participating Admin saves a wishlist pre-draw and switches to non-participating, `MyWishlistCard` immediately hides their draft wishlist (and `GET /wishlists` omits it from both `ownWishlist` and `otherWishlists`); toggling back to participating pre-draw immediately restores their saved draft.
  - **Re-Draw While Viewing Wishlists or Q&A (`A-4`, `PR-6`):** Completing a Re-Draw updates `activeDrawRound.drawId`, automatically reloading `useGroupWishlists` (transferring `SANTA_ONLY` visibility and `isAssignedGiftee` to the new match) and resetting/reloading `useGroupQa` (clearing prior-round transcripts from memory and loading fresh empty threads for the new round).
  - **Group Transition to `REDRAW_REQUIRED` (`A-9`):** Immediately hides `SANTA_ONLY` other wishlists on reload, hides invalidated Q&A pairings behind the paused notice, and still permits participants to edit their own wishlist.
  - **Group `ARCHIVED` (`A-16`):** Disables wishlist editing and Q&A message sending with clear read-only notices while keeping authorized wishlists and active-round Q&A transcripts readable when `preArchiveStatus === 'DRAWN'`.
  - **Compact Mobile Viewport (`320px`–`375px`):** Visibility toggle, wishlist item editor fields, Q&A dual-thread tabs, and long URLs/messages wrap cleanly (`break-words`) with zero horizontal overflow in both `en` and `ru`.

## 5. Privacy & Security Requirements

- **Wishlist Visibility Enforcement (`PR-6`, `A-2`, `A-6`):**
  - `SANTA_ONLY` wishlists are filtered strictly on the backend in `GET /api/v1/groups/:groupId/wishlists` using verified `draws/{activeDrawId}/assignments/{callerUid}` — never returned to the browser for UI hiding.
  - Even if the group Admin discloses the full match graph (`POST /draw/disclose`), a non-Santa Admin NEVER gains access to another participant's `SANTA_ONLY` wishlist.
  - Non-participating Admin's preserved draft wishlist is strictly withheld from both `ownWishlist` and `otherWishlists` while `isParticipating === false`, and `PUT /wishlists/me` rejects non-participating Admins with `403 FORBIDDEN`.
- **Anonymous Q&A Pair Isolation & Zero Santa Identity Leakage (`PR-7`, `A-4`):**
  - `GET /qa/threads` rejects non-participating Admins with `403 FORBIDDEN`, and omits all Santa identity fields (`uid`, `displayName`, `email`, `avatarUrl`) from `asGiftee`.
  - `GET` and `POST /qa/threads/:threadId/messages` verify `caller.isParticipating === true`, `thread.groupId === groupId`, `thread.drawId === group.activeDrawId`, `thread.status === 'ACTIVE'`, and `(callerUid === santaUid || callerUid === gifteeUid)` **before** any cursor lookup or group-status check, returning **`404 NOT_FOUND`** to any non-pair caller (including a non-pair or post-draw opted-out group Admin) and on any prior-round thread.
  - Message documents omit `senderUid` (`data-model.md` §4.10); `senderRole` is always derived strictly server-side and never accepted from client requests.
  - All `threadId` and message `id` values are opaque random UUIDv4 identifiers uncorrelated with participant UIDs.
- **Caching & Transport Hardening:**
  - All 5 wishlist and Q&A endpoints emit **`Cache-Control: no-store`**, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.
  - Direct Firestore client access remains 100% blocked by global default-deny `firebase/firestore.rules`.
- **Logging & Error Redaction (`architecture-guidelines.md` §5.3):**
  - Backend Pino logs and HTTP error envelopes MUST NEVER contain wishlist item titles/notes/URLs, Q&A message bodies, `santaUid`/`gifteeUid`, display names, or emails.
  - `backend/src/config/logger.ts` extends `SENSITIVE_LOG_FIELDS` with `'title'`, `'body'`, `'messages'`, `'wishlist'`, `'wishlists'`, `'ownWishlist'`, `'otherWishlists'`, `'items'`, `'notes'`, `'asSanta'`, and `'asGiftee'` (avoiding `'url'` so redacted `req.url` route diagnostics remain intact).
- **Safe External Link Rendering:**
  - Wishlist item URLs accept strictly `http://` and `https://` schemes on both backend and frontend, and render with `target="_blank" rel="noopener noreferrer"`.
- **Ad-Free & Tracking-Free Compliance:**
  - Zero third-party ad networks, affiliate link rewriters, behavioral analytics SDKs, or tracking pixels are introduced anywhere in `shared/`, `backend/`, `firebase/`, or `web/`.

## 6. Internationalization (i18n) & Notifications Impact

- **User-Facing Strings (`web/` via `@ssanta/shared`):**
  - Zero hardcoded user-facing strings anywhere in `web/src/` or `backend/src/`.
  - Synchronized 1:1 additions to `shared/src/i18n/locales/en.json` and `ru.json` (verified by Vitest parity tests):
    - `wishlists.*`: section headings ("Your wishlist", "Group wishlists"), visibility labels & privacy hints (`EVERYONE`, `SANTA_ONLY`), item form labels (title, store link, notes, approx price, currency, group currency fallback), add/edit/remove actions (with `"Saving..."` progress and `"Wishlist saved"` notice — no separate `wishlists.saveButton` key), empty states, item count (`{{count}} / {{max}}`), assigned-giftee badge ("Your assigned recipient"), non-participating Admin notice, archived read-only notice, and client validation copy.
    - `qa.*`: section heading, dual-thread tab labels (`Ask {{name}}`, `Messages from Your Secret Santa`), `yourSecretSanta` alias (`"Your Secret Santa"` — matching `counterpartAliasKey: "qa.yourSecretSanta"` in `api-contract.md` §3.9), unmistakable role-context banners for Santa vs. Giftee threads, `"You"` sender label, empty states for both threads, message composer placeholder/send/sending labels, character count (`{{count}} / {{max}}`), Load more / Refresh actions, paused (`REDRAW_REQUIRED`) & archived read-only notices.
    - `assignment.*`: additive wishlist summary keys (`wishlistItemsCount`, `wishlistEmptySummary`).
    - `errors.*`: `wishlistTooManyItems`, `wishlistItemTitleInvalid`, `wishlistItemUrlInvalid`, `wishlistItemNotesInvalid`, `wishlistItemPriceInvalid`, `wishlistItemCurrencyInvalid`, `wishlistItemPriceCurrencyInvalid`, `wishlistDuplicateItemId`, `qaMessageBodyInvalid`, `qaThreadPaused`, `invalidPaginationCursor`.
- **Email Notifications (`backend/` — M5 Readiness):**
  - Live transactional Resend email delivery (`PR-8`, `A-7`, `A-15`) lands in Milestone `M5`.
  - Feature `006` prepares `M5` cleanly with zero future schema changes:
    1. Post-draw wishlist item saves in `DRAWN` groups atomically upsert `PENDING` `wishlistDigests/{drawId}_{gifteeUid}` honoring `users/{santaUid}.notificationPrefs.wishlistUpdates` (`A-7`, `A-15`), and existing `M2`/`M3` Archive, Draw Invalidation, and Re-Draw transactions already cancel stale `PENDING` digests atomically.
    2. Anonymous Q&A `POST /messages` resolves the counterpart strictly server-side so `M5` plugs `NotificationSender` (`ANONYMOUS_QA_MESSAGE`) post-commit while omitting all Santa identity fields when notifying the Giftee.
- **Locale & Formatting:**
  - `approxPrice` formats using locale-aware `Intl.NumberFormat` (`en` / `ru`) with `item.currency ?? group.budgetCurrency`, or plain localized decimal formatting when neither currency is set (`PR-6`).
  - `updatedAt` and Q&A `createdAt` / `lastMessageAt` timestamps format via locale-aware `Intl.DateTimeFormat` (`en` / `ru`).

## 7. Documented Assumptions & Rationale

- **Assumption 1 (Wishlist Digest Trigger on Item Changes Only):** `PUT /api/v1/groups/:groupId/wishlists/me` in a `DRAWN` group enqueues/extends `wishlistDigests/{drawId}_{gifteeUid}` only when the normalized `items` array actually changed (added, edited, removed, or reordered items), and skips enqueueing if only `visibility` changed or the saved items are identical — *Rationale:* The assigned Secret Santa can already view both `SANTA_ONLY` and `EVERYONE` wishlists; avoiding digest alerts on visibility-only toggles or no-op saves prevents confusing empty-change emails (`A-7`).
- **Assumption 2 (Wishlist `approxPrice` / `currency` Validation):** Allowing `approxPrice !== null && currency === null` (inheriting `group.budgetCurrency` or plain numeric display per `PR-6`), while rejecting `approxPrice === null && currency !== null` (`400 VALIDATION_ERROR`) — *Rationale:* Matches `PR-6` and `data-model.md` §4.6 while preventing meaningless orphan currency tags without a price.
- **Assumption 3 (Duplicate Incoming `item.id` Rejection):** Rejecting duplicate `item.id` values (when `id` is provided) inside a single `PUT /wishlists/me` items array with `400 VALIDATION_ERROR` — *Rationale:* Prevents ambiguous `createdAt` preservation and duplicate React/DOM keys.
- **Assumption 4 (Chronological Ascending Q&A Pagination with Opaque Base64url Cursor):** `GET /qa/threads/:threadId/messages` returns messages in `createdAt ASC` order (matching the example in `api-contract.md` §3.9) and encodes `nextCursor` as an opaque base64url token resolving to a Firestore `DocumentSnapshot` cursor (`startAfter(docSnap)`) — *Rationale:* Uses Firestore's built-in single-field index on `messages.createdAt` (zero extra composite indexes needed), avoids timestamp-collision truncation bugs, leaks zero PII/UIDs, and cleanly rejects tampered/cross-thread cursors with `400 VALIDATION_ERROR`.
- **Assumption 5 (Per-UID Q&A Send Rate Limit):** `POST /qa/threads/:threadId/messages` enforces `QA_MESSAGE_RATE_LIMIT_MAX = 30` messages per `QA_MESSAGE_RATE_LIMIT_WINDOW_MS = 600_000` ms (10 minutes) per UID — *Rationale:* Comfortable for active real-time gift Q&A conversations while blocking spam or automated message flooding (`api-contract.md` §1.7).

## 8. Out of Scope (Non-Goals)

- **Wishlist Item Claiming / "Mark as Purchased" (`PR-6`, `requirements.md` §4):** Explicitly excluded from v1; wishlists carry zero purchase-tracking state or UI.
- **Live Transactional Email Delivery & Digest Sweeper (`PR-8`, `M5`):** Resend provider integration, `POST /internal/jobs/flush-wishlist-digests` Cloud Scheduler/cron job, and outbound Q&A / Wishlist Digest emails land in Milestone `M5` (Feature `006` persists `PENDING` `wishlistDigests` records ready for `M5`).
- **Real-Time WebSocket / Push Delivery for Q&A:** Q&A uses clean authenticated REST polling/refresh and immediate optimistic/confirmed updates on send; live WebSocket/SSE push is out of scope for v1.
- **Image Attachments or Rich-Text Markdown in Wishlists / Q&A:** Both wishlist notes and Q&A messages are strictly plain text (`1..1000` and `1..2000` chars respectively) to minimize XSS/storage surface.
