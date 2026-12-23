# Backend HTTP API Contract

- **Status:** Authoritative Spec — Milestone M1
- **Runtime & Validation:** Fastify 5 + TypeScript + Zod schemas shared from `@ssanta/shared`
- **Base Path:** `/api/v1`
- **Launch Locales:** `en`, `ru`
- **Related Docs:** [overview.md](overview.md) · [tech-stack.md](tech-stack.md) · [data-model.md](data-model.md) · [architecture-guidelines.md](architecture-guidelines.md) · [requirements.md](../product/requirements.md)

This document is the normative HTTP/JSON contract for the **Secret Santa (`ssanta`)** trusted backend API (`backend/`). All request/response schemas and error code enums live in `@ssanta/shared` so `backend/` and `web/` (and any future mobile client) share a single source of truth. **All application data — and strictly all sensitive data (assignments, exclusions, `SANTA_ONLY` wishlists, anonymous Q&A, invite management, and audit events) — flows exclusively through `/api/v1/*`.** The web client (`web/`) never reads or writes Cloud Firestore directly.

---

## 1. Global Conventions

### 1.1 Base URL, Routing & Versioning
- All client-facing endpoints are served under `/api/v1`.
- In production, Firebase Hosting proxies `/api/v1/*` seamlessly under the custom domain to the Fastify backend; in local development, `web/` targets the local Fastify server directly via `/api/v1/*`.
- Internal operational job routes (e.g., `POST /internal/jobs/flush-wishlist-digests` for `A-7` debounced wishlist digest flushing, invoked every 5 minutes by Cloud Scheduler on GCP or cron on VPS) live strictly outside `/api/v1/*` and Firebase Hosting's public `/api/**` rewrite, authenticated via Cloud Run IAM OIDC token or an internal secret header rather than Firebase Auth user tokens (see [tech-stack.md](tech-stack.md) §6).
- Breaking wire-contract changes require a new version prefix (`/api/v2`). Additive optional response fields are backwards-compatible within `/api/v1`.

### 1.2 Authentication, Email Verification & Authorization Tiers
Every authenticated request MUST supply a Firebase Auth ID token in the `Authorization` header:

```http
Authorization: Bearer <Firebase-ID-Token>
```

The backend verifies the token on every request via `firebase-admin` (`verifyIdToken`) and derives the caller's `uid`, `email`, and `emailVerified` strictly from the verified token — **never** from client-supplied headers, query params, or request body fields.

| Auth Tier | Requirement | Failure Behavior | Applies To |
| --- | --- | --- | --- |
| **Public** | None | — | `GET /api/v1/health`, `GET /api/v1/avatars/:avatarId` *(public by unguessable lowercase UUIDv4 so native `<img src>` and Firebase Hosting CDN caching work without auth headers)* |
| **Authenticated (Unverified Allowed)** | Valid Firebase ID token | `401 UNAUTHENTICATED` | `GET /api/v1/me`, `PATCH /api/v1/me`, `PUT /api/v1/me/avatar`, `DELETE /api/v1/me/avatar` (lets unverified Email/Password users view verification state and update locale/profile/avatar per `PR-1`, `A-12`) |
| **Authenticated + Email-Verified** | Valid Firebase ID token **and** `email_verified === true` | `401 UNAUTHENTICATED` if missing/invalid/expired; `403 EMAIL_NOT_VERIFIED` if unverified | All group, invite, member, exclusion, draw, wishlist (including strictly private wishlist item photo upload/delete/read endpoints — NEVER public), and anonymous Q&A endpoints (`PR-1`, `A-12`, `A-17`) |

Role checks (`ADMIN` vs `MEMBER`, `isParticipating`, and Q&A thread participation) are resolved server-side from persisted Firestore state using the verified `uid`:
- Authenticated, verified callers lacking required role/permission receive `403 FORBIDDEN`.
- Callers requesting a non-existent resource (or an opaque Q&A `threadId` they do not belong to) receive `404 NOT_FOUND` so resource existence cannot be enumerated.

### 1.3 Content-Type, Encoding & Data Formats
- **Content-Type:** `application/json; charset=utf-8` for all JSON request and response bodies (`204 No Content` responses carry no body). `DELETE` endpoints that accept a confirmation payload (`DELETE /groups/:groupId`, `DELETE /groups/:groupId/members/:memberUid`) require `Content-Type: application/json` when a body is sent. Binary media endpoints use raw image media types: `PUT /api/v1/me/avatar` (`<= 5 MiB`) and `POST /api/v1/groups/:groupId/wishlists/me/items/:itemId/photos` (`<= 10 MiB`) accept strictly `image/jpeg`, `image/png`, or `image/webp` request bodies and return JSON; `GET /api/v1/avatars/:avatarId` and `GET /api/v1/groups/:groupId/wishlists/:ownerUid/photos/:photoId` return raw `image/webp` bytes on `200 OK` (and JSON error envelopes on `4xx`/`5xx`).
- **Encoding:** Full UTF-8 Unicode across all strings (`en`, `ru`, and future locales).
- **Timestamps:** ISO 8601 UTC strings (`YYYY-MM-DDTHH:mm:ss.sssZ`, e.g., `2026-12-10T20:54:36.000Z`).
- **Calendar Dates:** ISO 8601 date strings (`YYYY-MM-DD`, e.g., `2026-12-25`).
- **Currencies:** ISO 4217 uppercase 3-letter codes (e.g., `USD`, `EUR`, `RUB`).
- **Locales:** ISO 639-1 launch codes `"en" | "ru"`.
- **Schema Validation:** All request bodies, path params, and query params are validated via Zod schemas from `@ssanta/shared`; schema violations fail fast with `400 VALIDATION_ERROR`.

### 1.4 Standard Error Envelope
All `4xx` and `5xx` responses return a uniform JSON envelope:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "messageKey": "errors.validationFailed",
    "details": {
      "fields": [
        {
          "path": "budgetAmount",
          "messageKey": "errors.budgetAmountInvalid"
        }
      ]
    }
  }
}
```

- `error.code`: Canonical machine-readable error code from `@ssanta/shared` (see §1.5).
- `error.messageKey`: Typed i18n message key from `@ssanta/shared` (zero hardcoded English prose; `web/` resolves localized copy).
- `error.details`: Optional structured, privacy-safe metadata (e.g., validation field paths + i18n keys, `minRequired`, `participatingCount`, `cap`, `sentCount`, `retryAfterSeconds`).
- **Zero-Leak Invariant (`architecture-guidelines.md` §5.3):** Error payloads and backend logs MUST NEVER contain raw stack traces, Firestore document paths, user emails, ID tokens, invite tokens, invite codes, exclusion pairs, `SANTA_ONLY` wishlist items, Q&A message content, or Secret Santa assignment pairs.

### 1.5 Canonical Error Codes

| Code | HTTP Status | Description & Typical Triggers |
| --- | --- | --- |
| `UNAUTHENTICATED` | `401` | Missing, malformed, expired, or invalid Firebase ID token (including unauthenticated `GET /invites/:token` and `POST /invites/code/*` per `A-17`). |
| `EMAIL_NOT_VERIFIED` | `403` | Valid Firebase ID token, but `email_verified !== true` on an endpoint requiring email verification (`PR-1`, `A-12`). |
| `FORBIDDEN` | `403` | Verified caller lacks required group membership, `ADMIN` role, participation eligibility, or thread/wishlist ownership. |
| `NOT_FOUND` | `404` | Group, member, exclusion, invite token, invite code, uploaded avatar (`GET /api/v1/avatars/:avatarId`), wishlist item or photo (including unauthorized private wishlist photo reads to prevent existence probing), active assignment (e.g., non-participating Admin), or authorized Q&A thread not found. |
| `VALIDATION_ERROR` | `400` | Request body, path, or query failed Zod schema validation (invalid URL scheme, missing `confirmDelete`/`confirmRedraw`, self-exclusion, non-participating member in exclusion, unknown `photoIds` (`errors.wishlistPhotoNotFound`), duplicate `photoIds` within an item (`errors.wishlistPhotoDuplicateId`), item photo limit reached (`errors.wishlistPhotoLimitReached`), or invalid/corrupt image bytes (`errors.avatarInvalidImage` / `errors.wishlistPhotoInvalidImage`)). |
| `CONFLICT` | `409` | Lifecycle state or uniqueness conflict (e.g., `/draw` on `DRAWN` group, `/redraw` on `OPEN` group, `/leave` post-draw or by Admin, duplicate exclusion, missing `confirmRedrawRequired: true` on post-draw adjustment, `GET /my-assignment` when not `DRAWN`/`ARCHIVED`-from-`DRAWN`, or `POST /qa/threads/:threadId/messages` when `group.status === "REDRAW_REQUIRED"`). |
| `DRAW_INFEASIBLE` | `422` | Participating roster size meets minimum, but configured exclusion rules leave zero valid derangements (`PR-4`, `PR-5`). |
| `MIN_PARTICIPANTS_NOT_MET` | `422` | Fewer than `MIN_PARTICIPANTS_FOR_DRAW` (`3`) participating members exist when running draw or re-draw (`A-1`). |
| `SPOILER_CONFIRMATION_REQUIRED` | `400` | `POST /api/v1/groups/:groupId/draw/disclose` invoked without `{ "confirmSpoilSurprise": true }` — rejected even for a valid group Admin (`PR-3`). |
| `INVITE_DISABLED` | `409` | Invite link/code joining or invite email sending attempted while `inviteEnabled === false` or group is `DRAWN` (`A-3`). |
| `INVITE_EMAIL_LIMIT_REACHED` | `409` | Requested Admin invite email batch would exceed `MAX_INVITE_EMAILS_PER_GROUP` (`A-18`). Includes `details: { cap, sentCount, requestedCount }`. |
| `GROUP_ARCHIVED` | `409` | Mutation attempted on a group in read-only `ARCHIVED` state (`A-16`). |
| `PAYLOAD_TOO_LARGE` | `413` | Request body exceeds the route's size limit (e.g., `PUT /api/v1/me/avatar` exceeding `MAX_AVATAR_UPLOAD_BYTES` = `5 MiB` returning `errors.avatarTooLarge`, or `POST /wishlists/me/items/:itemId/photos` exceeding `MAX_WISHLIST_PHOTO_UPLOAD_BYTES` = `10 MiB` returning `errors.wishlistPhotoTooLarge`). |
| `UNSUPPORTED_MEDIA_TYPE` | `415` | Missing or unsupported `Content-Type` header (e.g., avatar or wishlist photo upload sent with anything other than `image/jpeg`, `image/png`, or `image/webp`, returning `errors.avatarUnsupportedType` or `errors.wishlistPhotoUnsupportedType`). |
| `RATE_LIMITED` | `429` | Caller exceeded sliding-window rate limit (avatar uploads, wishlist item photo uploads, invite emails, wishlist reminders, invite token/code lookup or join, Q&A messaging, or API burst). Includes `Retry-After` header. |
| `WISHLIST_REMINDER_COOLDOWN` | `429` | Admin attempted `POST /api/v1/groups/:groupId/wishlists/reminders` before the group's 24-hour (`WISHLIST_REMINDER_COOLDOWN_MS`) cooldown elapsed (Feature `010`). Includes `Retry-After` header and `details: { nextAvailableAt }`. |
| `INTERNAL_ERROR` | `500 / 503` | Unexpected server failure (`500`, sanitized; zero internal details or PII), or `503` for fail-closed unconfigured internal job authentication (`POST /internal/jobs/flush-wishlist-digests`) or unconfigured storage bucket (`PUT /api/v1/me/avatar` returning `errors.avatarStorageNotConfigured`, or `POST /wishlists/me/items/:itemId/photos` returning `errors.wishlistPhotoStorageNotConfigured`). |

### 1.6 Caching & Security Headers
- **Default on all authenticated responses:** `Cache-Control: private, no-cache` (including `GET/PATCH /api/v1/me`, `PUT/DELETE /api/v1/me/avatar`).
- **Immutable CDN caching on `200 OK` public avatars (`GET /api/v1/avatars/:avatarId`):** `Cache-Control: public, max-age=31536000, immutable` paired with `Content-Type: image/webp` and `Content-Security-Policy: default-src 'none'; sandbox`. All error responses (`404 NOT_FOUND`, `4xx`, `5xx`) MUST emit `Cache-Control: no-store` and NEVER be cached immutably.
- **Mandatory `Cache-Control: no-store`** on all sensitive secrecy and invite-credential responses so browsers, service workers, and proxies never persist payloads to disk or shared caches:
  - `GET /api/v1/groups/:groupId/my-assignment`
  - `POST /api/v1/groups/:groupId/draw/disclose`
  - `GET /api/v1/groups/:groupId/qa/threads`
  - `GET /api/v1/groups/:groupId/qa/threads/:threadId/messages`
  - `POST /api/v1/groups/:groupId/qa/threads/:threadId/messages`
  - `GET /api/v1/groups/:groupId/invite`
  - `GET /api/v1/invites/:token`
  - `POST /api/v1/invites/code/preview`
  - `PATCH /api/v1/groups/:groupId/invite` *(emitted unconditionally for defense-in-depth, and mandatory when regenerating a previously revoked token and code)*
  - **Mandatory `Cache-Control: private, no-store` on all wishlist item photo endpoints (Feature `011`, NEVER public or CDN-cached):**
    - `POST /api/v1/groups/:groupId/wishlists/me/items/:itemId/photos`
    - `DELETE /api/v1/groups/:groupId/wishlists/me/items/:itemId/photos/:photoId`
    - `GET /api/v1/groups/:groupId/wishlists/:ownerUid/photos/:photoId` *(also emits `Content-Security-Policy: default-src 'none'; sandbox` on `200 OK` `image/webp`)*
  - *(Defense-in-depth)* `Cache-Control: no-store` is also emitted on `GET /api/v1/groups/:groupId/exclusions`, `GET /api/v1/groups/:groupId/wishlists`, `PUT /api/v1/groups/:groupId/wishlists/me`, `POST /api/v1/groups/:groupId/wishlists/reminders`, `POST /api/v1/groups`, `POST /api/v1/groups/:groupId/invite/rotate`, `POST /api/v1/groups/:groupId/invite/emails`, `PATCH /api/v1/groups/:groupId/members/:memberUid/label`, and `POST /internal/jobs/flush-wishlist-digests`.
- **Security Headers on all responses:** `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`.

### 1.7 Rate Limiting & Named Bounds
All numeric bounds are defined as named constants in `@ssanta/shared` or backend config (never magic numbers):
- `MIN_PARTICIPANTS_FOR_DRAW = 3` (`A-1`), `MAX_GROUP_MEMBERS = 100`, `MAX_MEMBER_ADMIN_LABEL_LENGTH = 60` (Feature `009`), `MAX_EXCLUSIONS_PER_GROUP = 250`, `MAX_BUDGET_AMOUNT = 1_000_000_000`
- `MAX_WISHLIST_ITEMS = 50`, `MAX_WISHLIST_ITEM_TITLE_LENGTH = 160`, `MAX_WISHLIST_ITEM_URL_LENGTH = 2048`, `MAX_WISHLIST_ITEM_NOTES_LENGTH = 1000`, `MAX_WISHLIST_ITEM_PHOTOS = 10`, `MAX_WISHLIST_PHOTO_UPLOAD_BYTES = 10_485_760` (`10 * 1024 * 1024` bytes / 10 MiB), `WISHLIST_PHOTO_MAX_DIMENSION_PX = 1600`, `WISHLIST_PHOTO_OUTPUT_WEBP_QUALITY = 80`, `WISHLIST_PHOTO_MAX_INPUT_PIXELS = 25_000_000`, `WISHLIST_PHOTO_ALLOWED_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp']`
- `MAX_QA_MESSAGE_LENGTH = 2000`, `DEFAULT_QA_PAGE_SIZE = 50`, `MAX_QA_PAGE_SIZE = 100`, `MAX_QA_CURSOR_LENGTH = 256`
- `INVITE_CODE_LENGTH = 8`, `INVITE_CODE_SEGMENT_LENGTH = 4`, `INVITE_CODE_SEPARATOR = '-'`, `INVITE_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ'`, `MAX_INVITE_CODE_INPUT_LENGTH = 32`, `MAX_INVITE_CODE_GENERATION_ATTEMPTS = 5`
- `MAX_INVITE_EMAILS_PER_GROUP = 100` (per-group lifetime cap, `A-18`), `MAX_INVITE_EMAILS_PER_REQUEST = 20` (per-request batch cap, checked before deduplication), `MAX_EMAIL_LENGTH = 254`, `MAX_WISHLIST_DIGEST_SWEEP_BATCH = 50`, `WISHLIST_REMINDER_COOLDOWN_HOURS = 24`, `WISHLIST_REMINDER_COOLDOWN_MS = 86_400_000` (24-hour per-group reminder cooldown, Feature `010`), and `EMAIL_DISPATCH_CONCURRENCY = 5`
- `MAX_AVATAR_UPLOAD_BYTES = 5_242_880` (`5 * 1024 * 1024` bytes / 5 MiB), `AVATAR_OUTPUT_SIZE_PX = 256`, `AVATAR_OUTPUT_WEBP_QUALITY = 82`, `AVATAR_MAX_INPUT_PIXELS = 16_777_216` (`4096 * 4096`), `AVATAR_CACHE_MAX_AGE_SECONDS = 31_536_000` (1 year, immutable), `AVATAR_ALLOWED_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp']`
- Sliding-window rate limits enforced on `PUT /api/v1/me/avatar` (`AVATAR_UPLOAD_RATE_LIMIT_MAX = 10` per `AVATAR_UPLOAD_RATE_LIMIT_WINDOW_MS = 600_000` ms / 10 min per UID), `POST /api/v1/groups/:groupId/wishlists/me/items/:itemId/photos` (`WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_MAX = 60` per `WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_WINDOW_MS = 600_000` ms / 10 min per UID), `POST /groups/:groupId/invite/emails` (`INVITE_EMAILS_RATE_LIMIT_MAX = 5` per `INVITE_EMAILS_RATE_LIMIT_WINDOW_MS = 600_000` ms / 10 min per Admin/group), `POST /groups/:groupId/wishlists/reminders` (`WISHLIST_REMINDER_RATE_LIMIT_MAX = 5` per `WISHLIST_REMINDER_RATE_LIMIT_WINDOW_MS = 600_000` ms / 10 min per Admin/group), `GET/POST /invites/:token*`, `POST /invites/code/preview` (`INVITE_CODE_PREVIEW_RATE_LIMIT_MAX = 10` per `INVITE_CODE_PREVIEW_RATE_LIMIT_WINDOW_MS = 600_000` ms / 10 min per UID), `POST /invites/code/join` (`INVITE_CODE_JOIN_RATE_LIMIT_MAX = 5` per `INVITE_CODE_JOIN_RATE_LIMIT_WINDOW_MS = 600_000` ms / 10 min per UID), and `POST /groups/:groupId/qa/threads/:threadId/messages` (`QA_MESSAGE_RATE_LIMIT_MAX = 30` per `QA_MESSAGE_RATE_LIMIT_WINDOW_MS = 600_000` ms / 10 min per UID), returning `429 RATE_LIMITED` with `Retry-After`.

---

## 2. Shared DTO Enums & Primitives (`@ssanta/shared`)

```ts
type Locale = "en" | "ru";
type GroupStatus = "OPEN" | "DRAWN" | "REDRAW_REQUIRED" | "ARCHIVED";
type MemberRole = "ADMIN" | "MEMBER";
type ExclusionDirection = "BIDIRECTIONAL" | "ONE_WAY";
type WishlistVisibility = "SANTA_ONLY" | "EVERYONE";
type QaParticipantRole = "SANTA" | "GIFTEE";
type QaThreadStatus = "ACTIVE" | "PAUSED" | "ARCHIVED"; // Wire status derived from (group.status, group.preArchiveStatus); persisted doc status is QaThreadDocumentStatus = "ACTIVE" | "ARCHIVED" (data-model.md §4.9)

interface NotificationPrefs {
  wishlistUpdates: boolean; // default true (A-15)
  anonymousQa: boolean;     // default true (A-15)
}

interface DrawFeasibilityDiagnostic {
  kind: "MIN_PARTICIPANTS_NOT_MET" | "NO_VALID_RECIPIENT" | "NO_VALID_GIVER" | "EXCLUSION_CONFLICT";
  affectedMemberUids: string[];
}

interface FeasibilitySummary {
  feasible: boolean;
  participatingCount: number;
  minRequired: number; // MIN_PARTICIPANTS_FOR_DRAW (3)
  reasonCode: "MIN_PARTICIPANTS_NOT_MET" | "DRAW_INFEASIBLE" | null;
  diagnostic?: DrawFeasibilityDiagnostic | null;
}

interface WishlistItemPhoto {
  id: string;                 // lowercase UUIDv4 (storagePath is strictly server-only)
  width: number;              // integer 1..WISHLIST_PHOTO_MAX_DIMENSION_PX (1600)
  height: number;             // integer 1..WISHLIST_PHOTO_MAX_DIMENSION_PX (1600)
}

interface WishlistItem {
  id: string;
  title: string;              // trimmed 1..160 chars
  url: string | null;         // valid http/https URL <= 2048 chars, or null
  notes: string | null;       // trimmed 1..MAX_WISHLIST_ITEM_NOTES_LENGTH (1000) chars, or null (empty/whitespace-only normalized to null)
  approxPrice: number | null; // strictly positive (> 0), <= MAX_BUDGET_AMOUNT, max 2 decimal places, or null
  currency: string | null;    // ISO 4217 uppercase 3-letter code (/^[A-Z]{3}$/), or null
  photos: WishlistItemPhoto[]; // 0..MAX_WISHLIST_ITEM_PHOTOS (10); legacy items default to []
}
```

---

## 3. Endpoint Inventory

### 3.1 System / Health (M1)

#### `GET /api/v1/health`
Public liveness probe for hosting/load-balancer checks.
- **Auth / Role:** Public (no token required).
- **Cache-Control:** `no-store`.
- **Response (`200 OK`):**
  ```json
  {
    "status": "ok",
    "service": "ssanta-backend",
    "timestamp": "2026-12-10T20:54:36.000Z"
  }
  ```
- **Status Codes:** `200`.
- **Secrecy Notes:** Must never expose environment variables, build secrets, dependency versions, Firestore status internals, or user data.

---

### 3.2 Profile & Preferences (`PR-1`, `PR-8`)

#### `GET /api/v1/me`
Fetch or idempotently bootstrap the authenticated user's profile on first login.
- **Auth / Role:** Authenticated (`email_verified` NOT required).
- **Response (`200 OK`):**
  ```json
  {
    "uid": "usr_abc123",
    "email": "alice@example.com",
    "emailVerified": true,
    "displayName": "Alice",
    "avatarUrl": "https://example.com/avatar.jpg",
    "locale": "en",
    "notificationPrefs": {
      "wishlistUpdates": true,
      "anonymousQa": true
    },
    "createdAt": "2026-12-01T12:00:00.000Z",
    "updatedAt": "2026-12-02T15:30:00.000Z"
  }
  ```
  *(Nullable fields: `avatarUrl: string | null`, validated by domain-portable `AvatarUrlSchema` accepting either a valid `https://` URL `<= 2048` chars for Google Sign-In photos OR a clean same-origin uploaded avatar path `/api/v1/avatars/{lowercase-uuid-v4}`. Internal `avatarStoragePath` on `users/{uid}` is NEVER returned in any API DTO. `createdAt` and `updatedAt` are ISO 8601 UTC timestamps matching `data-model.md` §4.1 `users/{uid}`.)*
- **Status Codes:** `200`, `401 UNAUTHENTICATED`.
- **Secrecy Notes:** `uid`, `email`, and `emailVerified` are derived strictly from the verified Firebase ID token. Bootstrapped defaults: `locale` negotiated from `Accept-Language` (fallback `"en"`), `notificationPrefs: { wishlistUpdates: true, anonymousQa: true }` (`A-15`).

#### `PATCH /api/v1/me`
Update the authenticated user's editable profile settings.
- **Auth / Role:** Authenticated (`email_verified` NOT required).
- **Request Body** (at least one field required):
  ```json
  {
    "displayName": "Alice K.",
    "avatarUrl": null,
    "locale": "ru",
    "notificationPrefs": {
      "wishlistUpdates": true,
      "anonymousQa": false
    }
  }
  ```
  - `displayName`: trimmed string (`1..80` chars).
  - `avatarUrl`: valid `https:` URL (`<= 2048` chars) or `null` (initials fallback). Uploaded same-origin `/api/v1/avatars/{uuid}` paths are assigned exclusively by `PUT /api/v1/me/avatar` and are not accepted directly via `PATCH /api/v1/me`.
  - `locale`: `"en" | "ru"`.
  - `notificationPrefs`: partial or full `{ wishlistUpdates?: boolean, anonymousQa?: boolean }` (Draw Ready and Re-Draw emails are mandatory per `A-15` and cannot be disabled).
- **Behavior:**
  - If `users/{uid}` does not exist yet (e.g., direct `PATCH` before first `GET`), the server auto-bootstraps the profile first before applying the patch cleanly.
  - If the verified Firebase ID token carries a newer `email` than stored in `users/{uid}`, `PATCH /api/v1/me` syncs `email` in the same Firestore write alongside the user's requested fields.
  - Empty/whitespace-only `avatarUrl` normalizes to `null` (or clients pass `null` explicitly to clear).
  - If `avatarUrl` is supplied in the patch (e.g., cleared to `null` or set to an `https://` URL) while `users/{uid}.avatarStoragePath !== null`, the backend clears `avatarStoragePath: null` in Firestore, fans out `avatarUrlSnapshot` across `members` when `avatarUrl` changed, and best-effort deletes the prior Cloud Storage object post-commit.
- **Response (`200 OK`):** Updated profile DTO (same shape as `GET /api/v1/me`):
  ```json
  {
    "uid": "usr_abc123",
    "email": "alice@example.com",
    "emailVerified": true,
    "displayName": "Alice K.",
    "avatarUrl": null,
    "locale": "ru",
    "notificationPrefs": {
      "wishlistUpdates": true,
      "anonymousQa": false
    },
    "createdAt": "2026-12-01T12:00:00.000Z",
    "updatedAt": "2026-12-02T15:30:00.000Z"
  }
  ```
- **Status Codes:** `200`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`.
- **Secrecy Notes:** Rejects attempts to overwrite `uid`, `email`, or `emailVerified`, and never exposes internal `avatarStoragePath`.

#### `PUT /api/v1/me/avatar`
Upload or replace the authenticated user's profile avatar with a server-normalized `256×256` WebP stored in private Cloud Storage (Feature `008`, `PR-1`).
- **Auth / Role:** Authenticated (`email_verified` NOT required; token verified in `onRequest` before request body buffering).
- **Cache-Control:** `Cache-Control: private, no-cache`.
- **Pre-Buffering Gate Order & Rate Limit:** Enforced strictly **before** buffering the `5 MiB` body so rejected unauthenticated/unconfigured/malformed/oversized requests never burn quota and rate-limited callers never allocate `5 MiB`:
  1. `onRequest` Firebase Auth (`401 UNAUTHENTICATED`).
  2. `preParsing` storage availability (`503` `INTERNAL_ERROR` / `errors.avatarStorageNotConfigured` if `FIREBASE_STORAGE_BUCKET` is unset).
  3. `preParsing` explicit `Content-Type` base-media-type allowlist (stripping optional `; parameters`, case-insensitive match against `image/jpeg`, `image/png`, or `image/webp`; missing, empty, malformed, or any other type — including empty-body requests without `Content-Type`, `image/svg+xml`, `image/gif`, `application/json`, or `multipart/form-data` — returns `415 UNSUPPORTED_MEDIA_TYPE` with `errors.avatarUnsupportedType`).
  4. `preParsing` explicit `Content-Length` check (`> MAX_AVATAR_UPLOAD_BYTES` = `5 * 1024 * 1024` = 5 MiB returns `413 PAYLOAD_TOO_LARGE` with `errors.avatarTooLarge`; chunked bodies without `Content-Length` remain bounded by the route-scoped parser's `5 MiB` limit).
  5. `preParsing` per-UID sliding-window rate limit of **`10` uploads / `10` minutes** (`AVATAR_UPLOAD_RATE_LIMIT_MAX = 10` per `AVATAR_UPLOAD_RATE_LIMIT_WINDOW_MS = 600_000` ms); exceeding the limit returns `429 RATE_LIMITED` with `Retry-After` and `details.retryAfterSeconds`.
- **Request Headers & Body:**
  - `Content-Type`: strictly `image/jpeg`, `image/png`, or `image/webp` (optional `; parameters` stripped before allowlist check, parsed via route-scoped Fastify binary buffer parser; handler enforces a defense-in-depth `Buffer.isBuffer(request.body)` guard).
  - Raw binary image bytes `<= MAX_AVATAR_UPLOAD_BYTES` (`5 * 1024 * 1024` = 5 MiB).
- **Behavior:**
  - Decodes and validates real image bytes server-side via `sharp` (`sharp.cache(false)`, `sharp.concurrency(1)`): verifies real decoded format is `jpeg | png | webp` (rejecting empty/corrupt/spoofed/SVG/GIF/polyglot payloads with `400 VALIDATION_ERROR` / `errors.avatarInvalidImage`), enforces `AVATAR_MAX_INPUT_PIXELS` (`4096 * 4096 = 16_777_216`), auto-orients EXIF rotation, center-crops & resizes to `256×256` px (`fit: "cover", position: "centre"`), encodes as WebP (`quality: 82`), and strips all EXIF/GPS/camera metadata.
  - Auto-bootstraps `users/{uid}` if absent, mints a fresh lowercase UUIDv4 `avatarId`, uploads `avatars/{avatarId}.webp` to private Cloud Storage **first**, then updates `users/{uid}` (`avatarUrl: "/api/v1/avatars/{avatarId}"`, `avatarStoragePath: "avatars/{avatarId}.webp"`) and fans out `avatarUrlSnapshot` across `collectionGroup("members")` in chunked `WriteBatch` commits.
  - If the Firestore update fails, best-effort deletes the newly uploaded orphaned object before returning the error. If Firestore succeeds and a prior `avatarStoragePath` existed, best-effort deletes the prior object post-commit without failing `200 OK`.
- **Response (`200 OK`):**
  ```json
  {
    "profile": {
      "uid": "usr_abc123",
      "email": "alice@example.com",
      "emailVerified": true,
      "displayName": "Alice",
      "avatarUrl": "/api/v1/avatars/550e8400-e29b-41d4-a716-446655440000",
      "locale": "en",
      "notificationPrefs": {
        "wishlistUpdates": true,
        "anonymousQa": true
      },
      "createdAt": "2026-12-01T12:00:00.000Z",
      "updatedAt": "2026-12-12T08:00:00.000Z"
    }
  }
  ```
- **Status Codes:** `200`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `413 PAYLOAD_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`, `429 RATE_LIMITED`, `503` (storage unconfigured).
- **Secrecy Notes:** Zero user UID in object path or public URL; strips all EXIF/GPS metadata; internal `avatarStoragePath` is never returned or logged; raw image bytes are never logged.

#### `DELETE /api/v1/me/avatar`
Remove the authenticated user's profile avatar and revert cleanly to the deterministic Festive Initials fallback (`avatarUrl: null`).
- **Auth / Role:** Authenticated (`email_verified` NOT required).
- **Cache-Control:** `Cache-Control: private, no-cache`.
- **Request Body:** None.
- **Behavior:**
  - Idempotently sets `avatarUrl: null` and `avatarStoragePath: null` on `users/{uid}`, fans out `avatarUrlSnapshot: null` across `collectionGroup("members")` when `avatarUrl` changed, and best-effort deletes any prior `avatarStoragePath` object from Cloud Storage (succeeding cleanly even when `FIREBASE_STORAGE_BUCKET` is unset for users who only had a Google `https://` photo or `null`).
- **Response (`200 OK`):** `{ "profile": UserProfile }` (same envelope as `PUT /api/v1/me/avatar`, with `avatarUrl: null`).
- **Status Codes:** `200`, `401 UNAUTHENTICATED`.
- **Secrecy Notes:** Never returns internal `avatarStoragePath`.

#### `GET /api/v1/avatars/:avatarId`
Serve a normalized `256×256` WebP user profile avatar by its unguessable lowercase UUIDv4 identifier (Feature `008`).
- **Auth / Role:** Public (no `Authorization` header required so native `<img src="/api/v1/avatars/{avatarId}">` works seamlessly and Firebase Hosting CDN caches responses at the edge).
- **Path Params:**
  - `avatarId`: strictly untrimmed canonical lowercase UUIDv4 (`/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/`); any invalid format (path traversal, leading/trailing whitespace, uppercase, non-v4, `.webp` suffix) immediately returns `404 NOT_FOUND`.
- **Response (`200 OK`):** Raw `image/webp` bytes with mandatory headers:
  - `Content-Type: image/webp`
  - `Cache-Control: public, max-age=31536000, immutable`
  - `Content-Security-Policy: default-src 'none'; sandbox`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
- **Status Codes:** `200`, `404 NOT_FOUND` *(emits `Cache-Control: no-store` — never cached immutably — when `:avatarId` is malformed, storage is unconfigured, or `avatars/{avatarId}.webp` does not exist)*.
- **Secrecy Notes:** Public URL contains strictly an unguessable random UUIDv4 with zero user UID, email, or group linkage; underlying Cloud Storage bucket stays 100% private (uniform IAM + public access prevention).

---

### 3.3 Groups & Lifecycle (`PR-2`, `PR-3`)

#### `GET /api/v1/groups`
List summary cards for all groups the authenticated user belongs to (as Admin or Member).
- **Auth / Role:** Authenticated + Email-Verified.
- **Response (`200 OK`):**
  ```json
  {
    "groups": [
      {
        "id": "grp_123",
        "name": "Winter Office Exchange",
        "status": "DRAWN",
        "role": "MEMBER",
        "isParticipating": true,
        "memberCount": 8,
        "exchangeDate": "2026-12-24",
        "budgetAmount": 50,
        "budgetCurrency": "USD",
        "hasActiveAssignment": true
      }
    ]
  }
  ```
  *(Nullable fields: `exchangeDate`, `budgetAmount`, `budgetCurrency`. `hasActiveAssignment` is `true` only when `isParticipating === true` and the group is `DRAWN` or `ARCHIVED` from `DRAWN`.)*
- **Status Codes:** `200`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`.
- **Secrecy Notes:** **NEVER** returns assignments, giftee info, invite tokens, invite codes, or exclusion counts/rules.

#### `POST /api/v1/groups`
Create a new Secret Santa group. Creator automatically becomes the single `ADMIN` (`A-8`), defaulting to `isParticipating: true` and `status: "OPEN"`, with an active unguessable invite token and paired short human-typeable invite code (`XXXX-XXXX`) generated server-side.
- **Auth / Role:** Authenticated + Email-Verified.
- **Cache-Control:** `no-store` (response includes raw invite token, URL, and short invite code).
- **Request Body:**
  ```json
  {
    "name": "Winter Office Exchange",
    "description": "Handmade or cozy gifts preferred.",
    "budgetAmount": 50,
    "budgetCurrency": "USD",
    "exchangeDate": "2026-12-24",
    "isParticipating": true
  }
  ```
  - `name`: required trimmed string (`1..100` chars).
  - `description`: optional trimmed string (`1..2000` chars) or `null` (empty or whitespace-only input is normalized to `null`).
  - `budgetAmount`: optional strictly positive finite decimal (`> 0`, `<= MAX_BUDGET_AMOUNT`, max 2 decimal places) or `null`.
  - `budgetCurrency`: optional ISO 4217 uppercase 3-letter code (`/^[A-Z]{3}$/`) or `null`.
  - **Budget Biconditional:** `(budgetAmount === null) === (budgetCurrency === null)` — both must be provided together or both omitted/`null` (otherwise `400 VALIDATION_ERROR`).
  - `exchangeDate`: optional `YYYY-MM-DD` or `null`.
  - `isParticipating`: optional boolean (defaults to `true`).
- **Response (`201 Created`):** Full `GroupDetail` (see `GET /api/v1/groups/:groupId`) plus initial raw invite credentials for the Admin:
  ```json
  {
    "group": { "...GroupDetail..." },
    "inviteToken": "opaque_base64url_token",
    "inviteUrl": "https://example.com/invite/opaque_base64url_token",
    "inviteCode": "ABCD-2345"
  }
  ```
  *(`inviteCode` is a non-null `string` formatted as `XXXX-XXXX` using `INVITE_CODE_ALPHABET`.)*
- **Status Codes:** `201`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`.
- **Secrecy Notes:** Server persists the invite token hash and invite code hash for O(1) lookup and never logs raw `inviteToken`, `inviteUrl`, or `inviteCode`.

#### `GET /api/v1/groups/:groupId`
Fetch group metadata, member roster, caller's role/participation status, and (for Admin only) invite management metadata.
- **Auth / Role:** Authenticated + Email-Verified + Group Member (`ADMIN` or `MEMBER`).
- **Response (`200 OK`):**
  ```json
  {
    "id": "grp_123",
    "name": "Winter Office Exchange",
    "description": "Handmade or cozy gifts preferred.",
    "status": "OPEN",
    "preArchiveStatus": null,
    "budgetAmount": 50,
    "budgetCurrency": "USD",
    "exchangeDate": "2026-12-24",
    "createdAt": "2026-12-01T12:00:00.000Z",
    "updatedAt": "2026-12-02T15:30:00.000Z",
    "currentUser": {
      "uid": "usr_admin",
      "role": "ADMIN",
      "isParticipating": true
    },
    "members": [
      {
        "uid": "usr_admin",
        "displayName": "Alice",
        "adminLabel": null,
        "avatarUrl": null,
        "role": "ADMIN",
        "isParticipating": true,
        "hasWishlist": true,
        "joinedAt": "2026-12-01T12:00:00.000Z"
      }
    ],
    "participatingCount": 5,
    "activeDrawRound": null,
    "invite": {
      "inviteEnabled": true,
      "hasActiveToken": true,
      "inviteEmailCount": 2,
      "inviteEmailCap": 100
    },
    "wishlistReminder": {
      "lastSentAt": null,
      "nextAvailableAt": null
    }
  }
  ```
  - `members[].adminLabel`: Optional group-scoped Admin label (`string | null`, `1..MAX_MEMBER_ADMIN_LABEL_LENGTH` = `60` trimmed chars, zero ASCII control characters; Feature `009`). Formatted on group UI surfaces via shared `formatMemberDisplayName(displayName, adminLabel)`.
  - `members[].hasWishlist`: `boolean | null` (Feature `010`). Populated strictly for `ADMIN` callers on participating members (`isParticipating === true`) as `items.length > 0` (`true` when a non-empty wishlist exists, `false` when absent or legacy 0-item). Always `null` for non-Admin (`MEMBER`) callers and for non-participating members (`isParticipating === false`). **Never** reveals `SANTA_ONLY` vs. `EVERYONE` visibility, item count, or wishlist contents.
  - `activeDrawRound`: `{ drawId, roundNumber, drawnAt }` when `status === "DRAWN"` (or `ARCHIVED` with `preArchiveStatus === "DRAWN"`), and `null` otherwise (`OPEN`, `REDRAW_REQUIRED`, or `ARCHIVED` from those states) — metadata only; zero pairs.
  - `invite`: Included **only** when `currentUser.role === "ADMIN"`; omitted/`null` for `MEMBER`. Intentionally excludes raw `inviteToken` / `inviteUrl` / `inviteCode` (use `GET /api/v1/groups/:groupId/invite` to retrieve active link and code credentials on demand).
  - `wishlistReminder`: `{ lastSentAt: IsoTimestamp | null, nextAvailableAt: IsoTimestamp | null } | null` (Feature `010`). Non-null **strictly** when `currentUser.role === "ADMIN"` (`nextAvailableAt` is `lastSentAt + WISHLIST_REMINDER_COOLDOWN_MS` while the 24-hour cooldown is active, or `null` when available / never sent); always `null` for non-Admin (`MEMBER`) callers.
- **Status Codes:** `200`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`.
- **Secrecy Notes:** **NEVER** includes the full assignment graph, the caller's or other members' assignments, exclusion rules (`A-13`), raw token or code hashes, or `SANTA_ONLY` wishlists. Non-members receive zero group metadata.

#### `PATCH /api/v1/groups/:groupId`
Edit group metadata (`name`, `description`, `budgetAmount`, `budgetCurrency`, `exchangeDate`).
- **Auth / Role:** Authenticated + Email-Verified + Group `ADMIN`.
- **Request Body** (at least one field required; same field bounds as `POST /api/v1/groups`, including empty/whitespace-only `description` normalized to `null` and `budgetAmount` strictly `> 0`, `<= MAX_BUDGET_AMOUNT`, max 2 decimal places):
  ```json
  {
    "name": "Winter Office Exchange 2026",
    "description": "Updated delivery deadline: Dec 20.",
    "budgetAmount": 60,
    "budgetCurrency": "USD",
    "exchangeDate": "2026-12-24"
  }
  ```
  - **Merged-State Budget Biconditional Validation:** Partial payloads are merged with the group's persisted `budgetAmount` and `budgetCurrency` before enforcing `(budgetAmount === null) === (budgetCurrency === null)`. Updating `budgetAmount` alone succeeds when `budgetCurrency` is already persisted; setting only one of the pair on a budget-less group or clearing only one to `null` fails with `400 VALIDATION_ERROR` (clearing the budget requires `{ "budgetAmount": null, "budgetCurrency": null }`).
- **Response (`200 OK`):** Updated `GroupDetail`.
- **Status Codes:** `200`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 GROUP_ARCHIVED`.
- **Secrecy Notes:** Allowed in `OPEN`, `DRAWN`, and `REDRAW_REQUIRED`; rejected in `ARCHIVED` (`A-16`).

#### `POST /api/v1/groups/:groupId/archive`
Place the group into a reversible read-only `ARCHIVED` state (`A-16`).
- **Auth / Role:** Authenticated + Email-Verified + Group `ADMIN`.
- **Request Body:** None (or `{}`).
- **Behavior:** Saves current `status` (`"OPEN" | "DRAWN" | "REDRAW_REQUIRED"`) into `preArchiveStatus`, sets `status = "ARCHIVED"` (disabling joining, edits, new Q&A messages, and draw actions), and if `activeDrawId !== null` atomically cancels **all** `PENDING` `wishlistDigests` for `activeDrawId`.
- **Response (`200 OK`):**
  ```json
  {
    "id": "grp_123",
    "status": "ARCHIVED",
    "preArchiveStatus": "DRAWN",
    "updatedAt": "2026-12-26T10:00:00.000Z"
  }
  ```
- **Status Codes:** `200`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 GROUP_ARCHIVED`.
- **Secrecy Notes:** Archiving preserves assignment secrecy and `SANTA_ONLY` / Q&A read-only boundaries.

#### `POST /api/v1/groups/:groupId/unarchive`
Restore an `ARCHIVED` group back to its stored `preArchiveStatus` (`A-16`).
- **Auth / Role:** Authenticated + Email-Verified + Group `ADMIN`.
- **Request Body:** None (or `{}`).
- **Response (`200 OK`):**
  ```json
  {
    "id": "grp_123",
    "status": "DRAWN",
    "preArchiveStatus": null,
    "updatedAt": "2026-12-27T10:00:00.000Z"
  }
  ```
- **Status Codes:** `200`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT` (if not currently `ARCHIVED`).

#### `DELETE /api/v1/groups/:groupId`
Permanently and irreversibly delete the group and all associated data (memberships, invite lookups, exclusions, draws, assignments, wishlists, Q&A threads/messages, pending digests, audit logs). Allowed in any status including `ARCHIVED`.
- **Auth / Role:** Authenticated + Email-Verified + Group `ADMIN`.
- **Request Body (`Content-Type: application/json`):**
  ```json
  {
    "confirmDelete": true
  }
  ```
  *(Omitting `confirmDelete` or passing `false` returns `400 VALIDATION_ERROR`.)*
- **Response (`204 No Content`):** Empty body.
- **Status Codes:** `204`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`.
- **Secrecy Notes:** Deletes all sensitive subcollections atomically/completely so no orphaned assignments or Q&A messages remain, and best-effort deletes GCS prefix `wishlist-photos/{groupId}/` post-commit (Feature `011`).

---

### 3.4 Shareable Invite Links, Invite Codes & Invite Emails (`PR-2`, `PR-8`, `A-17`, `A-18`)

#### `GET /api/v1/invites/:token`
Resolve a shareable invite token into a sanitized group preview prior to joining.
- **Auth / Role:** **Authenticated + Email-Verified** (`A-17` — unauthenticated callers receive `401 UNAUTHENTICATED` with zero group metadata; `web/` shows only a generic localized sign-in prompt and returns the user to this invite route after sign-in/verification).
- **Cache-Control:** **`Cache-Control: no-store`** (mandatory).
- **Behavior:** Hashes `:token` (SHA-256) server-side to look up the active invite record. Returns `404 NOT_FOUND` if unknown, rotated, or revoked.
- **Response (`200 OK`):**
  ```json
  {
    "groupId": "grp_123",
    "name": "Winter Office Exchange",
    "organizerDisplayName": "Alice",
    "budgetAmount": 50,
    "budgetCurrency": "USD",
    "exchangeDate": "2026-12-24",
    "description": "Handmade or cozy gifts preferred.",
    "status": "OPEN",
    "inviteEnabled": true,
    "alreadyMember": false,
    "canJoin": true
  }
  ```
  - `canJoin`: `true` strictly when `!alreadyMember && inviteEnabled && (status === "OPEN" || status === "REDRAW_REQUIRED") && memberCount < MAX_GROUP_MEMBERS`.
  - When `alreadyMember === true`, `web/` routes straight to the group page (`PR-2`).
- **Status Codes:** `200`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `404 NOT_FOUND`, `429 RATE_LIMITED`.
- **Secrecy Notes:** Never exposes member lists, organizer email, exclusions, wishlists, or assignments. Emits `Referrer-Policy: no-referrer`.

#### `POST /api/v1/invites/:token/join`
Join a group via its active shareable invite token.
- **Auth / Role:** Authenticated + Email-Verified.
- **Request Body:** None (or `{}`).
- **Behavior:**
  - If caller is already a member: **idempotent** `200 OK` (`{ groupId, joined: false, alreadyMember: true }`, no duplicate membership).
  - If not yet a member: rejects `ARCHIVED` with `409 GROUP_ARCHIVED`, rejects `inviteEnabled === false` or `status === "DRAWN"` with `409 INVITE_DISABLED` (`A-3`), and rejects when `group.memberCount >= MAX_GROUP_MEMBERS` (`100`, preserving Firestore's single-transaction Re-Draw write budget) with `409 CONFLICT`.
  - Allowed when `inviteEnabled === true`, `status` is `"OPEN"` or `"REDRAW_REQUIRED"`, and `memberCount < MAX_GROUP_MEMBERS`; adds caller as `{ role: "MEMBER", isParticipating: true }` and increments `group.memberCount` atomically.
- **Response (`201 Created` on new join / `200 OK` if already member):**
  ```json
  {
    "groupId": "grp_123",
    "joined": true,
    "alreadyMember": false
  }
  ```
- **Status Codes:** `200`, `201`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `404 NOT_FOUND`, `409 CONFLICT`, `409 INVITE_DISABLED`, `409 GROUP_ARCHIVED`, `429 RATE_LIMITED`.

#### `POST /api/v1/invites/code/preview`
Resolve a short human-typeable invite code (`XXXX-XXXX`) into a sanitized group preview prior to joining (`PR-2`, `A-17`).
- **Auth / Role:** **Authenticated + Email-Verified** (`A-17` — unauthenticated callers receive `401 UNAUTHENTICATED` and unverified callers receive `403 EMAIL_NOT_VERIFIED` with zero group metadata).
- **Cache-Control:** **`Cache-Control: no-store`** (mandatory).
- **Rate Limit:** Stricter per-UID sliding window of **`10` requests / `10` minutes** (`INVITE_CODE_PREVIEW_RATE_LIMIT_MAX = 10` per `INVITE_CODE_PREVIEW_RATE_LIMIT_WINDOW_MS = 600_000` ms); exceeding the limit returns `429 RATE_LIMITED` with `Retry-After`.
- **Request Body:**
  ```json
  {
    "code": "ABCD-2345"
  }
  ```
  - `code`: required trimmed string (`1..MAX_INVITE_CODE_INPUT_LENGTH` = `32` chars) with zero ASCII control characters (`\u0000–\u001F`, `\u007F`). Server normalizes by stripping hyphens (`INVITE_CODE_SEPARATOR`, `'-'`) and whitespace, uppercasing, and validating exactly `INVITE_CODE_LENGTH` (`8`) characters from `INVITE_CODE_ALPHABET` (`23456789ABCDEFGHJKMNPQRSTVWXYZ`).
  - **Validation Errors (`400 VALIDATION_ERROR`):** Missing or malformed `code` returns top-level `messageKey: "errors.invalidInviteCode"` (and `details.fields[0]` with `path: "code"`, `messageKey: "errors.invalidInviteCode"`); `.strict()` unrecognized extra body keys return top-level `messageKey: "errors.validationFailed"`.
- **Behavior:** Hashes the normalized canonical 8-char uppercase code with SHA-256 to look up `inviteCodes/{codeHash}`, then cross-checks `groups/{groupId}.inviteCodeHash === codeHash`. Returns `404 NOT_FOUND` with `messageKey: "errors.invalidInvite"` on unknown, revoked, rotated, or mismatched invite codes *(note: existing token endpoints `GET /api/v1/invites/:token` and `POST /api/v1/invites/:token/join` remain on `"errors.notFound"`)*.
- **Response (`200 OK`):** Returns `InvitePreview` (identical shape to `GET /api/v1/invites/:token`):
  ```json
  {
    "groupId": "grp_123",
    "name": "Winter Office Exchange",
    "organizerDisplayName": "Alice",
    "budgetAmount": 50,
    "budgetCurrency": "USD",
    "exchangeDate": "2026-12-24",
    "description": "Handmade or cozy gifts preferred.",
    "status": "OPEN",
    "inviteEnabled": true,
    "alreadyMember": false,
    "canJoin": true
  }
  ```
- **Status Codes:** `200`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `404 NOT_FOUND`, `429 RATE_LIMITED`.
- **Design & Secrecy Notes:** Uses **`POST` with a JSON body** (instead of `GET /invites/code/:code`) specifically to keep short invite codes out of URL paths, proxy/access logs, browser history, and `Referer` headers. Never exposes member lists, organizer email, exclusions, wishlists, or assignments, and never logs raw `code`.

#### `POST /api/v1/invites/code/join`
Join a group via its active short human-typeable invite code (`XXXX-XXXX`) (`PR-2`, `A-3`, `A-17`).
- **Auth / Role:** Authenticated + Email-Verified.
- **Cache-Control:** `Cache-Control: private, no-cache`.
- **Rate Limit:** Stricter per-UID sliding window of **`5` requests / `10` minutes** (`INVITE_CODE_JOIN_RATE_LIMIT_MAX = 5` per `INVITE_CODE_JOIN_RATE_LIMIT_WINDOW_MS = 600_000` ms); exceeding the limit returns `429 RATE_LIMITED` with `Retry-After`.
- **Request Body:**
  ```json
  {
    "code": "ABCD-2345"
  }
  ```
  - Same strict input rules as `POST /api/v1/invites/code/preview`: `code` is trimmed `1..MAX_INVITE_CODE_INPUT_LENGTH` (`32` chars) with zero ASCII control characters, normalized by stripping hyphens/whitespace and uppercasing into `INVITE_CODE_LENGTH` (`8`) characters from `INVITE_CODE_ALPHABET`. Missing or malformed `code` returns `400 VALIDATION_ERROR` with top-level `messageKey: "errors.invalidInviteCode"` (and `details.fields[0]`); `.strict()` unrecognized extra body keys return `400 VALIDATION_ERROR` with `messageKey: "errors.validationFailed"`.
- **Behavior:**
  - Looks up `inviteCodes/{codeHash}` and cross-checks `groups/{groupId}.inviteCodeHash === codeHash`; returns `404 NOT_FOUND` with `messageKey: "errors.invalidInvite"` on unknown, revoked, rotated, or mismatched invite codes *(existing token endpoints remain on `"errors.notFound"`)*.
  - If caller is already a member: **idempotent** `200 OK` (`{ groupId, joined: false, alreadyMember: true }`, no duplicate membership).
  - If not yet a member: rejects `ARCHIVED` with `409 GROUP_ARCHIVED`, rejects `inviteEnabled === false` or `status === "DRAWN"` with `409 INVITE_DISABLED` (`A-3`), and rejects when `group.memberCount >= MAX_GROUP_MEMBERS` (`100`) with `409 CONFLICT`.
  - Allowed when `inviteEnabled === true`, `status` is `"OPEN"` or `"REDRAW_REQUIRED"`, and `memberCount < MAX_GROUP_MEMBERS`; adds caller as `{ role: "MEMBER", isParticipating: true }` and increments `group.memberCount` atomically.
- **Response (`201 Created` on new join / `200 OK` on idempotent already-member):** Returns `JoinGroupResponse`:
  ```json
  {
    "groupId": "grp_123",
    "joined": true,
    "alreadyMember": false
  }
  ```
- **Status Codes:** `200`, `201`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `404 NOT_FOUND`, `409 CONFLICT`, `409 INVITE_DISABLED`, `409 GROUP_ARCHIVED`, `429 RATE_LIMITED`.
- **Design & Secrecy Notes:** Uses **`POST` with a JSON body** to keep short invite codes out of URL paths, browser history, and `Referer` headers. Raw `code` is never logged.

#### `GET /api/v1/groups/:groupId/invite`
Retrieve the group's current invite link, short invite code, and email quota on demand (decrypting `inviteTokenCiphertext` and `inviteCodeCiphertext` server-side so `GET /api/v1/groups/:groupId` stays credential-free).
- **Auth / Role:** Authenticated + Email-Verified + Group **`ADMIN` ONLY**.
- **Cache-Control:** **`Cache-Control: no-store`** (mandatory).
- **Response (`200 OK`):**
  ```json
  {
    "inviteEnabled": true,
    "hasActiveToken": true,
    "inviteToken": "opaque_base64url_token",
    "inviteUrl": "https://example.com/invite/opaque_base64url_token",
    "inviteCode": "ABCD-2345",
    "inviteEmailCount": 2,
    "inviteEmailCap": 100
  }
  ```
  - `inviteCode` (`string | null`): formatted `XXXX-XXXX` string when active, or `null` if invites have been revoked or for a legacy pre-Feature-004 group that has not yet been rotated/regenerated.
  - *(When invites have been revoked, `hasActiveToken` is `false`, `inviteEnabled` is `false`, and `inviteToken`, `inviteUrl`, and `inviteCode` are `null`. If stored `inviteTokenCiphertext` cannot be decrypted under the current `INVITE_TOKEN_ENCRYPTION_KEY` — e.g., after an encryption-key rotation — the server gracefully returns `200 OK` with `hasActiveToken: false`, `inviteToken: null`, `inviteUrl: null`, `inviteCode: null` instead of `500 INTERNAL_ERROR`. Because `inviteTokenHash` is still non-null after a key rotation, `PATCH /invite` alone will not mint new credentials; the Admin regenerates fresh credentials via `POST /invite/rotate` — or `DELETE /invite` followed by `PATCH /invite`. If `inviteTokenCiphertext` decrypts cleanly while `inviteCodeCiphertext` fails decryption, the server returns a partial fallback with `hasActiveToken: true`, valid `inviteToken`/`inviteUrl`, and `inviteCode: null`.)*
- **Status Codes:** `200`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`.
- **Secrecy Notes:** Decrypts `inviteTokenCiphertext` (`groupId` AAD) and `inviteCodeCiphertext` (`${groupId}:invite-code` AAD) strictly in memory for the verified Admin. Raw token, URL, and invite code are never logged.

#### `POST /api/v1/groups/:groupId/invite/rotate`
Regenerate the group's shareable invite link and paired short invite code atomically, immediately invalidating both the previous link token and the previous invite code while **preserving `inviteEnabled` unchanged**.
- **Auth / Role:** Authenticated + Email-Verified + Group `ADMIN`.
- **Cache-Control:** `no-store`.
- **Request Body:** None (or `{}`).
- **Behavior:** Atomically deletes `inviteTokens/{oldHash}` (if non-null) and `inviteCodes/{oldCodeHash}` (if non-null), creates `inviteTokens/{newHash}` and `inviteCodes/{newCodeHash}` (with uniqueness retry), updates `inviteTokenHash` + `inviteTokenCiphertext` (`groupId` AAD) and `inviteCodeHash` + `inviteCodeCiphertext` (`${groupId}:invite-code` AAD), and appends `INVITE_LINK_ROTATED`. **Preserves `inviteEnabled` unchanged** — rotating while `status === "DRAWN"` or `inviteEnabled === false` never implicitly re-enables joining.
- **Response (`200 OK`):**
  ```json
  {
    "inviteToken": "new_opaque_base64url_token",
    "inviteUrl": "https://example.com/invite/new_opaque_base64url_token",
    "inviteCode": "WXYZ-6789",
    "inviteEnabled": true,
    "rotatedAt": "2026-12-10T21:00:00.000Z"
  }
  ```
  *(`inviteCode` is a non-null `string` containing the newly generated `XXXX-XXXX` code, strictly distinct from the previous code. `inviteEnabled` mirrors the group's unchanged current flag — e.g., `false` if rotated while `DRAWN` or disabled, `true` if currently enabled.)*
- **Status Codes:** `200`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 GROUP_ARCHIVED`.
- **Secrecy Notes:** Previous invite token immediately returns `404 NOT_FOUND` on `/invites/:token` and `/invites/:token/join`, and previous invite code immediately returns `404 NOT_FOUND` on `/invites/code/preview` and `/invites/code/join`. Raw token and code are never logged.

#### `DELETE /api/v1/groups/:groupId/invite`
Explicitly revoke the group's shareable invite link and short invite code and disable joining (`INVITE_LINK_REVOKED`).
- **Auth / Role:** Authenticated + Email-Verified + Group **`ADMIN` ONLY**.
- **Request Body:** None (or `{}`).
- **Behavior:**
  - Rejects `ARCHIVED` with `409 GROUP_ARCHIVED`.
  - Atomically deletes `inviteTokens/{oldHash}` (if non-null) and `inviteCodes/{oldCodeHash}` (if non-null), sets `inviteTokenHash = null`, `inviteTokenCiphertext = null`, `inviteCodeHash = null`, `inviteCodeCiphertext = null`, and `inviteEnabled = false`, and appends `INVITE_LINK_REVOKED`. Preserves `group.status` unchanged.
- **Response (`200 OK`):**
  ```json
  {
    "groupId": "grp_123",
    "inviteEnabled": false,
    "hasActiveToken": false
  }
  ```
- **Status Codes:** `200`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 GROUP_ARCHIVED`.
- **Secrecy Notes:** Revoked token immediately returns `404 NOT_FOUND` on `/invites/:token` and `/invites/:token/join`, and revoked invite code immediately returns `404 NOT_FOUND` on `/invites/code/preview` and `/invites/code/join`.

#### `PATCH /api/v1/groups/:groupId/invite`
Enable or disable joining via the group's shareable invite link and paired short invite code.
- **Auth / Role:** Authenticated + Email-Verified + Group `ADMIN`.
- **Cache-Control:** **`Cache-Control: no-store`** (mandatory; response includes newly generated invite credentials whenever re-enabling after revoke).
- **Request Body:**
  ```json
  {
    "inviteEnabled": true,
    "confirmRedrawRequired": true
  }
  ```
  - `inviteEnabled`: required boolean.
  - `confirmRedrawRequired`: required to be `true` when `status === "DRAWN"` and `inviteEnabled === true` (`PR-3`, `A-3`); otherwise returns `409 CONFLICT` (`errors.redrawConfirmationRequired`).
- **Behavior:**
  - Disabling joining (`inviteEnabled: false`) requires no confirmation, keeps `status` and any active token/code unchanged, and sets `inviteEnabled = false`.
  - Enabling joining (`inviteEnabled: true`) when `inviteTokenHash === null` (previously revoked) atomically generates a fresh invite token and short invite code, creates `inviteTokens/{newHash}` and `inviteCodes/{newCodeHash}`, stores `inviteTokenHash` + `inviteTokenCiphertext` (`groupId` AAD) and `inviteCodeHash` + `inviteCodeCiphertext` (`${groupId}:invite-code` AAD), and returns the new invite credentials (`inviteToken`, `inviteUrl`, `inviteCode`, `hasActiveToken: true`).
  - Re-enabling joining on a `DRAWN` group (with `confirmRedrawRequired: true`) atomically sets `inviteEnabled = true` (regenerating token + code if previously revoked), transitions `status` to `"REDRAW_REQUIRED"`, marks `draws/{activeDrawId}` `"INVALIDATED"`, cancels **all** `PENDING` `wishlistDigests` for `activeDrawId`, appends `DRAW_INVALIDATED`, and pauses active Q&A threads.
- **Response (`200 OK`):**
  ```json
  {
    "groupId": "grp_123",
    "status": "REDRAW_REQUIRED",
    "inviteEnabled": true,
    "hasActiveToken": true,
    "inviteToken": "fresh_token_if_regenerated_else_null",
    "inviteUrl": "https://example.com/invite/fresh_token_if_regenerated_else_null",
    "inviteCode": "ABCD-2345"
  }
  ```
  *(`inviteToken`, `inviteUrl`, and `inviteCode` are `string | null` — non-null **only** when fresh credentials are generated after a revoke, and `null` when pausing or resuming existing active credentials; use `GET /api/v1/groups/:groupId/invite` to retrieve existing credentials on demand.)*
- **Status Codes:** `200`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`, `409 GROUP_ARCHIVED`.

#### `POST /api/v1/groups/:groupId/invite/emails`
Optionally send localized group invitation emails containing the group's shareable invite link and paired short invite code (`PR-2`, `PR-8`, `A-18`).
- **Auth / Role:** Authenticated + Email-Verified + Group `ADMIN`.
- **Cache-Control:** `no-store`.
- **Rate Limit:** Per-Admin/group sliding window of **`5` requests / `10` minutes** (`INVITE_EMAILS_RATE_LIMIT_MAX = 5` per `INVITE_EMAILS_RATE_LIMIT_WINDOW_MS = 600_000` ms); exceeding the limit returns `429 RATE_LIMITED` with `Retry-After`.
- **Request Body:**
  ```json
  {
    "emails": ["bob@example.com", "carol@example.com"]
  }
  ```
  - `emails`: non-empty array of valid email addresses (`1..MAX_INVITE_EMAILS_PER_REQUEST` = `20` raw entries checked prior to deduplication; each trimmed, lowercased, `<= MAX_EMAIL_LENGTH` = `254` chars, zero ASCII control chars, deduplicated case-insensitively server-side). `emails`-path validation failures return `400 VALIDATION_ERROR` with top-level `messageKey` set to `"errors.inviteEmailsEmpty"`, `"errors.inviteEmailsTooMany"`, or `"errors.inviteEmailInvalid"`; `.strict()` unknown fields or non-object bodies keep `"errors.validationFailed"`.
- **Behavior:**
  - Enforces per-Admin/group rate limit (`429 RATE_LIMITED`).
  - Inside a single atomic Firestore transaction: rejects `ARCHIVED` with `409 GROUP_ARCHIVED`; rejects `inviteEnabled === false`, `inviteTokenHash === null`, `inviteTokenCiphertext === null`, or `status === "DRAWN"` with `409 INVITE_DISABLED`; validates AES-256-GCM decryption of `inviteTokenCiphertext` (and non-null `inviteCodeCiphertext`) prior to mutating Firestore (returning `409 INVITE_DISABLED` with `messageKey: "errors.inviteRotateRequired"` without consuming quota if decryption fails); checks `inviteEmailCount + uniqueEmails.length <= MAX_INVITE_EMAILS_PER_GROUP` (`100`, else `409 INVITE_EMAIL_LIMIT_REACHED`); atomically increments `inviteEmailCount` and appends `INVITE_EMAILS_SENT` (`metadata: { recipientCount }`).
  - Post-commit: dispatches localized HTML + plain-text invitation emails (using the Admin's preferred `users/{actorUid}.locale`, fallback `"en"`) via `NotificationSender` with bounded concurrency (`EMAIL_DISPATCH_CONCURRENCY = 5`) and hashed non-PII idempotency keys. If all sends fail (`deliveredCount === 0`), executes a best-effort compensating transaction decrementing `inviteEmailCount` by `uniqueEmails.length` (clamped `>= 0`) so provider outages never burn the 100-email group cap, and returns `500 INTERNAL_ERROR` (`messageKey: "errors.emailDeliveryFailed"`). If `deliveredCount >= 1` (including partial delivery `1 <= deliveredCount < uniqueEmails.length`), retains conservative `inviteEmailCount` accounting for the attempted batch and returns `200 OK` with `sentCount: deliveredCount`.
- **Response (`200 OK`):**
  ```json
  {
    "sentCount": 2,
    "inviteEmailCount": 4,
    "inviteEmailCap": 100
  }
  ```
- **Status Codes:** `200`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 GROUP_ARCHIVED`, `409 INVITE_DISABLED`, `409 INVITE_EMAIL_LIMIT_REACHED`, `429 RATE_LIMITED`, `500 INTERNAL_ERROR`.
- **Secrecy Notes:** Never logs recipient email addresses, raw invite links, or short invite codes (`architecture-guidelines.md` §5.3); records only `{ groupId, category, attemptedCount, deliveredCount, failedCount }`.

---

### 3.5 Members & Admin Participation (`PR-3`, `A-6`, `A-9`)

#### `POST /api/v1/groups/:groupId/leave`
Participating non-Admin member leaves a group strictly prior to the draw (`A-9`).
- **Auth / Role:** Authenticated + Email-Verified + Group `MEMBER` (Admin cannot self-leave in v1 per `A-8`; returns `409 CONFLICT` with `errors.adminCannotLeave`).
- **Request Body:** None (or `{}`).
- **Behavior:**
  - Allowed strictly when `status === "OPEN"`. Returns `409 GROUP_ARCHIVED` if `ARCHIVED`, or `409 CONFLICT` if `DRAWN` / `REDRAW_REQUIRED` (instructing the user to contact the Admin).
  - Atomically deletes the membership, all exclusion rules referencing the caller (`PR-4`, `A-9`), and the caller's per-group wishlist, then best-effort deletes GCS prefix `wishlist-photos/{groupId}/{callerUid}/` post-commit (Feature `011`).
- **Response (`204 No Content`):** Empty body.
- **Status Codes:** `204`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`, `409 GROUP_ARCHIVED`.

#### `DELETE /api/v1/groups/:groupId/members/:memberUid`
Admin removes a member from the group (`PR-3`, `PR-4`, `A-9`).
- **Auth / Role:** Authenticated + Email-Verified + Group `ADMIN`.
- **Request Body (`Content-Type: application/json`, required when `status === "DRAWN"`):**
  ```json
  {
    "confirmRedrawRequired": true
  }
  ```
- **Behavior:**
  - Rejects `ARCHIVED` with `409 GROUP_ARCHIVED`.
  - Rejects self-removal (`memberUid === caller.uid`) with `400 VALIDATION_ERROR`.
  - When `status === "DRAWN"`: requires `confirmRedrawRequired === true` (otherwise `409 CONFLICT` with `errors.redrawConfirmationRequired`), transitions `status` to `"REDRAW_REQUIRED"`, marks `draws/{activeDrawId}` `"INVALIDATED"`, cancels **all** `PENDING` `wishlistDigests` for `activeDrawId`, appends `DRAW_INVALIDATED`, and pauses active Q&A threads.
  - Atomically removes `memberUid`, decrements `memberCount`, deletes all exclusions referencing `memberUid` (`PR-4`), and deletes their per-group wishlist, then best-effort deletes GCS prefix `wishlist-photos/{groupId}/{memberUid}/` post-commit (Feature `011`).
- **Response (`200 OK`):**
  ```json
  {
    "groupId": "grp_123",
    "removedUid": "usr_bob",
    "status": "REDRAW_REQUIRED",
    "participatingCount": 4,
    "removedExclusionsCount": 2
  }
  ```
- **Status Codes:** `200`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`, `409 GROUP_ARCHIVED`.

#### `PATCH /api/v1/groups/:groupId/members/:memberUid/label`
Assign, edit, or clear an optional group-scoped Admin label (`adminLabel`) on any active member in the group — including the Admin themselves — without modifying the member's global profile `displayName` or disrupting an active draw (Feature `009`, `PR-2`, `PR-3`, `A-6`, `A-12`, `A-16`).
- **Auth / Role:** Authenticated + Email-Verified + Group **`ADMIN` ONLY** (`401 UNAUTHENTICATED` if missing/invalid token; `403 EMAIL_NOT_VERIFIED` if unverified per `A-12`; `403 FORBIDDEN` if caller is not the group `ADMIN`, including regular `MEMBER`s and non-members).
- **Cache-Control:** `no-store`.
- **Request Body:**
  ```json
  {
    "adminLabel": "Alexey Petrov"
  }
  ```
  - `adminLabel`: required key (`string | null`). `null`, empty (`""`), or space-only (`"   "`) strings normalize to `null` (clears the label). Strings containing any ASCII control character (`\u0000–\u001F`, `\u007F`, including `\n`, `\r`, `\t`) are rejected **before** whitespace normalization. Non-blank trimmed values must be `1..MAX_MEMBER_ADMIN_LABEL_LENGTH` (`60`) characters.
  - **Validation Errors (`400 VALIDATION_ERROR`):** Invalid `adminLabel` (control chars, `> 60` trimmed chars, omitted `adminLabel`, or non-string/non-null) returns top-level `messageKey: "errors.memberAdminLabelInvalid"` and `details.fields: [{ path: "adminLabel", messageKey: "errors.memberAdminLabelInvalid" }]`. Unrecognized extra `.strict()` body keys return `400 VALIDATION_ERROR` (`"errors.validationFailed"`).
- **Behavior:**
  - Allowed in `OPEN`, `DRAWN`, and `REDRAW_REQUIRED` states for any existing `groups/{groupId}/members/{memberUid}` (including `memberUid === caller.uid`, whether `isParticipating` is `true` or `false`).
  - Returns `404 NOT_FOUND` if the group or target `members/{memberUid}` does not exist; returns `409 GROUP_ARCHIVED` (`errors.groupArchived`) when `group.status === "ARCHIVED"`.
  - Idempotent `200 OK` if the normalized `adminLabel` equals the member's persisted `adminLabel` (no redundant Firestore write or audit event).
  - Updates strictly `groups/{groupId}/members/{memberUid}` (`adminLabel`, `updatedAt`) and appends a zero-PII `MEMBER_LABEL_UPDATED` audit event (`metadata: { hasLabel: adminLabel !== null }`).
  - **Never** modifies `users/{memberUid}.displayName`, `group.status`, `activeDrawId`, `drawCount`, exclusions, wishlists, Q&A threads, or pending wishlist digests, and **never** triggers an email notification.
- **Response (`200 OK`):**
  ```json
  {
    "member": {
      "uid": "usr_bob",
      "displayName": "Fukidid",
      "adminLabel": "Alexey Petrov",
      "avatarUrl": null,
      "role": "MEMBER",
      "isParticipating": true,
      "hasWishlist": true,
      "joinedAt": "2026-12-02T10:00:00.000Z"
    }
  }
  ```
- **Status Codes:** `200`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 GROUP_ARCHIVED`.
- **Secrecy Notes:** Never reads, returns, or mutates assignments, draws, exclusions, or Q&A threads, and never mutates wishlists; reads `wishlists/{memberUid}` strictly to derive boolean `hasWishlist` for participating members without exposing visibility, item count, or contents; `adminLabel` is redacted from Pino logs and omitted from `MEMBER_LABEL_UPDATED` audit metadata (strictly `{ hasLabel: boolean }`).

#### `PATCH /api/v1/groups/:groupId/admin-participation`
Toggle whether the group Admin participates in the Secret Santa draw (`PR-3`, `A-6`).
- **Auth / Role:** Authenticated + Email-Verified + Group `ADMIN`.
- **Request Body:**
  ```json
  {
    "isParticipating": false,
    "confirmRedrawRequired": true
  }
  ```
  - `isParticipating`: required boolean.
  - `confirmRedrawRequired`: required `true` when `status === "DRAWN"` and the value changes (otherwise `409 CONFLICT`).
- **Behavior:**
  - Rejects `ARCHIVED` with `409 GROUP_ARCHIVED`.
  - Idempotent `200 OK` if `isParticipating` already equals the current setting.
  - If changing on a `DRAWN` group: atomically transitions `status` to `"REDRAW_REQUIRED"`, marks `draws/{activeDrawId}` `"INVALIDATED"`, cancels **all** `PENDING` `wishlistDigests` for `activeDrawId`, appends `DRAW_INVALIDATED`, and pauses active Q&A threads.
  - Switching `true -> false`: atomically deletes all exclusion rules referencing the Admin (`PR-4`) and hides the Admin's draft wishlist and attached photos from all group visibility while preserving them privately if they toggle back to `true` (`A-6`).
- **Response (`200 OK`):**
  ```json
  {
    "groupId": "grp_123",
    "status": "OPEN",
    "isParticipating": false,
    "participatingCount": 4,
    "removedExclusionsCount": 1
  }
  ```
- **Status Codes:** `200`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`, `409 GROUP_ARCHIVED`.

---

### 3.6 Gift Exclusions (`PR-4`, `A-13`)

#### `GET /api/v1/groups/:groupId/exclusions`
List all group exclusion rules and real-time draw feasibility summary.
- **Auth / Role:** Authenticated + Email-Verified + Group **`ADMIN` ONLY** (`403 FORBIDDEN` for non-admin members per `A-13`).
- **Cache-Control:** `no-store`.
- **Response (`200 OK`):**
  ```json
  {
    "exclusions": [
      {
        "id": "exc_001",
        "sourceUid": "usr_alice",
        "targetUid": "usr_bob",
        "direction": "BIDIRECTIONAL",
        "createdAt": "2026-12-03T10:00:00.000Z"
      }
    ],
    "feasibility": {
      "feasible": true,
      "participatingCount": 5,
      "minRequired": 3,
      "reasonCode": null,
      "diagnostic": null
    }
  }
  ```
- **Status Codes:** `200`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`.
- **Secrecy Notes:** Regular participants can never read group exclusions (`A-13`). Exclusion pairs are never logged.

#### `POST /api/v1/groups/:groupId/exclusions`
Create a gift exclusion rule between two participating members.
- **Auth / Role:** Authenticated + Email-Verified + Group **`ADMIN` ONLY**.
- **Request Body:**
  ```json
  {
    "sourceUid": "usr_alice",
    "targetUid": "usr_bob",
    "direction": "BIDIRECTIONAL"
  }
  ```
  - `direction`: optional `"BIDIRECTIONAL" | "ONE_WAY"` (defaults to `"BIDIRECTIONAL"`, `PR-4`).
- **Validation & Behavior:**
  - Rejects `ARCHIVED` with `409 GROUP_ARCHIVED`.
  - Rejects self-exclusion (`sourceUid === targetUid`) or non-participating/non-member UIDs with `400 VALIDATION_ERROR`.
  - Rejects duplicate or already-covered rules (e.g., adding a pair already covered by an existing `BIDIRECTIONAL` rule) and rejects groups that have reached `MAX_EXCLUSIONS_PER_GROUP` (`250`) with `409 CONFLICT`.
  - Persists the rule and computes real-time `feasibility` via `@ssanta/shared` so the UI displays immediate warnings if the constraint graph becomes infeasible.
  - **Post-Draw Semantics:** Adding an exclusion while `status === "DRAWN"` does **not** invalidate the active draw or transition the group to `"REDRAW_REQUIRED"`; the new rule takes effect on the next Admin Re-Draw.
- **Response (`201 Created`):**
  ```json
  {
    "exclusion": {
      "id": "exc_002",
      "sourceUid": "usr_alice",
      "targetUid": "usr_bob",
      "direction": "BIDIRECTIONAL",
      "createdAt": "2026-12-03T10:05:00.000Z"
    },
    "feasibility": {
      "feasible": true,
      "participatingCount": 5,
      "minRequired": 3,
      "reasonCode": null,
      "diagnostic": null
    }
  }
  ```
- **Status Codes:** `201`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`, `409 GROUP_ARCHIVED`.

#### `DELETE /api/v1/groups/:groupId/exclusions/:exclusionId`
Delete a group exclusion rule and recompute feasibility.
- **Auth / Role:** Authenticated + Email-Verified + Group **`ADMIN` ONLY**.
- **Behavior:** Rejects `ARCHIVED` with `409 GROUP_ARCHIVED`. Deleting an exclusion while `status === "DRAWN"` does **not** invalidate the active draw; the change takes effect on the next Admin Re-Draw.
- **Response (`200 OK`):**
  ```json
  {
    "deletedId": "exc_002",
    "feasibility": {
      "feasible": true,
      "participatingCount": 5,
      "minRequired": 3,
      "reasonCode": null,
      "diagnostic": null
    }
  }
  ```
- **Status Codes:** `200`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 GROUP_ARCHIVED`.

---

### 3.7 Draw, Re-Draw, My Assignment & Admin Match Graph (`PR-3`, `PR-5`)

#### `POST /api/v1/groups/:groupId/draw`
Execute the initial Secret Santa draw for an `OPEN` group.
- **Auth / Role:** Authenticated + Email-Verified + Group **`ADMIN` ONLY**.
- **Request Body:** None (or `{}`).
- **Behavior:**
  - Strictly requires `status === "OPEN"` (`409 GROUP_ARCHIVED` if `ARCHIVED`; `409 CONFLICT` if `DRAWN` or `REDRAW_REQUIRED`).
  - Validates `participatingCount >= MIN_PARTICIPANTS_FOR_DRAW` (`3`, `A-1`) -> else `422 MIN_PARTICIPANTS_NOT_MET` with privacy-safe `details: { participatingCount, minRequired: 3 }`.
  - Runs `@ssanta/shared` uniform exclusion-aware derangement solver (CSPRNG-backed, zero self-gifts, excluding non-participating Admin, honoring all exclusions) -> else `422 DRAW_INFEASIBLE` with privacy-safe `details: { diagnostic }` (`DrawFeasibilityDiagnostic`, opaque UIDs only; zero emails, display names, or exclusion pairs).
  - Atomically persists draw round (`roundNumber: 1`), per-participant assignments, and opaque random-ID Q&A threads; sets `inviteEnabled = false` (`A-3`) and `status = "DRAWN"`; writes privacy-safe `DRAW_EXECUTED` audit event.
  - Queues mandatory localized **Draw Ready** emails to all participating members (`PR-8`, `A-15`).
- **Response (`201 Created`):**
  ```json
  {
    "drawId": "drw_001",
    "roundNumber": 1,
    "status": "DRAWN",
    "participatingCount": 5,
    "inviteEnabled": false,
    "drawnAt": "2026-12-05T18:00:00.000Z"
  }
  ```
- **Status Codes:** `201`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`, `409 GROUP_ARCHIVED`, `422 MIN_PARTICIPANTS_NOT_MET`, `422 DRAW_INFEASIBLE`.
- **Secrecy Notes:** **NEVER** returns any assignments or match pairs in the response.

#### `POST /api/v1/groups/:groupId/redraw`
Execute an Admin Re-Draw on a `DRAWN` or `REDRAW_REQUIRED` group (`PR-5`).
- **Auth / Role:** Authenticated + Email-Verified + Group **`ADMIN` ONLY**.
- **Request Body:**
  ```json
  {
    "confirmRedraw": true
  }
  ```
  *(Omitting `confirmRedraw` or passing `false` returns `400 VALIDATION_ERROR`.)*
- **Behavior:**
  - Strictly requires `status === "DRAWN"` or `"REDRAW_REQUIRED"` (`409 GROUP_ARCHIVED` if `ARCHIVED`; `409 CONFLICT` if `OPEN`).
  - Validates `participatingCount >= 3` (`422 MIN_PARTICIPANTS_NOT_MET` with privacy-safe `details: { participatingCount, minRequired: 3 }`) and exclusion feasibility (`422 DRAW_INFEASIBLE` with privacy-safe `details: { diagnostic }`, `DrawFeasibilityDiagnostic` using opaque UIDs only).
  - Samples uniformly and independently without forcing exclusion of prior-round pairings (`A-14`).
  - Atomically supersedes prior round, creates `roundNumber + 1` assignments and fresh opaque-ID Q&A threads, archives/hides prior-round Q&A threads (`A-4`), cancels pending debounced wishlist digests queued for prior Secret Santas (`A-7`), preserves per-group wishlists while atomically transferring `SANTA_ONLY` visibility to the newly assigned Santas (`PR-5`, `PR-6`), sets `status = "DRAWN"` and `inviteEnabled = false`, and logs privacy-safe `REDRAW_EXECUTED` audit event.
  - Queues mandatory localized **Re-Draw** emails to all participating members (`PR-8`, `A-15`).
- **Response (`201 Created`):**
  ```json
  {
    "drawId": "drw_002",
    "roundNumber": 2,
    "status": "DRAWN",
    "participatingCount": 5,
    "inviteEnabled": false,
    "drawnAt": "2026-12-06T12:00:00.000Z"
  }
  ```
- **Status Codes:** `201`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`, `409 GROUP_ARCHIVED`, `422 MIN_PARTICIPANTS_NOT_MET`, `422 DRAW_INFEASIBLE`.
- **Secrecy Notes:** **NEVER** returns match pairs or prior-round info.

#### `GET /api/v1/groups/:groupId/my-assignment`
Fetch strictly the caller's own assigned giftee for the active draw round.
- **Auth / Role:** Authenticated + Email-Verified + Participating Group Member.
- **Cache-Control:** **`Cache-Control: no-store`** (mandatory).
- **Behavior:**
  - Non-participating Admin -> `404 NOT_FOUND` (`A-6`).
  - Group in `OPEN`, `REDRAW_REQUIRED`, or `ARCHIVED` from non-`DRAWN` -> `409 CONFLICT`.
  - Group in `DRAWN` (or `ARCHIVED` from `DRAWN` for read-only historical view per `A-16`) -> returns strictly the single assigned giftee.
- **Response (`200 OK`):**
  ```json
  {
    "drawId": "drw_001",
    "roundNumber": 1,
    "giftee": {
      "uid": "usr_carol",
      "displayName": "Carol",
      "adminLabel": null,
      "avatarUrl": "https://example.com/carol.jpg"
    },
    "gifteeWishlistSummary": {
      "itemCount": 4,
      "visibility": "SANTA_ONLY",
      "updatedAt": "2026-12-04T09:15:00.000Z"
    },
    "qaThreadId": "thr_9f8a7b6c5d4e"
  }
  ```
  *(`gifteeWishlistSummary` is `null` if the giftee has not created a wishlist yet or only has a legacy 0-item wishlist document — empty wishlists are treated as no wishlist per Feature `010`.)*
- **Status Codes:** `200`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`.
- **Secrecy Notes:** Never reveals who is buying for the caller, other participants' pairings, or any other thread ID.

#### `POST /api/v1/groups/:groupId/draw/disclose`
**Admin Match-Graph Disclosure (`PR-3`, `architecture-guidelines.md` §3.2).**
- **Auth / Role:** Authenticated + Email-Verified + Group **`ADMIN` ONLY** (`403 FORBIDDEN` for non-admin members).
- **Cache-Control:** **`Cache-Control: no-store`** (mandatory).
- **Request Body:**
  ```json
  {
    "confirmSpoilSurprise": true
  }
  ```
  - **Mandatory Server-Checked Confirmation:** If `confirmSpoilSurprise` is omitted, `false`, or non-boolean, the server **MUST reject with `400 SPOILER_CONFIRMATION_REQUIRED`** — even for a valid group Admin.
- **Behavior:**
  - Requires `status === "DRAWN"` or `ARCHIVED` from `DRAWN` (`409 CONFLICT` otherwise).
  - Writes a privacy-safe `MATCH_GRAPH_DISCLOSED` audit record (`{ groupId, drawId, actorUid, timestamp }` — **ZERO** assignment pairs).
- **Response (`200 OK`):**
  ```json
  {
    "drawId": "drw_001",
    "roundNumber": 1,
    "pairs": [
      {
        "giver": {
          "uid": "usr_alice",
          "displayName": "Alice",
          "adminLabel": null
        },
        "receiver": {
          "uid": "usr_carol",
          "displayName": "Carol",
          "adminLabel": null
        }
      }
    ]
  }
  ```
  *(Pairs are sorted deterministically by code-point comparison of `formatMemberDisplayName(giver.displayName, giver.adminLabel)` with `giver.uid` tiebreaker.)*
- **Status Codes:** `200`, `400 SPOILER_CONFIRMATION_REQUIRED`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`.
- **Secrecy Notes:** Client (`web/`) keeps this response strictly in transient local view state (cleared on unmount/navigation/reload; never persisted in global store or web storage). Disclosing the match graph NEVER grants the Admin access to `SANTA_ONLY` wishlists (`PR-6`) or other members' anonymous Q&A threads (`PR-7`).

---

### 3.8 Per-Group Wishlists (`PR-6`, `A-2`, `A-6`, `A-7`)

#### `GET /api/v1/groups/:groupId/wishlists`
Fetch the caller's own per-group wishlist (if participating) and all other members' wishlists the caller is authorized to view.
- **Auth / Role:** Authenticated + Email-Verified + Group Member (`ADMIN` or `MEMBER`).
- **Cache-Control:** `no-store`.
- **Server-Side Authorization Rules (`PR-6`, `A-6`, Feature `010`):**
  - `ownWishlist`: Caller's non-empty wishlist (`items.length > 0`) if `isParticipating === true`, or `null` if caller has not created one yet, only has a legacy 0-item document, or is a non-participating Admin (`A-6`).
  - `otherWishlists`: Includes only **participating** other members' non-empty wishlists (`items.length > 0`; legacy 0-item documents are omitted as no wishlist) that satisfy:
    - `visibility === "EVERYONE"` -> visible to all group members in every group status.
    - `visibility === "SANTA_ONLY"` -> visible **STRICTLY ONLY** to the owner's assigned Secret Santa when `status === "DRAWN"` (or `ARCHIVED` from `DRAWN`). Completely omitted for all other members, omitted pre-draw (`OPEN`) and during `REDRAW_REQUIRED`, and omitted for a non-Santa Admin (even after `POST /draw/disclose`).
    - Non-participating Admin's preserved draft wishlist is **never** returned in `otherWishlists`.
- **Response (`200 OK`):**
  ```json
  {
    "ownWishlist": {
      "ownerUid": "usr_alice",
      "visibility": "SANTA_ONLY",
      "items": [
        {
          "id": "itm_001",
          "title": "Pour-over coffee kettle",
          "url": "https://example.com/kettle",
          "notes": "Matte black preferred",
          "approxPrice": 45,
          "currency": "USD",
          "photos": [
            {
              "id": "550e8400-e29b-41d4-a716-446655440000",
              "width": 1200,
              "height": 900
            }
          ]
        }
      ],
      "updatedAt": "2026-12-03T14:20:00.000Z"
    },
    "otherWishlists": [
      {
        "owner": {
          "uid": "usr_carol",
          "displayName": "Carol",
          "adminLabel": null,
          "avatarUrl": "https://example.com/carol.jpg"
        },
        "visibility": "SANTA_ONLY",
        "isAssignedGiftee": true,
        "items": [
          {
            "id": "itm_002",
            "title": "Wool scarf",
            "url": null,
            "notes": "Forest green or navy",
            "approxPrice": 35,
            "currency": "USD",
            "photos": []
          }
        ],
        "updatedAt": "2026-12-04T09:15:00.000Z"
      }
    ]
  }
  ```
  *(`otherWishlists` places `isAssignedGiftee === true` first, then sorts remaining entries deterministically by code-point comparison of `formatMemberDisplayName(owner.displayName, owner.adminLabel)` with `owner.uid` tiebreaker.)*
- **Status Codes:** `200`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`.
- **Secrecy Notes:** Unauthorized `SANTA_ONLY` wishlists are stripped strictly server-side — never returned in the payload to be hidden in UI.

#### `PUT /api/v1/groups/:groupId/wishlists/me`
Create or replace the caller's own per-group wishlist (`PR-6`, `A-2`).
- **Auth / Role:** Authenticated + Email-Verified + Participating Group Member (`403 FORBIDDEN` for non-participating Admin per `A-6`).
- **Cache-Control:** `no-store`.
- **Request Body:**
  ```json
  {
    "visibility": "SANTA_ONLY",
    "items": [
      {
        "id": "itm_001",
        "title": "Pour-over coffee kettle",
        "url": "https://example.com/kettle",
        "notes": "Matte black preferred",
        "approxPrice": 45,
        "currency": "USD",
        "photoIds": ["550e8400-e29b-41d4-a716-446655440000"]
      }
    ]
  }
  ```
  - `visibility`: `"SANTA_ONLY" | "EVERYONE"` (UI defaults new wishlists to `"EVERYONE"`, with `"SANTA_ONLY"` as the second option, `A-2`).
  - `items`: array (`0..MAX_WISHLIST_ITEMS` = `50`; duplicate `item.id` values (when `id` is provided) within the same request are rejected with `400 VALIDATION_ERROR`):
    - `title`: required trimmed string (`1..MAX_WISHLIST_ITEM_TITLE_LENGTH` = `160` chars).
    - `url`: optional valid `http:`/`https:` URL (`<= MAX_WISHLIST_ITEM_URL_LENGTH` = `2048` chars) or `null` (empty or whitespace-only input is normalized to `null`; rejects `javascript:`, `data:`, etc.).
    - `notes`: optional trimmed string (`1..MAX_WISHLIST_ITEM_NOTES_LENGTH` = `1000` chars) or `null` (empty or whitespace-only input is normalized to `null`).
    - `approxPrice`: optional strictly positive finite decimal (`> 0`, `<= MAX_BUDGET_AMOUNT`, max 2 decimal places) or `null`.
    - `currency`: optional ISO 4217 uppercase 3-letter code (`/^[A-Z]{3}$/`) or `null` (empty or whitespace-only input is trimmed and normalized to `null`; non-empty invalid strings are rejected with `400 VALIDATION_ERROR` and `errors.wishlistItemCurrencyInvalid`). `approxPrice !== null && currency === null` is valid (inherits `group.budgetCurrency` or renders as plain decimal); `approxPrice === null && currency !== null` is rejected with `400 VALIDATION_ERROR`.
    - `photoIds`: optional array of `0..MAX_WISHLIST_ITEM_PHOTOS` (`10`) unique lowercase UUIDv4 strings (`WishlistPhotoIdSchema`, Feature `011`):
      - Duplicate `photoId` values within the same item -> fails Zod validation with `400 VALIDATION_ERROR` (`errors.wishlistPhotoDuplicateId`).
      - Existing item + omitted `photoIds` -> preserves existing `photos` unchanged.
      - Existing item + provided `photoIds` -> retains strictly matching existing photos in the requested order; any unknown `photoId` (not already attached to that item) fails with `400 VALIDATION_ERROR` (`errors.wishlistPhotoNotFound`); dropped photos are best-effort deleted from GCS post-commit.
      - New item + non-empty `photoIds` -> fails with `400 VALIDATION_ERROR` (`errors.wishlistPhotoNotFound`).
    - `id` & Timestamp Preservation: whenever an incoming `item.id` matches an existing item in `wishlists/{uid}.items`, the backend preserves that item's existing `createdAt` and updates its `updatedAt` when the item's fields changed; for newly added items (omitted `id` or unrecognized entry), the backend generates a fresh opaque UUIDv4 `id` and fresh `createdAt`/`updatedAt` timestamps.
- **Behavior:**
  - Rejected with `409 GROUP_ARCHIVED` if `status === "ARCHIVED"`.
  - Allowed in `OPEN`, `DRAWN`, and `REDRAW_REQUIRED`.
  - **Empty-Wishlist Blocking & Unpublish Invariant (Feature `010`):**
    - Submitting `items: []` when the caller has **no existing wishlist items** (no wishlist document or only a legacy 0-item document) is rejected with `400 VALIDATION_ERROR` (`messageKey: "errors.wishlistEmptyNotAllowed"`, `details: { fields: [{ path: "items", messageKey: "errors.wishlistEmptyNotAllowed" }] }`).
    - Submitting `items: []` when the caller has an existing non-empty wishlist (removing the last item) **atomically deletes** `groups/{groupId}/wishlists/{uid}` and cancels any `PENDING` `wishlistDigests/{drawId}_{uid}` document (returning `200 OK` with `items: []`, which subsequent `GET /wishlists` reads as `ownWishlist: null` and `GET /groups/:groupId` reflects as `hasWishlist: false` for the Admin), then best-effort deletes all attached GCS photo objects post-commit.
  - Any photo objects dropped via `photoIds` or belonging to removed items are best-effort deleted from GCS post-commit without failing `200 OK`.
  - When `status === "DRAWN"`, `items.length > 0`, and the normalized `items` list actually changed (added, edited, removed, reordered items, or photo changes; visibility-only toggles do not queue redundant alerts), atomically schedules or extends a debounced `PENDING` `wishlistDigests/{drawId}_{gifteeUid}` record (`A-7`) for the caller's assigned Secret Santa (honoring the Santa's `notificationPrefs.wishlistUpdates`).
- **Response (`200 OK`):** Updated `ownWishlist` DTO (`items[].photos: { id, width, height }[]`, or `items: []` when removing the last item deleted the document).
- **Status Codes:** `200`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 GROUP_ARCHIVED`.
- **Secrecy Notes:** Response never indicates who the caller's Secret Santa is or whether an email digest was scheduled, and never exposes internal `storagePath`.

#### `POST /api/v1/groups/:groupId/wishlists/me/items/:itemId/photos`
Upload and attach a normalized WebP photo to an existing item in the caller's own per-group wishlist (Feature `011`, `PR-6`).
- **Auth / Role:** Authenticated + Email-Verified + Participating Group Member (`403 FORBIDDEN` for non-members or non-participating Admin per `A-6`).
- **Cache-Control:** **`Cache-Control: private, no-store`** (mandatory).
- **Pre-Buffering Gate Order & Rate Limit:** Enforced before buffering the `10 MiB` body so rejected requests do not allocate memory or burn quota unnecessarily:
  1. `onRequest` Firebase Auth + email verification (`401 UNAUTHENTICATED` / `403 EMAIL_NOT_VERIFIED`).
  2. `preParsing` storage availability (`503` `INTERNAL_ERROR` / `errors.wishlistPhotoStorageNotConfigured` if `FIREBASE_STORAGE_BUCKET` is unset).
  3. `preParsing` explicit `Content-Type` allowlist (`image/jpeg`, `image/png`, or `image/webp`, stripping optional `; parameters`; any other/missing MIME returns `415 UNSUPPORTED_MEDIA_TYPE` / `errors.wishlistPhotoUnsupportedType`).
  4. `preParsing` explicit `Content-Length` check (`> MAX_WISHLIST_PHOTO_UPLOAD_BYTES` = `10 MiB` returns `413 PAYLOAD_TOO_LARGE` / `errors.wishlistPhotoTooLarge`; chunked bodies remain bounded by the route-scoped `10 MiB` parser limit).
  5. `preParsing` per-UID sliding-window rate limit of **`60` uploads / `10` minutes** (`WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_MAX = 60` per `WISHLIST_PHOTO_UPLOAD_RATE_LIMIT_WINDOW_MS = 600_000` ms); exceeding returns `429 RATE_LIMITED` with `Retry-After` and `details.retryAfterSeconds`.
- **Request Headers & Body:**
  - `Content-Type`: strictly `image/jpeg`, `image/png`, or `image/webp`.
  - Raw binary image bytes `<= 10 MiB`.
- **Behavior:**
  - Runs a lightweight pre-check **before** empty-buffer validation, `sharp` decoding, and GCS upload — verifying group existence (`404 NOT_FOUND`), caller membership and participation (`403 FORBIDDEN`), non-`ARCHIVED` group status (`409 GROUP_ARCHIVED`), target `:itemId` ownership/existence (`404 NOT_FOUND`), and `item.photos.length < 10` (`400 VALIDATION_ERROR` / `errors.wishlistPhotoLimitReached`) — so invalid callers/states fail fast without spending CPU or GCS writes, then re-checks every invariant atomically inside the Firestore transaction below.
  - Decodes and validates real image bytes server-side via `sharp` (`sharp.cache(false)`, `sharp.concurrency(1)`): rejects empty buffers, non-allowlisted real formats (`jpeg | png | webp`), and input pixels `> 25_000_000` with `400 VALIDATION_ERROR` (`errors.wishlistPhotoInvalidImage`), applies EXIF auto-orientation, resizes preserving aspect ratio (`fit: "inside"`, `withoutEnlargement: true`, max `WISHLIST_PHOTO_MAX_DIMENSION_PX = 1600px` long edge), encodes static WebP (`quality: 80`), and strips all EXIF/GPS/camera metadata.
  - Mints a lowercase UUIDv4 `photoId`, uploads `wishlist-photos/{groupId}/{ownerUid}/{photoId}.webp` to private GCS **first**, then runs an atomic Firestore transaction re-verifying group not `ARCHIVED` (`409 GROUP_ARCHIVED`), caller is participating member (`403 FORBIDDEN`), target `:itemId` exists (`404 NOT_FOUND`), and `item.photos.length < 10` (`400 VALIDATION_ERROR` / `errors.wishlistPhotoLimitReached`), appending the photo record and scheduling/extending the 15-min `wishlistDigests` debounce when `group.status === "DRAWN"`.
  - If the Firestore transaction fails, best-effort deletes the newly uploaded orphaned GCS object before returning the error.
- **Response (`201 Created`):**
  ```json
  {
    "photo": {
      "id": "550e8400-e29b-41d4-a716-446655440000",
      "width": 1200,
      "height": 900
    },
    "wishlist": { "...OwnWishlist..." }
  }
  ```
- **Status Codes:** `201`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 GROUP_ARCHIVED`, `413 PAYLOAD_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`, `429 RATE_LIMITED`, `503` (storage unconfigured).
- **Secrecy Notes:** Strips all EXIF/GPS metadata; internal `storagePath` and raw image bytes are never returned or logged.

#### `DELETE /api/v1/groups/:groupId/wishlists/me/items/:itemId/photos/:photoId`
Remove a single attached photo from an item in the caller's own per-group wishlist (Feature `011`, `PR-6`).
- **Auth / Role:** Authenticated + Email-Verified + Participating Group Member (`403 FORBIDDEN` for non-members or non-participating Admin).
- **Cache-Control:** **`Cache-Control: private, no-store`** (mandatory).
- **Request Body:** None.
- **Behavior:**
  - Atomically verifies group not `ARCHIVED` (`409 GROUP_ARCHIVED`), caller is participating member (`403 FORBIDDEN`), and target `:itemId` and `:photoId` exist (`404 NOT_FOUND` if either is missing), removes the photo record from the item, and queues/extends the 15-min `wishlistDigests` debounce when `group.status === "DRAWN"`.
  - Best-effort deletes the removed GCS object post-commit without failing `200 OK`.
- **Response (`200 OK`):** `{ "wishlist": OwnWishlist }`.
- **Status Codes:** `200`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 GROUP_ARCHIVED`.
- **Secrecy Notes:** Never returns internal `storagePath` or discloses Secret Santa identity.

#### `GET /api/v1/groups/:groupId/wishlists/:ownerUid/photos/:photoId`
Stream a private normalized WebP wishlist item photo after enforcing full wishlist visibility authorization (Feature `011`, `PR-6`, `A-6`).
- **Path-Parameter Validation:**
  - Invalid `:groupId` or `:ownerUid` (failing `FirestoreDocIdSchema`) returns `400 VALIDATION_ERROR`.
  - Invalid `:photoId` (failing untrimmed `WishlistPhotoIdSchema`) immediately returns `404 NOT_FOUND` (`Cache-Control: no-store`) without touching Firestore or GCS.
- **Auth / Role:** **Authenticated + Email-Verified + Authorized Group Member** (strictly private — **NEVER** public or CDN-cached).
  - Non-members of `:groupId` receive `403 FORBIDDEN`.
  - Enforces the **exact same authorization matrix** as `GET /api/v1/groups/:groupId/wishlists`:
    - Owner (`callerUid === ownerUid`) while `owner.isParticipating === true`: allowed.
    - Non-participating owner (`owner.isParticipating === false`): denied (`404 NOT_FOUND`) to all readers (including the non-participating Admin's preserved draft).
    - `visibility === "EVERYONE"` (owner participating): allowed for all group members.
    - `visibility === "SANTA_ONLY"` (owner participating): allowed **strictly** for the owner OR their active assigned Secret Santa (`group.status === "DRAWN"` or `ARCHIVED` from `DRAWN` with active `assignments/{callerUid}.receiverUid === ownerUid`). **Zero Admin bypass** — even after `POST /draw/disclose`.
  - Unauthorized group members, invalid `:photoId` (`WishlistPhotoIdSchema`), unconfigured storage, or missing wishlist/photo all uniformly return **`404 NOT_FOUND`** (`Cache-Control: no-store`) to prevent photo existence probing.
- **Response (`200 OK`):** Raw `image/webp` bytes with mandatory headers:
  - `Content-Type: image/webp`
  - `Cache-Control: private, no-store`
  - `Content-Security-Policy: default-src 'none'; sandbox`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
- **Status Codes:** `200`, `400 VALIDATION_ERROR` *(invalid `:groupId` or `:ownerUid`)*, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN` *(non-member)*, `404 NOT_FOUND` *(invalid `:photoId`, unauthorized, missing, or unconfigured storage)*.
- **Secrecy Notes:** Strictly private (`Cache-Control: private, no-store`); never leaks `SANTA_ONLY` photo existence or internal `storagePath`.

> **Wishlist Photo i18n Error Keys (`@ssanta/shared`):** `errors.wishlistPhotoNotFound`, `errors.wishlistPhotoDuplicateId`, `errors.wishlistPhotoLimitReached`, `errors.wishlistPhotoTooLarge`, `errors.wishlistPhotoUnsupportedType`, `errors.wishlistPhotoInvalidImage`, `errors.wishlistPhotoStorageNotConfigured`.

#### `POST /api/v1/groups/:groupId/wishlists/reminders`
Send a localized email reminder (`WISHLIST_REMINDER`) to all participating group members who do not currently have a non-empty wishlist, subject to a strict 24-hour per-group cooldown (Feature `010`, `PR-6`, `PR-8`).
- **Auth / Role:** Authenticated + Email-Verified + Group **`ADMIN` ONLY** (`403 FORBIDDEN` for non-Admin `MEMBER`s).
- **Cache-Control:** `no-store`.
- **Rate Limit:** Per-Admin/group sliding window of **`5` requests / `10` minutes** (`WISHLIST_REMINDER_RATE_LIMIT_MAX = 5` per `WISHLIST_REMINDER_RATE_LIMIT_WINDOW_MS = 600_000` ms); exceeding the limit returns `429 RATE_LIMITED` with `Retry-After`.
- **Request Body:** Empty (none or `{}`; unexpected keys return `400 VALIDATION_ERROR`).
- **Behavior:**
  - Inside an atomic Firestore transaction, enforces checks in strict order:
    1. Rejects `ARCHIVED` groups with `409 GROUP_ARCHIVED` (allowed in `OPEN`, `DRAWN`, and `REDRAW_REQUIRED`).
    2. Enforces the 24-hour per-group cooldown (`WISHLIST_REMINDER_COOLDOWN_HOURS = 24` / `WISHLIST_REMINDER_COOLDOWN_MS = 86_400_000` ms since `groups/{groupId}.wishlistReminderLastSentAt`); while active, rejects with `429 WISHLIST_REMINDER_COOLDOWN`, `Retry-After` header, and `details: { nextAvailableAt }`.
    3. Computes `missingUids`: all participating members (`isParticipating === true`, including a participating Admin if missing a wishlist; excluding a non-participating Admin) who have no wishlist document or only a legacy 0-item document (`items.length === 0`).
    4. **Zero-Missing No-Op (`missingUids.length === 0`):** Returns `200 OK` (`attemptedCount: 0, sentCount: 0, failedCount: 0`, current `lastSentAt`, `nextAvailableAt: null`) **without** mutating `wishlistReminderLastSentAt`, burning the 24-hour cooldown, or writing an audit event.
  - **Transactional Claim (`missingUids.length > 0`) & Post-Commit Dispatch:** When `missingUids.length > 0` (prior to `users/{uid}` lookup), atomically claims `groups/{groupId}.wishlistReminderLastSentAt = now` (capturing `previousLastSentAt`) and appends a zero-PII `WISHLIST_REMINDER_SENT` audit event (`metadata: { recipientCount: missingUids.length }`) inside the Firestore transaction. Post-commit, looks up `users/{uid}` for `missingUids` to resolve valid email/locale `recipients`, then dispatches localized `WISHLIST_REMINDER` emails (in each recipient's `users/{uid}.locale`, fallback `"en"`, via `NotificationSender` with `EMAIL_DISPATCH_CONCURRENCY = 5` and non-PII SHA-256 hashed idempotency keys).
  - **Compensating Cooldown Rollback Branches:**
    - If `recipients.length === 0` (zero `missingUids` resolved to a valid user email): runs a best-effort compensating transaction rolling back `wishlistReminderLastSentAt` to `previousLastSentAt` (when still equal to the claimed timestamp) and returns `200 OK` (`attemptedCount: 0, sentCount: 0, failedCount: 0, lastSentAt: previousLastSentAt, nextAvailableAt: null`).
    - If `attemptedCount > 0 && deliveredCount === 0` (total delivery failure): runs the same best-effort compensating rollback so provider outages do not burn the 24-hour cooldown, and returns `500 INTERNAL_ERROR` (`errors.wishlistReminderDeliveryFailed`).
    - On partial or full delivery (`deliveredCount >= 1`): retains the claimed cooldown and returns `200 OK` (`sentCount: deliveredCount`).
- **Response (`200 OK`):**
  ```json
  {
    "attemptedCount": 3,
    "sentCount": 3,
    "failedCount": 0,
    "lastSentAt": "2026-12-10T18:00:00.000Z",
    "nextAvailableAt": "2026-12-11T18:00:00.000Z"
  }
  ```
- **Status Codes:** `200`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 GROUP_ARCHIVED`, `429 RATE_LIMITED`, `429 WISHLIST_REMINDER_COOLDOWN`, `500 INTERNAL_ERROR`.
- **Secrecy Notes:** Never discloses `SANTA_ONLY` vs. `EVERYONE` visibility, wishlist contents, or Secret Santa pairings; emails contain only `groupName` and the group URL; audit logs and Pino logs record only scalar counts (`recipientCount`, `attemptedCount`, `sentCount`, `failedCount`) with zero emails or UIDs.

---

### 3.9 Anonymous Q&A (`PR-7`, `A-4`)

#### Persisted vs. Wire `QaThreadStatus` Derivation
Firestore persists `qaThreads/{threadId}.status` using `QaThreadDocumentStatus = "ACTIVE" | "ARCHIVED"` (`"ACTIVE"` for the current draw round, atomically marked `"ARCHIVED"` when superseded by a Re-Draw; see [data-model.md](data-model.md) §4.9). The HTTP API exposes a derived wire `QaThreadStatus = "ACTIVE" | "PAUSED" | "ARCHIVED"` computed from `(group.status, group.preArchiveStatus)` for active-round threads (`thread.drawId === group.activeDrawId && thread.status === "ACTIVE"`):

| `group.status` | `group.preArchiveStatus` | Derived Wire `QaThreadStatus` | `GET /qa/threads` | `GET /qa/threads/:threadId/messages` *(active-round participant)* | `POST /qa/threads/:threadId/messages` *(active-round participant)* |
| --- | --- | --- | --- | --- | --- |
| `"OPEN"` | `null` | *(no draw)* | `200 OK` `{ asSanta: null, asGiftee: null }` | `404 NOT_FOUND` | `404 NOT_FOUND` |
| `"DRAWN"` | `null` | `"ACTIVE"` | `200 OK` `{ asSanta, asGiftee }` (`status: "ACTIVE"`) | `200 OK` (`status: "ACTIVE"`) | `201 Created` |
| `"REDRAW_REQUIRED"` | `null` | `"PAUSED"` | `200 OK` `{ asSanta: null, asGiftee: null }` *(invalidated pairings withheld)* | `200 OK` (`status: "PAUSED"`, read-only transcript) | `409 CONFLICT` |
| `"ARCHIVED"` | `"OPEN"` | *(no draw)* | `200 OK` `{ asSanta: null, asGiftee: null }` | `404 NOT_FOUND` | `404 NOT_FOUND` |
| `"ARCHIVED"` | `"DRAWN"` | `"ARCHIVED"` | `200 OK` `{ asSanta, asGiftee }` (`status: "ARCHIVED"`) | `200 OK` (`status: "ARCHIVED"`, read-only) | `409 GROUP_ARCHIVED` |
| `"ARCHIVED"` | `"REDRAW_REQUIRED"` | `"ARCHIVED"` | `200 OK` `{ asSanta: null, asGiftee: null }` *(invalidated pairings withheld)* | `200 OK` (`status: "ARCHIVED"`, read-only transcript) | `409 GROUP_ARCHIVED` |

> **Prior-Round & Non-Participant Lockout:** On **both** `GET` and `POST /api/v1/groups/:groupId/qa/threads/:threadId/messages`, the backend MUST verify `caller.isParticipating === true`, `thread.groupId === groupId`, `thread.drawId === group.activeDrawId`, `thread.status === "ACTIVE"`, AND `(caller.uid === thread.santaUid || caller.uid === thread.gifteeUid)` **before** checking `group.status` write gates or looking up any `cursor` document. Any failure (including any prior-round thread from a superseded draw or any non-participant such as a non-pair or post-draw opted-out group Admin) MUST return **`404 NOT_FOUND`** on every HTTP method so neither thread IDs, message cursors, nor prior rounds can be probed.

#### `GET /api/v1/groups/:groupId/qa/threads`
Fetch the caller's up-to-2 active-round anonymous Q&A threads, explicitly separated by role (`PR-7`).
- **Auth / Role:** Authenticated + Email-Verified + Participating Group Member (`403 FORBIDDEN` for non-participating Admin per `A-6` and `PR-7`).
- **Cache-Control:** **`Cache-Control: no-store`** (mandatory).
- **Behavior:**
  - In `OPEN`, `REDRAW_REQUIRED`, `ARCHIVED` from `OPEN`, or `ARCHIVED` from `REDRAW_REQUIRED`: returns `200 OK` with `{ asSanta: null, asGiftee: null }` (never exposing invalidated pairings or attempting lookups against deleted `members/{uid}` docs, aligned with `GET /my-assignment`).
  - In `DRAWN` (wire `status: "ACTIVE"`) or `ARCHIVED` from `DRAWN` (wire `status: "ARCHIVED"`): returns strictly the caller's active-round `asSanta` and `asGiftee` threads. Prior-round threads from superseded draws are never returned (`A-4`).
- **Response (`200 OK`):**
  ```json
  {
    "asSanta": {
      "threadId": "thr_9f8a7b6c5d4e",
      "role": "SANTA",
      "giftee": {
        "uid": "usr_carol",
        "displayName": "Carol",
        "adminLabel": null,
        "avatarUrl": "https://example.com/carol.jpg"
      },
      "status": "ACTIVE",
      "lastMessageAt": "2026-12-07T19:30:00.000Z"
    },
    "asGiftee": {
      "threadId": "thr_1a2b3c4d5e6f",
      "role": "GIFTEE",
      "counterpartAliasKey": "qa.yourSecretSanta",
      "status": "ACTIVE",
      "lastMessageAt": "2026-12-07T20:10:00.000Z"
    }
  }
  ```
- **Status Codes:** `200`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`, `404 NOT_FOUND`.
- **Secrecy Notes:** `asGiftee` MUST contain **ZERO** Santa identity fields (`uid`, `displayName`, `adminLabel`, `email`, `avatarUrl`). All `threadId` values MUST be opaque random identifiers uncorrelated to `santaUid`, `gifteeUid`, or `assignmentId`.

#### `GET /api/v1/groups/:groupId/qa/threads/:threadId/messages`
Fetch messages for a specific anonymous Q&A thread.
- **Auth / Role:** Authenticated + Email-Verified + Group Member + **Strict Active-Round Thread Participant (`caller.isParticipating === true && thread.drawId === group.activeDrawId && thread.status === "ACTIVE" && (caller.uid === santaUid || caller.uid === gifteeUid)`)**. Every other group member — **including other participants, a non-pair group Admin, and a post-draw opted-out Admin** — and every prior-round thread request strictly receives **`404 NOT_FOUND`** (evaluated before any `cursor` lookup) to prevent thread-ID, message-existence, or prior-round probing.
- **Cache-Control:** **`Cache-Control: no-store`** (mandatory).
- **Query Params (optional):**
  - `limit`: strict base-10 positive integer (`1..MAX_QA_PAGE_SIZE` = `100`, default `DEFAULT_QA_PAGE_SIZE` = `50`).
  - `cursor`: opaque base64url pagination cursor (`<= MAX_QA_CURSOR_LENGTH` = `256` chars, matching `/^[A-Za-z0-9_-]+$/`); malformed or unknown/cross-thread cursors return `400 VALIDATION_ERROR` (`errors.invalidPaginationCursor`).
- **Ordering:** Messages are returned in chronological ascending order (`createdAt ASC`, oldest first) with `nextCursor` advancing to subsequent pages (`null` on the last page).
- **Response (`200 OK`):**
  ```json
  {
    "threadId": "thr_1a2b3c4d5e6f",
    "viewerRole": "GIFTEE",
    "status": "ACTIVE",
    "messages": [
      {
        "id": "msg_7e6d5c4b3a21",
        "senderRole": "SANTA",
        "isOwnMessage": false,
        "body": "Do you prefer coffee or tea?",
        "createdAt": "2026-12-07T20:10:00.000Z"
      },
      {
        "id": "msg_8f7e6d5c4b32",
        "senderRole": "GIFTEE",
        "isOwnMessage": true,
        "body": "Definitely coffee! Dark roast.",
        "createdAt": "2026-12-07T20:15:00.000Z"
      }
    ],
    "nextCursor": null
  }
  ```
- **Status Codes:** `200`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN` *(non-member of group)*, `404 NOT_FOUND` *(unknown thread, prior-round thread, or non-participant including non-pair or post-draw opted-out Admin)*.
- **Secrecy Notes:** **ZERO** sender UIDs, emails, display names, or avatars in any message DTO. Prior-round threads strictly return `404 NOT_FOUND` (`A-4`).

#### `POST /api/v1/groups/:groupId/qa/threads/:threadId/messages`
Send an anonymous message or reply within a Q&A thread.
- **Auth / Role:** Authenticated + Email-Verified + Group Member + **Strict Active-Round Thread Participant (`caller.isParticipating === true && thread.drawId === group.activeDrawId && thread.status === "ACTIVE" && (caller.uid === santaUid || caller.uid === gifteeUid)`)**.
- **Cache-Control:** **`Cache-Control: no-store`** (mandatory).
- **Request Body:**
  ```json
  {
    "body": "Do you have any nut allergies?"
  }
  ```
  - `body`: required trimmed non-empty string (`1..MAX_QA_MESSAGE_LENGTH` = `2000` chars).
  - **NEVER** accepts `santaUid`, `gifteeUid`, `recipientUid`, or `senderRole` from the client.
- **Behavior:**
  - Enforces `caller.isParticipating === true`, `thread.drawId === group.activeDrawId`, `thread.status === "ACTIVE"`, and strict pair participation **first**; any non-participant (including a non-pair or post-draw opted-out group Admin) and any prior-round thread strictly receives **`404 NOT_FOUND`**.
  - Once active-round participation is verified, allowed strictly when `group.status === "DRAWN"` (`409 GROUP_ARCHIVED` if `ARCHIVED`; `409 CONFLICT` if `REDRAW_REQUIRED` / wire status `"PAUSED"`).
  - Enforces per-UID Q&A rate limit (`QA_MESSAGE_RATE_LIMIT_MAX = 30` per `QA_MESSAGE_RATE_LIMIT_WINDOW_MS = 600_000` ms / 10 min -> `429 RATE_LIMITED` with `Retry-After`).
  - Resolves sender role and counterpart strictly server-side, stores message with opaque random `id`, and triggers localized **New Anonymous Q&A Message** email via `NotificationSender` (honoring counterpart's `notificationPrefs.anonymousQa`). When notifying the Secret Santa (`recipientRole: "SANTA"`), `{{gifteeName}}` is formatted via `formatMemberDisplayName(gifteeDisplayName, gifteeAdminLabel)`. When notifying the Giftee (`recipientRole: "GIFTEE"`), email `From`, `Reply-To`, subject, body, and deep link MUST omit all Santa identity fields including `displayName` and `adminLabel` (`PR-7`).
- **Response (`201 Created`):**
  ```json
  {
    "id": "msg_9a8b7c6d5e4f",
    "senderRole": "SANTA",
    "isOwnMessage": true,
    "body": "Do you have any nut allergies?",
    "createdAt": "2026-12-07T20:20:00.000Z"
  }
  ```
- **Status Codes:** `201`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN` *(non-member of group)*, `404 NOT_FOUND` *(unknown thread, prior-round thread, or non-participant including non-pair or post-draw opted-out Admin)*, `409 CONFLICT`, `409 GROUP_ARCHIVED`, `429 RATE_LIMITED`.
- **Secrecy Notes:** Response contains zero UIDs; backend never logs message `body` or `santaUid`.

---

### 3.10 Internal Scheduled Jobs (Non-Public, `PR-8`, `A-7`, `A-15`)

#### `POST /internal/jobs/flush-wishlist-digests`
Internal operational endpoint invoked every 5 minutes by GCP Cloud Scheduler or VPS cron to sweep and deliver due debounced post-draw wishlist update digest emails. Lives strictly outside `/api/v1/*` and Firebase Hosting's public `/api/**` rewrite.
- **Auth / Role (Dual-Mode Fail-Closed):**
  - Accepts `X-Internal-Job-Secret` verified via timing-safe SHA-256 comparison against `INTERNAL_JOB_SECRET`, **OR** `Authorization: Bearer <OIDC-JWT>` verified via Google OIDC token verification against `INTERNAL_JOB_OIDC_AUDIENCE` and `INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` (`INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` is fail-closed required whenever `INTERNAL_JOB_OIDC_AUDIENCE` is configured in production (`NODE_ENV=production`), and optional in `development`/`test` for local testing).
  - **Fail-Closed:** If neither `INTERNAL_JOB_SECRET` nor `INTERNAL_JOB_OIDC_AUDIENCE` is configured, rejects every request with **`503`** (`code: "INTERNAL_ERROR"`, `messageKey: "errors.internalJobAuthNotConfigured"`). If configured and credentials are missing or invalid, rejects with **`401 UNAUTHENTICATED`**.
- **Cache-Control:** **`Cache-Control: no-store`** (mandatory).
- **Request Body:** Accepts either an empty request body with omitted `Content-Type` (e.g., bare `POST` from cron/`curl`) **or** `Content-Type: application/json` with `{}` (treating `undefined`, `null`, or `""` as `{}` before strict empty-object validation; any non-empty or unknown JSON payload returns `400 VALIDATION_ERROR`).
- **Behavior:**
  - Queries `collectionGroup("wishlistDigests")` where `status == "PENDING" && sendAfterAt <= now`, ordered by `sendAfterAt ASC`, capped at `MAX_WISHLIST_DIGEST_SWEEP_BATCH` (`50`).
  - For each candidate digest, runs an individual atomic Firestore transaction reading `wishlistDigests/{digestId}`, `groups/{groupId}`, `members/{santaUid}`, `members/{gifteeUid}`, and `users/{santaUid}`:
    - If missing, `status !== "PENDING"`, or `sendAfterAt > now`: skips without writing (`skippedCount += 1`).
    - If group missing, `group.status !== "DRAWN"`, `group.activeDrawId !== digest.drawId`, Santa or Giftee not participating, or `users/{santaUid}.notificationPrefs.wishlistUpdates === false`: atomically sets `status = "CANCELLED"` (`cancelledCount += 1`).
    - Otherwise: atomically sets `status = "SENT"` (`sentAt = now`, `updatedAt = now`) **before** sending (at-most-once guarantee), then dispatches one localized `WISHLIST_UPDATED` email in Santa's `locale` (`en` fallback) with a hashed non-PII idempotency key (`sentCount += 1` on success, `failedCount += 1` on provider failure).
- **Response (`200 OK`):**
  ```json
  {
    "scannedCount": 3,
    "sentCount": 2,
    "cancelledCount": 1,
    "skippedCount": 0,
    "failedCount": 0
  }
  ```
- **Status Codes:** `200`, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `503` (unconfigured internal job auth).
- **Secrecy Notes:** Outbound digest emails contain **ONLY** `groupName`, formatted `{{gifteeName}}` (`formatMemberDisplayName(gifteeDisplayName, gifteeAdminLabel)`), `changeCount`, and `${APP_BASE_URL}/groups/${encodeURIComponent(groupId)}` — **NEVER** wishlist item titles, URLs, notes, or prices. Logs and idempotency keys NEVER include recipient emails, raw `digestId` (which embeds `gifteeUid`), `gifteeAdminLabel`, or secret headers.

---

## 4. Mandatory Secrecy & API Contract Test Matrix (M2–M7)

Every endpoint implementation in Milestones `M2`–`M7` **MUST** ship with automated HTTP API contract tests (positive and negative) covering the following non-negotiable invariants before merging:

| ID | Milestone | Scope / Endpoint(s) | Actor & Precondition | Expected Status & Code | Mandatory Security / Contract Assertion |
| --- | --- | --- | --- | --- | --- |
| **T-01** | M2 | `GET /api/v1/invites/:token`, `POST /api/v1/invites/code/*`, `GET /api/v1/groups*` | Unauthenticated caller (missing or invalid token) | `401 UNAUTHENTICATED` | Zero group metadata (name, organizer, budget, dates, rules) in response (`A-17`). |
| **T-02** | M2 | `POST /groups`, `GET /invites/:token`, `POST /invites/:token/join`, `POST /invites/code/*` vs. `GET/PATCH /me` | Authenticated Email/Password user with `email_verified: false` | `403 EMAIL_NOT_VERIFIED` on group/invite routes; `200` on `/me` | Unverified accounts cannot create/join groups or preview invite links/codes, but can read verification state and update locale (`PR-1`, `A-12`, `A-17`). |
| **T-03** | M2 | `GET /groups/:groupId`, `PATCH /groups/:groupId`, `DELETE /groups/:groupId` | Verified non-member; verified non-Admin `MEMBER` on Admin routes | `403 FORBIDDEN` (or `404 NOT_FOUND` for non-member) | Zero group details leaked to non-members; `MEMBER` cannot edit, archive, delete, rotate/toggle invites, or remove members. |
| **T-04** | M2 | `GET /groups/:groupId/invite`, `DELETE /groups/:groupId/invite`, `PATCH /groups/:groupId/invite`, `POST /groups/:groupId/invite/rotate`, `POST /invites/:token/join`, `POST /invites/code/preview`, `POST /invites/code/join`, `POST /groups/:groupId/invite/emails` | Admin retrieving/revoking/re-enabling/rotating link & code; existing member re-joining; visitor using rotated/revoked token or code, or malformed code; caller exceeding code rate limits (`10/10m` preview, `5/10m` join) or Admin email cap | `200` (`Cache-Control: no-store` on `GET /invite`, `GET /invites/:token`, `POST /invites/code/preview`); `200` (`alreadyMember: true`); `400 VALIDATION_ERROR`; `404 NOT_FOUND`; `409 INVITE_EMAIL_LIMIT_REACHED`; `429 RATE_LIMITED` (`Retry-After`) | Idempotent re-join creates no duplicate membership; rotated/revoked tokens & codes return `404` immediately; rotate preserves `inviteEnabled`; re-enable after revoke generates fresh token & code (`null` when pausing/resuming existing credentials); invite-code rate limits (`10/10m` preview, `5/10m` join) and email cap (`100`) enforced (`A-17`, `A-18`) with zero raw codes or recipient emails in logs. |
| **T-05** | M3 | `GET/POST/DELETE /groups/:groupId/exclusions` | Verified non-Admin `MEMBER` | `403 FORBIDDEN` | Regular members can never view or mutate exclusion rules (`A-13`). |
| **T-06** | M3 | `POST /groups/:groupId/draw`, `POST /groups/:groupId/redraw` | Group Admin with `< 3` participating members (e.g., 2 members + 1 non-participating Admin); or over-constrained exclusion graph | `422 MIN_PARTICIPANTS_NOT_MET`; `422 DRAW_INFEASIBLE` | Non-participating Admin excluded from participant count (`A-1`, `A-6`); impossible graphs cleanly blocked without mutating group status. |
| **T-07** | M3 | `GET /groups`, `GET /groups/:groupId`, `POST /draw`, `POST /redraw` | Group `ADMIN` and `MEMBER` after draw | `200` / `201` | Responses **NEVER** contain `pairs`, `assignments`, `giftee`, `santaUid`, or `exclusions` (non-eager delivery per `PR-3`). |
| **T-08** | M3 | `POST /groups/:groupId/draw/disclose` | (a) Non-Admin `MEMBER`; (b) Valid `ADMIN` omitting `confirmSpoilSurprise` or passing `false`; (c) Valid `ADMIN` passing `{ confirmSpoilSurprise: true }` | (a) `403 FORBIDDEN`; (b) `400 SPOILER_CONFIRMATION_REQUIRED`; (c) `200 OK` | Confirmed response sets **`Cache-Control: no-store`** and writes privacy-safe `MATCH_GRAPH_DISCLOSED` audit log with zero pair data (`PR-3`, `architecture-guidelines.md` §3.2). |
| **T-09** | M3 | `GET /groups/:groupId/my-assignment` | (a) Participating member in `DRAWN`; (b) Non-participating Admin; (c) Member in `OPEN` or `REDRAW_REQUIRED` | (a) `200 OK`; (b) `404 NOT_FOUND`; (c) `409 CONFLICT` | `200` response sets **`Cache-Control: no-store`** and contains strictly caller's single giftee (zero Santa identity or other pairs). |
| **T-10** | M3 | `PATCH /invite` (`inviteEnabled: true`), `DELETE /members/:uid`, `PATCH /admin-participation`, `POST /leave` | (a) Admin mutating `DRAWN` roster without `confirmRedrawRequired: true`; (b) Admin mutating with `true`; (c) Member calling `/leave` in `DRAWN` or Admin calling `/leave` | (a) `409 CONFLICT`; (b) `200` + `status: "REDRAW_REQUIRED"`; (c) `409 CONFLICT` | Post-draw membership edits require confirmation, transition to `REDRAW_REQUIRED`, cancel all `PENDING` `wishlistDigests` for `activeDrawId`, pause Q&A, and atomically clean up orphaned exclusions (`PR-3`, `PR-4`, `A-7`, `A-9`). |
| **T-11** | M4 | `GET /groups/:groupId/wishlists`, `PUT /groups/:groupId/wishlists/me` | (a) Other member or non-Santa Admin (even post-`disclose`) querying `SANTA_ONLY` wishlist; (b) Non-owner pre-draw or in `REDRAW_REQUIRED`; (c) Assigned Santa in `DRAWN`; (d) Non-participating Admin editing or viewing hidden draft | `SANTA_ONLY` omitted for (a)/(b); returned only for (c); `403 FORBIDDEN` on `PUT` for non-participating Admin | Server strips unauthorized `SANTA_ONLY` wishlists completely; Re-Draw atomically transfers `SANTA_ONLY` access and cancels prior pending debounced digests (`PR-6`, `A-6`, `A-7`). |
| **T-12** | M4 | `GET /qa/threads`, `GET/POST /qa/threads/:threadId/messages` | (a) Giftee reading `asGiftee` thread & messages; (b) Giftee replying; (c) Third-party member, non-pair group `ADMIN`, or post-draw opted-out `ADMIN`; (d) `GET` or `POST` on prior-round thread after Re-Draw; (e) `GET /qa/threads` in `REDRAW_REQUIRED` / `POST` in `REDRAW_REQUIRED` or `ARCHIVED` | (a)/(b) `200`/`201`; (c)/(d) strictly `404 NOT_FOUND`; (e) `200` `{ asSanta: null, asGiftee: null }` on `GET /qa/threads`, `409 CONFLICT` / `409 GROUP_ARCHIVED` on `POST` | All Q&A responses set **`Cache-Control: no-store`**; zero `santaUid`/`email`/`displayName`/`avatarUrl` in Giftee DTOs or outbound email payloads; `threadId` & message `id` are opaque (`PR-7`, `A-4`, `A-6`). |
| **T-13** | M2–M7 | All mutating endpoints when `status === "ARCHIVED"` | Group `ADMIN` and `MEMBER` | `409 GROUP_ARCHIVED` (except `POST /unarchive` & confirmed `DELETE /groups/:groupId`) | Archival enforces strict read-only state reversibly (`A-16`). |
| **T-14** | M2–M7 | All `4xx` / `5xx` responses & backend logger spy | Invalid payloads, auth failures, simulated internal error | Standardized `{ error: { code, messageKey, details? } }` (`Cache-Control: no-store`) | Zero stack traces, zero hardcoded user-facing prose, zero PII/emails/tokens/assignments/Q&A bodies/`avatarStoragePath`/`storagePath`/`adminLabel`/`gifteeAdminLabel`/`missingUids`/raw image bytes/unredacted `/api/v1/avatars/:id` or wishlist photo URLs in responses or logs (`architecture-guidelines.md` §5.3). |
| **T-15** | M5 | `POST /groups/:groupId/invite/emails`, `POST /groups/:groupId/draw`, `POST /groups/:groupId/redraw`, `POST /groups/:groupId/qa/threads/:threadId/messages` | Admin sending invite emails (including undecryptable ciphertext, cap/rate-limit, partial delivery & total transport failure); Admin running draw/redraw with opted-out users & non-participating Admin; Santa/Giftee sending Q&A messages with `anonymousQa` enabled vs. disabled | `200` / `201` (even if `NotificationSender` fails on draw/redraw/Q&A); `409 INVITE_DISABLED` / `INVITE_EMAIL_LIMIT_REACHED`; `429 RATE_LIMITED`; `500` on total invite-email transport failure (with compensating quota refund) | Draw/Re-Draw emails are mandatory (`A-15`), omit non-participating Admin (`A-6`), and contain **ZERO** giftee names/UIDs; Q&A emails honor `anonymousQa`, contain **ZERO** raw message body, and omit **ALL** Santa identity fields when notifying Giftee (`PR-7`); invite emails use Admin locale, refund `inviteEmailCount` on `deliveredCount === 0` (`500`), retain conservative `inviteEmailCount` on partial delivery (`200`), and record only `{ recipientCount }` in audit logs; Pino logs contain zero recipient emails, subjects, HTML/text bodies, or invite credentials. |
| **T-16** | M5 | `POST /internal/jobs/flush-wishlist-digests` | (a) Unconfigured internal auth; (b) Missing/invalid secret or OIDC token; (c) Authorized sweep (both empty-body/no-`Content-Type` `POST` and `Content-Type: application/json` `{}`) with due `PENDING`, future `PENDING`, stale (`REDRAW_REQUIRED`/`ARCHIVED`/superseded `drawId`), opted-out (`wishlistUpdates: false`), and overlapping second sweep | (a) `503`; (b) `401 UNAUTHENTICATED`; (c) `200 OK` (`Cache-Control: no-store`) with exact counts | Fail-closed auth enforced; both empty-body and JSON `{}` requests accepted; stale/opted-out digests atomically `CANCELLED`; due digests atomically claimed `SENT` before send (zero duplicate emails on overlapping sweeps); digest emails contain **ZERO** private wishlist item titles, URLs, notes, or prices; hashed idempotency keys & Pino logs contain zero `gifteeUid`/`digestId`/emails (`A-7`, `PR-6`, `PR-8`). |
| **T-17** | M6 | `PUT /api/v1/me/avatar`, `DELETE /api/v1/me/avatar`, `GET /api/v1/avatars/:avatarId`, `PATCH /api/v1/me` | (a) Unauthenticated upload; (b) Unverified Email/Password user uploading JPEG/PNG/WebP; (c) Unsupported `Content-Type` (`image/svg+xml`, `image/gif`, `application/json`), payload `> 5 MiB`, spoofed/corrupt/pixel-bomb image, rate-limit exhaustion, or unconfigured bucket; (d) Replacing/removing avatar & Firestore failure rollback; (e) Public `GET /avatars/:avatarId` valid UUIDv4 vs. invalid/traversal/missing | (a) `401`; (b) `200 OK` (`Cache-Control: private, no-cache`); (c) `415 UNSUPPORTED_MEDIA_TYPE`, `413 PAYLOAD_TOO_LARGE`, `400 VALIDATION_ERROR`, `429 RATE_LIMITED` (`Retry-After`), `503`; (d) `200 OK` / orphan deleted; (e) `200 OK` `image/webp` (`Cache-Control: public, max-age=31536000, immutable`, `CSP: default-src 'none'; sandbox`) vs. `404 NOT_FOUND` (`Cache-Control: no-store`) | Output is strictly `256×256` WebP with zero EXIF/GPS metadata; zero user UID in object path or URL; internal `avatarStoragePath` is NEVER returned in any API response or written to `members` snapshots or Pino logs; replacement/removal/`PATCH` cleans up prior Storage object; Firestore failure cleans up newly uploaded orphan (`PR-1`, Feature `008`). |
| **T-18** | M6 | `PATCH /api/v1/groups/:groupId/members/:memberUid/label`, `GET /groups/:groupId`, `GET /my-assignment`, `POST /draw/disclose`, `GET /wishlists`, `GET /qa/threads`, `POST /qa/threads/:threadId/messages`, `POST /internal/jobs/flush-wishlist-digests` | (a) Unauthenticated / unverified caller, non-Admin `MEMBER`, or non-member; (b) Group `ADMIN` targeting unknown group/member, `ARCHIVED` group, or invalid `adminLabel` (`> 60` chars, control chars, omitted key, extra `.strict()` key); (c) Group `ADMIN` setting, editing, clearing (`null` / `""` / `"   "`), or self-labeling (participating or non-participating) in `OPEN`, `DRAWN`, and `REDRAW_REQUIRED`; (d) Member updating global `displayName` via `PATCH /me`; (e) Giftee reading `asGiftee` Q&A & receiving Santa Q&A email | (a) `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`; (b) `404 NOT_FOUND`, `409 GROUP_ARCHIVED`, `400 VALIDATION_ERROR` (`errors.memberAdminLabelInvalid` / `errors.validationFailed`); (c) `200 OK` (`Cache-Control: no-store`); (d) `200 OK`; (e) `200` / `201` | Mutates strictly `members/{memberUid}` without changing `group.status`, `activeDrawId`, `drawCount`, exclusions, wishlists, Q&A, or digests and sends zero emails; idempotent no-op writes zero redundant audit events; `MEMBER_LABEL_UPDATED` audit metadata records strictly `{ hasLabel: boolean }` (zero label text); global profile fan-out preserves `adminLabel`; `adminLabel` propagates to `GroupMember`, `GifteeSummary`, `MatchGraphMember`, `WishlistOwnerSummary`, and Santa-recipient wishlist/Q&A emails while `asGiftee` DTOs, Giftee Q&A emails, draw/redraw emails, invite previews, and Pino logs contain **ZERO** Santa `adminLabel` or unredacted `adminLabel`/`gifteeAdminLabel` (`PR-2`–`PR-8`, `A-6`, `A-12`, `A-16`, Feature `009`). |
| **T-19** | M7 | `GET /groups/:groupId`, `GET /wishlists`, `GET /my-assignment`, `PUT /wishlists/me`, `POST /groups/:groupId/wishlists/reminders` | (a) Non-Admin `MEMBER` vs. `ADMIN` fetching `GET /groups/:groupId`; (b) Participating member publishing `items: []` with no existing items vs. removing last item from existing wishlist (with active `PENDING` digest); (c) Legacy 0-item wishlist document read via `GET /wishlists`, `GET /my-assignment`, `GET /groups/:groupId`; (d) Non-Admin calling `POST /wishlists/reminders`; (e) Admin sending reminders in `ARCHIVED`, with `0` missing wishlists, within 24h cooldown, exceeding `5/10m` rate limit, or experiencing `0` delivered transport failure | (a) `200 OK` (`hasWishlist: null` and `wishlistReminder: null` for `MEMBER`; boolean `hasWishlist` on participating members and `wishlistReminder` for `ADMIN`); (b) `400 VALIDATION_ERROR` (`errors.wishlistEmptyNotAllowed`) vs. `200 OK` (deletes doc + cancels `PENDING` digest); (c) treated uniformly as no wishlist (`null` / `hasWishlist: false`); (d) `403 FORBIDDEN`; (e) `409 GROUP_ARCHIVED`, `200 OK` no-op (cooldown untouched), `429 WISHLIST_REMINDER_COOLDOWN` (`Retry-After` + `details.nextAvailableAt`), `429 RATE_LIMITED`, `500 INTERNAL_ERROR` (`errors.wishlistReminderDeliveryFailed`, rollback restores cooldown) | `hasWishlist` never leaks `SANTA_ONLY` vs. `EVERYONE`, item count, or contents and stays `null` for non-Admins and non-participating members; reminder dispatch uses `Cache-Control: no-store`, records strictly `{ recipientCount }` in `WISHLIST_REMINDER_SENT` audit metadata, and logs zero recipient emails or UIDs (Feature `010`). |
| **T-20** | M7 | `POST /wishlists/me/items/:itemId/photos`, `DELETE /wishlists/me/items/:itemId/photos/:photoId`, `GET /wishlists/:ownerUid/photos/:photoId`, `PUT /wishlists/me`, `POST /leave`, `DELETE /members/:memberUid`, `DELETE /groups/:groupId` | (a) Unauthenticated/unverified caller or non-member; (b) Unsupported MIME, `> 10 MiB`, corrupt/pixel-bomb image, `> 10` photos on item, unknown `photoIds` (`errors.wishlistPhotoNotFound`) or duplicate `photoIds` (`errors.wishlistPhotoDuplicateId`) on `PUT`, invalid `groupId`/`ownerUid` on `GET`, rate limit `> 60/10m`, unconfigured bucket, or `ARCHIVED` group; (c) Non-Santa member or non-Santa Admin (even post-`disclose`) reading `SANTA_ONLY` photo, invalid `photoId` on `GET`, or anyone reading opted-out Admin's photo; (d) Authorized owner / assigned Santa / `EVERYONE` member reading photo; (e) Photo delete, `PUT` drop/unpublish, member leave/remove, group delete, and upload Firestore-tx failure | (a) `401 UNAUTHENTICATED`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN`; (b) `415`, `413`, `400`, `400`, `400`, `400`, `429` (`Retry-After`), `503`, `409 GROUP_ARCHIVED`; (c) `404 NOT_FOUND` (`Cache-Control: no-store`); (d) `200 OK` `image/webp` (`Cache-Control: private, no-store`, `CSP: default-src 'none'; sandbox`); (e) `200`/`204` + GCS object/prefix cleanup & orphan rollback | Normalized WebP preserves aspect ratio (`<= WISHLIST_PHOTO_MAX_DIMENSION_PX` = `1600px` long edge, quality `80`) with zero EXIF/GPS metadata; internal `storagePath` is never returned or logged; `SANTA_ONLY` photos have zero Admin bypass; upload/delete in `DRAWN` groups debounce `wishlistDigests`; Admin opt-out preserves photos privately while denying reads (Feature `011`). |
