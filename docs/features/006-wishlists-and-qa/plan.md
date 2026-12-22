# Technical Plan: 006 — Per-Group Wishlists, Visibility Controls & Dual-Thread Anonymous Q&A Messaging

- **Status:** Implemented
- **Product Specification:** [spec.md](spec.md)
- **Affected Packages:** `shared`, `backend`, `web` *(global default-deny `firebase/firestore.rules` and composite indexes in `firebase/firestore.indexes.json` already cover all M4 collections and queries)*

## 1. Architecture & Design Summary

Feature `006` implements Milestone `M4` across `@ssanta/shared`, `@ssanta/backend`, and `@ssanta/web` while strictly upholding Clean Architecture inward layer boundaries ([architecture-guidelines.md](../../architecture/architecture-guidelines.md)), Pragmatic SOLID & zero God Objects ([engineering-principles.md](../../architecture/engineering-principles.md)), function length `< 100` physical lines, PR size `< 750` hand-written changed lines, and server-enforced privacy/anonymity invariants ([api-contract.md](../../architecture/api-contract.md), [data-model.md](../../architecture/data-model.md)).

```mermaid
flowchart TB
    subgraph Shared["@ssanta/shared (Pure Domain, Contracts & i18n — Zero IO/Framework Deps)"]
        Constants["domain/constants.ts & enums.ts (QaParticipantRole, QaThreadStatus, bounds & rate limits)"]
        Contracts["contracts/{wishlist,qa}.ts (.strict() Zod schemas + http/https URL validator)"]
        I18n["i18n/locales/{en,ru}.json (wishlists.*, qa.*, assignment.*, errors.*)"]
    end

    subgraph Web["@ssanta/web (React 19 + React Router v8 + firebase/auth ONLY)"]
        WebUI["ui/ (MyWishlistCard, WishlistItemEditor, WishlistItemList, GroupWishlistsCard, AnonymousQaCard, QaThreadPanel)"]
        WebState["state/ (useGroupWishlists, useGroupQa, useQaThreadMessages)"]
        WebAdapters["adapters/wishlist-qa-client.ts (5 M4 endpoints composed into GroupsApiClient)"]
    end

    subgraph Backend["@ssanta/backend (Fastify 5 + firebase-admin)"]
        BackendHTTP["http/{wishlists,qa}-route.ts (Auth + Verified Email + no-store headers)"]
        BackendApp["application/{wishlist,qa}-use-cases.ts (Zod validation + Q&A rate limiting)"]
        BackendPorts["ports/{wishlist,qa}-repository.ts (Dedicated focused ports — zero God Object)"]
        BackendAdapters["adapters/firestore-{wishlist,qa}-repository.ts (Atomic tx + strict masking)"]
    end

    subgraph Firebase["Cloud Firestore (Default-Deny Security Rules)"]
        Collections["groups/{id}, members/{uid}, draws/{id}/assignments/{uid}, wishlists/{uid}, wishlistDigests/{id}, qaThreads/{id}, messages/{id}, users/{uid}"]
    end

    WebUI -->|"i18n keys & types"| Shared
    WebState --> WebAdapters
    WebState --> Shared
    WebAdapters -->|"HTTPS JSON + Bearer ID Token"| BackendHTTP

    BackendHTTP -->|"Zod validation"| Contracts
    BackendHTTP --> BackendApp
    BackendApp --> BackendPorts
    BackendAdapters -.->|"implements"| BackendPorts
    BackendAdapters -->|"Single atomic runTransaction / O(1) indexed queries"| Collections
```

### Key Architectural & Boundary Decisions

- **Separate Focused Backend Ports (`WishlistRepository` & `QaRepository`):** Rather than growing `GroupRepository` or `DrawRepository` into God Objects, Feature `006` adds two narrow ports (`backend/src/ports/wishlist-repository.ts` and `backend/src/ports/qa-repository.ts`), implemented by `FirestoreWishlistRepository` and `FirestoreQaRepository` with dedicated mapper modules (`firestore-wishlist-mappers.ts`, `firestore-qa-mappers.ts`) so every function stays comfortably `< 80` physical lines.
- **Zero Duplicate Domain Logic:** `isValidHttpOrHttpsUrl`, wishlist item validation/normalization, Q&A message/query schemas, and all named constants live strictly in `@ssanta/shared` so `backend/` and `web/` validate identically.
- **Strict Read-Before-Write Atomic Transactions:**
  - `FirestoreWishlistRepository.putMyWishlist`: reads `groups/{groupId}`, `members/{callerUid}`, `wishlists/{callerUid}`, and (if `DRAWN`) `draws/{activeDrawId}`, `qaThreads` `(drawId, gifteeUid)`, `users/{santaUid}`, and `wishlistDigests/{drawId}_{callerUid}` **before** writing `wishlists/{callerUid}` and (when `items` changed and Santa has `wishlistUpdates !== false`) upserting `PENDING` `wishlistDigests/{drawId}_{callerUid}`.
  - `FirestoreQaRepository.sendQaMessage`: inside a single `runTransaction`, reads `groups/{groupId}`, `members/{callerUid}`, and `qaThreads/{threadId}`, enforces the strict active-round pair check **first** (`404 NOT_FOUND` on any failure), enforces the group write-status check **second** (`409 GROUP_ARCHIVED` / `409 CONFLICT`), then writes `messages/{messageId}` (without `senderUid`) and updates `qaThreads/{threadId}.lastMessageAt`.
- **Zero-Index-Addition Pagination:** `listQaMessages` queries `messages.orderBy('createdAt', 'asc')` using Firestore's built-in single-field index, applying `startAfter(cursorSnap)` and `limit(limit + 1)` with an opaque base64url cursor `{ id: messageId }`. Extending `QueryLike` in `firestore-group-mappers.ts` and `FakeFirestore` in `backend/tests/support/fake-firestore.ts` with `limit(n)`, `startAfter(docSnap)`, and implicit document-ID ascending (`__name__ ASC`) tie-breaking in `sortEntries` keeps both production Firestore and deterministic unit tests 100% aligned.
- **Interface-Segregated Web Hooks & Stateless UI:** `web/src/adapters/wishlist-qa-client.ts` builds the 5 M4 endpoint methods and composes them cleanly into `GroupsApiClient` (zero breaking signature changes to `AppProps` or `GroupDetailRoute`), while `useGroupWishlists` and `useGroupQa` depend only on narrow `Pick<GroupsApiClient, ...>` slices. All `web/src/ui/**` components remain 100% stateless regarding adapters/network and contain zero imports from `adapters/` or `firebase/*`.

## 2. Documentation Updates Required First

Per [AGENTS.md](../../../AGENTS.md) §1.1 and [docs/workflow/development-workflow.md](../../workflow/development-workflow.md):

- [x] `docs/features/006-wishlists-and-qa/spec.md` & `plan.md` *(authored; must pass independent fresh-context `inherit` spec review loop with zero open High/Medium findings before coding begins)*.
- [x] `docs/features/README.md` & `docs/product/roadmap.md` *(updated to track M4 Feature `006`)*.
- [x] `docs/architecture/api-contract.md` §1.6, §1.7, §3.8 & §3.9: Clarified `Cache-Control: no-store` on `PUT /wishlists/me`, five named constants (`MAX_WISHLIST_ITEM_TITLE_LENGTH`, `MAX_WISHLIST_ITEM_URL_LENGTH`, `MAX_QA_CURSOR_LENGTH`, `QA_MESSAGE_RATE_LIMIT_MAX`, `QA_MESSAGE_RATE_LIMIT_WINDOW_MS`), duplicate `item.id` and `approxPrice`/`currency` validation rules, item-change trigger for `wishlistDigests`, and chronological `createdAt ASC` opaque-cursor pagination on `GET /qa/threads/:threadId/messages`.
- [x] `docs/architecture/data-model.md` §3, §4.6 & §4.11: Added the five named constants above to §3 and synchronized the `approxPrice`/`currency` and item-change digest clarifications.
- [x] Package-level docs updated inside their owning PRs:
  - `shared/README.md` & `shared/docs/architecture.md` (PR 1)
  - `backend/README.md` & `backend/docs/architecture.md` (PR 6)
  - `web/README.md` & `web/docs/architecture.md` (PR 15)
- [x] Completion changelog entry in `docs/changelog/2026-12-11_2034-implement-feature-006-wishlists-and-qa.md`, Feature `006` status -> `Implemented`, and Milestone `M4` -> `Complete` (PR 15).

## 3. Detailed Design by Module

### 3.1 Shared Domain, Validation & Contracts (`shared/` — `@ssanta/shared`)

- **Named Constants & Enums (`shared/src/domain/constants.ts`, `shared/src/domain/enums.ts`):**
  - Add constants to `constants.ts`:
    - `MAX_WISHLIST_ITEM_TITLE_LENGTH = 160`
    - `MAX_WISHLIST_ITEM_URL_LENGTH = 2048`
    - `QA_MESSAGE_RATE_LIMIT_MAX = 30`
    - `QA_MESSAGE_RATE_LIMIT_WINDOW_MS = 600_000`
    - `MAX_QA_CURSOR_LENGTH = 256`
  - Existing constants reused verbatim: `MAX_WISHLIST_ITEMS = 50`, `MAX_WISHLIST_ITEM_NOTES_LENGTH = 1000`, `MAX_QA_MESSAGE_LENGTH = 2000`, `DEFAULT_QA_PAGE_SIZE = 50`, `MAX_QA_PAGE_SIZE = 100`, `WISHLIST_DIGEST_DEBOUNCE_MINUTES = 15`, `MAX_BUDGET_AMOUNT = 1_000_000_000`, `FIRESTORE_COLLECTIONS` (`wishlists`, `wishlistDigests`, `qaThreads`, `messages`, `users`, `draws`, `assignments`).
  - Add enums to `enums.ts`:
    - `QA_PARTICIPANT_ROLES = ['SANTA', 'GIFTEE'] as const`, `QaParticipantRole`, `QaParticipantRoleSchema`.
    - `QA_THREAD_DOCUMENT_STATUSES = ['ACTIVE', 'ARCHIVED'] as const`, `QaThreadDocumentStatus`, `QaThreadDocumentStatusSchema`.
    - `QA_THREAD_STATUSES = ['ACTIVE', 'PAUSED', 'ARCHIVED'] as const`, `QaThreadStatus`, `QaThreadStatusSchema`.
    - `WISHLIST_DIGEST_STATUSES = ['PENDING', 'SENT', 'CANCELLED'] as const`, `WishlistDigestStatus`, `WishlistDigestStatusSchema`.
- **Wishlist Contracts (`shared/src/contracts/wishlist.ts`, re-exported from `shared/src/index.ts`):**
  - `isValidHttpOrHttpsUrl(value: string): boolean`: rejects any string matching `ASCII_CONTROL_CHAR_PATTERN`, then validates trimmed `1..MAX_WISHLIST_ITEM_URL_LENGTH` URL parsing via `new URL(...)` with `protocol === 'http:' || protocol === 'https:'` and non-empty `hostname` (strictly rejecting `javascript:`, `data:`, `file:`, `ftp:`, etc.).
  - `HttpOrHttpsUrlSchema`: trimmed string validated with `isValidHttpOrHttpsUrl` (`'errors.wishlistItemUrlInvalid'`).
  - `NullableWishlistUrlSchema`: preprocesses empty/whitespace-only string to `null`, then `HttpOrHttpsUrlSchema.nullable()`.
  - `NullableWishlistNotesSchema`: preprocesses empty/whitespace-only string to `null`, then trimmed `1..MAX_WISHLIST_ITEM_NOTES_LENGTH` (`'errors.wishlistItemNotesInvalid'`) `.nullable()`.
  - `WishlistApproxPriceSchema`: dedicated `z.number({ invalid_type_error: 'errors.wishlistItemPriceInvalid' }).refine(isValidBudgetAmount, 'errors.wishlistItemPriceInvalid')` (reusing the pure `isValidBudgetAmount` predicate instead of `BudgetAmountSchema` so errors emit wishlist-specific keys).
  - `WishlistCurrencySchema`: dedicated `z.string({ invalid_type_error: 'errors.wishlistItemCurrencyInvalid' }).trim().length(ISO_CURRENCY_CODE_LENGTH, 'errors.wishlistItemCurrencyInvalid').regex(ISO_CURRENCY_CODE_PATTERN, 'errors.wishlistItemCurrencyInvalid')` (reusing `ISO_CURRENCY_CODE_LENGTH` and `ISO_CURRENCY_CODE_PATTERN` instead of `BudgetCurrencySchema`).
  - `NullableWishlistCurrencySchema`: preprocesses empty/whitespace-only string to `null` (matching `NullableWishlistUrlSchema` and `NullableWishlistNotesSchema` so cleared form inputs normalize cleanly), then `WishlistCurrencySchema.nullable()` (rejecting non-empty invalid strings with `'errors.wishlistItemCurrencyInvalid'`).
  - `WishlistItemInputSchema` (`.strict()`):
    - `id`: `FirestoreDocIdSchema.optional()`
    - `title`: `z.string().trim().min(1, 'errors.wishlistItemTitleInvalid').max(MAX_WISHLIST_ITEM_TITLE_LENGTH, 'errors.wishlistItemTitleInvalid')`
    - `url`: `NullableWishlistUrlSchema.optional().default(null)`
    - `notes`: `NullableWishlistNotesSchema.optional().default(null)`
    - `approxPrice`: `WishlistApproxPriceSchema.nullable().optional().default(null)`
    - `currency`: `NullableWishlistCurrencySchema.optional().default(null)`
    - `.refine((item) => !(item.approxPrice === null && item.currency !== null), { message: 'errors.wishlistItemPriceCurrencyInvalid', path: ['currency'] })`
  - `PutMyWishlistRequestSchema` (`.strict()`):
    - `visibility`: `WishlistVisibilitySchema`
    - `items`: `z.array(WishlistItemInputSchema).max(MAX_WISHLIST_ITEMS, 'errors.wishlistTooManyItems')` with `.superRefine(...)` rejecting duplicate `item.id` values (when `id` is provided) with `'errors.wishlistDuplicateItemId'`.
  - Response schemas (all `.strict()`):
    - `WishlistItemSchema`: `{ id: NonEmptyId, title, url: HttpOrHttpsUrlSchema.nullable(), notes: z.string().trim().min(1).max(MAX_WISHLIST_ITEM_NOTES_LENGTH).nullable(), approxPrice: WishlistApproxPriceSchema.nullable(), currency: WishlistCurrencySchema.nullable() }`.
    - `OwnWishlistSchema`: `{ ownerUid: NonEmptyId, visibility: WishlistVisibilitySchema, items: z.array(WishlistItemSchema).max(MAX_WISHLIST_ITEMS), updatedAt: IsoTimestamp }`.
    - `WishlistOwnerSummarySchema`: `{ uid: NonEmptyId, displayName: z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH), avatarUrl: HttpsUrlSchema.nullable() }`.
    - `OtherWishlistSchema`: `{ owner: WishlistOwnerSummarySchema, visibility: WishlistVisibilitySchema, isAssignedGiftee: z.boolean(), items: z.array(WishlistItemSchema).max(MAX_WISHLIST_ITEMS), updatedAt: IsoTimestamp }`.
    - `GetGroupWishlistsResponseSchema`: `{ ownWishlist: OwnWishlistSchema.nullable(), otherWishlists: z.array(OtherWishlistSchema) }`.
- **Anonymous Q&A Contracts (`shared/src/contracts/qa.ts`, re-exported from `shared/src/index.ts`):**
  - `GroupQaThreadParamsSchema` (`.strict()`): `{ groupId: FirestoreDocIdSchema, threadId: FirestoreDocIdSchema }`.
  - `ListQaMessagesQuerySchema` (`.strict()`):
    - `limit`: optional strict base-10 positive integer parsed from `/^[1-9]\d*$/` strings or safe positive integers within `1..MAX_QA_PAGE_SIZE` (`100`), defaulting to `DEFAULT_QA_PAGE_SIZE` (`50`) — **never** using loose `z.coerce.number()` (rejects `""`, booleans, hex `0x10`, scientific notation `1e2`, floats, `0`, negatives, or `> 100` with `400 VALIDATION_ERROR`).
    - `cursor`: optional trimmed non-empty string (`1..MAX_QA_CURSOR_LENGTH`) matching `/^[A-Za-z0-9_-]+$/` with error key `'errors.invalidPaginationCursor'`.
  - `SendQaMessageRequestSchema` (`.strict()`):
    - `body`: `z.string().trim().min(1, 'errors.qaMessageBodyInvalid').max(MAX_QA_MESSAGE_LENGTH, 'errors.qaMessageBodyInvalid')`.
  - Response schemas (all `.strict()`, enforcing zero Santa UID fields in Giftee and Message DTOs!):
    - `SantaQaThreadSummarySchema`: `{ threadId: NonEmptyId, role: z.literal('SANTA'), giftee: GifteeSummarySchema, status: QaThreadStatusSchema, lastMessageAt: IsoTimestamp.nullable() }`.
    - `GifteeQaThreadSummarySchema`: `{ threadId: NonEmptyId, role: z.literal('GIFTEE'), counterpartAliasKey: z.literal('qa.yourSecretSanta'), status: QaThreadStatusSchema, lastMessageAt: IsoTimestamp.nullable() }`.
    - `ListQaThreadsResponseSchema`: `{ asSanta: SantaQaThreadSummarySchema.nullable(), asGiftee: GifteeQaThreadSummarySchema.nullable() }`.
    - `QaMessageSchema`: `{ id: NonEmptyId, senderRole: QaParticipantRoleSchema, isOwnMessage: z.boolean(), body: z.string().trim().min(1).max(MAX_QA_MESSAGE_LENGTH), createdAt: IsoTimestamp }`.
    - `ListQaMessagesResponseSchema`: `{ threadId: NonEmptyId, viewerRole: QaParticipantRoleSchema, status: QaThreadStatusSchema, messages: z.array(QaMessageSchema), nextCursor: z.string().min(1).nullable() }`.
- **i18n Resource Bundles (`shared/src/i18n/locales/en.json` & `ru.json`):**
  - Add synchronized 1:1 keys for `wishlists.*`, `qa.*`, `assignment.*`, and new `errors.*` keys listed in [spec.md](spec.md) §6.

### 3.2 Backend API & Trusted Server Logic (`backend/` — `@ssanta/backend`)

- **Logging Redaction (`backend/src/config/logger.ts`):**
  - Extend `SENSITIVE_LOG_FIELDS` with `'title'`, `'body'`, `'messages'`, `'wishlist'`, `'wishlists'`, `'ownWishlist'`, `'otherWishlists'`, `'items'`, `'notes'`, `'asSanta'`, and `'asGiftee'` (explicitly keeping `'url'` out so `serializeRequest` keeps `req.url` diagnostics intact).
- **Focused Repository Ports:**
  - `backend/src/ports/wishlist-repository.ts` (`WishlistRepository`):
    - `listWishlists(groupId: string, callerUid: string): Promise<GetGroupWishlistsResponse>`
    - `putMyWishlist(groupId: string, callerUid: string, input: PutMyWishlistRequest, now: Date): Promise<OwnWishlist>`
  - `backend/src/ports/qa-repository.ts` (`QaRepository`):
    - `listQaThreads(groupId: string, callerUid: string): Promise<ListQaThreadsResponse>`
    - `listQaMessages(groupId: string, callerUid: string, threadId: string, options: { limit: number; cursor?: string }): Promise<ListQaMessagesResponse>`
    - `sendQaMessage(groupId: string, callerUid: string, threadId: string, body: string, now: Date): Promise<QaMessage>`
- **Application Use Cases (`backend/src/application/wishlist-use-cases.ts`, `backend/src/application/qa-use-cases.ts`):**
  - `listGroupWishlists`, `putMyWishlist`: validate params/body with `.strict()` Zod schemas, delegate to `WishlistRepository`, assert output against response schemas.
  - `listGroupQaThreads`, `listQaThreadMessages`: validate params/query with `.strict()` Zod schemas, delegate to `QaRepository`, assert output against response schemas (guaranteeing `.strict()` strips/fails on any accidental extra field such as `santaUid`!).
  - `sendQaThreadMessage`:
    1. Enforce per-UID sliding-window rate limit via `rateLimiter.consume('qa-message:' + authUser.uid, QA_MESSAGE_RATE_LIMIT_MAX, QA_MESSAGE_RATE_LIMIT_WINDOW_MS)` -> `429 RATE_LIMITED` (`Retry-After`) if exceeded.
    2. Validate params (`GroupQaThreadParamsSchema`) and body (`SendQaMessageRequestSchema` — `.strict()` rejects any client-supplied `senderRole`/`santaUid`/`gifteeUid`/`recipientUid`).
    3. Delegate to `QaRepository.sendQaMessage(groupId, authUser.uid, threadId, parsed.body, clock.now())` and assert `QaMessageSchema`.
- **HTTP Routes (`backend/src/http/wishlists-route.ts`, `backend/src/http/qa-route.ts`, wired in `build-server.ts` & `index.ts`):**
  - All 5 routes guarded by `preHandler: [createRequireAuthenticatedUser(d.tokenVerifier), requireVerifiedEmail]` and emit **`Cache-Control: no-store`**:
    1. `GET /api/v1/groups/:groupId/wishlists` -> `200 OK`, `Cache-Control: no-store`
    2. `PUT /api/v1/groups/:groupId/wishlists/me` -> `200 OK`, `Cache-Control: no-store`
    3. `GET /api/v1/groups/:groupId/qa/threads` -> `200 OK`, `Cache-Control: no-store`
    4. `GET /api/v1/groups/:groupId/qa/threads/:threadId/messages` -> `200 OK`, `Cache-Control: no-store`
    5. `POST /api/v1/groups/:groupId/qa/threads/:threadId/messages` -> `201 Created`, `Cache-Control: no-store`
  - Add optional `wishlistRepository` and `qaRepository` (with `UNCONFIGURED_*` defaults) to `ServerDependencies` and Fastify decorators in `backend/src/http/build-server.ts`, and wire `new FirestoreWishlistRepository(firestore)` + `new FirestoreQaRepository(firestore)` in `backend/src/index.ts`.
- **Firestore Adapters & Mappers:**
  - **Query Interface & `FakeFirestore` Extension (`backend/src/adapters/firestore-group-mappers.ts`, `backend/tests/support/fake-firestore.ts`):**
    - Add `limit(count: number): Q` and `startAfter(snapshot: DocSnap<D>): Q` to `QueryLike<D, Q>` (both natively implemented by `@google-cloud/firestore`'s `Query`).
    - In `FakeFirestore`'s `sortEntries`, add implicit document-ID ascending (`__name__ ASC`) tie-breaking alongside `limit(n)` and `startAfter(docSnap)` so same-timestamp pagination tests accurately match Cloud Firestore's deterministic ordering.
  - **`firestore-wishlist-mappers.ts` & `firestore-wishlist-repository.ts`:**
    - `StoredWishlistDocumentSchema`, `StoredWishlistItemSchema`, `StoredWishlistDigestSchema`, `StoredUserPrefsSchema` (`notificationPrefs.wishlistUpdates` boolean, defaulting `true`).
    - Pure helper `haveWishlistItemsChanged(previous, next)` comparing normalized item lists `(title, url, notes, approxPrice, currency)` by position and value.
    - Pure helper `mergeWishlistItems(existingItems, incomingItems, now)` preserving `id` & `createdAt` when incoming `id` matches an existing item (and preserving `updatedAt` if that item's content is identical, else updating `updatedAt = ts`), generating `randomUUID()` for new items.
    - `listWishlists`: reads `group`, `members/*`, `wishlists/*`, and (when participating & effectively drawn) `draws/{activeDrawId}` + `assignments/{callerUid}` in parallel; applies strict `SANTA_ONLY` and `isParticipating` filtering; sorts `isAssignedGiftee` first then `displayName` / `uid`.
    - `putMyWishlist`: single atomic `runTransaction` with strict read-before-write; verifies membership (`403`), `isParticipating` (`403`), not `ARCHIVED` (`409 GROUP_ARCHIVED`); reads `wishlists/{callerUid}` and (when `DRAWN` + `activeDrawId`) `draws/{activeDrawId}`, `qaThreads` queried strictly with ONLY the 2-field indexed equality filters `(drawId, gifteeUid)` and filtering `thread.status === 'ACTIVE'` in memory (never adding a 3rd `.where('status', ...)` clause that would require an undeclared 3-field index), `users/{santaUid}`, and `wishlistDigests/${activeDrawId}_${callerUid}`; writes `wishlists/{callerUid}` and conditionally upserts `PENDING` `wishlistDigests` when `items` changed and Santa has `wishlistUpdates !== false`.
  - **`firestore-qa-mappers.ts` & `firestore-qa-repository.ts`:**
    - `StoredQaThreadSchema`, `StoredQaMessageSchema`.
    - `deriveQaThreadWireStatus(group)`: `'ACTIVE'` when `DRAWN`, `'PAUSED'` when `REDRAW_REQUIRED`, `'ARCHIVED'` when `ARCHIVED`.
    - `encodeQaCursor(messageId)` / `decodeQaCursor(rawCursor)`: enforces `/^[A-Za-z0-9_-]+$/` regex check strictly BEFORE `Buffer.from(rawCursor, 'base64url')`, then validates parsed JSON with a `.strict()` Zod schema `{ id: FirestoreDocIdSchema }`, throwing `400 VALIDATION_ERROR` with `'errors.invalidPaginationCursor'` on any mismatch.
    - `assertActiveRoundParticipant(group, member, thread, callerUid)`: single pure guard checking `member.isParticipating === true && thread !== null && thread.groupId === group.id && group.activeDrawId !== null && thread.drawId === group.activeDrawId && thread.status === 'ACTIVE' && (callerUid === thread.santaUid || callerUid === thread.gifteeUid)` -> throws `notFoundError()` on any failure! Used by **both** `listQaMessages` and `sendQaMessage` before any cursor lookup or group-status check so a post-draw opted-out Admin uniformly receives `404 NOT_FOUND` on both `GET` and `POST`.
    - `listQaThreads`: checks group (`404`), member (`403`), `caller.isParticipating` (`403`); returns `{ asSanta: null, asGiftee: null }` unless `isEffectivelyDrawn(group)` and `draw.status === 'ACTIVE'`; queries `qaThreads` using **ONLY** the 2-field indexed equality filters `(drawId, santaUid)` and `(drawId, gifteeUid)` and filters `thread.status === 'ACTIVE'` in memory (never adding a 3rd `.where('status', ...)` clause); resolves giftee display snapshot strictly for `asSanta`; strips all Santa fields from `asGiftee`.
    - `listQaMessages`: enforces `assertActiveRoundParticipant` (`404`) strictly **BEFORE** any `cursorSnap` lookup (zero message-existence oracle for unauthorized callers); validates optional `cursor` doc exists inside `threadRef.collection('messages')` (`400 VALIDATION_ERROR` with `'errors.invalidPaginationCursor'` if missing); runs `messages.orderBy('createdAt', 'asc')` + optional `startAfter(cursorSnap)` + `limit(limit + 1)`; maps strictly to `{ id, senderRole, isOwnMessage, body, createdAt }`.
    - `sendQaMessage`: single atomic `runTransaction`; enforces `assertActiveRoundParticipant` (`404`) FIRST, then `ARCHIVED` (`409 GROUP_ARCHIVED`) and `status !== 'DRAWN'` (`409 CONFLICT` `'errors.qaThreadPaused'`); writes `messages/{randomUUID()}` (without `senderUid`) and updates `qaThreads/{threadId}.lastMessageAt`.
- **Verification of `FirestoreDrawRepository.getMyAssignment`:**
  - Already reads `groups/{groupId}/wishlists/{assignment.receiverUid}` via `parseStoredWishlistSummary` (lines 270–280 of `firestore-draw-repository.ts`) and returns `{ itemCount, visibility, updatedAt }` or `null`. We will add an integration test confirming `FirestoreWishlistRepository.putMyWishlist` + `FirestoreDrawRepository.getMyAssignment` interop seamlessly.

### 3.3 Web Frontend (`web/` — `@ssanta/web`)

- **API Client (`web/src/adapters/wishlist-qa-client.ts` & `web/src/adapters/groups-client.ts`):**
  - Add 5 methods to `GroupsApiClient` via `createWishlistQaClientMethods(json)` in `web/src/adapters/wishlist-qa-client.ts`:
    1. `getGroupWishlists(groupId, signal?)` -> `GET /api/v1/groups/:groupId/wishlists`
    2. `putMyWishlist(groupId, input, signal?)` -> `PUT /api/v1/groups/:groupId/wishlists/me`
    3. `listQaThreads(groupId, signal?)` -> `GET /api/v1/groups/:groupId/qa/threads`
    4. `listQaMessages(groupId, threadId, query?, signal?)` -> `GET /api/v1/groups/:groupId/qa/threads/:threadId/messages`
    5. `sendQaMessage(groupId, threadId, input, signal?)` -> `POST /api/v1/groups/:groupId/qa/threads/:threadId/messages`
- **State Hooks (`web/src/state/` — every function `< 100` physical lines):**
  - `use-group-wishlists.ts`:
    - Narrow client dependency: `Pick<GroupsApiClient, 'getGroupWishlists' | 'putMyWishlist'>`.
    - Receives `memberSyncKey` from `GroupDetailRoute` (matching `useGroupExclusions`), and fetches when `groupId !== null`; re-fetches when `groupId`, `activeDrawId`, `groupStatus`, `preArchiveStatus`, `isParticipating`, or `memberSyncKey` changes (so Draw/Re-Draw, member removals, Admin participation toggles, and `REDRAW_REQUIRED` transitions immediately reload server-authorized wishlists).
    - Uses `AbortController`, monotonic `req` ID, `gen` counter, synchronous `busy` ref guard, and deferred `pendingReload` flag: while a `saveWishlist` `PUT` is in flight, non-reset `fetchList(false)` reloads are deferred so a concurrent `GET` cannot overwrite freshly saved state and are flushed once the `PUT` settles; `saveWishlist(input)` aborts any in-flight list fetch, increments `req`, calls `putMyWishlist`, updates `ownWishlist`, and returns `{ ok: true } | { ok: false, errorKey }`.
  - `use-qa-thread-messages.ts` & `use-group-qa.ts`:
    - Narrow client dependency: `Pick<GroupsApiClient, 'listQaThreads' | 'listQaMessages' | 'sendQaMessage'>`.
    - `useGroupQa` enables thread fetching **strictly** when `groupId !== null && isParticipating && activeDrawId !== null && isEffectivelyDrawn` (never calls `/qa/threads` for non-participating Admin, `OPEN`, `REDRAW_REQUIRED`, or `ARCHIVED` from `OPEN`/`REDRAW_REQUIRED`).
    - Manages selected tab (`'SANTA' | 'GIFTEE'`, defaulting `'SANTA'`, resetting on `groupId` / `activeDrawId` change) and composes `useQaThreadMessages` per active thread (with `AbortController`, monotonic `req` IDs, `loadMore()`, `refresh()`, and `sendMessage(body)` guarded by a synchronous ref). `useQaThreadMessages` always merges and deduplicates messages in deterministic `(createdAt ASC, id ASC)` order; when `sendMessage` succeeds while `nextCursor !== null`, it keeps `nextCursor` intact and merges the newly sent message deterministically (never clobbering `nextCursor`) so clicking "Load more" slots any intermediate page cleanly before the newly sent message with zero duplicates or out-of-order rendering, while updating `lastMessageAt`.
    - Automatically clears all thread & message state on `groupId` change, `activeDrawId` change (Re-Draw), leaving effectively-drawn state (`REDRAW_REQUIRED`), or unmount.
- **Formatting Helper (`web/src/state/formatters.ts`):**
  - Add `formatWishlistPrice(amount: number, currency: string | null, groupCurrency: string | null, locale: Locale): string` using `Intl.NumberFormat` (`style: 'currency'` when `currency ?? groupCurrency` is non-null, else `style: 'decimal'` with up to 2 fraction digits per `PR-6`).
- **Stateless Festive UI Components (`web/src/ui/` — every component `< 100` physical lines, zero `adapters/` imports, zero hardcoded strings):**
  - `WishlistItemList.tsx`: shared read-only renderer for wishlist items (title, safe external `http://`/`https://` link with `target="_blank" rel="noopener noreferrer"`, notes, localized price).
  - `WishlistItemEditor.tsx`: clean inline add/edit form for a single wishlist item (title, optional URL, optional notes, optional approx price + optional currency selector with group currency hint, Add/Update/Cancel actions with localized saving progress while persisting, client-side validation, and keeping typed inputs open with inline error feedback if auto-save fails).
  - `MyWishlistCard.tsx`:
    - Visibility radio toggle defaulting to `EVERYONE` (*"Everyone in the group"*) with `SANTA_ONLY` (*"Only my Secret Santa"*) as the second option and clear privacy helper text.
    - Derives its displayed item list directly from authoritative `ws.ownWishlist?.items ?? []` (no local unsaved multi-step item draft) and removes the separate `"Save wishlist"` button (along with the dead `wishlists.saveButton` i18n key).
    - Immediate auto-save via `PUT /api/v1/groups/:groupId/wishlists/me` on adding an item (`"Add to list"`), updating an item (`"Update item"`), removing an item (`"Remove"`), or changing visibility when a wishlist already exists; while `ownWishlist === null`, toggling visibility updates only the local choice without creating an empty 0-item wishlist document and persists that choice when the first item is added.
    - On save error during add/edit, keeps `WishlistItemEditor` open with typed values preserved and renders inline `saveErrorKey` for immediate retry; on visibility/remove error, stays aligned with server state and renders `saveErrorKey`. Shows item count (`N / 50`), localized `"Wishlist saved"` confirmation, and archived read-only state; keeps `WishlistActionBar` directly below the wishlist items/empty state (without `mt-auto`) so equal-height desktop cards never push `"Add gift idea"` below tall `GroupWishlistsCard` whitespace.
    - Renders concise organizer-only note when `!group.currentUser.isParticipating` (`A-6`).
  - `GroupWishlistsCard.tsx`:
    - Displays `otherWishlists` with assigned giftee pinned first in a warm festive emerald/gold highlight card (`"Your assigned recipient"` + visibility badge), followed by any other members' `EVERYONE` wishlists, plus loading/error/empty states.
    - Collapses tall lists to a fixed max height (`max-h-[32rem] overflow-clip` with a `pointer-events-none` `aria-hidden="true"` bottom fade overlay) with a `"Show all"` / `"Show less"` toggle button (`aria-expanded`, `aria-controls`) that resets per group (`expandedGroupId === group.id`). Real DOM layout measurement (`useListDomOverflow`, observing both outer container and inner wrapper via `ResizeObserver` in both collapsed and expanded states) is authoritative once measured (`measured === true`), while the count threshold (`> 1` wishlist or `> 4` total items) acts as the fallback before first measurement and in layoutless environments.
  - `QaThreadPanel.tsx`:
    - Renders role-context banner (Santa vs. Giftee), chronological message bubbles (`isOwnMessage` right-aligned `"You"` vs counterpart left-aligned `giftee.displayName` or `"Your Secret Santa"`), Load More & Refresh buttons, message composer with `N / 2000` counter, and read-only notice when `status !== 'ACTIVE'`.
  - `AnonymousQaCard.tsx`:
    - Omitted in `OPEN` and for non-participating Admins (`A-6`); shows localized paused notice in `REDRAW_REQUIRED`; in `DRAWN` / `ARCHIVED`-from-`DRAWN`, renders two unmistakably distinct tabs (**Ask `[Giftee Name]`** in emerald/holly vs. **Messages from Your Secret Santa** in crimson/gold) delegating active tab rendering to `QaThreadPanel`.
  - `MyAssignmentCard.tsx` (small enhancement):
    - Displays localized wishlist item count summary from `assignment.gifteeWishlistSummary` when present (e.g., `assignment.wishlistItemsCount` / `assignment.wishlistEmptySummary`).
  - `GroupDetailPage.tsx` & `web/src/routes/group-routes.tsx`:
    - `GroupDetailRoute` wires `useGroupWishlists` and `useGroupQa` and passes them into `GroupDetailPage` (extracting small helper hooks/builders as needed so every function in `group-routes.tsx` and `GroupDetailPage.tsx` stays strictly `< 100` physical lines!).

### 3.4 Firebase Rules, Indexes & Emulator Config (`firebase/`)

- **`firebase/firestore.rules`:** Already global default-deny (`allow read, write: if false;`) across all 13 canonical collections including `wishlists`, `wishlistDigests`, `qaThreads`, and `messages`. Zero changes required.
- **`firebase/firestore.indexes.json`:** Already defines every composite index needed by Feature `006`:
  - `qaThreads` (`COLLECTION`): `drawId ASC`, `gifteeUid ASC` (used by `listQaThreads` `asGiftee` AND `putMyWishlist` digest Santa lookup — both MUST query strictly on `(drawId, gifteeUid)` and filter `thread.status === 'ACTIVE'` in memory without adding a 3rd `.where('status', ...)` clause)
  - `qaThreads` (`COLLECTION`): `drawId ASC`, `santaUid ASC` (used by `listQaThreads` `asSanta` — MUST query strictly on `(drawId, santaUid)` and filter `thread.status === 'ACTIVE'` in memory)
  - `qaThreads` (`COLLECTION`): `drawId ASC`, `status ASC` (used by Re-Draw archival)
  - `wishlistDigests` (`COLLECTION`): `drawId ASC`, `status ASC` (used by Re-Draw / Archive / Draw-Invalidation cancellation)
  - `messages.createdAt` uses Firestore's built-in single-field ascending index (supports `orderBy('createdAt', 'asc').startAfter(docSnap).limit(n)` with zero extra composite index!).
- **`FakeFirestore` Fidelity (`backend/tests/support/fake-firestore.ts`):** Extend `sortEntries` with implicit document-ID ascending (`__name__ ASC`) tie-breaking alongside `limit(n)` and `startAfter(docSnap)` so same-timestamp Q&A pagination tests faithfully reproduce Cloud Firestore ordering.
- Re-run `npm run test:rules` to verify 100% pass rate remains intact.

### 3.5 Infrastructure & Deployment (`infra/`)

- Zero new environment variables, Cloud Run secrets, DNS records, or Dockerfile changes required for Feature `006`.

## 4. Testing Strategy

- **Unit Tests (`shared/` — Vitest, PR 1):**
  - `shared/tests/wishlist-qa-contracts.test.ts`:
    - `isValidHttpOrHttpsUrl`: allows valid `http://` & `https://` URLs (`<= 2048` chars), rejects `javascript:`, `data:`, `file:`, `ftp:`, relative URLs, missing hostname, and `> 2048` chars.
    - `PutMyWishlistRequestSchema`: `.strict()` rejects unknown fields (including `claimedBy`/`isPurchased`), enforces `0..50` items, normalizes whitespace-only `url`/`notes`/`currency` to `null`, rejects `currency` without `approxPrice`, allows `approxPrice` with `currency: null`, rejects duplicate `item.id` values, validates `title` `1..160` and `notes` `1..1000`.
    - `SendQaMessageRequestSchema` & `ListQaMessagesQuerySchema`: `.strict()` rejects client-supplied `senderRole`/`santaUid`/`gifteeUid`/`recipientUid`, validates `body` `1..2000`, validates `limit` `1..100` default `50`.
    - `GifteeQaThreadSummarySchema` & `QaMessageSchema`: `.strict()` rejects any Santa identity field (`santaUid`, `displayName`, `email`, `avatarUrl`).
    - `en.json` & `ru.json` 1:1 i18n key parity test stays green.
- **Backend HTTP Contract, Secrecy & Zero-Leak Tests (`backend/` — Vitest, PR 2):**
  - Covers `api-contract.md` §4 matrix **`T-11`, `T-12`, `T-13`, `T-14`**:
    - `T-11` (Wishlists):
      - `GET /wishlists`: `Cache-Control: no-store`; `SANTA_ONLY` omitted for other members, omitted in `OPEN` & `REDRAW_REQUIRED`, omitted for non-Santa Admin (even post-`POST /draw/disclose`), returned strictly to owner and assigned Secret Santa in `DRAWN` / `ARCHIVED`-from-`DRAWN`; `EVERYONE` returned to all members (including non-participating Admin); non-participating Admin's hidden draft omitted from both `ownWishlist` and `otherWishlists`.
      - `PUT /wishlists/me`: `Cache-Control: no-store`; `403 FORBIDDEN` for non-participating Admin; `409 GROUP_ARCHIVED` in `ARCHIVED`; `400 VALIDATION_ERROR` on unsafe URL, `> 50` items, duplicate IDs, currency without price, or unknown `isPurchased` field.
    - `T-12` (Anonymous Q&A):
      - `GET /qa/threads`: `Cache-Control: no-store`; `403 FORBIDDEN` for non-participating Admin; `{ asSanta: null, asGiftee: null }` in `OPEN` and `REDRAW_REQUIRED`; `asGiftee` contains ZERO Santa identity fields (`uid`, `displayName`, `email`, `avatarUrl`).
      - `GET /qa/threads/:threadId/messages`: `Cache-Control: no-store`; `200` for Santa & Giftee with `viewerRole`, chronological messages, `nextCursor`, and ZERO UIDs; strictly `404 NOT_FOUND` for third-party member, non-pair Admin (participating or non-participating), post-draw opted-out Admin (`isParticipating: false` in `REDRAW_REQUIRED`), unknown `threadId`, and prior-round thread after Re-Draw (evaluated strictly BEFORE cursor lookup); `400 VALIDATION_ERROR` on invalid cursor (`errors.invalidPaginationCursor`) or invalid `limit` (including hex/float/empty strings).
      - `POST /qa/threads/:threadId/messages`: `Cache-Control: no-store`; `201` for Santa & Giftee with server-derived `senderRole`; rejects client-supplied `senderRole`/`santaUid` (`400`); strictly `404 NOT_FOUND` for third-party member, non-pair Admin, post-draw opted-out Admin (`isParticipating: false` in `REDRAW_REQUIRED`), and prior-round thread (even when group is `ARCHIVED` or `REDRAW_REQUIRED`!); `409 CONFLICT` (`errors.qaThreadPaused`) in `REDRAW_REQUIRED`; `409 GROUP_ARCHIVED` in `ARCHIVED`; `429 RATE_LIMITED` with `Retry-After` after `30` messages in 10 min.
    - `T-13` (`ARCHIVED`): rejects `PUT /wishlists/me` & `POST /qa/threads/:threadId/messages` with `409 GROUP_ARCHIVED`, while permitting `GET /wishlists`, `GET /qa/threads`, and `GET /qa/threads/:threadId/messages` when `preArchiveStatus === 'DRAWN'`.
    - `T-14` (Zero-Leak Logging): Pino logger spy confirms zero wishlist titles/notes/items, zero Q&A message bodies, and zero `santaUid`/`gifteeUid`/PII across all M4 routes and error paths.
- **Backend Firestore Repository & Atomicity Tests (`backend/` — Deterministic Fake Firestore, PR 3a & PR 3b):**
  - PR 3a (`backend/tests/firestore-wishlist-repository.test.ts`):
    - `item.id` & `createdAt` preservation on update vs fresh UUID on insert; `SANTA_ONLY` transfer across `FirestoreDrawRepository.executeRedraw`; non-participating Admin draft hidden & restored on opt-in; interop with `FirestoreDrawRepository.getMyAssignment` returning live `gifteeWishlistSummary`.
    - `wishlistDigests/{drawId}_{gifteeUid}`: upserted as `PENDING` with `sendAfterAt = now + 15m` and incrementing `changeCount` on post-draw item edits; NOT upserted in `OPEN`/`REDRAW_REQUIRED`, NOT upserted on visibility-only toggle, NOT upserted when Santa opted out (`notificationPrefs.wishlistUpdates === false`); cancelled atomically by Re-Draw / Archive / Draw Invalidation; resets `changeCount` to `1` if re-queued after `SENT` or `CANCELLED`.
  - PR 3b (`backend/tests/firestore-qa-repository.test.ts`):
    - `listQaThreads` across `OPEN`, `DRAWN`, `REDRAW_REQUIRED`, `ARCHIVED` (from `OPEN`/`DRAWN`/`REDRAW_REQUIRED`), and post-Re-Draw (prior-round threads never returned); `asGiftee` zero Santa leakage.
    - `listQaMessages` chronological ordering, multi-page cursor pagination (`limit` + `nextCursor`), same-timestamp `__name__ ASC` tie-breaking, malformed/cross-thread cursor rejection (`400` `'errors.invalidPaginationCursor'`), auth-before-cursor-lookup order (`404` for unauthorized caller even with bogus cursor), and prior-round / non-pair Admin / post-draw opted-out Admin `404` lockout.
    - `sendQaMessage` atomic message creation (zero `senderUid` stored) + `lastMessageAt` update, strict participant-check-before-status-check order (`404` before `409`, including post-draw opted-out Admin in `REDRAW_REQUIRED`).
- **Web Client, Hooks & UI/Privacy Tests (`web/` — Vitest + Testing Library, PRs 4a, 4b, 5a, 5b & 5c):**
  - PR 4a: `wishlist-qa-client.test.ts` (all 5 M4 endpoints + query serialization + `AbortSignal` + Zod parsing) and `formatWishlistPrice` formatter unit tests.
  - PR 4b: Hook tests for `useGroupWishlists` (load, save, abort-on-mutation, deferred `pendingReload` while `saveWishlist` `PUT` is in flight, reload on `activeDrawId`/participation/`memberSyncKey` change) and `useQaThreadMessages` / `useGroupQa` (disabled for non-participating Admin, `OPEN`, and `ARCHIVED`-from-`OPEN`/`REDRAW_REQUIRED`; dual-thread loading; deterministic `(createdAt ASC, id ASC)` merge on `sendMessage` while `nextCursor !== null` + subsequent `loadMore()`; send with in-flight guard; state reset on Re-Draw / `REDRAW_REQUIRED` / unmount).
  - PR 5a: Component tests for `WishlistItemList`, `WishlistItemEditor`, `MyWishlistCard` (default `EVERYONE` with `SANTA_ONLY` second, immediate auto-save on add/edit/remove/visibility without a separate Save button, local-only visibility toggle when `ownWishlist === null` until first item is added, preserving open editor and typed values with `saveErrorKey` on add/edit save error, server-aligned state with `saveErrorKey` on visibility/remove error, zero claim controls, non-participating Admin note, `ARCHIVED` read-only), and `GroupWishlistsCard` (assigned giftee highlighted first, safe external link attributes, localized price formatting).
  - PR 5b: Component tests for `QaThreadPanel` and `AnonymousQaCard` (unmistakable dual-thread labels, zero Santa identity rendered in Giftee thread, message send/pagination, `REDRAW_REQUIRED` paused & `ARCHIVED` read-only states).
  - PR 5c: `MyAssignmentCard` wishlist count summary tests (`null`/`0` -> `wishlistEmptySummary`, `> 0` -> `wishlistItemsCount`) and `GroupDetailPage` / `GroupDetailRoute` integration & secrecy tests in both `en` and `ru`.

## 5. Planned Commit Stack

All stacked PRs stay comfortably under **750 hand-written changed lines** (`additions + deletions`, excluding `.md`) each, with every PR independently compilable and 100% green across `npm run lint`, `npm run typecheck`, `npm run build`, and `npm test`:

1. **PR 1 (`feat(shared)`):** `@ssanta/shared` M4 contracts (`wishlist.ts`, `qa.ts`), constants & enums (`QaParticipantRole`, `QaThreadDocumentStatus`, `QaThreadStatus`, `WishlistDigestStatus`, `MAX_WISHLIST_ITEM_TITLE_LENGTH`, `MAX_WISHLIST_ITEM_URL_LENGTH`, `QA_MESSAGE_RATE_LIMIT_*`, `MAX_QA_CURSOR_LENGTH`), `isValidHttpOrHttpsUrl` validator, synchronized `en`/`ru` i18n keys (`wishlists.*`, `qa.*`, `assignment.*`, `errors.*`), unit & parity tests, and `shared/` docs.
2. **PR 2 (`feat(backend)` — Ports, Use Cases & HTTP Routes):** `backend/` `WishlistRepository` & `QaRepository` ports, Pino `SENSITIVE_LOG_FIELDS` redaction (including `'title'`), error helpers, `wishlist-use-cases.ts` & `qa-use-cases.ts` (with per-UID Q&A rate limiting), `wishlists-route.ts` & `qa-route.ts` (`Cache-Control: no-store`), `build-server.ts` wiring, in-memory test fakes, and HTTP contract/secrecy/log tests (`T-11`–`T-14`).
3. **PR 3a (`feat(backend)` — Firestore Wishlist Repository):** `backend/` `FirestoreWishlistRepository` + `firestore-wishlist-mappers.ts` (strict 2-field `(drawId, gifteeUid)` query + in-memory `status === 'ACTIVE'` filter, visibility filtering, `createdAt` preservation, atomic `wishlistDigests` upsert) + `FakeFirestore` tests (including Draw/Re-Draw interop).
4. **PR 3b (`feat(backend)` — Firestore Q&A Repository & Wiring):** `backend/` `QueryLike` (`limit`, `startAfter`) + `FakeFirestore` pagination and implicit `__name__ ASC` tie-breaking, `FirestoreQaRepository` + `firestore-qa-mappers.ts` (strict active-round participant check with `isParticipating === true`, strict 2-field queries, opaque cursor decode/pagination, atomic message writes), live `backend/src/index.ts` wiring, `FakeFirestore` tests, and `backend/` docs.
5. **PR 4a (`feat(web)` — Wishlist/Q&A Client & Formatter):** `web/` `wishlist-qa-client.ts` (5 M4 endpoints composed into `GroupsApiClient`) + `formatWishlistPrice` formatter + client/formatter unit tests.
6. **PR 4b (`feat(web)` — Wishlist & Q&A State Hooks):** `web/` `useGroupWishlists` (with `memberSyncKey`), `useQaThreadMessages` (deterministic `(createdAt ASC, id ASC)` merge preserving `nextCursor`), and `useGroupQa` hooks + hook unit tests.
7. **PR 5a (`feat(web)` — Wishlist UI Components):** `web/` festive `MyWishlistCard`, `WishlistItemEditor`, `WishlistItemList`, and `GroupWishlistsCard` + component unit tests.
8. **PR 5b (`feat(web)` — Q&A UI Components):** `web/` festive `AnonymousQaCard` and `QaThreadPanel` + component unit tests.
9. **PR 5c (`feat(web)` — Group Detail Integration & M4 Docs):** `web/` `MyAssignmentCard` wishlist count summary, `GroupDetailPage` & `GroupDetailRoute` integration, integration/secrecy/i18n tests, `web/` docs, Feature `006` status -> `Implemented`, Milestone `M4` -> `Complete`, and M4 completion changelog.

## 6. Risks & Open Questions

- **Risk 1 — Accidental `SANTA_ONLY` Wishlist or `santaUid` Leakage Across DTOs or Logs:** Returning unauthorized `SANTA_ONLY` wishlists, exposing a non-participating Admin's hidden draft, or leaking `santaUid` / message `body` in logs or Giftee DTOs would break core product privacy (`PR-6`, `PR-7`).
  - *Mitigation:* Server-side filtering inside `FirestoreWishlistRepository`, `.strict()` Zod response assertion (`assertResponseSchema`) on every use case so any unexpected field throws immediately, omission of `senderUid` from Firestore message documents, Pino `SENSITIVE_LOG_FIELDS` expansion, `Cache-Control: no-store` on all 5 endpoints, and dedicated negative secrecy tests (`T-11`, `T-12`, `T-14`).
- **Risk 2 — Thread-ID Probing via Status-Code Side Channel (`404` vs `409`):** Checking `group.status` (`ARCHIVED` / `REDRAW_REQUIRED`) before verifying active-round thread participation would let a non-pair Admin or third party probe whether a `threadId` exists.
  - *Mitigation:* Both `listQaMessages` and `sendQaMessage` run `assertActiveRoundParticipant` strictly first (before cursor lookup or group-status checks), uniformly returning `404 NOT_FOUND` for any non-participant, post-draw opted-out Admin, unknown thread, or prior-round thread regardless of `group.status`.
- **Risk 3 — `GroupDetailPage` & `GroupDetailRoute` Approaching 100-Line Function Cap:** Adding Wishlists and Q&A hooks/cards to `GroupDetailRoute` and `GroupDetailPage` could push either function over the 100-physical-line ESLint gate.
  - *Mitigation:* Extract small, single-purpose helper builders (e.g., `useGroupDetailSubStates` or `GroupDetailContent`) during PR 5c so every function remains comfortably `< 85` physical lines.
- **Risk 4 — Firestore Read-Before-Write Violations in `putMyWishlist` Digest Upsert:** Conditionally reading `users/{santaUid}` or `wishlistDigests/{digestId}` after calling `tx.set(wishlistRef, ...)` would fail at runtime in Cloud Firestore.
  - *Mitigation:* All reads (group, member, existing wishlist, active draw, active `qaThread`, Santa user prefs, existing digest) execute strictly before any `tx.set(...)` call, and `FakeFirestore`'s `runStrictTx` enforces read-before-write in every repository unit test.
