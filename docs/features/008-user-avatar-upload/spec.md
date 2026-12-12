# Feature Specification: 008 — User Profile Avatar Upload & Management

- **Status:** Implemented
- **Related Product Requirements:** `PR-1`, `PR-8`, `A-5`, `A-12` (from [docs/product/requirements.md](../../product/requirements.md))
- **Target Milestone:** `M6` *(Post-v1 Enhancement)*
- **Technical Plan:** [plan.md](plan.md)

## 1. Problem Statement & User Value

When participants sign in with Google, **Secret Santa (`ssanta`)** automatically populates their profile avatar from their Google account photo on first login. Participants who register with **Email/Password**, however, have had no in-app way to upload a profile photo and are restricted to the deterministic Festive Initials fallback badge — and Google Sign-In users have had no way to upload a custom holiday photo or clear their Google photo to revert to initials.

Feature `008` gives **all authenticated users** (both Email/Password and Google Sign-In, whether or not email verification is complete) a fast, privacy-first, mobile-friendly way to upload, replace, or remove their profile avatar directly from `/profile`:

1. **Direct Upload & Replace (`PUT /api/v1/me/avatar`):** Users pick a JPEG, PNG, or WebP photo up to **5 MiB** from desktop or mobile devices. The backend validates the real decoded image bytes (never trusting client `Content-Type`), rejects pixel bombs and unsafe formats (SVG, GIF, HTML, polyglots), applies EXIF auto-orientation, center-crops and resizes to a uniform **`256×256` px WebP** (`~8–25 KB`), strips **all** EXIF/GPS/camera metadata, and stores the normalized image in a private Cloud Storage bucket under an unguessable random UUIDv4 object key (`avatars/{avatarId}.webp` — zero user UID in the path or URL).
2. **Instant Cross-Group Propagation:** Uploading, replacing, or removing an avatar immediately updates `users/{uid}` and fans out `avatarUrlSnapshot` across all of the user's `groups/{groupId}/members/{uid}` records so the new photo (or Festive Initials badge) appears consistently on `/profile`, group member rosters, Secret Santa assignment reveal cards, and wishlist owner summaries.
3. **One-Click Removal & Clean Fallback (`DELETE /api/v1/me/avatar`):** Any user with a profile photo (uploaded or Google-sourced) can remove it to revert cleanly to the deterministic Festive Initials badge (`avatarUrl: null`), with server-side best-effort deletion of any previously stored Cloud Storage avatar object.
4. **Domain-Portable, Edge-Cacheable Serving (`GET /api/v1/avatars/:avatarId`):** Uploaded avatars are served under a clean same-origin path (`/api/v1/avatars/{uuid-v4}`) with strict sandboxed headers and `Cache-Control: public, max-age=31536000, immutable` so native `<img src>` works across desktop/mobile browsers without auth-header workarounds and Firebase Hosting's CDN caches avatars at the edge.

## 2. User Stories

- As an **Email/Password participant**, I want to upload a profile photo from my computer or phone on `/profile` so that my friends and coworkers recognize me alongside Google Sign-In members in our gift exchange groups.
- As a **Google Sign-In participant**, I want to replace my Google profile picture with a custom photo (or remove my photo completely to show my Festive Initials) so that I control how I appear in **Secret Santa**.
- As a **privacy-conscious participant**, I want the server to strip EXIF/GPS camera metadata from my uploaded photo and never embed my user ID or email in the avatar URL so that uploading a photo from my phone never leaks my location or account identifier.
- As a **group member or Secret Santa**, I want to see everyone's uploaded profile photos (and clean initials fallbacks when removed or unavailable) consistently across `/profile`, the group member roster, and my assigned giftee reveal card.

## 3. Functional Requirements & Acceptance Criteria

- [x] **AC-1 (Domain-Portable `AvatarUrlSchema` & Shared Contracts):**
  - `@ssanta/shared` defines `AvatarUrlSchema` accepting **EITHER**:
    1. A valid `https://` URL (`1..MAX_AVATAR_URL_LENGTH` = `2048` chars, zero unsafe schemes) for Google Sign-In profile photos, **OR**
    2. A clean same-origin uploaded avatar path matching canonical lowercase UUIDv4: `/^\/api\/v1\/avatars\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/`.
  - `UserProfileSchema`, `GroupMemberSchema`, `GifteeSummarySchema`, `WishlistOwnerSummarySchema`, and web `<UserAvatar>` all validate `avatarUrl` using `AvatarUrlSchema.nullable()`.
  - `UpdateProfileRequestSchema` (`PATCH /api/v1/me`) continues to accept only `HttpsUrlSchema.nullable()` (valid `https://` URL or `null` / empty string normalized to `null`) so callers cannot inject arbitrary `/api/v1/avatars/:uuid` paths via `PATCH /api/v1/me`; uploaded avatar paths are assigned exclusively by `PUT /api/v1/me/avatar`.
  - `@ssanta/shared` adds canonical error codes `PAYLOAD_TOO_LARGE` (`413`) and `UNSUPPORTED_MEDIA_TYPE` (`415`) plus `AvatarMutationResponseSchema` (`{ profile: UserProfile }`).

- [x] **AC-2 (Avatar Upload & Server-Side Normalization — `PUT /api/v1/me/avatar`):**
  - Enforces strict pre-buffering request gating so unauthenticated, unconfigured, malformed, oversized, or rate-limited requests **never** buffer `5 MiB` into memory and rejected pre-flight requests **never** burn rate-limit quota:
    1. **`onRequest` Authentication:** Requires a valid Firebase Auth ID token (`401 UNAUTHENTICATED` if missing/invalid/expired); **`email_verified` is NOT required** (matching `GET /api/v1/me` and `PATCH /api/v1/me` per `PR-1` / `A-12`).
    2. **`preParsing` Storage Availability:** If `FIREBASE_STORAGE_BUCKET` (or injected `AvatarStorage`) is not configured, fails closed with **`503`** (`code: 'INTERNAL_ERROR'`, `messageKey: 'errors.avatarStorageNotConfigured'`).
    3. **`preParsing` Explicit `Content-Type` Allowlist:** Parses the `Content-Type` header explicitly (stripping optional `; parameters`, case-insensitive base media type must be strictly `image/jpeg`, `image/png`, or `image/webp`). Missing, empty, malformed, or unsupported `Content-Type` (e.g., `image/svg+xml`, `image/gif`, `application/json`, `multipart/form-data`, `text/html`) returns **`415 UNSUPPORTED_MEDIA_TYPE`** (`messageKey: 'errors.avatarUnsupportedType'`), preventing Fastify 5's empty-body content-type-parser bypass.
    4. **`preParsing` Explicit `Content-Length` Ceiling:** If `Content-Length` is present and exceeds **`MAX_AVATAR_UPLOAD_BYTES` (`5 * 1024 * 1024` = 5 MiB)**, rejects immediately with **`413 PAYLOAD_TOO_LARGE`** (`messageKey: 'errors.avatarTooLarge'`). Chunked/streaming bodies without `Content-Length` remain bounded at `5 MiB` by the route-scoped parser (`bodyLimit: MAX_AVATAR_UPLOAD_BYTES`).
    5. **`preParsing` Per-UID Rate Limit:** Consumes one token from the per-UID sliding-window rate limiter of **`10` uploads per `10` minutes** (`AVATAR_UPLOAD_RATE_LIMIT_MAX = 10`, `AVATAR_UPLOAD_RATE_LIMIT_WINDOW_MS = 600_000`) **before** buffering the body, returning **`429 RATE_LIMITED`** with `Retry-After` header and `details.retryAfterSeconds` when exceeded.
  - Processes the buffered raw bytes server-side via `sharp` (configured with `sharp.cache(false)` and `sharp.concurrency(1)` for Alpine/musl `512Mi` Cloud Run safety, plus a defense-in-depth `Buffer.isBuffer(request.body)` guard in the handler):
    - Rejects empty (`0`-byte) payloads, corrupt/truncated files, polyglots, and spoofed `Content-Type` payloads whose real decoded format is not `jpeg`, `png`, or `webp` (blocking SVG, GIF, TIFF, HTML, text) with **`400 VALIDATION_ERROR`** (`messageKey: 'errors.avatarInvalidImage'`).
    - Enforces a pixel-bomb ceiling of **`AVATAR_MAX_INPUT_PIXELS` (`4096 * 4096 = 16_777_216`)**, rejecting oversized pixel dimensions with **`400 VALIDATION_ERROR`** (`messageKey: 'errors.avatarInvalidImage'`).
    - Applies EXIF auto-orientation (`.rotate()`), center-crops & resizes to **`256×256` px** (`AVATAR_OUTPUT_SIZE_PX = 256`, `fit: 'cover'`, `position: 'centre'`), encodes as **WebP** (`AVATAR_OUTPUT_WEBP_QUALITY = 82`), and strips **all** EXIF/GPS/ICC/camera metadata.
  - Auto-bootstraps `users/{uid}` if the user uploads directly before first `GET /api/v1/me`.
  - Generates a fresh lowercase UUIDv4 `avatarId`, stores the normalized WebP at private Cloud Storage path **`avatars/{avatarId}.webp`** (zero user UID in path or URL), **uploads the new object FIRST**, then updates `users/{uid}` (`avatarUrl: "/api/v1/avatars/{avatarId}"`, `avatarStoragePath: "avatars/{avatarId}.webp"`) and fans out `avatarUrlSnapshot` across all `collectionGroup('members')` docs via chunked `WriteBatch` commits (`<= 500` ops/batch).
  - **Orphan & Replacement Cleanup:**
    - If the Firestore update fails after uploading the new object, best-effort deletes the newly uploaded orphaned object before propagating the error.
    - If replacing a prior uploaded avatar (`previousStoragePath !== null`), best-effort deletes `previousStoragePath` after Firestore commits without failing the `200 OK` response.
  - Emits `Cache-Control: private, no-cache` (plus global `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`) and returns **`200 OK`** `{ profile: UserProfile }` — **never** exposing internal `avatarStoragePath` in any API response.

- [x] **AC-3 (Avatar Removal & `PATCH /api/v1/me` Storage Cleanup — `DELETE /api/v1/me/avatar`):**
  - Requires a valid Firebase Auth ID token (`401 UNAUTHENTICATED`); **`email_verified` is NOT required**.
  - Idempotently clears `avatarUrl: null` and `avatarStoragePath: null` on `users/{uid}`, fans out `avatarUrlSnapshot: null` to all of the user's `members` documents when `avatarUrl` changed, and best-effort deletes any prior `avatarStoragePath` object from Cloud Storage (succeeding even when `FIREBASE_STORAGE_BUCKET` is not configured if the user had only a Google `https://` photo or `null`).
  - Calling `DELETE /api/v1/me/avatar` when `avatarUrl` is already `null` succeeds idempotently with `200 OK` `{ profile: UserProfile }`.
  - Emits `Cache-Control: private, no-cache` and returns **`200 OK`** `{ profile: UserProfile }`.
  - Updating `avatarUrl` via `PATCH /api/v1/me` (either clearing to `null` or setting a different `https://` URL) also clears `avatarStoragePath: null` and best-effort deletes any prior `avatarStoragePath` object so orphaned Cloud Storage objects never accumulate.

- [x] **AC-4 (Public Edge-Cacheable Avatar Serving — `GET /api/v1/avatars/:avatarId`):**
  - Public endpoint (no `Authorization` header required so standard `<img src="/api/v1/avatars/{avatarId}">` works natively and Firebase Hosting CDN caches responses).
  - Strictly validates `:avatarId` against untrimmed canonical lowercase UUIDv4 (`/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/`). Any invalid format (path traversal `../`, leading/trailing whitespace, uppercase characters, `.webp` suffix, non-UUIDv4) returns **`404 NOT_FOUND`** without touching storage.
  - If `AvatarStorage` is not configured or `avatars/{avatarId}.webp` does not exist, returns **`404 NOT_FOUND`** (standard JSON error envelope with explicit `Cache-Control: no-store`; all `4xx`/`5xx` error responses emit `Cache-Control: no-store` and are **never** cached as `immutable`).
  - On hit, returns **`200 OK`** raw `image/webp` bytes with mandatory headers:
    - `Content-Type: image/webp`
    - `Cache-Control: public, max-age=31536000, immutable`
    - `Content-Security-Policy: default-src 'none'; sandbox`
    - `X-Content-Type-Options: nosniff`
    - `Referrer-Policy: no-referrer`

- [x] **AC-5 (Shared `<UserAvatar>` Component Across `web/`):**
  - Consolidates the three duplicated avatar renderers (`ProfileAvatarPreview`, `GroupMemberList`'s `MemberAvatar`, and `MyAssignmentCard`'s `GifteeAvatar`) into a single reusable `web/src/ui/UserAvatar.tsx` component supporting size variants (`sm` / `md` / `lg`) and optional accent ring styling.
  - Validates `avatarUrl` via `AvatarUrlSchema.safeParse(url).success` (supporting both `https://` Google photos and `/api/v1/avatars/{uuid}` paths), keeps `referrerPolicy="no-referrer"`, and falls back automatically to deterministic Festive Initials (`deriveInitials`) whenever `avatarUrl` is `null`, invalid, or triggers `onError`.

- [x] **AC-6 (Profile Page Upload, Replace & Remove UX):**
  - `/profile` renders `<UserAvatar size="lg" />` alongside accessible avatar controls:
    - Hidden `<input type="file" accept="image/jpeg,image/png,image/webp">` triggered by a localized button (**"Upload photo"** when `avatarUrl === null`, **"Change photo"** when a photo is set) with `>= 48px` (`min-h-12`) mobile touch targets.
    - Localized **"Remove photo"** button (`>= 48px` mobile touch target) shown strictly whenever `profile.avatarUrl !== null`.
    - Localized helper hint stating accepted formats (JPEG, PNG, WebP) and max size (`5 MB`).
  - Client-side pre-flight validation checks MIME type (`image/jpeg`, `image/png`, `image/webp`) and file size (`0 < size <= 5 MiB`) before issuing a network call, displaying localized `en`/`ru` inline alerts (`role="alert"`) on violation.
  - Resets the file input value after selection so selecting the same file again after an error or removal still fires `onChange`.
  - Independent busy (`uploading` / `removing`), status (`role="status"`), and error (`role="alert"`) state with a synchronous in-flight ref guard (preventing double-submits) and unmount/UID-switch safety.
  - Immediately updates `AuthContext.profile` on upload or removal **without discarding unsaved display name, language, or notification preference edits** in the `/profile` form.
  - Works identically on compact mobile (`< 600px`), medium (`600px–839px`), and expanded desktop (`>= 840px`) viewports in both `en` and `ru`.

## 4. UX & Interaction States

- **Default / Loaded State:**
  - When `profile.avatarUrl === null`: displays the `64×64` Festive Initials circle, an **"Upload photo"** button (`min-h-12`), and the localized format/size hint (`JPEG, PNG, or WebP, up to 5 MB`). The **"Remove photo"** button is hidden.
  - When `profile.avatarUrl !== null` (either Google `https://` URL or uploaded `/api/v1/avatars/{uuid}`): displays the `64×64` rounded photo preview (with automatic initials fallback if image loading fails), a **"Change photo"** button, and a **"Remove photo"** button — laid out side-by-side cleanly on desktop and wrapped gracefully with full `>= 48px` tap targets on compact mobile screens.
- **Loading / In-Flight State:**
  - While uploading (`PUT /api/v1/me/avatar`): both avatar action buttons are disabled, the primary button label switches to **"Uploading..."** (`profile.avatarUploadingButton`), and any prior error/success notice clears.
  - While removing (`DELETE /api/v1/me/avatar`): both avatar action buttons are disabled and the remove button label switches to **"Removing..."** (`profile.avatarRemovingButton`).
  - The text profile form (`displayName`, `locale`, notification toggles) remains intact and preserves unsaved edits across avatar upload/removal.
- **Success State:**
  - Immediately replaces the preview image (with the fresh `/api/v1/avatars/{newUuid}` URL, bypassing any stale browser cache automatically because every upload mints a new UUIDv4) or reverts to Festive Initials, and displays a polite localized status notice (`role="status"`, `aria-live="polite"`): `profile.avatarUploadedNotice` or `profile.avatarRemovedNotice`.
- **Error State:**
  - Client-side validation error (wrong MIME type, empty file, or `> 5 MiB`) or server error (`413`, `415`, `400`, `429`, `503`, `500`, timeout, or network failure) displays a localized `role="alert"` inline message without disturbing the existing avatar or unsaved profile form edits.
- **Edge Cases:**
  - **Unverified Email/Password user:** Allowed to upload/replace/remove their avatar on `/profile` immediately (matching `/api/v1/me` auth tier).
  - **Re-selecting the same filename:** Clearing `input.value = ''` after reading `files[0]` ensures retrying the same file always triggers `onChange`.
  - **Replacing a Google Sign-In photo:** Uploading replaces `avatarUrl` with `/api/v1/avatars/{uuid}` and sets `avatarStoragePath`; `previousStoragePath` was `null`, so no Storage delete is attempted. Removing a Google Sign-In photo sets `avatarUrl: null` cleanly without needing Cloud Storage deletion.
  - **Rapid double-click / concurrent action:** Synchronous `inFlightRef` ignores duplicate triggers while an upload or removal is in progress.
  - **Component unmount or sign-out mid-upload:** Unmount guard prevents stale React state updates, and `AuthContext`'s `refs.current.sessionUser?.uid === profile.uid` check prevents cross-account state contamination.
  - **Legacy pre-Feature-008 Firestore `users/{uid}` documents:** Missing `avatarStoragePath` field defaults cleanly to `null` at read time with zero migration required.

## 5. Privacy & Security Requirements

- **Assignment Secrecy:** Feature `008` does not read or expose Secret Santa assignments or draw graphs. `GET /api/v1/groups/:groupId/my-assignment` continues to expose only the caller's own assigned giftee's `avatarUrl` (now supporting `/api/v1/avatars/{uuid}`), with `Cache-Control: no-store`.
- **Admin Match-Graph Access Control:** Unaffected; match-graph disclosure (`POST /api/v1/groups/:groupId/draw/disclose`) remains strictly gated behind explicit server-checked confirmation (`confirmSpoilSurprise: true`) and never includes avatars.
- **Anonymity Guarantees (`PR-7`):** Anonymous Q&A (`GET /api/v1/groups/:groupId/qa/threads` `asGiftee` and `GET/POST .../messages`) continues to strip **all** Secret Santa identity fields — including `avatarUrl` — so uploading an avatar can **never** unmask a Secret Santa to their giftee.
- **Image Privacy & Metadata Stripping:** Every uploaded image is decoded and re-encoded server-side as a `256×256` WebP via `sharp` without `.keepMetadata()`, stripping EXIF camera make/model, GPS coordinates, timestamps, and embedded thumbnails.
- **Unguessable, UID-Free Object Keys & Private Bucket:**
  - Storage objects live at `avatars/{uuid-v4}.webp` — **never** containing `uid`, `email`, or `displayName`, preventing account enumeration or correlation from public avatar URLs.
  - The Cloud Storage bucket is configured with **uniform bucket-level access** and **public access prevention enforced**, with `roles/storage.objectAdmin` granted strictly to the backend service account (`ssanta-backend-sa`). Direct unauthenticated bucket URLs are blocked; all reads flow through `GET /api/v1/avatars/:avatarId` with strict UUIDv4 validation and sandboxed headers (`Content-Security-Policy: default-src 'none'; sandbox`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`).
  - Internal `avatarStoragePath` on `users/{uid}` is **never** returned in any HTTP response and is added to Pino's `SENSITIVE_LOG_FIELDS` redaction list.
- **Upload Hardening (Anti-XSS / Anti-DoS / Anti-Polyglot):**
  - Blocks `image/svg+xml`, `image/gif`, HTML, and mismatched-header files via explicit `preParsing` `Content-Type` allowlist validation (stripping `; parameters` and closing Fastify 5's empty-body bypass, `415`), Fastify route-scoped parser enforcement, and `sharp` real-format verification (`400`).
  - Enforces strict pre-buffering gates in order: `onRequest` Firebase Auth (`401`) → `preParsing` storage availability (`503`) → `preParsing` `Content-Type` (`415`) → `preParsing` `Content-Length <= 5 MiB` (`413`) → `preParsing` per-UID rate limit (`10` / `10 min`, `429` + `Retry-After`) before buffering, plus `bodyLimit: 5 MiB` for chunked bodies and `AVATAR_MAX_INPUT_PIXELS` (`4096×4096`) pixel-bomb limits in `sharp`.
- **Logging & Error Redaction:** Zero raw image bytes, emails, UIDs (except existing operational metadata where already non-PII), `avatarUrl`, `avatarUrlSnapshot`, `avatarStoragePath`, or unredacted `/api/v1/avatars/:avatarId` paths (`req.url` redacted to `/api/v1/avatars/[REDACTED]`) are ever logged or returned in error payloads.
- **Ad-Free & Tracking-Free Compliance:** Zero third-party CDNs, external image-hosting SaaS, behavioral analytics SDKs, or tracking pixels are introduced.

## 6. Internationalization (i18n) & Notifications Impact

- **User-Facing Strings (`web/`, via `shared/src/i18n/locales/{en,ru}.json`):**
  - New `profile.*` keys (both `en` and `ru`, zero hardcoded prose):
    - `profile.avatarUploadButton` (`"Upload photo"` / `"Загрузить фото"`)
    - `profile.avatarChangeButton` (`"Change photo"` / `"Изменить фото"`)
    - `profile.avatarRemoveButton` (`"Remove photo"` / `"Удалить фото"`)
    - `profile.avatarUploadingButton` (`"Uploading..."` / `"Загрузка..."`)
    - `profile.avatarRemovingButton` (`"Removing..."` / `"Удаление..."`)
    - `profile.avatarUploadHint` (`"JPEG, PNG, or WebP, up to 5 MB."` / `"JPEG, PNG или WebP, до 5 МБ."`)
    - `profile.avatarUploadedNotice` (`"Profile photo updated."` / `"Фото профиля обновлено."`)
    - `profile.avatarRemovedNotice` (`"Profile photo removed."` / `"Фото профиля удалено."`)
  - New `errors.*` keys (both `en` and `ru`):
    - `errors.avatarTooLarge` (`"Image must be 5 MB or smaller."` / `"Размер изображения не должен превышать 5 МБ."`)
    - `errors.avatarUnsupportedType` (`"Please choose a JPEG, PNG, or WebP image."` / `"Выберите изображение в формате JPEG, PNG или WebP."`)
    - `errors.avatarInvalidImage` (`"This image could not be processed. Please choose a valid JPEG, PNG, or WebP photo."` / `"Не удалось обработать изображение. Выберите корректное фото в формате JPEG, PNG или WebP."`)
    - `errors.avatarStorageNotConfigured` (`"Profile photo uploads are temporarily unavailable."` / `"Загрузка фото профиля временно недоступна."`)
    - `errors.payloadTooLarge` (`"The uploaded payload is too large."` / `"Размер отправляемых данных слишком велик."`)
    - `errors.unsupportedMediaType` (`"Unsupported media type."` / `"Неподдерживаемый формат данных."`)
- **Email Notifications (`backend/`):** None. Uploading or removing a profile avatar does not trigger any transactional email.
- **Locale & Formatting:** No currency/date formatting changes; all avatar button labels, hints, status notices, and validation/API error messages adapt dynamically to the user's active locale (`en` or `ru`).

## 7. Documented Assumptions & Rationale

- **Assumption 1 (Raw Binary `PUT` Body Instead of `multipart/form-data`):** `PUT /api/v1/me/avatar` accepts raw image bytes with `Content-Type: image/jpeg | image/png | image/webp` parsed via Fastify's built-in `addContentTypeParser` rather than adding `@fastify/multipart`.
  - *Rationale:* A single-file avatar upload needs zero extra form fields; using Fastify's native route-scoped binary buffer parser eliminates an external dependency, isolates the `5 MiB` body limit strictly to `PUT /api/v1/me/avatar`, and keeps client uploads trivial (`fetch(..., { method: 'PUT', headers: { 'Content-Type': contentType }, body: file })`).
- **Assumption 2 (Public Capability URL by Unguessable UUIDv4 vs. Authenticated Blob Fetch):** `GET /api/v1/avatars/:avatarId` is publicly readable without an `Authorization` header, relying on 122 bits of UUIDv4 entropy and zero UID/PII in the URL.
  - *Rationale:* Browsers cannot attach `Authorization: Bearer <token>` headers to standard `<img src>` tags. Serving immutable UUIDv4 paths under `/api/v1/avatars/:avatarId` lets native `<img>` work seamlessly across web and future mobile clients, enables Firebase Hosting global CDN caching (`max-age=31536000, immutable`), and keeps the underlying Cloud Storage bucket 100% private.
- **Assumption 3 (Strict Lowercase Canonical UUIDv4 on `AvatarUrlSchema` & `:avatarId`):** Both `AvatarUrlSchema` and `GET /api/v1/avatars/:avatarId` accept strictly lowercase canonical UUIDv4 strings matching `crypto.randomUUID()` output.
  - *Rationale:* Cloud Storage object names are case-sensitive (`avatars/{avatarId}.webp`), and rejecting mixed/uppercase variants avoids CDN cache-key fragmentation while matching every server-minted ID identically.
- **Assumption 4 (Center-Crop `256×256` Automatic Normalization Without an Interactive Crop Modal in v1):** Server-side `sharp` automatically EXIF-orients and center-crops uploaded photos to `256×256` WebP (`quality: 82`).
  - *Rationale:* Automatic center-crop covers 95%+ of profile portrait uploads with minimal mobile friction and keeps bundle size tiny (zero client-side canvas/cropper library). Interactive client-side pan/zoom cropping can be layered on later without changing the backend API contract.
- **Assumption 5 (Animated WebP Flattening to First Frame):** Passing `animated: false` (sharp's default) decodes frame 0 of an uploaded WebP into a static `256×256` WebP avatar.
  - *Rationale:* Prevents multi-frame memory spikes and distracting animated avatars while gracefully accepting valid WebP photos exported from phones or browsers.
- **Assumption 6 (`PATCH /api/v1/me` Keeps `HttpsUrlSchema.nullable()`):** `PATCH /api/v1/me` continues accepting only `https://` URLs or `null` (not arbitrary `/api/v1/avatars/:uuid` paths), while clearing `avatarStoragePath` and cleaning up any prior Cloud Storage object whenever `avatarUrl` is supplied in the patch.
  - *Rationale:* Uploaded avatar URLs are owned and assigned exclusively by `PUT /api/v1/me/avatar`. Restricting `PATCH /api/v1/me` prevents any client from pointing their profile at another user's `/api/v1/avatars/:uuid` path while preserving full backwards compatibility with `PATCH /api/v1/me { avatarUrl: null }`.

## 8. Out of Scope (Non-Goals)

- Interactive client-side crop/zoom/rotate editor UI (may be added in a future enhancement without API changes).
- Animated avatars (GIF or animated WebP playback) or SVG avatars.
- Direct browser-to-GCS signed URL uploads or Firebase Client Storage SDK integration (`web/` stays strictly on `firebase/auth` + `/api/v1/*`).
- Group cover images, wishlist item photo uploads, or Q&A image attachments.
- Full user account deletion / GDPR bulk export flows (tracked separately).
