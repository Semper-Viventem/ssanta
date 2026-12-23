# Cloud Firestore Data Model & Security Rules

- **Status:** Authoritative Spec — Milestone M1
- **Applies To:** `@ssanta/shared` (Zod schemas, domain types & constants), `@ssanta/backend` (Firestore Admin repositories & atomic transactions), `firebase/` (`firestore.rules`, `firestore.indexes.json`, Emulator Suite rules tests)
- **Related Docs:** [overview.md](overview.md) · [tech-stack.md](tech-stack.md) · [architecture-guidelines.md](architecture-guidelines.md) · [api-contract.md](api-contract.md) · [requirements.md](../product/requirements.md)

This document is the single source of truth for the Cloud Firestore collection hierarchy, document schemas, privacy and secrecy invariants, composite indexes, default-deny Security Rules, and atomic transaction boundaries for **Secret Santa (`ssanta`)**.

---

## 1. Design Principles & Secrecy Isolation

1. **Backend-Exclusive Access & Default-Deny Security Rules:**
   - `web/` integrates with the Firebase Client SDK **strictly for Firebase Authentication** (Google Sign-In, Email/Password, email verification, and ID token refresh) and **never** opens a direct Cloud Firestore client connection.
   - All reads and writes flow through `@ssanta/backend` (`/api/v1/*`) using the `firebase-admin` SDK after verifying the caller's Firebase ID token, email verification status (`A-12`), group membership, and domain secrecy rules.
   - `firebase/firestore.rules` enforces a global **default-deny ruleset** blocking **all** direct client SDK reads and writes across the entire database. Because `firebase-admin` authenticates with IAM/service-account credentials and bypasses client rules, this provides the cleanest defense-in-depth boundary: zero risk of a client SDK query bypassing `SANTA_ONLY` wishlist filtering (`PR-6`), admin-only exclusion visibility (`A-13`), opt-in admin match-graph disclosure (`PR-3`), or anonymous Q&A sender masking (`PR-7`).
2. **Strict Subcollection Separation for Secret Data:**
   - Sensitive data — draw assignments, admin-only exclusions, `SANTA_ONLY` wishlists, anonymous Q&A threads/identity maps, pending wishlist digests, and audit records — is stored in dedicated subcollections rather than embedded maps on `groups/{groupId}`.
   - Default group queries read only `groups/{groupId}` and `groups/{groupId}/members`, making it structurally impossible to accidentally serialize match graphs, exclusions, or `santaUid` fields into standard group responses (`PR-3`).
3. **Opaque Random Identifiers, Hashed Invite Tokens & Short Invite Codes:**
   - All entity IDs (`groupId`, `exclusionId`, `drawId`, `qaThreadId`, `messageId`, `auditEventId`, wishlist `item.id`, and wishlist `photo.id`) are opaque random UUIDv4 identifiers (`crypto.randomUUID()`).
   - `qaThreadId` and `messageId` are **never** derived from, hashed from, or deterministically correlated with `santaUid`, `gifteeUid`, or `assignmentId` (`architecture-guidelines.md` §3.3).
   - Raw shareable invite tokens (`INVITE_TOKEN_BYTES = 32`, URL-safe base64url) and short human-typeable invite codes (`XXXX-XXXX`, 8 unambiguous chars from `INVITE_CODE_ALPHABET`) are **never stored in plaintext in Firestore**. Incoming tokens are hashed with SHA-256 (`inviteTokens/{tokenHash}`) and canonical uppercase 8-char invite codes are hashed with SHA-256 (`inviteCodes/{codeHash}`, a top-level O(1) lookup collection mapping `SHA-256(canonicalInviteCode)` → `{ groupId, createdAt }`, default-deny in Firestore security rules, bringing the schema to **13 collections total**). Authenticated server-side ciphertexts on `groups/{groupId}` (`inviteTokenCiphertext` with `groupId` AAD, and `inviteCodeCiphertext` with domain-separated `${groupId}:invite-code` AAD, both AES-256-GCM) enable the verified group Admin to retrieve active invite credentials on demand or send invite emails (`PR-2`, `PR-3`, `PR-8`).
4. **Atomic Transactions & Bounded Fan-Out:**
   - All multi-document lifecycle transitions run inside Cloud Firestore `runTransaction(...)` blocks so a group can never enter a half-drawn state, retain orphaned exclusions, or deliver stale wishlist digests after a Re-Draw.
   - Named capacity bounds (notably `MAX_GROUP_MEMBERS = 100`) guarantee that the largest atomic transaction — an Admin Re-Draw (`4 + 4N <= 404` writes) — stays comfortably under Cloud Firestore's 500-write transaction limit.
5. **Data Type Conventions:**
   - **Timestamps:** Stored as native Firestore `Timestamp` values; serialized over HTTP/JSON as ISO 8601 UTC strings (`YYYY-MM-DDTHH:mm:ss.sssZ`).
   - **Date-Only Fields:** Stored as ISO 8601 calendar date strings (`YYYY-MM-DD`, e.g., `exchangeDate`) to prevent timezone shifting across participants.
   - **Monetary Amounts:** Stored as positive finite major-unit decimal numbers (max 2 decimal places, e.g., `50`, `29.99`, `3000`) alongside ISO 4217 3-letter uppercase currency codes (`"USD"`, `"EUR"`, `"RUB"`). Major-unit decimals stay unambiguous even when a group has no currency configured (`PR-6`) and avoid minor-unit mismatches across zero-decimal currencies while `ssanta` performs no payment/ledger arithmetic (`requirements.md` §4).
   - **Launch Locales:** `"en"` (canonical base fallback) and `"ru"` (validated via Zod in `@ssanta/shared`).

---

## 2. Entity-Relationship Overview

```mermaid
erDiagram
    USERS ||--o{ MEMBERS : "joins as"
    USERS ||--o{ GROUPS : "administers"
    GROUPS ||--o| INVITE_TOKENS : "indexed by active hash"
    GROUPS ||--o| INVITE_CODES : "indexed by code hash"
    GROUPS ||--|{ MEMBERS : "contains"
    GROUPS ||--o{ EXCLUSIONS : "restricts pairings"
    GROUPS ||--o{ WISHLISTS : "scopes per member"
    GROUPS ||--o{ DRAWS : "executes rounds"
    DRAWS ||--|{ ASSIGNMENTS : "produces bijection"
    GROUPS ||--o{ QA_THREADS : "hosts per draw"
    DRAWS ||--o{ QA_THREADS : "scopes"
    ASSIGNMENTS ||--|| QA_THREADS : "references opaque thread"
    QA_THREADS ||--o{ QA_MESSAGES : "contains"
    GROUPS ||--o{ WISHLIST_DIGESTS : "queues debounced alerts"
    DRAWS ||--o{ WISHLIST_DIGESTS : "scopes"
    GROUPS ||--o{ AUDIT_EVENTS : "records privacy-safe trail"

    USERS {
        string uid PK
        string email
        string displayName
        string locale
    }
    GROUPS {
        string id PK
        string adminUid FK
        string status
        int memberCount
        string activeDrawId FK
        string inviteTokenHash
        string inviteCodeHash
    }
    INVITE_TOKENS {
        string tokenHash PK
        string groupId FK
        boolean active
    }
    INVITE_CODES {
        string codeHash PK
        string groupId FK
        timestamp createdAt
    }
    MEMBERS {
        string uid PK
        string groupId FK
        string role
        boolean isParticipating
    }
    EXCLUSIONS {
        string id PK
        string sourceUid
        string targetUid
        string direction
    }
    WISHLISTS {
        string uid PK
        string groupId FK
        string visibility
    }
    DRAWS {
        string id PK
        int roundNumber
        string status
        int participantCount
    }
    ASSIGNMENTS {
        string giverUid PK
        string receiverUid
        string qaThreadId FK
    }
    QA_THREADS {
        string id PK
        string drawId FK
        string santaUid
        string gifteeUid
        string status
    }
    QA_MESSAGES {
        string id PK
        string senderRole
        string body
    }
    WISHLIST_DIGESTS {
        string id PK
        string drawId FK
        string gifteeUid
        string santaUid
        string status
    }
    AUDIT_EVENTS {
        string id PK
        string type
        string actorUid
    }
```

---

## 3. Domain Limits & Named Constants (`@ssanta/shared`)

All domain limits and invite-code constants below are defined as named constants in `@ssanta/shared` (never magic numbers, per [architecture-guidelines.md](architecture-guidelines.md) §5.2):

| Constant Name | Value | Scope & Rationale |
| --- | --- | --- |
| `MIN_PARTICIPANTS_FOR_DRAW` | `3` | Minimum participating members required for genuine Secret Santa secrecy (`A-1`). |
| `MAX_GROUP_MEMBERS` | `100` | Caps total members per group so Re-Draw (`<= 404` writes) and Phase-1 group delete fit inside a single 500-write Firestore transaction. |
| `MAX_EXCLUSIONS_PER_GROUP` | `250` | Bounds exclusion list reads and solver input size per group. |
| `MAX_WISHLIST_ITEMS` | `50` | Caps `wishlists/{uid}.items` array size well below Firestore's 1 MiB document limit. |
| `MAX_WISHLIST_ITEM_TITLE_LENGTH` | `160` | Max character length for `WishlistItem.title`. |
| `MAX_WISHLIST_ITEM_URL_LENGTH` | `2048` | Max character length for optional `http://`/`https://` `WishlistItem.url`. |
| `MAX_WISHLIST_ITEM_NOTES_LENGTH` | `1000` | Max character length for optional `WishlistItem.notes` free text. |
| `MAX_WISHLIST_ITEM_PHOTOS` | `10` | Max photos attached per wishlist item; caps worst-case wishlist size at `50 × 10 = 500` compact photo records (~60–90 KB), well under Firestore's 1 MiB document limit (Feature `011`). |
| `MAX_WISHLIST_PHOTO_UPLOAD_BYTES` | `10_485_760` | Maximum raw upload body size (`10 * 1024 * 1024` = 10 MiB) accepted by `POST /api/v1/groups/:groupId/wishlists/me/items/:itemId/photos` (Feature `011`). |
| `WISHLIST_PHOTO_MAX_DIMENSION_PX` | `1600` | Maximum pixel width or height (`1..1600`) of aspect-ratio-preserved (`fit: "inside"`, `withoutEnlargement: true`) server-normalized WebP wishlist photos (Feature `011`). |
| `WISHLIST_PHOTO_OUTPUT_WEBP_QUALITY` | `80` | Lossy WebP encoding quality applied by `sharp` for wishlist item photos (Feature `011`). |
| `WISHLIST_PHOTO_MAX_INPUT_PIXELS` | `25_000_000` | Pixel-bomb input ceiling enforced by `sharp` before full decode for wishlist item photos (Feature `011`). |
| `WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_MAX` | `60` | Per-UID maximum wishlist item photo uploads per `WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_WINDOW_MS` sliding window (Feature `011`). |
| `WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_WINDOW_MS` | `600_000` | Sliding rate-limit window duration in milliseconds (10 minutes) for wishlist item photo uploads (Feature `011`). |
| `MAX_QA_MESSAGE_LENGTH` | `2000` | Max character length for an anonymous Q&A message body. |
| `DEFAULT_QA_PAGE_SIZE` | `50` | Default message count returned per page by `GET /qa/threads/:threadId/messages`. |
| `MAX_QA_PAGE_SIZE` | `100` | Maximum `limit` query parameter accepted by `GET /qa/threads/:threadId/messages`. |
| `MAX_QA_CURSOR_LENGTH` | `256` | Maximum raw length of the opaque base64url pagination `cursor` query parameter. |
| `QA_MESSAGE_RATE_LIMIT_MAX` | `30` | Per-UID maximum `POST /api/v1/groups/:groupId/qa/threads/:threadId/messages` requests per `QA_MESSAGE_RATE_LIMIT_WINDOW_MS` sliding window. |
| `QA_MESSAGE_RATE_LIMIT_WINDOW_MS` | `600_000` | Sliding rate-limit window duration in milliseconds (10 minutes) for posting anonymous Q&A messages. |
| `INVITE_TOKEN_BYTES` | `32` | 256 bits of CSPRNG entropy for unguessable shareable invite tokens. |
| `INVITE_CODE_LENGTH` | `8` | Canonical unformatted length of a short human-typeable invite code (`XXXX-XXXX`). |
| `INVITE_CODE_SEGMENT_LENGTH` | `4` | Character count per formatted display segment (`XXXX-XXXX`). |
| `INVITE_CODE_SEPARATOR` | `'-'` | Hyphen separator inserted between display segments (`XXXX-XXXX`). |
| `INVITE_CODE_ALPHABET` | `'23456789ABCDEFGHJKMNPQRSTVWXYZ'` | 30 unambiguous uppercase alphanumeric characters excluding `0`, `1`, `I`, `L`, `O`, and `U` (`30^8 ≈ 6.56 × 10^11` codes). |
| `MAX_INVITE_CODE_INPUT_LENGTH` | `32` | Maximum raw input length accepted for `code` before normalization (rejects oversized payloads prior to stripping separators/whitespace). |
| `MAX_INVITE_CODE_GENERATION_ATTEMPTS` | `5` | Maximum CSPRNG retry attempts if an `inviteCodes/{codeHash}` collision occurs during creation, rotation, or regeneration. |
| `INVITE_CODE_PREVIEW_RATE_LIMIT_MAX` | `10` | Per-UID maximum `POST /api/v1/invites/code/preview` requests per `INVITE_CODE_PREVIEW_RATE_LIMIT_WINDOW_MS` sliding window (`A-17`). |
| `INVITE_CODE_PREVIEW_RATE_LIMIT_WINDOW_MS` | `600_000` | Sliding rate-limit window duration in milliseconds (10 minutes) for `POST /api/v1/invites/code/preview` (`A-17`). |
| `INVITE_CODE_JOIN_RATE_LIMIT_MAX` | `5` | Per-UID maximum `POST /api/v1/invites/code/join` requests per `INVITE_CODE_JOIN_RATE_LIMIT_WINDOW_MS` sliding window (`A-17`). |
| `INVITE_CODE_JOIN_RATE_LIMIT_WINDOW_MS` | `600_000` | Sliding rate-limit window duration in milliseconds (10 minutes) for `POST /api/v1/invites/code/join` (`A-17`). |
| `MAX_INVITE_EMAILS_PER_GROUP` | `100` | Cumulative per-group Admin invite-email cap (`A-18`). |
| `MAX_INVITE_EMAILS_PER_REQUEST` | `20` | Maximum raw recipient email addresses accepted in a single `POST /invite/emails` request (checked before deduplication). |
| `MAX_EMAIL_LENGTH` | `254` | RFC 5321 upper bound for validated recipient email addresses. |
| `INVITE_EMAILS_RATE_LIMIT_MAX` | `5` | Per-Admin/group maximum `POST /api/v1/groups/:groupId/invite/emails` requests per `INVITE_EMAILS_RATE_LIMIT_WINDOW_MS` sliding window (`A-18`). |
| `INVITE_EMAILS_RATE_LIMIT_WINDOW_MS` | `600_000` | Sliding rate-limit window duration in milliseconds (10 minutes) for `POST /api/v1/groups/:groupId/invite/emails` (`A-18`). |
| `WISHLIST_DIGEST_DEBOUNCE_MINUTES` | `15` | Quiet window for batching post-draw wishlist edit emails (`A-7`). |
| `MAX_WISHLIST_DIGEST_SWEEP_BATCH` | `50` | Maximum due `PENDING` `wishlistDigests` documents scanned per `POST /internal/jobs/flush-wishlist-digests` invocation. |
| `WISHLIST_REMINDER_COOLDOWN_HOURS` | `24` | Per-group cooldown duration in hours between Admin wishlist reminder email dispatches (Feature `010`). |
| `WISHLIST_REMINDER_COOLDOWN_MS` | `86_400_000` | 24-hour per-group cooldown (`WISHLIST_REMINDER_COOLDOWN_HOURS * 60 * 60 * 1000` ms) between Admin wishlist reminder email dispatches (Feature `010`). |
| `WISHLIST_REMINDER_RATE_LIMIT_MAX` | `5` | Per-Admin/group maximum `POST /api/v1/groups/:groupId/wishlists/reminders` requests per `WISHLIST_REMINDER_RATE_LIMIT_WINDOW_MS` sliding window (Feature `010`). |
| `WISHLIST_REMINDER_RATE_LIMIT_WINDOW_MS` | `600_000` | Sliding rate-limit window duration in milliseconds (10 minutes) for `POST /api/v1/groups/:groupId/wishlists/reminders` (Feature `010`). |
| `EMAIL_DISPATCH_CONCURRENCY` | `5` | Maximum concurrent outbound email sends per batch dispatch via `NotificationSender`. |
| `MAX_BUDGET_AMOUNT` | `1_000_000_000` | Upper bound for `budgetAmount` and `approxPrice` major-unit decimal values. |
| `ISO_CURRENCY_CODE_LENGTH` | `3` | 3-letter uppercase ISO 4217 currency code length (`budgetCurrency`, `WishlistItem.currency`). |
| `MAX_GROUP_NAME_LENGTH` | `100` | Max length of `groups/{groupId}.name`. |
| `MAX_GROUP_DESCRIPTION_LENGTH` | `2000` | Max length of `groups/{groupId}.description`. |
| `MAX_DISPLAY_NAME_LENGTH` | `80` | Max length of `users/{uid}.displayName` (and `displayNameSnapshot`). |
| `MAX_MEMBER_ADMIN_LABEL_LENGTH` | `60` | Max trimmed character length of optional group-scoped Admin label `groups/{groupId}/members/{uid}.adminLabel` (Feature `009`). |
| `MAX_AVATAR_URL_LENGTH` | `2048` | Max length of `users/{uid}.avatarUrl` (`https://` URL or `/api/v1/avatars/{uuid-v4}` path when non-null). |
| `MAX_AVATAR_UPLOAD_BYTES` | `5_242_880` | Maximum raw upload body size (`5 * 1024 * 1024` = 5 MiB) accepted by `PUT /api/v1/me/avatar`. |
| `AVATAR_OUTPUT_SIZE_PX` | `256` | Square center-cropped pixel width & height (`256×256`) of server-normalized WebP avatars. |
| `AVATAR_OUTPUT_WEBP_QUALITY` | `82` | Lossy WebP encoding quality (`~8–25 KB` per avatar) applied by `sharp`. |
| `AVATAR_MAX_INPUT_PIXELS` | `16_777_216` | Pixel-bomb input ceiling (`4096 * 4096`) enforced by `sharp` before full decode. |
| `AVATAR_UPLOAD_RATE_LIMIT_MAX` | `10` | Per-UID maximum `PUT /api/v1/me/avatar` requests per `AVATAR_UPLOAD_RATE_LIMIT_WINDOW_MS` sliding window. |
| `AVATAR_UPLOAD_RATE_LIMIT_WINDOW_MS` | `600_000` | Sliding rate-limit window duration in milliseconds (10 minutes) for `PUT /api/v1/me/avatar`. |
| `AVATAR_CACHE_MAX_AGE_SECONDS` | `31_536_000` | Immutable public CDN/browser cache max-age (1 year) for `200 OK` responses on `GET /api/v1/avatars/:avatarId`. |
| `FIRESTORE_BATCH_LIMIT` | `500` | Maximum operations per Firestore `WriteBatch` (used for chunked profile snapshot fan-out in §4.1). |

---

## 4. Canonical Collection & Document Schemas

### 4.1 `users/{uid}`
Stores verified user profile settings and notification preferences (`PR-1`, `PR-8`, `A-15`).
- **Document Path:** `users/{uid}` (Document ID = Firebase Auth UID)
- **Secrecy Level:** Private to owning user (only `displayName` and `avatarUrl` are snapshotted into shared group `members` documents).

| Field | Firestore / TS Type | Constraints & Defaults |
| --- | --- | --- |
| `uid` | `string` | Required; equals document ID and Firebase Auth UID. |
| `email` | `string` | Required; normalized lowercase email synced from verified Firebase Auth token. Never logged or exposed to other users. |
| `displayName` | `string` | Required; trimmed, `1..80` chars. |
| `avatarUrl` | `string \| null` | Nullable; validated by `AvatarUrlSchema` — either a valid `https://` URL (`<= 2048` chars, e.g., Google Sign-In photo), a same-origin uploaded avatar path (`/api/v1/avatars/{lowercase-uuid-v4}`), or `null` (Festive Initials fallback). |
| `avatarStoragePath` | `string \| null` | **Server-Only.** Private Cloud Storage object path (`"avatars/{avatarId}.webp"`) for a server-uploaded avatar, or `null` when using a Google `https://` photo or initials fallback (legacy documents without this field default cleanly to `null` at read time). **NEVER** returned in any API DTO, never snapshotted into `members/{uid}`, and redacted from Pino logs. |
| `locale` | `"en" \| "ru"` | Required; defaults to `"en"` fallback if browser locale unsupported (`A-5`). |
| `notificationPrefs` | `map` | Required; `{ wishlistUpdates: boolean, anonymousQa: boolean }`, both default `true`. Draw Ready / Re-Draw emails are mandatory and have no opt-out field (`A-15`). |
| `createdAt` | `Timestamp` | Required; immutable server timestamp. |
| `updatedAt` | `Timestamp` | Required; updated on every profile mutation. |

- **Snapshot Sync Invariant:** When a user updates `displayName` or `avatarUrl` (via `PATCH /api/v1/me`, `PUT /api/v1/me/avatar`, or `DELETE /api/v1/me/avatar`), `@ssanta/backend` propagates strictly `{ displayNameSnapshot, avatarUrlSnapshot, updatedAt }` across their `members/{uid}` documents via a `collectionGroup("members")` query and chunked Firestore `WriteBatch` commits (`<= 500` operations per batch) — preserving each group's `adminLabel` untouched. Internal `avatarStoragePath` is stored strictly on `users/{uid}` and is never copied to `members/{uid}`.

---

### 4.2 `groups/{groupId}`
Stores group configuration, lifecycle state, active draw pointer, and invite metadata (`PR-2`, `PR-3`, `A-3`, `A-8`, `A-16`, `A-18`).
- **Document Path:** `groups/{groupId}` (Document ID = opaque UUIDv4)
- **Secrecy Level:** Group members only (never exposed unauthenticated per `A-17`). Fields marked **Server-Only** are never serialized into client DTOs.

| Field | Firestore / TS Type | Constraints & Defaults |
| --- | --- | --- |
| `id` | `string` | Required; equals `groupId`. |
| `name` | `string` | Required; trimmed, `1..100` chars. |
| `description` | `string \| null` | Nullable; house rules/notes, trimmed, `1..2000` chars when non-null (empty or whitespace-only input normalized to `null`). |
| `budgetAmount` | `number \| null` | Nullable; finite decimal `> 0`, `<= MAX_BUDGET_AMOUNT`, max 2 decimal places. |
| `budgetCurrency` | `string \| null` | Nullable; ISO 4217 3-letter uppercase code (`/^[A-Z]{3}$/`, e.g., `"USD"`, `"EUR"`, `"RUB"`). |
| `exchangeDate` | `string \| null` | Nullable; ISO calendar date `YYYY-MM-DD`. |
| `adminUid` | `string` | Required; Firebase Auth UID of the creator (single Admin in v1, immutable per `A-8`). |
| `memberCount` | `number` | Required; integer starting at `1` on creation, atomically incremented (`+1`) on Join and decremented (`-1`) on Leave/Remove inside the same Firestore transaction (`1..MAX_GROUP_MEMBERS`). Enables O(1) dashboard summaries and `MAX_GROUP_MEMBERS` checks without subcollection scans. |
| `status` | `"OPEN" \| "DRAWN" \| "REDRAW_REQUIRED" \| "ARCHIVED"` | Required; starts as `"OPEN"`. |
| `preArchiveStatus` | `"OPEN" \| "DRAWN" \| "REDRAW_REQUIRED" \| null` | Required; strictly `null` when `status !== "ARCHIVED"`, and non-null prior status when `status === "ARCHIVED"` (`A-16`). |
| `inviteEnabled` | `boolean` | Required; `true` on creation; atomically set `false` on Draw/Re-Draw completion (`A-3`). Joining requires `status in ["OPEN", "REDRAW_REQUIRED"] && inviteEnabled && inviteTokenHash !== null` (and `inviteCodeHash !== null` for invite-code joins). |
| `inviteTokenHash` | `string \| null` | **Server-Only.** 64-char lowercase hex `SHA-256(rawToken)` of active invite link, or `null` when revoked. |
| `inviteTokenCiphertext` | `string \| null` | **Server-Only.** Versioned AES-256-GCM ciphertext (`v1.<ivB64>.<tagB64>.<ctB64>`) with a 12-byte random IV encrypting the active raw invite token under server key (`INVITE_TOKEN_ENCRYPTION_KEY`) and binding `groupId` as Additional Authenticated Data (AAD) to prevent cross-group ciphertext transplant. Enables the verified Admin to retrieve the active link on demand or send invite emails without storing plaintext tokens. `null` iff `inviteTokenHash === null`. |
| `inviteCodeHash` | `string \| null` | **Server-Only.** 64-char lowercase hex `SHA-256(canonicalInviteCode)` of the canonical 8-char uppercase invite code (dashes/whitespace stripped), or `null` when revoked or for legacy pre-Feature-004 groups until rotated/regenerated. |
| `inviteCodeCiphertext` | `string \| null` | **Server-Only.** Versioned AES-256-GCM ciphertext (`v1.<ivB64>.<tagB64>.<ctB64>`) with a 12-byte random IV encrypting the canonical 8-char uppercase invite code under server key (`INVITE_TOKEN_ENCRYPTION_KEY`) and binding domain-separated AAD `${groupId}:invite-code` to prevent cross-group or cross-credential ciphertext transplant. Defaults to `null` for legacy pre-Feature-004 groups until rotated/regenerated; `null` iff `inviteCodeHash === null`. |
| `inviteEmailCount` | `number` | Required; integer starting at `0`, capped at `MAX_INVITE_EMAILS_PER_GROUP` (`100`, `A-18`). |
| `wishlistReminderLastSentAt` | `Timestamp \| null` | Optional nullable; defaults to `null` on group creation and for legacy pre-Feature-010 groups at read time. Records the timestamp of the last successful Admin wishlist reminder dispatch to enforce the 24-hour (`WISHLIST_REMINDER_COOLDOWN_MS`) per-group cooldown (Feature `010`). |
| `activeDrawId` | `string \| null` | Required; `null` while `"OPEN"`, opaque `drawId` once drawn (points to `ACTIVE` or `INVALIDATED` draw). |
| `drawCount` | `number` | Required; integer starting at `0`, incremented by `1` per Draw / Re-Draw. |
| `createdAt` | `Timestamp` | Required; immutable. |
| `updatedAt` | `Timestamp` | Required; updated on every mutation. |

- **Invariants:**
  - `1 <= memberCount <= MAX_GROUP_MEMBERS` and `memberCount` equals the exact document count of `groups/{groupId}/members`.
  - `(budgetAmount === null) === (budgetCurrency === null)` (budget amount and currency are configured together or both omitted).
  - `(inviteTokenHash === null) === (inviteTokenCiphertext === null)`.
  - `(inviteCodeHash === null) === (inviteCodeCiphertext === null)`.
  - `inviteTokenHash === null => inviteCodeHash === null && inviteEnabled === false` (legacy pre-Feature-004 groups may have `inviteTokenHash !== null && inviteCodeHash === null` until rotated or regenerated).
  - `(status === "ARCHIVED") === (preArchiveStatus !== null)`.
  - `status === "OPEN" => activeDrawId === null && drawCount === 0`.

---

### 4.3 `inviteTokens/{tokenHash}`
O(1) lookup index resolving hashed invite tokens to their group without scanning `groups` or persisting plaintext tokens (`PR-2`, `A-17`).
- **Document Path:** `inviteTokens/{tokenHash}` (Document ID = 64-char lowercase hex `SHA-256(rawToken)`)
- **Secrecy Level:** **Server-Only.** Never readable by clients; unauthenticated visitors receive zero group metadata (`A-17`).

| Field | Firestore / TS Type | Constraints & Defaults |
| --- | --- | --- |
| `groupId` | `string` | Required; target `groups/{groupId}` ID. |
| `active` | `boolean` | Required; `true` for active index entries. Rotated or revoked token documents are atomically deleted so stale hashes never accumulate and lookup uniformly returns `404 NOT_FOUND`. |
| `createdAt` | `Timestamp` | Required; immutable. |

- **Invariants:**
  - At most one `inviteTokens` document exists per group, and its document ID equals `groups/{groupId}.inviteTokenHash`.
  - Revoked or rotated tokens are deleted atomically and fail join/preview requests with `404 NOT_FOUND` (generic localized invalid/revoked invite error) without exposing group metadata.

---

### 4.3a `inviteCodes/{codeHash}`
Top-level O(1) lookup collection mapping hashed canonical short human-typeable invite codes (`XXXX-XXXX`) to their group without scanning `groups` or persisting plaintext codes (`PR-2`, `A-17`).
- **Document Path:** `inviteCodes/{codeHash}` (Document ID = 64-char lowercase hex `SHA-256(canonicalInviteCode)`, where `canonicalInviteCode` is the normalized 8-char uppercase code with dashes and whitespace stripped)
- **Secrecy Level:** **Server-Only.** Protected by default-deny Firestore security rules; never readable by clients. All preview and join requests require Firebase Auth + verified email (`A-17`) and stricter per-UID rate limits.

| Field | Firestore / TS Type | Constraints & Defaults |
| --- | --- | --- |
| `groupId` | `string` | Required; target `groups/{groupId}` ID. |
| `createdAt` | `Timestamp` | Required; immutable server timestamp. |

- **Invariants:**
  - At most one `inviteCodes` document exists per group, and every lookup MUST cross-check `groups/{groupId}.inviteCodeHash === codeHash` before honoring a preview or join request (stale or mismatched index entries return `404 NOT_FOUND`).
  - Created, rotated, revoked, and permanently deleted **atomically alongside `inviteTokens/{tokenHash}`** inside the same Firestore transaction so invite links and short invite codes share an identical lifecycle.
  - Collision resistance on generation is enforced transactionally before write, retrying up to `MAX_INVITE_CODE_GENERATION_ATTEMPTS` (`5`) times. On rotation (`POST /invite/rotate`), the newly generated code MUST also be strictly distinct from the previous code (`next.codeHash !== g.inviteCodeHash`), retrying within the same `MAX_INVITE_CODE_GENERATION_ATTEMPTS` budget if equal.
  - Legacy pre-Feature-004 groups have `inviteCodeHash === null`, `inviteCodeCiphertext === null`, and no `inviteCodes` document until the Admin rotates invites (`POST /invite/rotate`) or revokes and re-enables invites (`PATCH /invite`).

---

### 4.4 `groups/{groupId}/members/{uid}`
Represents group membership, role, participation toggle, and display snapshots (`PR-2`, `PR-3`, `A-6`, `A-8`, `A-9`).
- **Document Path:** `groups/{groupId}/members/{uid}` (Document ID = Firebase Auth UID)
- **Secrecy Level:** Visible to authenticated members of `groupId`.

| Field | Firestore / TS Type | Constraints & Defaults |
| --- | --- | --- |
| `uid` | `string` | Required; equals document ID (stored as field to enable `collectionGroup("members")` dashboard queries). |
| `groupId` | `string` | Required; equals parent `groupId` (denormalized for `collectionGroup("members")` reads). |
| `displayNameSnapshot` | `string` | Required; synced from `users/{uid}.displayName`. |
| `adminLabel` | `string \| null` | Nullable; optional group-scoped Admin label (trimmed `1..MAX_MEMBER_ADMIN_LABEL_LENGTH` = `60` chars, zero ASCII control characters) managed via `PATCH /api/v1/groups/:groupId/members/:memberUid/label` (Feature `009`). Initialized to `null` on group creation and join; legacy pre-Feature-009 documents without this field default cleanly to `null` at read time. Strictly preserved by global profile fan-out (`PATCH /api/v1/me`, `PUT/DELETE /api/v1/me/avatar`), deleted naturally when a member leaves or is removed, and redacted from Pino logs. |
| `avatarUrlSnapshot` | `string \| null` | Nullable; synced from `users/{uid}.avatarUrl`. |
| `role` | `"ADMIN" \| "MEMBER"` | Required; `"ADMIN"` iff `uid === group.adminUid`. |
| `isParticipating` | `boolean` | Required; always `true` for `"MEMBER"`; defaults `true` for `"ADMIN"` and toggleable per `PR-3` / `A-6`. |
| `joinedAt` | `Timestamp` | Required; immutable. |
| `updatedAt` | `Timestamp` | Required; updated on snapshot sync, participation toggle, or Admin label update. |

- **Invariants:**
  - Exactly one `"ADMIN"` member exists per group (`uid === group.adminUid`), and the Admin cannot self-leave or be removed (`A-8`).
  - `role === "MEMBER" => isParticipating === true`.
  - Total member count per group `<= MAX_GROUP_MEMBERS`.
  - **Global Profile Fan-Out Preservation:** Updating a user's global `displayName` or `avatarUrl` updates strictly `{ displayNameSnapshot, avatarUrlSnapshot, updatedAt }` on `members/{uid}` and never overwrites or clears `adminLabel`. Conversely, updating `adminLabel` never touches `users/{uid}.displayName`, `group.status`, `activeDrawId`, `drawCount`, exclusions, wishlists, Q&A threads, or pending wishlist digests.

---

### 4.5 `groups/{groupId}/exclusions/{exclusionId}`
Admin-managed gift exclusion rules restricting specific pairings (`PR-4`, `A-13`).
- **Document Path:** `groups/{groupId}/exclusions/{exclusionId}` (Document ID = opaque UUIDv4)
- **Secrecy Level:** **Strictly Admin-Only (`A-13`).** Regular participants can never list, view, create, or delete exclusion rules.

| Field | Firestore / TS Type | Constraints & Defaults |
| --- | --- | --- |
| `id` | `string` | Required; equals `exclusionId`. |
| `sourceUid` | `string` | Required; participating member UID (`sourceUid !== targetUid`). For `"BIDIRECTIONAL"`, normalized so `sourceUid < targetUid` lexicographically. |
| `targetUid` | `string` | Required; participating member UID (`targetUid !== sourceUid`). |
| `direction` | `"BIDIRECTIONAL" \| "ONE_WAY"` | Required; defaults to `"BIDIRECTIONAL"` (`PR-4`). `"BIDIRECTIONAL"` forbids `source ↛ target` and `target ↛ source`; `"ONE_WAY"` forbids `source ↛ target` only. |
| `canonicalPairKey` | `string` | Required; deterministic uniqueness key: `"{sourceUid}::{targetUid}"` for `"BIDIRECTIONAL"` (with `sourceUid < targetUid`), or `"{sourceUid}->{targetUid}"` for `"ONE_WAY"`. |
| `participantUids` | `string[]` | Required; 2-element array `[sourceUid, targetUid]` enabling O(k) atomic cleanup via `where("participantUids", "array-contains", removedUid)`. |
| `createdByUid` | `string` | Required; equals `group.adminUid`. |
| `createdAt` | `Timestamp` | Required; immutable. |

- **Uniqueness & Cleanup Invariants:**
  - Both `sourceUid` and `targetUid` MUST be active participating members (`isParticipating === true`) of `groupId`.
  - Duplicate or overlapping rules are rejected transactionally with `409 Conflict` (e.g., creating `ONE_WAY A->B` when `BIDIRECTIONAL {A, B}` or `ONE_WAY A->B` already exists, or creating `BIDIRECTIONAL {A, B}` when any rule between `A` and `B` already exists; Admin deletes the existing rule first to change direction).
  - Removing a member, member self-leave pre-draw (`A-9`), or Admin switching `isParticipating` to `false` (`A-6`) **atomically deletes** all exclusions where `participantUids` contains that UID (`PR-4`).
  - Total exclusions per group `<= MAX_EXCLUSIONS_PER_GROUP`.

---

### 4.6 `groups/{groupId}/wishlists/{uid}`
Per-group gift wishlist with server-enforced visibility (`PR-6`, `A-2`, `A-6`).
- **Document Path:** `groups/{groupId}/wishlists/{uid}` (Document ID = owner's Firebase Auth UID; at most one document per `(groupId, uid)` pair)
- **Secrecy Level:** Dynamic per `visibility`, `group.status`, and active assignment.

| Field | Firestore / TS Type | Constraints & Defaults |
| --- | --- | --- |
| `uid` | `string` | Required; equals document ID (owner UID). |
| `groupId` | `string` | Required; equals parent `groupId`. |
| `visibility` | `"SANTA_ONLY" \| "EVERYONE"` | Required; defaults to `"EVERYONE"` (`A-2`). |
| `items` | `WishlistItem[]` | Required; array of `1..MAX_WISHLIST_ITEMS` (`50`) item maps for persisted wishlists (see empty-wishlist invariant below; legacy 0-item documents are treated as no wishlist). |
| `updatedAt` | `Timestamp` | Required; updated on any item or visibility change. |

**`WishlistItem` Embedded Map Schema:**

| Field | Firestore / TS Type | Constraints & Defaults |
| --- | --- | --- |
| `id` | `string` | Required; opaque UUIDv4. |
| `title` | `string` | Required; trimmed, `1..160` chars. |
| `url` | `string \| null` | Nullable; valid `http://` or `https://` URL (`<= 2048` chars); rejects unsafe schemes (`javascript:`, `data:`, etc.). |
| `notes` | `string \| null` | Nullable; trimmed free text (`1..MAX_WISHLIST_ITEM_NOTES_LENGTH` = `1000` chars when non-null; empty or whitespace-only input normalized to `null`). |
| `approxPrice` | `number \| null` | Nullable; strictly positive finite decimal (`> 0`, `<= MAX_BUDGET_AMOUNT`, max 2 decimal places). |
| `currency` | `string \| null` | Nullable; optional ISO 4217 3-letter uppercase code (`/^[A-Z]{3}$/`, empty or whitespace-only input normalized to `null`); `null` inherits `group.budgetCurrency`, or supplies an optional tag when the group has no configured currency (`PR-6`). Rejected if non-null while `approxPrice === null`. |
| `photos` | `WishlistItemPhotoRecord[]` | Required; ordered array of `0..MAX_WISHLIST_ITEM_PHOTOS` (`10`) photo maps attached to the item (Feature `011`). Legacy items written before Feature `011` default cleanly to `[]` at read time. |
| `createdAt` | `Timestamp` | Required; immutable per item (preserved by `PUT /wishlists/me` when incoming `item.id` matches an existing item). |
| `updatedAt` | `Timestamp` | Required; updated when item is edited. |

**`WishlistItemPhotoRecord` Embedded Map Schema (Feature `011`):**

| Field | Firestore / TS Type | Constraints & Defaults |
| --- | --- | --- |
| `id` | `string` | Required; opaque lowercase UUIDv4 (`crypto.randomUUID()`). |
| `storagePath` | `string` | **Server-Only.** Private Cloud Storage object path (`"wishlist-photos/{groupId}/{ownerUid}/{photoId}.webp"`). **NEVER** exposed in any API response DTO and redacted in Pino logs. |
| `width` | `number` | Required; integer pixel width (`1..1600`) of the normalized static WebP image. |
| `height` | `number` | Required; integer pixel height (`1..1600`) of the normalized static WebP image. |
| `createdAt` | `Timestamp` | Required; immutable server timestamp. |

- **Critical Invariants:**
  - **Document Size Budget (Feature `011`):** Worst case `MAX_WISHLIST_ITEMS` (`50`) × `MAX_WISHLIST_ITEM_PHOTOS` (`10`) = `500` compact photo records (~60–90 KB total), keeping every `wishlists/{uid}` document well under Cloud Firestore's 1 MiB document limit.
  - **Empty Wishlist == No Wishlist (Feature `010`):** A published wishlist MUST contain at least one item (`items.length > 0`). Publishing `items: []` when the caller has no existing wishlist items is rejected (`400 VALIDATION_ERROR`, `errors.wishlistEmptyNotAllowed`). Removing the last item (`PUT /wishlists/me` with `items: []` on an existing non-empty wishlist) atomically deletes `groups/{groupId}/wishlists/{uid}`, transitions any `PENDING` `wishlistDigests/{drawId}_{uid}` to `"CANCELLED"`, and best-effort deletes attached GCS photo objects post-commit. Legacy 0-item `wishlists/{uid}` documents are treated uniformly as "no wishlist" across `GET /wishlists`, `GET /my-assignment`, Admin `hasWishlist` status derivation (`items.length > 0`), and Admin wishlist reminder recipient targeting.
  - **No Purchase-Tracking Fields:** Intentionally omits `claimedBy` / `isPurchased` (out of scope for v1 per `PR-6`).
  - **Non-Participating Admin (`A-6`):** If a participating Admin creates a wishlist pre-draw and toggles `isParticipating = false`, `wishlists/{adminUid}` and its attached GCS photos are **preserved privately** in Firestore/GCS (not deleted pre-draw, and automatically restored if they toggle back to `isParticipating = true`), but while `isParticipating === false` it is **hidden from all other users** (even if `visibility === "EVERYONE"`), photo binary reads via `GET /api/v1/groups/:groupId/wishlists/:ownerUid/photos/:photoId` are denied to all readers, `GET /api/v1/groups/:groupId/wishlists` returns `ownWishlist: null`, and `PUT /api/v1/groups/:groupId/wishlists/me` (plus photo upload/delete endpoints) are rejected with `403 FORBIDDEN`.
  - **Strict Visibility Authorization Matrix (enforced in `@ssanta/backend` for both `GET /wishlists` and `GET /wishlists/:ownerUid/photos/:photoId`):**
    - **Owner (`callerUid === uid`):** Readable (`ownWishlist`) only while `member.isParticipating === true` (while `isParticipating === false`, `GET /wishlists` returns `ownWishlist: null` and `PUT /wishlists/me` returns `403 FORBIDDEN` until the Admin toggles back to participating); editable whenever `group.status !== "ARCHIVED"` and `member.isParticipating === true`.
    - **`visibility === "EVERYONE"`:** Readable by all members of `groupId` provided owner has `isParticipating === true`.
    - **`visibility === "SANTA_ONLY"`:**
      - When effective draw state is `OPEN` or `REDRAW_REQUIRED` (including `ARCHIVED` with `preArchiveStatus in ["OPEN", "REDRAW_REQUIRED"]`): readable **strictly by the owner only**.
      - When effective draw state is `DRAWN` (including `ARCHIVED` with `preArchiveStatus === "DRAWN"`): readable **strictly by the owner AND their assigned Secret Santa** (verified via `draws/{activeDrawId}/assignments/{callerUid}.receiverUid === uid`). **Never** readable by other members or a non-Santa Admin — even after inspecting the match graph (`PR-6`).
  - **Re-Draw Preservation:** Wishlists persist untouched across Re-Draws; `SANTA_ONLY` authorization dynamically tracks `group.activeDrawId`, atomically transferring visibility to the new Secret Santa.

---

### 4.7 `groups/{groupId}/draws/{drawId}`
Tracks each draw and re-draw round for a group (`PR-5`, `A-1`, `A-4`, `A-14`).
- **Document Path:** `groups/{groupId}/draws/{drawId}` (Document ID = opaque UUIDv4)
- **Secrecy Level:** Round metadata (`roundNumber`, `status`, `participantCount`, `createdAt`) is safe for group members; child `assignments` subcollection is strictly isolated.

| Field | Firestore / TS Type | Constraints & Defaults |
| --- | --- | --- |
| `id` | `string` | Required; equals `drawId`. |
| `groupId` | `string` | Required; equals parent `groupId`. |
| `roundNumber` | `number` | Required; 1-based monotonically increasing integer (`1, 2, ...`, equal to `group.drawCount` at creation). |
| `status` | `"ACTIVE" \| "SUPERSEDED" \| "INVALIDATED"` | Required; `"ACTIVE"` on creation; `"INVALIDATED"` if group enters `"REDRAW_REQUIRED"`; `"SUPERSEDED"` when replaced by a newer Re-Draw. |
| `participantCount` | `number` | Required; integer `>= MIN_PARTICIPANTS_FOR_DRAW` (`3`). |
| `createdByUid` | `string` | Required; equals `group.adminUid`. |
| `createdAt` | `Timestamp` | Required; immutable. |
| `invalidatedAt` | `Timestamp \| null` | Required; `null` until transitioned to `"INVALIDATED"`. |
| `supersededAt` | `Timestamp \| null` | Required; `null` until transitioned to `"SUPERSEDED"`. |

- **Invariant:** At most one draw document per group has `status === "ACTIVE"`, and its ID equals `groups/{groupId}.activeDrawId`.

---

### 4.8 `groups/{groupId}/draws/{drawId}/assignments/{giverUid}`
Stores the Secret Santa assignment edges for a specific draw round (`PR-3`, `PR-5`).
- **Document Path:** `groups/{groupId}/draws/{drawId}/assignments/{giverUid}` (Document ID = `giverUid`, enabling O(1) self-assignment lookup)
- **Secrecy Level:** **HIGHEST SENSITIVITY.** Never included in default group payloads (`PR-3`).

| Field | Firestore / TS Type | Constraints & Defaults |
| --- | --- | --- |
| `giverUid` | `string` | Required; equals document ID (Secret Santa UID). |
| `receiverUid` | `string` | Required; assigned Giftee UID (`receiverUid !== giverUid`). |
| `drawId` | `string` | Required; equals parent `drawId`. |
| `qaThreadId` | `string` | Required; opaque random UUIDv4 referencing `groups/{groupId}/qaThreads/{qaThreadId}`. |
| `createdAt` | `Timestamp` | Required; immutable. |

- **Mathematical & Secrecy Invariants:**
  - **Bijective Derangement:** Across all assignment documents in `draws/{drawId}/assignments`, the set of `giverUid`s equals the set of `receiverUid`s equals the exact set of participating members (`isParticipating === true`, count `>= 3`), and `giverUid !== receiverUid` for every document.
  - **Exclusion Compliance:** No `(giverUid, receiverUid)` pair violates any exclusion rule in `groups/{groupId}/exclusions` at commit time.
  - **Self-Only Standard Access:** A participating member may fetch only `assignments/{callerUid}` (and only when `draw.status === "ACTIVE"`). When `group.status === "REDRAW_REQUIRED"` (`draw.status === "INVALIDATED"`), assignments are withheld behind a pending-re-draw notice (`PR-3`).
  - **Opt-In Full Graph Disclosure:** Reading the full `assignments` collection is restricted strictly to the dedicated Admin `POST` disclosure endpoint with verified `actorUid === group.adminUid`, explicit server-checked confirmation flag, `Cache-Control: no-store`, and a mandatory `MATCH_GRAPH_DISCLOSED` audit event (`PR-3`, `architecture-guidelines.md` §3.2).

---

### 4.9 `groups/{groupId}/qaThreads/{threadId}`
Stores draw-scoped anonymous Q&A thread headers linking a Secret Santa and their Giftee (`PR-7`, `A-4`).
- **Document Path:** `groups/{groupId}/qaThreads/{threadId}` (Document ID = opaque random UUIDv4 — **NEVER** derived from `santaUid`, `gifteeUid`, or `assignmentId`)
- **Secrecy Level:** **HIGHEST SENSITIVITY.** Strict pair isolation; `santaUid` MUST NEVER be returned to the Giftee or any third party.

| Field | Firestore / TS Type | Constraints & Defaults |
| --- | --- | --- |
| `id` | `string` | Required; equals `threadId` (opaque UUIDv4). |
| `groupId` | `string` | Required; equals parent `groupId`. |
| `drawId` | `string` | Required; draw round ID (`A-4`). |
| `santaUid` | `string` | **SECRET / Server-Only for Giftee.** Firebase Auth UID of the Secret Santa. **STRICTLY STRIPPED** from all Giftee API payloads, error responses, logs, and email notifications (`PR-7`). |
| `gifteeUid` | `string` | Required; Firebase Auth UID of the Giftee. |
| `status` | `QaThreadDocumentStatus` (`"ACTIVE" \| "ARCHIVED"`) | Required; persisted document status (`"ACTIVE"` when created during Draw/Re-Draw; atomically set to `"ARCHIVED"` on subsequent Re-Draw per `A-4`). Distinguished from the API wire enum `QaThreadStatus = "ACTIVE" \| "PAUSED" \| "ARCHIVED"`, which `@ssanta/backend` derives dynamically from `(group.status, group.preArchiveStatus)` (see [api-contract.md](api-contract.md) §3.9). |
| `lastMessageAt` | `Timestamp \| null` | Required; `null` initially, updated atomically when a message is posted. |
| `createdAt` | `Timestamp` | Required; immutable. |

- **Access Control & Lifecycle Invariants:**
  - **Eager Creation:** One `qaThreads/{threadId}` document is created per assignment inside the atomic Draw / Re-Draw transaction, eliminating lazy-creation race conditions.
  - **Strict Pair Isolation & Prior-Round Lockout (`PR-7`, `A-4`, `A-6`):** Accessible **exclusively** when `caller.isParticipating === true`, `thread.drawId === group.activeDrawId`, `thread.status === "ACTIVE"`, AND (`callerUid === santaUid` or `callerUid === gifteeUid`). Every unauthorized caller (including non-pair or post-draw opted-out group Admins) AND every prior-round thread lookup (`thread.drawId !== group.activeDrawId`) receives **`404 NOT_FOUND`** on both `GET` and `POST`.
  - **Invalidated Draw & Messaging Gating:** While `group.status === "REDRAW_REQUIRED"` (or `"ARCHIVED"` with `preArchiveStatus === "REDRAW_REQUIRED"`), `GET /qa/threads` returns `{ asSanta: null, asGiftee: null }` (aligned with `GET /my-assignment` so invalidated pairings are never exposed and deleted `members/{uid}` docs are never looked up). Posting new messages requires `thread.drawId === group.activeDrawId`, `thread.status === "ACTIVE"`, AND `group.status === "DRAWN"` (derived wire status `"PAUSED"` in `REDRAW_REQUIRED` rejects `POST` with `409 CONFLICT`; `"ARCHIVED"` rejects `POST` with `409 GROUP_ARCHIVED`, per `PR-3`, `PR-7`, `A-16`).
  - **Giftee Reply Routing:** Giftee reply endpoints accept only `(groupId, threadId, body)` — never `santaUid`. `@ssanta/backend` verifies `thread.gifteeUid === callerUid` and resolves `thread.santaUid` strictly server-side to dispatch notifications.

---

### 4.10 `groups/{groupId}/qaThreads/{threadId}/messages/{messageId}`
Stores individual messages inside an anonymous Q&A thread (`PR-7`).
- **Document Path:** `groups/{groupId}/qaThreads/{threadId}/messages/{messageId}` (Document ID = opaque random UUIDv4)
- **Secrecy Level:** **HIGHEST SENSITIVITY.** Strict pair isolation inherited from parent `qaThreads/{threadId}`.

| Field | Firestore / TS Type | Constraints & Defaults |
| --- | --- | --- |
| `id` | `string` | Required; equals `messageId` (opaque UUIDv4). |
| `senderRole` | `"SANTA" \| "GIFTEE"` | Required; authoritative sender role. Omitting raw `senderUid` from message documents makes DTO serialization inherently safe against accidental Santa UID leakage (the exact sender UID is unambiguously resolved from immutable parent `qaThreads/{threadId}.santaUid` / `gifteeUid` when needed server-side). |
| `body` | `string` | Required; trimmed non-empty plain text, `1..MAX_QA_MESSAGE_LENGTH` (`2000`) chars. |
| `createdAt` | `Timestamp` | Required; immutable server timestamp. |

---

### 4.11 `groups/{groupId}/wishlistDigests/{digestId}`
Tracks debounced post-draw wishlist update email notifications so multi-item editing sessions produce a single summary email and Re-Draws atomically cancel stale alerts (`PR-5`, `PR-6`, `PR-8`, `A-7`).
- **Document Path:** `groups/{groupId}/wishlistDigests/{digestId}` (Document ID = `${drawId}_${gifteeUid}` — guarantees at most one digest document per `(drawId, gifteeUid)`, bounding Re-Draw cancellation to `<= N` writes)
- **Secrecy Level:** **Server-Only (contains `santaUid`).** Never exposed to any client.

| Field | Firestore / TS Type | Constraints & Defaults |
| --- | --- | --- |
| `id` | `string` | Required; equals `${drawId}_${gifteeUid}`. |
| `groupId` | `string` | Required; equals parent `groupId`. |
| `drawId` | `string` | Required; active draw round ID. |
| `gifteeUid` | `string` | Required; wishlist owner who made edits. |
| `santaUid` | `string` | **SECRET.** Assigned Secret Santa for `gifteeUid` in `drawId` (resolved via `qaThreads` index `(drawId, gifteeUid)`). |
| `status` | `"PENDING" \| "SENT" \| "CANCELLED"` | Required; `"PENDING"` while debouncing, `"SENT"` once claimed and dispatched by the digest worker, `"CANCELLED"` on Re-Draw, Draw Invalidation, Group Archival, or removing the last wishlist item (`PUT /wishlists/me` with `items: []`). |
| `changeCount` | `number` | Required; positive integer tracking edits batched in the current pending window (reset to `1` if re-queued from `"SENT"` or `"CANCELLED"` to `"PENDING"`). |
| `sendAfterAt` | `Timestamp` | Required; sliding debounce deadline (`now + WISHLIST_DIGEST_DEBOUNCE_MINUTES`, default 15 min per `A-7`). |
| `sentAt` | `Timestamp \| null` | Required; `null` until transitioned to `"SENT"`. |
| `updatedAt` | `Timestamp` | Required; updated on every debounce slide or status transition. |

- **Delivery & Cancellation Invariants:**
  - Enqueued only when `group.status === "DRAWN"` (active draw), the normalized `items` array actually changed (including item photo additions/deletions via `POST`/`DELETE .../photos` or `photoIds` edits via `PUT /wishlists/me`; toggling `visibility` alone does not queue a redundant digest), and the assigned Secret Santa has `users/{santaUid}.notificationPrefs.wishlistUpdates !== false` (`A-15`).
  - An external scheduler (**Cloud Scheduler** on GCP / cron on VPS, invoking the non-public internal route `POST /internal/jobs/flush-wishlist-digests` every 5 minutes per [tech-stack.md](tech-stack.md) §6) triggers the digest sweeper reliably even when Cloud Run scales to zero. The sweeper queries `collectionGroup("wishlistDigests")` where `status == "PENDING" && sendAfterAt <= now`, claims each due document inside a transaction verifying `status === "PENDING"`, `sendAfterAt <= now`, `group.status === "DRAWN"`, `group.activeDrawId === digest.drawId`, and current `wishlistUpdates === true`, atomically transitions `status` to `"SENT"`, and dispatches a single localized digest email using a non-PII SHA-256 hashed idempotency key derived from `${groupId}:${digestId}` + `claimedAtIso` (`wishlist-digest:${sha256(groupId + ':' + digestId).slice(0, 16)}:${claimedAtIso}` — never embedding raw `digestId`, which contains `gifteeUid`).
  - Transitioning a group to `"REDRAW_REQUIRED"`, executing a Re-Draw, archiving the group, or unpublishing a member's wishlist by removing its last item (`PUT /wishlists/me` with `items: []`) atomically transitions matching `"PENDING"` digests to `"CANCELLED"` (`A-7`, Feature `010`).

---

### 4.12 `groups/{groupId}/auditEvents/{eventId}`
Append-only operational and security audit log (`PR-3`, `architecture-guidelines.md` §5.3).
- **Document Path:** `groups/{groupId}/auditEvents/{eventId}` (Document ID = opaque UUIDv4)
- **Secrecy Level:** **Server-Only** (operational auditing; never directly exposed in client DTOs).

| Field | Firestore / TS Type | Constraints & Defaults |
| --- | --- | --- |
| `id` | `string` | Required; equals `eventId`. |
| `groupId` | `string` | Required; equals parent `groupId`. |
| `type` | `AuditEventType` | Required; one of `"GROUP_CREATED"`, `"INVITE_LINK_ROTATED"`, `"INVITE_LINK_REVOKED"`, `"INVITE_EMAILS_SENT"`, `"WISHLIST_REMINDER_SENT"`, `"MEMBER_JOINED"`, `"MEMBER_LEFT"`, `"MEMBER_REMOVED"`, `"MEMBER_LABEL_UPDATED"`, `"ADMIN_PARTICIPATION_TOGGLED"`, `"DRAW_EXECUTED"`, `"DRAW_INVALIDATED"`, `"REDRAW_EXECUTED"`, `"MATCH_GRAPH_DISCLOSED"`, `"GROUP_ARCHIVED"`, `"GROUP_UNARCHIVED"`. |
| `actorUid` | `string` | Required; Firebase Auth UID who initiated the action. |
| `createdAt` | `Timestamp` | Required; immutable server timestamp. |
| `metadata` | `map` | Required; strictly privacy-safe scalar operational metadata only (e.g., `{ roundNumber: 2, participantCount: 8 }`, `{ recipientCount: 3 }` for `INVITE_EMAILS_SENT` / `WISHLIST_REMINDER_SENT`, `{ hasLabel: true }` for `MEMBER_LABEL_UPDATED`). |

- **Notification Kinds (`NotificationKind` in `@ssanta/shared`):** Transactional emails dispatched via `NotificationSender` use `"GROUP_INVITE"`, `"DRAW_READY"`, `"REDRAW_READY"`, `"WISHLIST_UPDATED"`, `"ANONYMOUS_QA_MESSAGE"`, and `"WISHLIST_REMINDER"` (Feature `010`).
- **Zero-PII / Zero-Secret Invariant:** `auditEvents` documents MUST NEVER store email addresses, display names, `adminLabel` values, invite tokens, invite codes, `Santa -> Giftee` assignment pairs, exclusion pairs, wishlist items, or Q&A message contents.

---

### 4.13 Private Cloud Storage Objects (`avatars/{avatarId}.webp`, Feature `008`)
Stores server-normalized user profile avatar binaries outside Cloud Firestore so user documents stay lean and immutable WebP blobs can be edge-cached cleanly (`PR-1`, [features/008-user-avatar-upload/spec.md](../features/008-user-avatar-upload/spec.md)).
- **Bucket Configuration (`FIREBASE_STORAGE_BUCKET`):** Dedicated private Google Cloud Storage bucket (e.g., `ssanta-7d0b4-avatars` in `us-central1`, within GCP Cloud Storage's 5 GB US-central1 free tier) with **uniform bucket-level access** and **public access prevention enforced**. IAM role `roles/storage.objectAdmin` is granted strictly to the backend service account (`ssanta-backend-sa`). Local development also supports `FIREBASE_STORAGE_EMULATOR_HOST`.
- **Object Path:** `avatars/{avatarId}.webp` where `avatarId` is a fresh random lowercase **UUIDv4** (`crypto.randomUUID()`). **ZERO user UID, email, or group identifier** appears in the object path or public serving URL (`/api/v1/avatars/{avatarId}`).
- **Content Format & Size:** Strictly `256×256` px WebP (`Content-Type: image/webp`, `quality: 82`, `~8–25 KB` per avatar) normalized server-side via `sharp` with all EXIF/GPS/camera metadata stripped.
- **Direct Client Access:** **Blocked.** `web/` never bundles the Firebase Client Storage SDK and never opens direct bucket URLs; all writes (`PUT/DELETE /api/v1/me/avatar`) and reads (`GET /api/v1/avatars/:avatarId`) flow strictly through `@ssanta/backend` via `firebase-admin/storage`.
- **Lifecycle & Orphan Cleanup Invariants:**
  - **Upload / Replace:** Uploads `avatars/{newAvatarId}.webp` **first**, updates `users/{uid}` (`avatarUrl`, `avatarStoragePath`) + chunked `members/{uid}.avatarUrlSnapshot` fan-out, and best-effort deletes any prior `avatarStoragePath` object post-commit. If the Firestore update fails, best-effort deletes the newly uploaded orphaned object before returning an error.
  - **Remove (`DELETE /api/v1/me/avatar` or `PATCH /api/v1/me` supplying `avatarUrl`):** Sets `avatarStoragePath: null` in Firestore, updates `avatarUrlSnapshot` across `members` when `avatarUrl` changed, and best-effort deletes the prior `avatarStoragePath` object post-commit.

---

### 4.14 Private Cloud Storage Objects (`wishlist-photos/{groupId}/{ownerUid}/{photoId}.webp`, Feature `011`)
Stores server-normalized wishlist item photo binaries inside the same private Cloud Storage bucket (`FIREBASE_STORAGE_BUCKET`) while enforcing strict per-group and `SANTA_ONLY` secrecy on every read (`PR-6`, `A-6`).
- **Bucket Configuration (`FIREBASE_STORAGE_BUCKET`):** Shares the existing private Google Cloud Storage bucket (`uniform bucket-level access`, `public access prevention enforced`, backend service account IAM `roles/storage.objectAdmin`, plus `FIREBASE_STORAGE_EMULATOR_HOST` for local dev).
- **Object Path:** `wishlist-photos/{groupId}/{ownerUid}/{photoId}.webp` where `photoId` is a fresh random lowercase **UUIDv4** (`crypto.randomUUID()`). `storagePath` is stored strictly inside `wishlists/{uid}.items[].photos[].storagePath`, is **never** exposed in any API response DTO, and is redacted in Pino logs.
- **Content Format, Normalization & Input Limits:** Accepts raw `image/jpeg`, `image/png`, or `image/webp` uploads (`<= 10 MiB`, `25_000_000` input pixel cap); normalized server-side via `sharp` into static WebP (`Content-Type: image/webp`, `quality: 80`), aspect-ratio preserved (`fit: "inside"`, `withoutEnlargement: true`, max `1600px` long edge), EXIF auto-oriented, and all EXIF/GPS/camera metadata stripped.
- **Strict Private Serving (Zero Public / CDN Access):** Direct client bucket access is blocked. Unlike public profile avatars (§4.13), wishlist photos are **never** public or CDN-cached — every read flows exclusively through auth-gated `GET /api/v1/groups/:groupId/wishlists/:ownerUid/photos/:photoId` (`Cache-Control: private, no-store`) enforcing the exact same membership, `isParticipating`, and `EVERYONE` vs. `SANTA_ONLY` (owner or active assigned Santa only; zero Admin bypass) matrix as `GET /wishlists`.
- **Lifecycle & GCS Cleanup Invariants:**
  - **Upload (`POST /wishlists/me/items/:itemId/photos`):** Runs a lightweight pre-check (group existence, membership, participation, non-`ARCHIVED` status, item existence, and `< 10` photos) before empty-buffer / `sharp` decoding and GCS upload; uploads `wishlist-photos/{groupId}/{ownerUid}/{photoId}.webp` **first**, then re-checks all invariants and appends the photo record in an atomic Firestore transaction (also debouncing `wishlistDigests` in `DRAWN` groups). If the Firestore transaction fails, best-effort deletes the newly uploaded orphaned GCS object before returning an error.
  - **Photo Delete (`DELETE /wishlists/me/items/:itemId/photos/:photoId`):** Atomically removes the photo record from Firestore (debouncing `wishlistDigests` in `DRAWN` groups) and best-effort deletes the GCS object post-commit.
  - **Wishlist Replacement / Photo or Item Removal (`PUT /wishlists/me`):** Best-effort deletes GCS objects post-commit for every photo omitted from an item's `photoIds`, belonging to a removed item, or removed when unpublishing the entire wishlist (`items: []`).
  - **Member Leave / Remove (`POST /leave`, `DELETE /members/:memberUid`):** Best-effort deletes the member's entire GCS prefix `wishlist-photos/{groupId}/{memberUid}/` post-commit (`deletePrefix` enforces a strict non-empty, trailing-slash, scoped `wishlist-photos/` prefix safety guard so broader prefixes or `avatars/` can never be targeted).
  - **Admin Opt-Out (`PATCH /admin-participation` `isParticipating: false`):** Preserves `wishlists/{adminUid}` and its GCS photos privately (denied to all readers while `isParticipating === false`).
  - **Permanent Group Delete (`DELETE /groups/:groupId`):** Best-effort deletes the group's entire GCS prefix `wishlist-photos/{groupId}/` post-commit (subject to the same `deletePrefix` safety guard) alongside Phase 2 `recursiveDelete`.

---

## 5. Composite Indexes (`firebase/firestore.indexes.json`)

All queries used by `@ssanta/backend` rely on either O(1) direct document reads, Cloud Firestore's built-in single-field indexes (e.g., `exclusions.participantUids` `array-contains`, `messages.createdAt`, `auditEvents.createdAt`), or the explicit composite and collection-group indexes below:

| Query Purpose | Scope | Collection Group | Indexed Fields |
| --- | --- | --- | --- |
| User dashboard — list caller's groups ordered by join date | `COLLECTION_GROUP` | `members` | `uid ASC`, `joinedAt DESC` |
| Profile snapshot fan-out — find all memberships for `uid` | `COLLECTION_GROUP` (single-field override) | `members` | `uid ASC` |
| Giftee incoming Q&A thread & wishlist-digest Santa lookup | `COLLECTION` | `qaThreads` | `drawId ASC`, `gifteeUid ASC` |
| Santa outgoing Q&A thread lookup by draw | `COLLECTION` | `qaThreads` | `drawId ASC`, `santaUid ASC` |
| Archive prior-round active Q&A threads on Re-Draw | `COLLECTION` | `qaThreads` | `drawId ASC`, `status ASC` |
| Digest worker sweep — due pending wishlist digests across groups | `COLLECTION_GROUP` | `wishlistDigests` | `status ASC`, `sendAfterAt ASC` |
| Cancel pending digests for a draw on Re-Draw / invalidation / archive | `COLLECTION` | `wishlistDigests` | `drawId ASC`, `status ASC` |

Canonical `firebase/firestore.indexes.json`:

```json
{
  "indexes": [
    {
      "collectionGroup": "members",
      "queryScope": "COLLECTION_GROUP",
      "fields": [
        { "fieldPath": "uid", "order": "ASCENDING" },
        { "fieldPath": "joinedAt", "order": "DESCENDING" }
      ]
    },
    {
      "collectionGroup": "qaThreads",
      "queryScope": "COLLECTION",
      "fields": [
        { "fieldPath": "drawId", "order": "ASCENDING" },
        { "fieldPath": "gifteeUid", "order": "ASCENDING" }
      ]
    },
    {
      "collectionGroup": "qaThreads",
      "queryScope": "COLLECTION",
      "fields": [
        { "fieldPath": "drawId", "order": "ASCENDING" },
        { "fieldPath": "santaUid", "order": "ASCENDING" }
      ]
    },
    {
      "collectionGroup": "qaThreads",
      "queryScope": "COLLECTION",
      "fields": [
        { "fieldPath": "drawId", "order": "ASCENDING" },
        { "fieldPath": "status", "order": "ASCENDING" }
      ]
    },
    {
      "collectionGroup": "wishlistDigests",
      "queryScope": "COLLECTION_GROUP",
      "fields": [
        { "fieldPath": "status", "order": "ASCENDING" },
        { "fieldPath": "sendAfterAt", "order": "ASCENDING" }
      ]
    },
    {
      "collectionGroup": "wishlistDigests",
      "queryScope": "COLLECTION",
      "fields": [
        { "fieldPath": "drawId", "order": "ASCENDING" },
        { "fieldPath": "status", "order": "ASCENDING" }
      ]
    }
  ],
  "fieldOverrides": [
    {
      "collectionGroup": "members",
      "fieldPath": "uid",
      "indexes": [
        { "order": "ASCENDING", "queryScope": "COLLECTION" },
        { "order": "ASCENDING", "queryScope": "COLLECTION_GROUP" }
      ]
    }
  ]
}
```

---

## 6. Firestore Security Rules Strategy (`firebase/firestore.rules`)

### 6.1 Authoritative Ruleset

```firestore
rules_version = '2';

service cloud.firestore {
  match /databases/{database}/documents {
    // Defense-in-depth default-deny policy for v1:
    // All reads and writes are mediated exclusively by @ssanta/backend via the
    // Firebase Admin SDK after Firebase ID token verification, email
    // verification checks, and server-side secrecy enforcement.
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

### 6.2 Rationale
- **Eliminates Client-Side Secrecy Bypass Surface:** `ssanta`'s hardest security invariants — preventing `SANTA_ONLY` wishlist reads by non-Santa Admins (`PR-6`), hiding admin-only exclusions (`A-13`), gating full match-graph disclosure behind an explicit server-checked `POST` confirmation (`PR-3`), stripping `santaUid` from Q&A threads (`PR-7`), and hiding group metadata from unauthenticated invite visitors (`A-17`) — cannot be cleanly or safely expressed as partial client-side Firestore rules without risking accidental over-exposure or duplicating authorization logic across two languages.
- **Single Authorization Authority:** Keeping all Firestore access inside `@ssanta/backend` (using `firebase-admin`) guarantees that web and any future mobile clients share the exact same server-enforced authorization boundary and never bundle the Firestore client SDK.

### 6.3 Mandatory Emulator Suite Verification (`@firebase/rules-unit-testing`)
Every CI run and rules change MUST execute automated tests against the local **Firebase Emulator Suite** verifying that **100% of direct client SDK operations fail with `PERMISSION_DENIED`**:
- **Actor Matrix:** Unauthenticated client (`null`), Authenticated Non-Member, Authenticated Participating Member, and Authenticated Group Admin (`uid === group.adminUid`).
- **Operation Matrix:** `get`, `list`, `create`, `update`, `delete`, plus `collectionGroup` queries on `members` and `wishlistDigests`.
- **Collection Coverage:** Every collection in §4 (**13 collections total**: `users`, `groups`, `inviteTokens`, `inviteCodes`, `members`, `exclusions`, `wishlists`, `draws`, `assignments`, `qaThreads`, `messages`, `wishlistDigests`, `auditEvents`).

---

## 7. State Transition & Atomicity Matrix

Every critical lifecycle mutation executes inside a single Cloud Firestore `runTransaction(...)` (except Phase 2 of Permanent Delete, which uses idempotent `recursiveDelete` after the atomic Phase 1 lockout):

| Action | Preconditions | Atomic Firestore Writes (Single Transaction) | Post-Commit Side Effects |
| --- | --- | --- | --- |
| **Create Group** | Caller authenticated & verified (`A-12`). | Create `groups/{groupId}` (`status: "OPEN"`, `memberCount: 1`, `inviteEnabled: true`, `inviteTokenHash`, `inviteTokenCiphertext` encrypted with `groupId` AAD, `inviteCodeHash`, `inviteCodeCiphertext` encrypted with `${groupId}:invite-code` AAD, `inviteEmailCount: 0`, `wishlistReminderLastSentAt: null`, `drawCount: 0`, `activeDrawId: null`); create `inviteTokens/{tokenHash}` (`active: true`); create `inviteCodes/{codeHash}` (`groupId`, `createdAt`, checking uniqueness up to `MAX_INVITE_CODE_GENERATION_ATTEMPTS`); create `members/{adminUid}` (`role: "ADMIN"`, `isParticipating: input.isParticipating ?? true`); append `GROUP_CREATED` audit event. | None. |
| **Join Group (Invite Link or Code)** | Caller authenticated & verified (`A-12`); either `inviteTokens/{tokenHash}` exists with `active === true`, or `inviteCodes/{codeHash}` exists and `groups/{groupId}.inviteCodeHash === codeHash`. If already in `members/{uid}`: **idempotent no-op** (`PR-2`). Otherwise: `group.status in ["OPEN", "REDRAW_REQUIRED"]`, `group.inviteEnabled === true`, `group.memberCount < MAX_GROUP_MEMBERS`. | Create `members/{uid}` (`role: "MEMBER"`, `isParticipating: true`, profile snapshots); update `groups/{groupId}` (`memberCount: memberCount + 1`, `updatedAt: now`); append `MEMBER_JOINED` audit event. | None. |
| **Rotate / Revoke Invite Link & Code** | Caller is Admin; `group.status !== "ARCHIVED"`. | If existing `inviteTokenHash !== null`, delete `inviteTokens/{oldHash}`; if existing `inviteCodeHash !== null`, delete `inviteCodes/{oldCodeHash}`. On **Rotate** (`POST /invite/rotate`): create `inviteTokens/{newHash}` (`active: true`) and `inviteCodes/{newCodeHash}` (with uniqueness retry enforcing both no existing `inviteCodes/{newCodeHash}` collision and strict distinctness from the previous code, `next.codeHash !== g.inviteCodeHash`), update `groups/{groupId}` (`inviteTokenHash: newHash`, `inviteTokenCiphertext: newCt`, `inviteCodeHash: newCodeHash`, `inviteCodeCiphertext: newCodeCt`; leaves `inviteEnabled` unchanged so rotating in `"DRAWN"` or disabled state never silently re-opens joining), append `INVITE_LINK_ROTATED`. On **Revoke** (`DELETE /invite`): update `groups/{groupId}` (`inviteEnabled: false`, `inviteTokenHash: null`, `inviteTokenCiphertext: null`, `inviteCodeHash: null`, `inviteCodeCiphertext: null`), append `INVITE_LINK_REVOKED`. | None. |
| **Toggle Invite Enabled (`PATCH /invite`) / Re-Open Post-Draw** | Caller is Admin; `group.status !== "ARCHIVED"`. If `group.status === "DRAWN"` and `inviteEnabled === true`: explicit `confirmRedrawRequired: true` required. | On **Disable (`inviteEnabled: false`)**: update `groups/{groupId}` (`inviteEnabled: false`, preserving `status` and any active token/code). On **Enable (`inviteEnabled: true`)**: if `inviteTokenHash === null` (previously revoked), atomically generate a fresh invite token and short invite code, create `inviteTokens/{newHash}` (`active: true`) and `inviteCodes/{newCodeHash}` (with uniqueness retry), and store `inviteTokenHash` + `inviteTokenCiphertext` (`groupId` AAD) and `inviteCodeHash` + `inviteCodeCiphertext` (`${groupId}:invite-code` AAD); update `groups/{groupId}.inviteEnabled = true`. If `group.status === "DRAWN"`: also update `groups/{groupId}.status = "REDRAW_REQUIRED"`, update `draws/{activeDrawId}` (`status: "INVALIDATED"`, `invalidatedAt: now`), update all `PENDING` `wishlistDigests` for `activeDrawId` to `"CANCELLED"`, and append `DRAW_INVALIDATED` audit event. | If transitioned from `DRAWN` -> `REDRAW_REQUIRED`: active Q&A paused; UI displays pending-re-draw notice (`PR-3`). |
| **Send Invite Emails** | Caller is Admin; `group.status in ["OPEN", "REDRAW_REQUIRED"]`; `group.inviteEnabled === true`; `group.inviteTokenHash !== null`; `group.inviteTokenCiphertext !== null`; deduplicated `emails` (`1..MAX_INVITE_EMAILS_PER_REQUEST`); `group.inviteEmailCount + uniqueEmails.length <= MAX_INVITE_EMAILS_PER_GROUP` (`A-18`); rate limit satisfied. | Decrypt `inviteTokenCiphertext` (`groupId` AAD) and non-null `inviteCodeCiphertext` (`${groupId}:invite-code` AAD) in memory **inside the transaction before mutating Firestore** (aborting cleanly with `409 INVITE_DISABLED` / `errors.inviteRotateRequired` without burning quota or writing audit events if undecryptable); verify cap and increment `groups/{groupId}.inviteEmailCount` by `uniqueEmails.length` (`updatedAt: now`); append `INVITE_EMAILS_SENT` audit event (`metadata: { recipientCount }` — zero emails). | Dispatch localized invitation emails via `NotificationSender` (`PR-8`). If `deliveredCount === 0` (total transport failure), run a best-effort compensating transaction decrementing `groups/{groupId}.inviteEmailCount` by `uniqueEmails.length` (clamped `>= 0`) before returning `500 INTERNAL_ERROR`; on partial delivery (`1 <= deliveredCount < uniqueEmails.length`), retain conservative `inviteEmailCount` accounting and return `200 OK` with `sentCount: deliveredCount`. |
| **Send Wishlist Reminders (Admin)** | Caller is Admin; rate limit (`WISHLIST_REMINDER_RATE_LIMIT_MAX = 5` / `10` min) satisfied; enforced in strict order: `group.status in ["OPEN", "DRAWN", "REDRAW_REQUIRED"]` (`409 GROUP_ARCHIVED` if `"ARCHIVED"`), then 24-hour cooldown (`WISHLIST_REMINDER_COOLDOWN_HOURS = 24` / `WISHLIST_REMINDER_COOLDOWN_MS = 86_400_000` ms) elapsed since `wishlistReminderLastSentAt` (`429 WISHLIST_REMINDER_COOLDOWN` while active). | Read `groups/{groupId}`, participating `members/*`, and `wishlists/*` to compute `missingUids` (participating members without a non-empty wishlist, i.e., missing doc or `items.length === 0`). If `missingUids.length === 0`: zero-write no-op (`200 OK` `0/0/0`, current `lastSentAt`, `nextAvailableAt: null`; cooldown untouched, zero audit event). Otherwise (`missingUids.length > 0`, prior to `users/{uid}` lookup): atomically claim `groups/{groupId}.wishlistReminderLastSentAt = now` (`updatedAt: now`, capturing `previousLastSentAt`) and append `WISHLIST_REMINDER_SENT` audit event (`metadata: { recipientCount: missingUids.length }` — zero emails/UIDs). | Look up `users/{uid}` for `missingUids` to resolve valid email/locale `recipients`. If `recipients.length === 0`, run a best-effort compensating transaction rolling back `wishlistReminderLastSentAt` to `previousLastSentAt` (when still equal to claimed timestamp) and return `200 OK` (`0/0/0`, `lastSentAt: previousLastSentAt`, `nextAvailableAt: null`). Otherwise dispatch localized `WISHLIST_REMINDER` emails via `NotificationSender` (`EMAIL_DISPATCH_CONCURRENCY = 5`); if `attemptedCount > 0 && deliveredCount === 0` (total delivery failure), run the same best-effort compensating rollback before returning `500 INTERNAL_ERROR` (`errors.wishlistReminderDeliveryFailed`). |
| **Remove Member (Admin) / Self-Leave (Member)** | **Self-Leave:** `callerRole === "MEMBER"` and `group.status === "OPEN"` only (`A-9`). **Admin Remove:** Caller is Admin, `targetUid !== adminUid`, `group.status in ["OPEN", "DRAWN", "REDRAW_REQUIRED"]` (explicit confirmation required if `"DRAWN"`). | Delete `members/{targetUid}`; delete `wishlists/{targetUid}` (if exists); query and delete all `exclusions` where `participantUids array-contains targetUid` (`PR-4`); decrement `groups/{groupId}.memberCount` (`-1`, `updatedAt: now`). If `group.status === "DRAWN"`: update `groups/{groupId}` (`status: "REDRAW_REQUIRED"`), update `draws/{activeDrawId}` (`status: "INVALIDATED"`, `invalidatedAt: now`), cancel all `PENDING` `wishlistDigests` for `activeDrawId`, append `DRAW_INVALIDATED`. Append `MEMBER_LEFT` or `MEMBER_REMOVED` audit event. | Best-effort GCS prefix deletion of `wishlist-photos/{groupId}/{targetUid}/` (Feature `011`). |
| **Update Member Label (Admin)** | Caller is Admin; `group.status in ["OPEN", "DRAWN", "REDRAW_REQUIRED"]`; target `members/{memberUid}` exists (may equal `adminUid`, participating or non-participating); `adminLabel` is `null` or `1..MAX_MEMBER_ADMIN_LABEL_LENGTH` (`60`) trimmed chars with zero ASCII control characters. | If normalized `adminLabel === existing.adminLabel`: idempotent no-op (zero writes). Otherwise: update `groups/{groupId}/members/{memberUid}` (`adminLabel`, `updatedAt: now`) and append `MEMBER_LABEL_UPDATED` audit event (`metadata: { hasLabel: adminLabel !== null }` — zero label text). Never modifies `group.status`, `activeDrawId`, `drawCount`, exclusions, wishlists, Q&A threads, or pending wishlist digests. | None (zero emails triggered). |
| **Toggle Admin Participation** | Caller is Admin; `group.status in ["OPEN", "DRAWN", "REDRAW_REQUIRED"]` (explicit confirmation required if `"DRAWN"`). | Update `members/{adminUid}.isParticipating`. If toggling `true -> false`: query and delete all `exclusions` where `participantUids array-contains adminUid` (`PR-4`); **preserve** `wishlists/{adminUid}` and its GCS photos privately (withheld from `GET /wishlists`, `GET /wishlists/:ownerUid/photos/:photoId`, and `PUT /wishlists/me` until toggled back to `true`, `A-6`). If `group.status === "DRAWN"`: update `groups/{groupId}` (`status: "REDRAW_REQUIRED"`), mark `draws/{activeDrawId}` `"INVALIDATED"`, cancel all `PENDING` `wishlistDigests` for `activeDrawId`, append `DRAW_INVALIDATED`. Append `ADMIN_PARTICIPATION_TOGGLED` audit event. | None. |
| **Execute Initial Draw** | Caller is Admin; `group.status === "OPEN"`; participating members `N >= 3` (`A-1`); `@ssanta/shared` solver succeeds against current `exclusions`. | Create `draws/{drawId}` (`roundNumber: 1`, `status: "ACTIVE"`, `participantCount: N`); create `N` `assignments/{giverUid}`; create `N` `qaThreads/{threadId}` (`status: "ACTIVE"`); update `groups/{groupId}` (`status: "DRAWN"`, `inviteEnabled: false`, `activeDrawId: drawId`, `drawCount: 1`); append `DRAW_EXECUTED` audit event. | Dispatch mandatory localized Draw Ready emails (`PR-8`, `A-15`). |
| **Execute Re-Draw** | Caller is Admin; `group.status in ["DRAWN", "REDRAW_REQUIRED"]`; explicit Admin confirmation; participating members `N >= 3`; `@ssanta/shared` solver succeeds (uniform independent sampling, `A-14`). | Mark prior `draws/{oldDrawId}` `"SUPERSEDED"` (`supersededAt: now`); mark all prior `ACTIVE` `qaThreads` for `oldDrawId` `"ARCHIVED"` (`A-4`); mark all prior `PENDING` `wishlistDigests` for `oldDrawId` `"CANCELLED"` (`A-7`, `PR-5`); create `draws/{newDrawId}` (`roundNumber: drawCount + 1`, `status: "ACTIVE"`, `participantCount: N`); create `N` new `assignments/{giverUid}`; create `N` new `qaThreads/{newThreadId}` (`status: "ACTIVE"`); preserve all `wishlists` (transferring `SANTA_ONLY` access via `activeDrawId`); update `groups/{groupId}` (`status: "DRAWN"`, `inviteEnabled: false`, `activeDrawId: newDrawId`, `drawCount: drawCount + 1`); append `REDRAW_EXECUTED` audit event. *(Max `4 + 4N <= 404` writes.)* | Dispatch mandatory localized Re-Draw emails (`PR-8`, `A-15`). |
| **Archive / Unarchive Group** | Caller is Admin. **Archive:** `status in ["OPEN", "DRAWN", "REDRAW_REQUIRED"]`. **Unarchive:** `status === "ARCHIVED"`. | **Archive:** Update `groups/{groupId}` (`preArchiveStatus: status`, `status: "ARCHIVED"`); if `activeDrawId !== null`, cancel all `PENDING` `wishlistDigests` for `activeDrawId`; append `GROUP_ARCHIVED`. **Unarchive:** Update `groups/{groupId}` (`status: preArchiveStatus`, `preArchiveStatus: null`); append `GROUP_UNARCHIVED` (`A-16`). | None. |
| **Permanent Delete Group** | Caller is Admin; explicit confirmation (`PR-3`). | **Phase 1 (Atomic Transaction, `<= 103` writes):** Delete `inviteTokens/{inviteTokenHash}` (if non-null) and `inviteCodes/{inviteCodeHash}` (if non-null); delete all `groups/{groupId}/members/*` docs (immediately removing group from every member dashboard); delete `groups/{groupId}` (immediately returning `404` on all API routes). | **Phase 2 (Idempotent Background/Post-Commit Purge):** Execute `firestore.recursiveDelete(groupRef)` to purge remaining subcollections (`exclusions`, `wishlists`, `draws`, `assignments`, `qaThreads`, `messages`, `wishlistDigests`, `auditEvents`), plus best-effort GCS prefix deletion of `wishlist-photos/{groupId}/` (Feature `011`). |
