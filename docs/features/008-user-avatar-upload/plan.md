# Technical Plan: 008 — User Profile Avatar Upload & Management

- **Status:** Implemented
- **Product Specification:** [spec.md](spec.md)
- **Affected Packages:** `shared`, `backend`, `web`, `infra` *(Cloud Firestore default-deny `firebase/firestore.rules` and `firebase/firestore.indexes.json` require zero changes — the existing `members` `COLLECTION_GROUP` single-field `uid ASC` override already supports avatar snapshot fan-out, and Cloud Storage is private IAM-only via `firebase-admin/storage` with zero client Storage SDK)*

## 1. Architecture & Design Summary

Feature `008` introduces end-to-end profile avatar upload, replacement, removal, and CDN-cached serving across `@ssanta/shared`, `@ssanta/backend`, `@ssanta/web`, and `infra/`, strictly honoring Clean Architecture inward layer boundaries ([architecture-guidelines.md](../../architecture/architecture-guidelines.md)), Pragmatic SOLID & zero God Objects ([engineering-principles.md](../../architecture/engineering-principles.md)), `< 100` physical lines per function, `< 750` hand-written changed lines per PR, and privacy/secrecy-by-design invariants ([api-contract.md](../../architecture/api-contract.md), [data-model.md](../../architecture/data-model.md)).

```mermaid
flowchart TB
    subgraph Shared["@ssanta/shared (Pure Contracts, Validation, Constants & i18n)"]
        AvatarContract["contracts/profile.ts (AvatarUrlSchema, AvatarMutationResponseSchema)"]
        CommonErrors["contracts/common.ts (PAYLOAD_TOO_LARGE, UNSUPPORTED_MEDIA_TYPE)"]
        Constants["domain/constants.ts (MAX_AVATAR_UPLOAD_BYTES, AVATAR_OUTPUT_SIZE_PX, rate limits)"]
        Locales["i18n/locales/{en,ru}.json (profile.avatar*, errors.avatar*)"]
    end

    subgraph Web["@ssanta/web (React 19 + Tailwind v4 — firebase/auth ONLY)"]
        UserAvatarUI["ui/UserAvatar.tsx (shared sm/md/lg avatar + initials fallback)"]
        ProfileControls["ui/ProfileAvatarControls.tsx (inside ProfilePage.tsx)"]
        AvatarHook["state/use-avatar-upload.ts + AuthContext.tsx"]
        WebAdapters["adapters/http-client.ts (authenticatedBinaryRequest) + api-client.ts"]
    end

    subgraph Backend["@ssanta/backend (Fastify 5 + sharp + firebase-admin)"]
        AvatarRoutes["http/avatar-route.ts (scoped PUT /me/avatar, DELETE /me/avatar, public GET /avatars/:avatarId)"]
        MeRoute["http/me-route.ts + error-mapper.ts (413/415 mapping)"]
        AppLayer["application/avatar-use-cases.ts + update-user-profile.ts (orphan cleanup)"]
        Ports["ports/{avatar-storage,avatar-image-processor,user-profile-repository}.ts"]
        Adapters["adapters/{gcs-avatar-storage,sharp-avatar-processor,firestore-user-profile-repository}.ts"]
    end

    subgraph Infra["Firebase Hosting CDN, Cloud Firestore & Private Cloud Storage"]
        Hosting["Firebase Hosting (/api/** rewrite + CDN edge cache for immutable WebP)"]
        Firestore["Cloud Firestore (users/{uid} + chunked members avatarUrlSnapshot fan-out)"]
        GCS["Private GCS Bucket (avatars/{uuid-v4}.webp — uniform IAM, no public access)"]
    end

    UserAvatarUI --> Shared
    ProfileControls --> UserAvatarUI
    AvatarHook --> WebAdapters
    WebAdapters -->|"PUT binary / DELETE JSON + Bearer Token"| Hosting
    UserAvatarUI -->|"GET /api/v1/avatars/{uuid} (img src)"| Hosting
    Hosting -->|"/api/v1/*"| AvatarRoutes

    AvatarRoutes --> AppLayer
    MeRoute --> AppLayer
    AppLayer --> Ports
    Adapters -.->|"implements"| Ports
    Adapters --> Firestore
    Adapters --> GCS
```

### Key Architectural & Boundary Decisions

- **Route-Scoped Fastify Encapsulation & Ordered Pre-Buffering Gates (`backend/src/http/avatar-route.ts`):** Registering `PUT /api/v1/me/avatar` inside its own `server.register(async (uploadScope) => { ... })` plugin lets us call `uploadScope.removeAllContentTypeParsers()` and register `uploadScope.addContentTypeParser([...AVATAR_ALLOWED_CONTENT_TYPES], { parseAs: 'buffer', bodyLimit: MAX_AVATAR_UPLOAD_BYTES }, ...)` strictly for that single route. All JSON routes retain Fastify's default `1 MiB` body limit and JSON-only parsing.
- **Strict Pre-Buffering Ordering Before `5 MiB` Allocation:** `PUT /api/v1/me/avatar` enforces five ordered gates **before** Fastify buffers any request body bytes:
  1. `onRequest`: `createRequireAuthenticatedUser(deps.tokenVerifier)` (`401 UNAUTHENTICATED`).
  2. `preParsing`: `deps.avatarStorage === undefined` fail-closed check (`503 INTERNAL_ERROR` / `errors.avatarStorageNotConfigured`).
  3. `preParsing`: explicit `Content-Type` header validation — strips optional `; parameters`, trims and lowercases the base media type, and rejects missing/empty/malformed/non-allowlisted values with `415 UNSUPPORTED_MEDIA_TYPE` (`errors.avatarUnsupportedType`), closing Fastify 5's empty-body content-type-parser bypass.
  4. `preParsing`: explicit `Content-Length > MAX_AVATAR_UPLOAD_BYTES` check (`413 PAYLOAD_TOO_LARGE` / `errors.avatarTooLarge`) so oversized requests never consume rate-limit quota or buffer memory (chunked bodies without `Content-Length` remain capped by `bodyLimit: MAX_AVATAR_UPLOAD_BYTES`).
  5. `preParsing`: per-UID sliding-window `rateLimiter.consume(...)` (`10` / `10 min`, `429 RATE_LIMITED` + `Retry-After`) **before** body buffering so rate-limited callers cannot force `5 MiB` allocations, and rejected unconfigured/malformed/oversized requests never burn quota. Because rate limiting runs in `preParsing`, `uploadUserAvatar` does **not** double-consume tokens when invoked over HTTP and stays focused on validate/process/upload/persist/cleanup (with a defense-in-depth `!Buffer.isBuffer(request.body)` guard in the route handler).
- **Two Narrow Single-Purpose Backend Ports (Zero God Objects):**
  1. `AvatarImageProcessor` (`normalizeAvatar(input: Buffer): Promise<Buffer>`) — isolates `sharp` behind a pure port so use-case tests run fast with fakes while dedicated `SharpAvatarProcessor` adapter tests verify real JPEG/PNG/WebP decoding, EXIF orientation & GPS stripping, center-crop to `256×256` WebP, pixel-bomb rejection, and SVG/GIF/corrupt-file rejection.
  2. `AvatarStorage` (`putObject(path, data, contentType)`, `getObject(path)`, `deleteObject(path)`) — isolates `firebase-admin/storage` (GCS `Bucket`) behind a thin adapter (`GcsAvatarStorage`) that swallows `404` idempotently on `deleteObject` and maps missing objects cleanly to `null` on `getObject`.
- **Strict Internal Field Isolation (`avatarStoragePath`):** `StoredUserProfile` adds `avatarStoragePath: string | null` (parsed with `.optional().default(null)` in `FirestoreUserProfileRepository` for seamless backwards compatibility with existing Firestore `users/{uid}` documents). A shared pure mapper `toUserProfileDto(stored, emailVerified)` explicitly picks only public `UserProfile` fields before `UserProfileSchema.safeParse(...)`, and `'avatarStoragePath'` is added to Pino's `SENSITIVE_LOG_FIELDS` redaction list.
- **Upload-First Ordering with Compensating Cleanup:** `uploadUserAvatar` uploads `avatars/{avatarId}.webp` **before** mutating Firestore. If the Firestore update fails, it executes best-effort `avatarStorage.deleteObject(newStoragePath)` before rethrowing. After Firestore succeeds, it executes best-effort `avatarStorage.deleteObject(previousStoragePath)` inside `try/catch` (never failing the `200 OK` response). Both `DELETE /api/v1/me/avatar` and `PATCH /api/v1/me` (when `avatarUrl` changes) perform the same best-effort cleanup of `previousStoragePath`.
- **Single Shared `<UserAvatar>` Component (`web/src/ui/UserAvatar.tsx`):** Eliminates the three duplicated `HttpsUrlSchema.safeParse` + `onError` + `deriveInitials` blocks across `ProfileAvatarPreview`, `GroupMemberList`, and `MyAssignmentCard`, upgrading all avatar render sites in one stroke to accept both `https://` Google photos and `/api/v1/avatars/{uuid}` paths.

## 2. Documentation Updates Required First

Per [AGENTS.md](../../../AGENTS.md) §1.1 and [docs/workflow/development-workflow.md](../../workflow/development-workflow.md):

- [x] `docs/features/008-user-avatar-upload/spec.md` & `plan.md` *(authored; must pass independent fresh-context `inherit` spec review loop with zero open High/Medium findings before coding begins)*.
- [x] `docs/architecture/api-contract.md` (§1.2, §1.3, §1.5, §1.6, §1.7, §3.2, new `PUT /api/v1/me/avatar`, `DELETE /api/v1/me/avatar`, `GET /api/v1/avatars/:avatarId`, and `T-17` in §4).
- [x] `docs/architecture/data-model.md` (§3 named constants, §4.1 `users/{uid}` internal `avatarStoragePath` + updated `avatarUrl` contract, §4.4 `avatarUrlSnapshot` reference, and new §4.13 Private Cloud Storage `avatars/{avatarId}.webp` layout & IAM security boundary).
- [x] `docs/features/README.md`, `docs/product/roadmap.md`, and `docs/features/007-email-notifications-and-launch-hardening/{spec,plan}.md` *(M5 marked Complete & live on `https://santa.kulikov.software`; Feature `008` added as `In Review`)*.
- [x] Package-level docs updated inside their owning PRs:
  - `shared/README.md` & `shared/docs/architecture.md` (PR 1)
  - `backend/README.md`, `backend/docs/architecture.md`, `infra/README.md` & `infra/docs/architecture.md` (PR 3c)
  - `web/README.md` & `web/docs/architecture.md` (PR 5)
- [x] Completion changelog entry in `docs/changelog/YYYY-MM-DD_HHMM-implement-feature-008-user-avatar-upload.md`, Feature `008` status -> `Implemented`, and Milestone `M6` Feature `008` status update (PR 5).

## 3. Detailed Design by Module

### 3.1 Shared Domain, Validation & Contracts (`shared/` — `@ssanta/shared`)

- **Named Constants (`shared/src/domain/constants.ts`):**
  - Add:
    - `AVATAR_ALLOWED_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const`
    - `MAX_AVATAR_UPLOAD_BYTES = 5 * 1024 * 1024` (`5_242_880`)
    - `AVATAR_OUTPUT_SIZE_PX = 256`
    - `AVATAR_OUTPUT_WEBP_QUALITY = 82`
    - `AVATAR_MAX_INPUT_PIXELS = 4096 * 4096` (`16_777_216`)
    - `AVATAR_UPLOAD_RATE_LIMIT_MAX = 10`
    - `AVATAR_UPLOAD_RATE_LIMIT_WINDOW_MS = 600_000` (10 minutes)
    - `AVATAR_CACHE_MAX_AGE_SECONDS = 31_536_000` (1 year, immutable)
    - `AVATAR_ID_UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/`
    - `UPLOADED_AVATAR_URL_PATTERN = /^\/api\/v1\/avatars\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/`
    - `ME_AVATAR_ENDPOINT_PATH = '/api/v1/me/avatar'`
    - `AVATARS_ENDPOINT_PATH = '/api/v1/avatars'`
- **Error Codes (`shared/src/contracts/common.ts`):**
  - Append `'PAYLOAD_TOO_LARGE'` and `'UNSUPPORTED_MEDIA_TYPE'` to `API_ERROR_CODES`.
- **Avatar URL & Profile Contracts (`shared/src/contracts/profile.ts`):**
  - Export `isValidUploadedAvatarPath(value: string): boolean` (`UPLOADED_AVATAR_URL_PATTERN.test(value.trim())`).
  - Export `isValidAvatarUrl(value: string): boolean` (`isValidUploadedAvatarPath(value) || isValidHttpsUrl(value)`).
  - Export `AvatarUrlSchema`: trimmed string (`1..MAX_AVATAR_URL_LENGTH`) refined by `isValidAvatarUrl`, error message `'profile.validation.avatarUrlInvalid'`.
  - Export `AvatarIdParamSchema`: strict **untrimmed** `z.string().regex(AVATAR_ID_UUID_V4_PATTERN)` (zero `.trim()`) so whitespace-padded path params return `404 NOT_FOUND` and never fragment CDN cache keys.
  - Update `UserProfileSchema.avatarUrl` from `HttpsUrlSchema.nullable()` to `AvatarUrlSchema.nullable()`.
  - Keep `NullablePatchAvatarUrlSchema` using `HttpsUrlSchema.nullable()` so `PATCH /api/v1/me` accepts only `https://` URLs or `null` (cannot reference arbitrary `/api/v1/avatars/:uuid` paths).
  - Export `AvatarMutationResponseSchema = z.object({ profile: UserProfileSchema }).strict()` and `AvatarMutationResponse`.
- **Group, Draw & Wishlist Contracts:**
  - Switch `avatarUrl` from `HttpsUrlSchema.nullable()` to `AvatarUrlSchema.nullable()` in:
    - `shared/src/contracts/member.ts` (`GroupMemberSchema`)
    - `shared/src/contracts/draw.ts` (`GifteeSummarySchema` — also reused by `SantaQaThreadSummarySchema` in `qa.ts`)
    - `shared/src/contracts/wishlist.ts` (`WishlistOwnerSummarySchema`)
- **i18n Resource Bundles (`shared/src/i18n/locales/en.json` & `ru.json`):**
  - Add the 8 `profile.avatar*` keys and 6 `errors.*` keys specified in [spec.md](spec.md) §6 to both `en.json` and `ru.json` (key parity automatically enforced by existing `shared/tests/i18n.test.ts`!).
- **Barrel Exports (`shared/src/index.ts`):**
  - Re-export all new constants, helpers (`isValidUploadedAvatarPath`, `isValidAvatarUrl`), schemas (`AvatarUrlSchema`, `AvatarIdParamSchema`, `AvatarMutationResponseSchema`), and types (`AvatarMutationResponse`, `AvatarAllowedContentType`).

### 3.2 Backend API & Trusted Server Logic (`backend/` — `@ssanta/backend`)

- **Dependency (`backend/package.json`):**
  - Add `"sharp": "^0.34.0"` to `dependencies` (uses prebuilt libvips musl binaries on `node:22-alpine`).
- **Configuration & Logging (`backend/src/config/env.ts`, `backend/src/config/logger.ts`, `backend/src/adapters/firebase-admin.ts`):**
  - `env.ts`: Add optional `FIREBASE_STORAGE_BUCKET` parsed via `OptionalRawConfigStringSchema` (preserving ASCII control characters for strict rejection) and validated with `!ASCII_CONTROL_CHAR_PATTERN.test(raw)`, GCS bucket regex `/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/`, and `!value.includes('..')` (rejecting control chars, whitespace, slashes, uppercase, and consecutive dots), plus optional `FIREBASE_STORAGE_EMULATOR_HOST` on `RawServerEnvSchema` and `ServerConfig`. Update `usingEmulators` to include `FIREBASE_STORAGE_EMULATOR_HOST !== undefined`.
  - `firebase-admin.ts`: Set `process.env['FIREBASE_STORAGE_EMULATOR_HOST']` when configured, include `FIREBASE_STORAGE_EMULATOR_HOST` in `usingEmulators`, initialize `getStorage(app)` from `firebase-admin/storage`, and return `storage: Storage` on `FirebaseAdminClients`.
  - `logger.ts`: Add `'avatarStoragePath'` to `SENSITIVE_LOG_FIELDS`, and redact `/api/v1/avatars/[^/?#]+` → `/api/v1/avatars/[REDACTED]` in `serializeRequest` (mirroring `redactInviteUrl`, e.g., extending request URL redaction with `API_AVATAR_URL_PATTERN = /\/api\/v1\/avatars\/[^/?#]+/gi`).
- **Errors & HTTP Error Mapping (`backend/src/application/app-error.ts`, `backend/src/http/error-mapper.ts`):**
  - Add factory helpers in `app-error.ts`:
    - `payloadTooLargeError(messageKey: I18nMessageKey = 'errors.payloadTooLarge')` (`413`, `'PAYLOAD_TOO_LARGE'`)
    - `unsupportedMediaTypeError(messageKey: I18nMessageKey = 'errors.unsupportedMediaType')` (`415`, `'UNSUPPORTED_MEDIA_TYPE'`)
    - `avatarStorageNotConfiguredError()` (`503`, `'INTERNAL_ERROR'`, `'errors.avatarStorageNotConfigured'`)
  - Update `error-mapper.ts`:
    - Map Fastify `FST_ERR_CTP_BODY_TOO_LARGE` / `statusCode === 413` → `413 PAYLOAD_TOO_LARGE` (`errors.payloadTooLarge`).
    - Map Fastify `FST_ERR_CTP_INVALID_MEDIA_TYPE` / `statusCode === 415` → `415 UNSUPPORTED_MEDIA_TYPE` (`errors.unsupportedMediaType`).
    - Extract and export a shared `sendMappedHttpError(mapped: MappedHttpError, error: unknown, request: FastifyRequest, reply: FastifyReply)` helper that **unconditionally sets `Cache-Control: no-store`** on every error response (`404`, `4xx`, `5xx`), sets `Retry-After` when `retryAfterSeconds !== undefined`, emits sanitized `5xx` logs (`{ statusCode, errorCode, errorName }`), and writes `reply.code(statusCode).send(envelope)`.
    - Use `sendMappedHttpError` across global `server.setErrorHandler`, global `server.setNotFoundHandler` (so all `404` responses emit `Cache-Control: no-store`), and `uploadScope.setErrorHandler` in `avatar-route.ts` (which remaps `413` → `errors.avatarTooLarge` and `415` → `errors.avatarUnsupportedType` before delegating to `sendMappedHttpError`).
- **Ports (`backend/src/ports/`):**
  - `backend/src/ports/avatar-storage.ts`:
    ```ts
    export interface AvatarStorage {
      putObject(storagePath: string, data: Buffer, contentType: string): Promise<void>;
      getObject(storagePath: string): Promise<Buffer | null>;
      deleteObject(storagePath: string): Promise<void>;
    }
    ```
  - `backend/src/ports/avatar-image-processor.ts`:
    ```ts
    export interface AvatarImageProcessor {
      normalizeAvatar(input: Buffer): Promise<Buffer>;
    }
    ```
  - `backend/src/ports/user-profile-repository.ts`:
    - Add `readonly avatarStoragePath: string | null;` to `StoredUserProfile`.
    - Add `readonly avatarStoragePath?: string | null;` to `UpdateUserProfilePatch`.
- **Adapters (`backend/src/adapters/`):**
  - `backend/src/adapters/sharp-avatar-processor.ts`:
    - Configures `sharp.cache(false)` and `sharp.concurrency(1)` at module load for Alpine/musl `512Mi` Cloud Run memory safety.
    - Declares a single shared `const SHARP_INPUT_OPTIONS = { limitInputPixels: AVATAR_MAX_INPUT_PIXELS, animated: false } as const;` reused across **both** the metadata inspection pass and the transform pipeline so pixel-bomb limits and static-frame decoding cannot drift.
    - `normalizeAvatar(input: Buffer)`:
      1. Rejects empty buffer (`input.length === 0`) with `validationError('errors.avatarInvalidImage')`.
      2. Inspects decoded metadata via `sharp(input, SHARP_INPUT_OPTIONS).metadata()`.
      3. Verifies `metadata.format` is strictly `'jpeg' | 'png' | 'webp'` and `width`/`height` are positive integers within `AVATAR_MAX_INPUT_PIXELS` (`width * height <= AVATAR_MAX_INPUT_PIXELS`).
      4. Runs `sharp(input, SHARP_INPUT_OPTIONS).rotate().resize(AVATAR_OUTPUT_SIZE_PX, AVATAR_OUTPUT_SIZE_PX, { fit: 'cover', position: 'centre' }).webp({ quality: AVATAR_OUTPUT_WEBP_QUALITY }).toBuffer()` (stripping all EXIF/GPS/ICC metadata by default).
      5. Wraps any `sharp` decode/limit error into `validationError('errors.avatarInvalidImage')` (never leaking native libvips error internals).
  - `backend/src/adapters/gcs-avatar-storage.ts`:
    - Thin adapter over `Bucket` (`storage.bucket(config.firebaseStorageBucket)`).
    - `putObject(storagePath, data, contentType)`: `bucket.file(storagePath).save(data, { resumable: false, contentType, metadata: { cacheControl: 'private, no-store' } })` (resumable disabled for tiny `~8–25 KB` WebP objects, single atomic GCS upload).
    - `getObject(storagePath)`: destructures `const [bytes] = await bucket.file(storagePath).download()` returning `Buffer`, and checks both numeric and string GCS error codes (`code === 404 || code === '404'`) to map missing objects cleanly to `null`.
    - `deleteObject(storagePath)`: `bucket.file(storagePath).delete({ ignoreNotFound: true })`.
  - `backend/src/adapters/firestore-user-profile-repository.ts`:
    - `StoredUserProfileDocumentSchema`: adds `avatarStoragePath: z.string().min(1).nullable().optional().default(null)` for seamless backwards compatibility with existing `users/{uid}` documents.
    - `pickPatchFields`: includes `avatarStoragePath` when defined.
    - `commitProfileFanoutBatches`: writes `avatarStoragePath: nextProfile.avatarStoragePath` to `users/{uid}` ONLY (NEVER to `groups/{groupId}/members/{uid}`, which only receives `{ displayNameSnapshot, avatarUrlSnapshot, updatedAt }`).
- **Application Use Cases (`backend/src/application/`):**
  - `backend/src/application/user-profile-dto.ts`:
    - Shared pure mapper `toUserProfileDto(stored: StoredUserProfile, emailVerified: boolean): UserProfile` explicitly selecting public fields (omitting `avatarStoragePath`) and validating against `UserProfileSchema`. Used by `getOrBootstrapUserProfile`, `updateUserProfile`, `uploadUserAvatar`, and `deleteUserAvatar`.
  - `backend/src/application/get-or-bootstrap-user-profile.ts`:
    - Extracts and exports shared `getOrBootstrapStoredUserProfile(params): Promise<StoredUserProfile>` (bootstrapping new `users/{uid}` documents with `avatarStoragePath: null`) used by **all four** profile/avatar use cases (`getOrBootstrapUserProfile`, `updateUserProfile`, `uploadUserAvatar`, and `deleteUserAvatar`).
    - `getOrBootstrapUserProfile` delegates to `getOrBootstrapStoredUserProfile` and returns via `toUserProfileDto`.
  - `backend/src/application/update-user-profile.ts`:
    - Uses `getOrBootstrapStoredUserProfile` and accepts optional `avatarStorage?: AvatarStorage` and `logger?: BestEffortCleanupLogger`.
    - Because `PATCH /api/v1/me` only accepts `HttpsUrlSchema.nullable()` and can never assign an uploaded `/api/v1/avatars/:uuid` path, whenever `parsed.avatarUrl !== undefined && existing.avatarStoragePath !== null`: sets `avatarStoragePath: null` in the Firestore patch, and after Firestore commits, best-effort deletes `existing.avatarStoragePath` (swallowing and safely logging `{ errorName }` on error).
  - `backend/src/application/avatar-use-cases.ts`:
    - `uploadUserAvatar(params)` *(focused strictly on validate/process/upload/persist/cleanup; does **not** double-consume rate-limit tokens when invoked via HTTP because rate limiting is enforced pre-buffering in `PUT /api/v1/me/avatar`'s `preParsing` hook)*:
      1. If `!avatarStorage`, throw `avatarStorageNotConfiguredError()` (`503`).
      2. Reject empty buffer (`rawImage.length === 0`) with `validationError('errors.avatarInvalidImage')`.
      3. Normalize via `avatarImageProcessor.normalizeAvatar(rawImage)` → `webpBytes`.
      4. Load or bootstrap `StoredUserProfile` via `getOrBootstrapStoredUserProfile` (capturing `previousStoragePath = existing.avatarStoragePath`).
      5. Generate `avatarId = generateAvatarId()` (`crypto.randomUUID()`), compute `newStoragePath = "avatars/${avatarId}.webp"` and `newAvatarUrl = "${AVATARS_ENDPOINT_PATH}/${avatarId}"`.
      6. Upload `webpBytes` via `avatarStorage.putObject(newStoragePath, webpBytes, 'image/webp')`.
      7. Persist `{ avatarUrl: newAvatarUrl, avatarStoragePath: newStoragePath, ...(emailSync), updatedAt, syncMemberSnapshots: true }` via `userProfileRepository.updateWithMemberSnapshotFanout(...)`. On failure (or `null`), best-effort `avatarStorage.deleteObject(newStoragePath)` inside `try/catch`, then rethrow.
      8. If `previousStoragePath !== null && previousStoragePath !== newStoragePath`, best-effort `avatarStorage.deleteObject(previousStoragePath)` inside `try/catch` (logging strictly `{ errorName }`).
      9. Validate and return `{ profile: toUserProfileDto(updated, authUser.emailVerified) }` via `AvatarMutationResponseSchema`.
    - `deleteUserAvatar(params)`:
      1. Load or bootstrap `StoredUserProfile` via `getOrBootstrapStoredUserProfile` (capturing `previousStoragePath = existing.avatarStoragePath`).
      2. If `existing.avatarUrl !== null || existing.avatarStoragePath !== null || existing.email !== authUser.email`: persist `{ avatarUrl: null, avatarStoragePath: null, ...(emailSync), updatedAt, syncMemberSnapshots: existing.avatarUrl !== null }` via `updateWithMemberSnapshotFanout(...)`.
      3. If `previousStoragePath !== null && avatarStorage !== undefined`: best-effort `avatarStorage.deleteObject(previousStoragePath)` inside `try/catch`.
      4. Validate and return `{ profile: toUserProfileDto(finalStored, authUser.emailVerified) }` via `AvatarMutationResponseSchema`.
    - `getUploadedAvatar(params)`:
      1. Validate `avatarId` against untrimmed `AvatarIdParamSchema` (`AVATAR_ID_UUID_V4_PATTERN`); if invalid, throw `notFoundError()`.
      2. If `!avatarStorage`, throw `notFoundError()`.
      3. Read `avatars/${avatarId}.webp` via `avatarStorage.getObject(...)`; if `null`, throw `notFoundError()`.
      4. Return `Buffer`.
- **HTTP Routes (`backend/src/http/avatar-route.ts`, `build-server.ts`, `index.ts`):**
  - `registerAvatarRoutes(server, deps)`:
    1. Scoped plugin for `PUT /api/v1/me/avatar`:
       - `uploadScope.removeAllContentTypeParsers()`
       - `uploadScope.addContentTypeParser([...AVATAR_ALLOWED_CONTENT_TYPES], { parseAs: 'buffer', bodyLimit: MAX_AVATAR_UPLOAD_BYTES }, (_req, body, done) => done(null, body))`
       - `uploadScope.setErrorHandler(...)` mapping `413` → `errors.avatarTooLarge` (`PAYLOAD_TOO_LARGE`) and `415` → `errors.avatarUnsupportedType` (`UNSUPPORTED_MEDIA_TYPE`), then delegating to shared `sendMappedHttpError` (guaranteeing `Cache-Control: no-store`, `Retry-After` on `429`, and sanitized `5xx` logging).
       - Route `onRequest`: `[requireAuth]` — step (1): rejects unauthenticated requests (`401`) BEFORE body buffering.
       - Route `preParsing`: strict ordered pre-buffering checks before Fastify reads the payload stream:
         - step (2): `if (!deps.avatarStorage) throw avatarStorageNotConfiguredError()` (`503`);
         - step (3): parse `request.headers['content-type']` explicitly (split on `';'`, trim, lowercase; reject missing/empty/malformed/non-allowlisted media types with `unsupportedMediaTypeError('errors.avatarUnsupportedType')` `415`, closing Fastify 5's empty-body content-type-parser bypass);
         - step (4): parse `request.headers['content-length']` explicitly and if numeric value `> MAX_AVATAR_UPLOAD_BYTES`, throw `payloadTooLargeError('errors.avatarTooLarge')` (`413`) before consuming rate-limit quota or buffering;
         - step (5): consume per-UID rate limit (`avatar-upload:${authUser.uid}`, `AVATAR_UPLOAD_RATE_LIMIT_MAX`, `AVATAR_UPLOAD_RATE_LIMIT_WINDOW_MS`) via `deps.rateLimiter.consume(...)`; throw `rateLimitedError(retryAfterSeconds)` (`429` + `Retry-After`) if exceeded — ensuring rate-limited callers never buffer `5 MiB`.
       - Handler checks defense-in-depth `if (!Buffer.isBuffer(request.body)) throw validationError('errors.avatarInvalidImage')`, calls `uploadUserAvatar(...)`, sets `Cache-Control: private, no-cache`, and returns `200 OK` `{ profile }`.
    2. `DELETE /api/v1/me/avatar`:
       - `preHandler: [requireAuth]` (no `emailVerified` requirement).
       - Calls `deleteUserAvatar(...)`, sets `Cache-Control: private, no-cache`, returns `200 OK` `{ profile }`.
    3. `GET /api/v1/avatars/:avatarId`:
       - Public (zero auth hook).
       - Calls `getUploadedAvatar(...)`; on `200 OK`, sets:
         - `Content-Type: image/webp`
         - `Cache-Control: public, max-age=31536000, immutable`
         - `Content-Security-Policy: default-src 'none'; sandbox`
         - (Global `onSend` hook sets `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.)
       - On `404 NOT_FOUND` (or any `5xx`), global error handler invokes `sendMappedHttpError`, guaranteeing `Cache-Control: no-store` so misses and errors are never cached immutably.
  - `build-server.ts`: accepts optional `avatarStorage?: AvatarStorage`, `avatarImageProcessor?: AvatarImageProcessor` (defaults to `new SharpAvatarProcessor()`), and `generateAvatarId?: () => string` (defaults to `crypto.randomUUID`), passes `avatarStorage` to `registerMeRoutes` (for `PATCH /me` cleanup) and `registerAvatarRoutes`.
  - `index.ts`: when `config.firebaseStorageBucket !== undefined`, instantiates `new GcsAvatarStorage(storage.bucket(config.firebaseStorageBucket))` and passes it to `buildServer(...)`; logs a non-PII startup warning in `production` if `FIREBASE_STORAGE_BUCKET` is unset.

### 3.3 Web Frontend (`web/` — `@ssanta/web`)

- **Shared `<UserAvatar>` Component (`web/src/ui/UserAvatar.tsx`):**
  - Exports `deriveInitials(displayName: string): string` and `UserAvatar` accepting `{ displayName, avatarUrl, size?: 'sm' | 'md' | 'lg', accent?: 'default' | 'giftee', ariaLabel?: string, fallbackLabel?: string }`.
  - Validates `avatarUrl` with `AvatarUrlSchema.safeParse(url).success` (accepts both `https://` Google photos and `/api/v1/avatars/{uuid}` paths).
  - Defaults `ariaLabel` to `displayName` for image `alt` and initials `aria-label` (falling back to `fallbackLabel` when blank), enabling Feature `009` dual-name accessibility interop where callers pass `displayName={primary}` (`adminLabel ?? displayName`) for initials alongside `ariaLabel={formatMemberDisplayName(displayName, adminLabel)}` for full accessible naming.
  - Tracks `failedUrl` in local state (`failedUrl === url`), sets `referrerPolicy="no-referrer"`, and renders the deterministic Festive Initials circle (`role="img"`, `aria-label={label}`) on missing, invalid, or failed images.
  - Migrates all three call sites to `<UserAvatar>`, keeping `web/src/ui/ProfileAvatarPreview.tsx` as a thin `<UserAvatar size="lg">` wrapper that re-exports `deriveInitials` for backwards compatibility:
    - `web/src/ui/ProfilePage.tsx` (via `ProfileAvatarPreview` → `<UserAvatar size="lg" />`)
    - `web/src/ui/GroupMemberList.tsx` (`size="sm"`, replaces `MemberAvatar`)
    - `web/src/ui/MyAssignmentCard.tsx` (`size="md"`, `accent="giftee"`, replaces `GifteeAvatar`)
- **HTTP & API Adapters (`web/src/adapters/http-client.ts`, `web/src/adapters/api-client.ts`):**
  - `http-client.ts`:
    - Export `AVATAR_UPLOAD_TIMEOUT_MS = 20_000`.
    - Export `BinaryRequestOptions<T>` and `authenticatedBinaryRequest<T>(config, options)` sharing token lookup, timeout `AbortController`, `parseErrorResponse`, and JSON response schema validation with `authenticatedJsonRequest` (DRY helper for timeout/fetch/error handling, keeping every function `< 100` lines).
  - `api-client.ts`:
    - Extend `MeApiClient` with:
      - `uploadMyAvatar(file: File | Blob, signal?: AbortSignal): Promise<UserProfile>` → `PUT /api/v1/me/avatar` via `authenticatedBinaryRequest` (`contentType: file.type`, `AvatarMutationResponseSchema`, `timeoutMs: AVATAR_UPLOAD_TIMEOUT_MS`), returning `res.profile`.
      - `deleteMyAvatar(signal?: AbortSignal): Promise<UserProfile>` → `DELETE /api/v1/me/avatar` via `authenticatedJsonRequest` (`AvatarMutationResponseSchema`), returning `res.profile`.
- **State Management (`web/src/state/AuthContext.tsx`, `web/src/state/use-avatar-upload.ts`):**
  - `AuthContext.tsx`: add `uploadAvatar(file: File | Blob): Promise<UserProfile>` and `deleteAvatar(): Promise<UserProfile>` to `AuthContextValue`, both invoking `apply(updated)` on success so `AuthContext.profile` refreshes immediately across the app.
  - `web/src/state/use-avatar-upload.ts`:
    - Dedicated hook `useAvatarUpload(uid, onUpload, onRemove)` returning `{ busyAction, errorKey, successKey, uploadFile, removeAvatar, clearFeedback }` (`busyAction: 'upload' | 'remove' | null`).
    - Validates `file` client-side BEFORE calling `onUpload`:
      - Checks `AVATAR_ALLOWED_CONTENT_TYPES.includes(file.type.toLowerCase())` → else `'errors.avatarUnsupportedType'`.
      - Checks `file.size > 0` → else `'errors.avatarInvalidImage'`.
      - Checks `file.size <= MAX_AVATAR_UPLOAD_BYTES` → else `'errors.avatarTooLarge'`.
    - Guards concurrent actions with `inFlightRef`, guards post-unmount updates with `mountedRef`, and uses a monotonic `requestIdRef` (incremented on each request and inside the `uid`-change `useEffect`) to discard stale resolutions across account switches — resetting `inFlightRef.current = false` and clearing feedback state on `uid` change, and only resetting `inFlightRef.current = false` / updating React state in `finally` when `mountedRef.current && requestIdRef.current === requestId`.
- **Profile Avatar Controls UI (`web/src/ui/ProfileAvatarControls.tsx`, `web/src/ui/ProfilePage.tsx`, `web/src/App.tsx`):**
  - `ProfileAvatarControls.tsx`: stateless presentational component receiving `{ hasAvatar, avatarUpload, t }`:
    - Hidden `<input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" ... />`.
    - Upload/Change button (`min-h-12`, `ui-b2`) opening the hidden file input, resetting `event.target.value = ''` after reading `files?.[0]`.
    - Remove photo button (`min-h-12`, secondary rose-tinted destructive outline) shown strictly when `hasAvatar === true`.
    - Localized hint (`profile.avatarUploadHint`), polite status banner (`role="status"`), and inline error alert (`role="alert"`).
  - `ProfilePage.tsx` & `App.tsx`: wires `useAvatarUpload(p.profile.uid, p.onUploadAvatar, p.onDeleteAvatar)` inside `ProfileRoute` and passes `avatarUpload` to `ProfilePage`.

### 3.4 Firebase Rules, Indexes & Emulator Config (`firebase/`)

- **Firestore Security Rules (`firebase/firestore.rules`):** No changes required. Global default-deny (`allow read, write: if false`) already blocks all direct client SDK reads/writes on `users/{uid}` (including internal `avatarStoragePath`) and `members/{uid}`.
- **Composite Indexes (`firebase/firestore.indexes.json`):** No changes required. The existing `COLLECTION_GROUP` `members` single-field `uid ASC` override already supports chunked `avatarUrlSnapshot` fan-out.
- **Firebase Hosting (`firebase/firebase.json`):** No changes required. The existing `/api/** -> ssanta-backend` Cloud Run rewrite already proxies `PUT /api/v1/me/avatar`, `DELETE /api/v1/me/avatar`, and `GET /api/v1/avatars/:avatarId` under the custom domain and honors `Cache-Control: public, max-age=31536000, immutable` on the Firebase Hosting CDN.
- **Local Storage Emulator Support:** Backend honors `FIREBASE_STORAGE_EMULATOR_HOST` (e.g., `127.0.0.1:9199`) when developers opt to run the Firebase Storage Emulator locally alongside Auth/Firestore emulators.

### 3.5 Infrastructure & Deployment (`infra/`)

- **Container & CI Runtime Smoke Check (`infra/Dockerfile`, `.github/workflows/ci.yml`, `package-lock.json`):**
  - No structural Dockerfile changes required (`sharp` v0.34 bundles prebuilt `linuxmusl` libvips binaries for `node:22-alpine`).
  - Ensure `package-lock.json` retains both glibc (`linux-x64`) and musl (`linuxmusl-x64`) optional platform entries for `sharp` and `libvips` so `npm ci` works identically on `ubuntu-latest` CI/dev hosts and `node:22-alpine` containers.
  - Add a runtime smoke test step to `.github/workflows/ci.yml` immediately after `docker build -f infra/Dockerfile -t ssanta-backend:ci .` executing `docker run --rm ssanta-backend:ci node -e "import('sharp').then(async ({default:s})=>{const b=await s({create:{width:16,height:16,channels:3,background:{r:255,g:0,b:0}}}).webp().toBuffer();if(!b.length)process.exit(1);})"` to prove `sharp` loads and encodes WebP cleanly inside the Alpine runner image.
- **New Runtime Environment Variables (`infra/README.md`):**
  - `FIREBASE_STORAGE_BUCKET` — private Cloud Storage bucket name (e.g., `ssanta-7d0b4-avatars` in `us-central1`). Optional at startup (if unset, `PUT /api/v1/me/avatar` fails closed with `503` and `GET /api/v1/avatars/:avatarId` returns `404`).
  - `FIREBASE_STORAGE_EMULATOR_HOST` — optional local emulator host (e.g., `127.0.0.1:9199`) for local dev/testing.
- **Production Provisioning Runbook (documented in `infra/README.md` for user execution post-merge):**
  - Create private bucket `gs://ssanta-7d0b4-avatars` in `us-central1` (fits within GCP Cloud Storage's 5 GB US-central1 free tier) with uniform bucket-level access (`--uniform-bucket-level-access`) and public access prevention (`--public-access-prevention`).
  - Grant `roles/storage.objectAdmin` strictly on `gs://ssanta-7d0b4-avatars` to `ssanta-backend-sa@ssanta-7d0b4.iam.gserviceaccount.com`.
  - Mount `FIREBASE_STORAGE_BUCKET=ssanta-7d0b4-avatars` on Cloud Run service `ssanta-backend`.

## 4. Testing Strategy

- **Unit Tests (`shared/tests/`):**
  - `AvatarUrlSchema` & `AvatarIdParamSchema` & `isValidAvatarUrl` / `isValidUploadedAvatarPath`: accepts valid `https://` URLs and canonical lowercase `/api/v1/avatars/{uuid-v4}`; rejects `http://`, `javascript:`, `data:`, uppercase UUID, non-v4 UUID, leading/trailing whitespace on `AvatarIdParamSchema`, path traversal (`../`), query/hash suffixes, and `.webp` suffix.
  - `UserProfileSchema`, `GroupMemberSchema`, `GifteeSummarySchema`, `WishlistOwnerSummarySchema`, and `AvatarMutationResponseSchema` round-trip with both Google `https://` URLs and `/api/v1/avatars/{uuid}` paths.
  - `UpdateProfileRequestSchema` still rejects `/api/v1/avatars/{uuid}` while accepting `https://` or `null`.
  - `en.json` / `ru.json` key parity and non-empty string checks (existing `i18n.test.ts` + new error codes).
- **Backend Unit, Adapter & API Contract Tests (`backend/tests/`):**
  - `SharpAvatarProcessor` tests (using real synthetic image buffers generated via `sharp` in tests):
    - Normalizes JPEG, PNG, and WebP (including non-square portrait/landscape & EXIF-rotated JPEG with embedded EXIF/GPS metadata) to exact `256×256` WebP with zero EXIF/GPS metadata retained.
    - Rejects empty buffer, random garbage bytes, SVG XML disguised as `image/png`, GIF bytes disguised as `image/jpeg`, HTML/polyglot payloads, and pixel-bomb images exceeding `AVATAR_MAX_INPUT_PIXELS` with `400 VALIDATION_ERROR` (`errors.avatarInvalidImage`).
  - `GcsAvatarStorage` tests (mocked GCS `Bucket` / `File`): `putObject`, `getObject` `[bytes]` destructuring on hit & both numeric `404` and string `'404'` → `null`, `deleteObject` with `ignoreNotFound: true`.
  - `env.ts` tests: valid/invalid `FIREBASE_STORAGE_BUCKET` via `OptionalRawConfigStringSchema` (rejects spaces, slashes, uppercase, control chars, and consecutive dots `..`) and `FIREBASE_STORAGE_EMULATOR_HOST`.
  - `logger.ts` tests: verifies `avatarStoragePath` redaction in `SENSITIVE_LOG_FIELDS` and `/api/v1/avatars/<uuid>` → `/api/v1/avatars/[REDACTED]` redaction in `serializeRequest`.
  - `error-mapper.ts` tests: verifies `sendMappedHttpError` emits `Cache-Control: no-store` on `404`, `4xx`, and `5xx` responses (while preserving `Retry-After` on `429` and sanitized `5xx` logging).
  - `FirestoreUserProfileRepository` tests: backwards-compatible read when `avatarStoragePath` is absent (`null`), `avatarStoragePath` persisted ONLY on `users/{uid}` and NEVER written into `members/{uid}` fan-out batches.
  - HTTP API contract & secrecy tests (`T-17`):
    - `PUT /api/v1/me/avatar`: ordered pre-buffering gates (`onRequest` `401` → `preParsing` `503` unconfigured storage → `preParsing` `415` missing/empty/unsupported `Content-Type` including empty body without `Content-Type` and `Content-Type: image/jpeg; charset=binary` parameter stripping → `preParsing` `413` `Content-Length > 5 MiB` without consuming rate-limit quota → `preParsing` `429` + `Retry-After` on `11th` upload before buffering), unverified Email/Password user `200 OK`, chunked payload `> 5 MiB` `413 PAYLOAD_TOO_LARGE` (`errors.avatarTooLarge`), corrupt/spoofed bytes `400 VALIDATION_ERROR` (`errors.avatarInvalidImage`), replacement deletes old Storage object after commit, Firestore failure rolls back (deletes) newly uploaded orphan, response has `Cache-Control: private, no-cache` and zero `avatarStoragePath`.
    - `DELETE /api/v1/me/avatar`: clears `avatarUrl` + `avatarStoragePath`, fans out `avatarUrlSnapshot: null`, best-effort deletes prior Storage object, idempotent when already `null`, succeeds even when storage unconfigured for Google-photo users.
    - `PATCH /api/v1/me`: providing `avatarUrl` (`null` or `https://`) clears `avatarStoragePath` and best-effort deletes prior Storage object; editing `displayName`/`locale` leaves `avatarStoragePath` intact.
    - `GET /api/v1/avatars/:avatarId`: valid UUIDv4 hit returns `200 OK` WebP bytes with `Content-Type: image/webp`, `Cache-Control: public, max-age=31536000, immutable`, `Content-Security-Policy: default-src 'none'; sandbox`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`; invalid UUIDv4 (uppercase, non-v4, whitespace-padded, path traversal) or missing object or unconfigured storage returns `404 NOT_FOUND` with explicit `Cache-Control: no-store`.
    - Logger spy confirms zero `avatarStoragePath`, `avatarUrl`, `avatarUrlSnapshot`, unredacted `/api/v1/avatars/:avatarId` URLs, or raw image bytes in Pino logs.
- **Web Unit & Component Tests (`web/tests/`):**
  - `UserAvatar.test.tsx`: renders `<img>` for both `https://` and `/api/v1/avatars/{uuid}`, rejects unsafe URLs (`javascript:`, `http://`, invalid path), falls back to deterministic Festive Initials on `onError`, supports `sm`/`md`/`lg` and `giftee` accent.
  - `http-client.test.ts` & `api-client.test.ts`: `authenticatedBinaryRequest` sends raw `Blob` + `Content-Type` + `Bearer` token + `20_000` ms timeout, parses `413`/`415`/`429`/`503` envelopes cleanly; `uploadMyAvatar` and `deleteMyAvatar` return `UserProfile`.
  - `use-avatar-upload.test.ts`: client-side MIME & `5 MiB` & empty-file validation, synchronous double-submit guard, unmount safety, monotonic `requestIdRef` discarding stale responses and resetting `inFlightRef` cleanly across `uid` switches, localized error mapping.
  - `ProfilePage.test.tsx`: Upload / Change / Remove flows, Remove button visibility toggle, preserving unsaved displayName/locale edits while uploading/removing avatar, full `en` and `ru` rendering.
  - Existing `GroupMemberList` and `MyAssignmentCard` tests updated/verified with uploaded `/api/v1/avatars/{uuid}` URLs.

## 5. Planned Commit & Stacked PR Plan

All PRs stay strictly under **750 hand-written changed lines**, compile cleanly, and pass 100% of automated checks on their own (`master <- PR 1 <- PR 2 <- PR 3a <- PR 3b <- PR 3c <- PR 4 <- PR 5`):

| Stack PR | Conventional Commit / Scope | Primary Files | Est. Lines |
| --- | --- | --- | --- |
| **Docs (direct to `master`)** | `docs(features): author Feature 008 avatar upload spec, plan & sync architecture docs` | `docs/features/008-user-avatar-upload/{spec,plan}.md`, `docs/architecture/{api-contract,data-model}.md`, `docs/features/README.md`, `docs/product/roadmap.md`, `docs/features/007-*/{spec,plan}.md` | Docs only |
| **PR 1** | `feat(shared): add AvatarUrlSchema, avatar constants, error codes & en/ru i18n keys` | `shared/src/domain/constants.ts`, `shared/src/contracts/{common,profile,member,draw,wishlist}.ts`, `shared/src/i18n/locales/{en,ru}.json`, `shared/src/index.ts`, `shared/tests/*`, `shared/{README.md,docs/architecture.md}` | ~320 |
| **PR 2** | `feat(backend): add sharp avatar processor, storage ports, error mapping & Alpine CI smoke test` | `eslint.config.mjs`, `backend/package.json`, `package-lock.json` *(retaining glibc + musl optional `sharp`/`libvips` entries)*, `.github/workflows/ci.yml` *(Alpine `sharp` WebP smoke test)*, `backend/src/config/{env,logger}.ts`, `backend/src/adapters/{firebase-admin,sharp-avatar-processor}.ts`, `backend/src/ports/{avatar-storage,avatar-image-processor}.ts`, `backend/src/application/app-error.ts`, `backend/src/http/error-mapper.ts`, `backend/tests/{sharp-avatar-processor,env,logger-redaction,firebase-admin,health}.test.ts` | ~645 |
| **PR 3a** | `feat(backend): add GCS avatar storage, avatarStoragePath persistence & avatar use cases` | `backend/src/adapters/gcs-avatar-storage.ts`, `backend/src/ports/user-profile-repository.ts`, `backend/src/adapters/firestore-user-profile-repository.ts`, `backend/src/application/{user-profile-dto,get-or-bootstrap-user-profile,update-user-profile,avatar-storage-cleanup,avatar-use-cases}.ts`, `backend/src/http/{me-route,build-server}.ts` *(`avatarStorage` pass-through)*, `backend/tests/support/in-memory-avatar-storage.ts`, `backend/tests/gcs-avatar-storage.test.ts`, repository & existing profile test updates | ~605 |
| **PR 3b** | `feat(backend): add PUT/DELETE /api/v1/me/avatar, public GET /api/v1/avatars/:avatarId & core T-17 tests` | `backend/src/http/{avatar-route,build-server}.ts`, `backend/src/index.ts`, `backend/tests/avatar-api.test.ts` *(core `T-17`)* | ~665 |
| **PR 3c** | `test(backend): add avatar hardening tests & sync backend/infra documentation` | `backend/tests/avatar-api-hardening.test.ts` *(rollback, cleanup/storage errors, `503`-before-`415`, headers & Pino redaction)*, `backend/.env.example`, `backend/{README.md,docs/architecture.md}`, `infra/{README.md,docs/architecture.md}` | ~320 |
| **PR 4** | `feat(web): extract shared UserAvatar component & add binary avatar API client` | `web/src/ui/UserAvatar.tsx`, `web/src/ui/ProfileAvatarPreview.tsx` *(thin `<UserAvatar size="lg">` wrapper)*, `web/src/ui/{GroupMemberList,MyAssignmentCard}.tsx`, `web/src/adapters/{http-client,api-client}.ts`, `web/tests/{UserAvatar,api-client}.test.*` + `MeApiClient` mock stubs | ~675 |
| **PR 5** | `feat(web): add profile avatar upload, replace & remove controls` | `web/src/state/{AuthContext,use-avatar-upload}.tsx`, `web/src/ui/{ProfileAvatarControls,ProfilePage}.tsx`, `web/src/App.tsx`, `web/tests/*`, `web/{README.md,docs/architecture.md}`, `docs/changelog/*`, Feature `008` status -> `Implemented` | ~675 |

## 6. Risks & Open Questions

- **Risk 1 — `sharp` Native Libvips Binary Compatibility on `node:22-alpine` (musl):**
  - *Mitigation:* Pin `sharp` `^0.34.0` (retaining both glibc `linux-x64` and musl `linuxmusl-x64` optional entries in `package-lock.json`), configure `sharp.cache(false)` and `sharp.concurrency(1)` to bound RSS inside `512Mi` Cloud Run containers, and verify on every CI run via `docker build -f infra/Dockerfile -t ssanta-backend:ci .` followed immediately by an Alpine `docker run --rm ssanta-backend:ci node -e "..."` WebP encode smoke test in `.github/workflows/ci.yml` (PR 2).
- **Risk 2 — Orphaned Cloud Storage Objects Under Concurrent Uploads:**
  - *Mitigation:* `uploadUserAvatar` uploads first, deletes the newly uploaded object if Firestore fails, and best-effort deletes `previousStoragePath` after Firestore commits. Even in the rare race where two concurrent uploads from the same user interleave, Firestore converges cleanly on one valid `avatars/{uuid}.webp`, and the worst-case residue is a single `~15 KB` unreferenced object.
- **Risk 3 — CDN Caching of 404/Error Responses on `GET /api/v1/avatars/:avatarId`:**
  - *Mitigation:* `Cache-Control: public, max-age=31536000, immutable` is set **strictly** on `200 OK` responses; `404 NOT_FOUND` responses explicitly emit `Cache-Control: no-store` so missing/invalid lookups are never cached at the Firebase Hosting edge.
- **Risk 4 — Production Activation Dependency:**
  - *Mitigation:* If `FIREBASE_STORAGE_BUCKET` is not yet configured on Cloud Run when code deploys, the backend boots cleanly, logs a single non-PII warning, continues serving all existing features and Google `https://` avatars, returns `503` (`errors.avatarStorageNotConfigured`) on `PUT /api/v1/me/avatar`, and returns `404` on `GET /api/v1/avatars/:avatarId` until the user provisions `gs://ssanta-7d0b4-avatars` and mounts `FIREBASE_STORAGE_BUCKET`.
- **Open Questions:** None — all product, security, storage, API, and UI decisions are locked in [spec.md](spec.md).
