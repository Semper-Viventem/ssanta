# 2026-12-12 08:34 UTC — Implement Feature 008 (User Profile Avatar Upload & Management)

## Summary

Implemented **Feature `008`** ([spec.md](../features/008-user-avatar-upload/spec.md), [plan.md](../features/008-user-avatar-upload/plan.md)) across `@ssanta/shared`, `@ssanta/backend`, `@ssanta/web`, and `infra/`, enabling all authenticated users (both Email/Password and Google Sign-In, verified or unverified) to upload, replace, or remove a profile photo on `/profile` with server-side `256×256` WebP normalization, EXIF/GPS metadata stripping, private Cloud Storage storage under UID-free random UUIDv4 keys, cross-group `avatarUrlSnapshot` fan-out, and edge-cacheable `/api/v1/avatars/:avatarId` serving.

## What Changed

- **`@ssanta/shared`:**
  - Added avatar constants (`AVATAR_ALLOWED_CONTENT_TYPES`, `MAX_AVATAR_UPLOAD_BYTES`, `AVATAR_OUTPUT_SIZE_PX`, `AVATAR_OUTPUT_WEBP_QUALITY`, `AVATAR_MAX_INPUT_PIXELS`, rate-limit & cache constants, canonical lowercase UUIDv4 patterns, and `/api/v1/me/avatar` & `/api/v1/avatars` path constants) in `shared/src/domain/constants.ts`.
  - Added `PAYLOAD_TOO_LARGE` (`413`) and `UNSUPPORTED_MEDIA_TYPE` (`415`) to `API_ERROR_CODES`, plus `AvatarUrlSchema`, `AvatarIdParamSchema` (strict untrimmed lowercase UUIDv4), `isValidUploadedAvatarPath`, `isValidAvatarUrl`, and `AvatarMutationResponseSchema`.
  - Upgraded `UserProfileSchema`, `GroupMemberSchema`, `GifteeSummarySchema`, and `WishlistOwnerSummarySchema` to accept both `https://` URLs and `/api/v1/avatars/{uuid-v4}` paths while keeping `UpdateProfileRequestSchema` restricted to `HttpsUrlSchema.nullable()`.
  - Added localized `en`/`ru` strings for all `profile.avatar*` controls/notices and `errors.*` avatar validation/upload messages.
- **`@ssanta/backend` & `infra/`:**
  - Added `AvatarImageProcessor` (`SharpAvatarProcessor` using `sharp` with `sharp.cache(false)`, `sharp.concurrency(1)`, `AVATAR_MAX_INPUT_PIXELS`, EXIF auto-orientation, `256×256` center-crop WebP encoding, animated WebP flattening, and complete EXIF/GPS/ICC stripping) and `AvatarStorage` (`GcsAvatarStorage` over private `firebase-admin/storage` bucket).
  - Enforced strict ESLint boundary restrictions preventing `sharp` and `firebase-admin/storage` imports outside `backend/src/adapters/`.
  - Extended `env.ts` (`FIREBASE_STORAGE_BUCKET`, `FIREBASE_STORAGE_EMULATOR_HOST`), `logger.ts` (`avatarStoragePath` redaction + `/api/v1/avatars/[REDACTED]` URL redaction), and `error-mapper.ts` (shared `sendMappedHttpError` emitting unconditional `Cache-Control: no-store` on all `4xx`/`5xx` error responses and mapping `413`/`415`).
  - Persisted internal `avatarStoragePath` on `users/{uid}` only (never exposed in API DTOs or `members/{uid}` fan-out batches) and wired best-effort cleanup of replaced objects on `PATCH /api/v1/me`, `PUT /api/v1/me/avatar`, and `DELETE /api/v1/me/avatar`, plus orphan rollback on Firestore write failure.
  - Added `PUT /api/v1/me/avatar` (route-scoped binary parser with ordered pre-buffering `401` → `503` → `415` → `413` → `429` gates), `DELETE /api/v1/me/avatar` (idempotent removal), and public `GET /api/v1/avatars/:avatarId` (`image/webp`, `Cache-Control: public, max-age=31536000, immutable`, `Content-Security-Policy: default-src 'none'; sandbox`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`).
  - Added Alpine container `sharp` WebP encode smoke test to `.github/workflows/ci.yml` and documented private GCS bucket provisioning and IAM setup in `infra/README.md` and `infra/docs/architecture.md`.
- **`@ssanta/web`:**
  - Extracted shared `<UserAvatar>` (`web/src/ui/UserAvatar.tsx`, supporting `sm`/`md`/`lg` sizes, `default`/`giftee` accents, `AvatarUrlSchema` validation, `referrerPolicy="no-referrer"`, and deterministic Festive Initials fallback) and migrated `ProfileAvatarPreview` (retained as a thin `size="lg"` wrapper), `GroupMemberList`, and `MyAssignmentCard`.
  - Added `authenticatedBinaryRequest` (`AVATAR_UPLOAD_TIMEOUT_MS = 20_000`) and `MeApiClient.uploadMyAvatar` / `deleteMyAvatar`, wired `AuthContext.uploadAvatar` / `deleteAvatar`, added `useAvatarUpload` (client-side MIME/size validation, synchronous double-submit guard, unmount & `uid`-switch safety), and rendered `ProfileAvatarControls` on `/profile` without discarding unsaved profile edits.
- **Documentation & Tests:**
  - Added comprehensive unit, adapter, API contract (`T-17`), hardening, and web component tests across `shared/tests/`, `backend/tests/`, and `web/tests/`.
  - Marked Feature `008` as `Implemented` across `docs/features/008-user-avatar-upload/{spec,plan}.md`, `docs/features/README.md`, and `docs/product/roadmap.md`, and synced package docs across `shared/`, `backend/`, `web/`, and `infra/`.

## Decisions & Rationale

- **Pre-Buffering Gate Ordering on `PUT /api/v1/me/avatar`:** Running `onRequest` auth (`401`) followed by `preParsing` storage check (`503`), explicit `Content-Type` allowlist (`415`), `Content-Length` ceiling (`413`), and per-UID rate limiting (`429`) ensures unauthenticated, unconfigured, malformed, oversized, or rate-limited requests never buffer `5 MiB` in Cloud Run memory and pre-flight rejections never burn upload quota.
- **Split `avatar-api.test.ts` and `avatar-api-hardening.test.ts`:** Separating core `T-17` contract coverage from rollback, cleanup-error, storage-failure, header, and log-redaction hardening tests keeps every PR in the `master <- PR 1 <- PR 2 <- PR 3a <- PR 3b <- PR 3c <- PR 4 <- PR 5` stack well below the 750-line review ceiling.
- **Fail-Closed Until Bucket Provisioning:** Production Cloud Run boots cleanly if `FIREBASE_STORAGE_BUCKET` is not yet configured (returning `503` on upload and `404` on avatar fetch while preserving all Google `https://` avatars and existing features) until the private `gs://ssanta-7d0b4-avatars` bucket is provisioned and mounted post-merge.
