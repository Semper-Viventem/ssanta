# `@ssanta/backend`

Trusted Fastify 5 + TypeScript + Zod + Pino + Firebase Admin + Resend API for **Secret Santa (`ssanta`)**, mediating `/api/v1/*` and `/internal/jobs/*` endpoints, enforcing secrecy/authorization invariants, redacting sensitive log fields, and delivering privacy-first localized transactional emails.

## Responsibilities

- **HTTP (`src/http/`):** Fastify server factory (`buildServer`), `GET /api/v1/health` (`Cache-Control: no-store`), `GET`/`PATCH /api/v1/me`, profile avatar endpoints (`PUT`/`DELETE /api/v1/me/avatar` and public immutable CDN-cacheable `GET /api/v1/avatars/:avatarId` in `avatar-route.ts`), all 20 verified group/invite/member endpoints including `POST /api/v1/groups/:groupId/invite/emails` and `PATCH /api/v1/groups/:groupId/members/:memberUid/label` (`Cache-Control: no-store`) (`groups-route.ts`, `invites-route.ts`, `members-route.ts`), all 7 verified M3 exclusion/draw/assignment/match-graph endpoints (`exclusions-route.ts`, `draw-route.ts`), all 6 verified per-group wishlist, Admin wishlist reminder (`POST /api/v1/groups/:groupId/wishlists/reminders`), and dual-thread anonymous Q&A endpoints (`wishlists-route.ts`, `qa-route.ts`), and the non-public fail-closed scheduled sweeper `POST /internal/jobs/flush-wishlist-digests` (`internal-jobs-route.ts`) with strict `@ssanta/shared` path-param/query/body Zod validation, Bearer token & verified-email hooks (`auth-hook.ts`), mandatory `Cache-Control: no-store` on secrecy/credential/member-label/wishlist/Q&A/email/internal routes and all error responses, global security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`), `Retry-After` headers on `429 RATE_LIMITED` and `429 WISHLIST_REMINDER_COOLDOWN`, and sanitized `ApiErrorEnvelope` mapping (including `413 PAYLOAD_TOO_LARGE` and `415 UNSUPPORTED_MEDIA_TYPE`).
- **Application & Ports (`src/application/`, `src/ports/`):** Pure framework-free use cases (`getHealthStatus`, profile bootstrap/update with uploaded-avatar storage cleanup, avatar upload/delete/public-read with upload-first ordering and orphan rollback, group lifecycle with admin-only `hasWishlist` on `GroupMember` and `wishlistReminder` on `GroupDetail`, invite link & short-code credentials/preview/join, Admin invite-email batch dispatch with compensating quota refund on total `500` transport failure, member leave/remove/admin-participation/group-scoped Admin member labeling, exclusions CRUD, draw/re-draw with awaited best-effort localized email dispatch, self-only assignment, match-graph disclosure, per-group wishlists enforcing the empty-wishlist blocking/unpublish invariant, Admin wishlist reminders in `wishlist-reminder-use-cases.ts` with 24-hour cooldown & rollback on `0` delivered, dual-thread anonymous Q&A with opaque cursor codec, rate limiting & identity-masked email dispatch, fail-closed internal job auth, and debounced wishlist-digest sweeper), `AppError` (including `413 PAYLOAD_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`, `400 VALIDATION_ERROR` `errors.avatarInvalidImage` / `errors.wishlistEmptyNotAllowed`, `429 WISHLIST_REMINDER_COOLDOWN`, `503 INTERNAL_ERROR` `errors.avatarStorageNotConfigured`, `409 INVITE_EMAIL_LIMIT_REACHED`, `409 INVITE_DISABLED` `errors.inviteRotateRequired`, `500 INTERNAL_ERROR` `errors.emailDeliveryFailed` / `errors.wishlistReminderDeliveryFailed`, and `503 INTERNAL_ERROR` `errors.internalJobAuthNotConfigured`), and focused ports (`Clock`, `NotificationSender`, `TokenVerifier`, `UserProfileRepository`, `AvatarStorage`, `AvatarImageProcessor`, `GroupRepository`, `DrawRepository`, `WishlistRepository`, `WishlistReminderRepository`, `QaRepository`, `InviteEmailRepository`, `NotificationTargetRepository`, `WishlistDigestSweeperRepository`, `InternalJobOidcVerifier`, `InviteTokenCipher`, `RateLimiter`).
- **Adapters & Config (`src/adapters/`, `src/config/`):** Firebase Admin bootstrap (`firebase-admin.ts`), `FirebaseTokenVerifier`, `FirestoreUserProfileRepository`, `GcsAvatarStorage` (`firebase-admin/storage`), `SharpAvatarProcessor` (`sharp` EXIF-stripping `256×256` WebP normalization with pixel-bomb ceilings), `FirestoreGroupRepository`, `FirestoreDrawRepository`, `FirestoreWishlistRepository`, `FirestoreWishlistReminderRepository`, `FirestoreQaRepository`, `FirestoreInviteEmailRepository`, `FirestoreNotificationTargetRepository`, `FirestoreWishlistDigestRepository`, `ResendNotificationSender` + `OutboundRatePacer` (`resend-rate-pacer.ts`; official `resend` SDK v6 with pre-pacing suppression for `@ssanta.test` / `@santa.test` test domains, process-wide outbound rate pacing at default `minIntervalMs = 550` ms / ~1.8 req/s below Resend's 2 req/s limit while preserving `EMAIL_DISPATCH_CONCURRENCY = 5` batch orchestration, `DEFAULT_RESEND_MAX_RETRIES = 4` idempotency-preserving retries on retryable failures—`HTTP 429` / `rate_limit_exceeded` excluding quota exhaustion, transient `5xx` / `internal_server_error`, Resend SDK v6 network/transport `application_error` with `statusCode: null`, and thrown transport errors—honoring `Retry-After` or capped exponential backoff with shared `deferUntil` cooldown on `429` rate-limit errors even when `maxRetries` is exhausted, fail-fast zero-retry handling without `deferUntil` cooldown stalls on permanent `4xx` (`400`, `401`, `403`, `422 validation_error`) and non-transient `429` quota exhaustion (`daily_quota_exceeded`, `monthly_quota_exceeded`), and zero-PII retry/error logging), privacy-safe `ConsoleNotificationSender` fallback, `GoogleOidcTokenVerifier` (`google-auth-library`), `AesGcmInviteTokenCipher`, `InMemoryRateLimiter`, Zod-validated fail-closed `ServerConfig`, and Pino `REDACTED_LOG_PATHS` (including `adminLabel`, `gifteeAdminLabel`, `avatarStoragePath`, and `missingUids`) + `serializers.req` invite & `/api/v1/avatars/*` URL/referer/secret-header redaction.

## Environment Variables

Copy [`.env.example`](.env.example) to `backend/.env` for local development (never commit real credentials):

- `PORT` (default `3001`, integer `1..65535`; overridden to `8080` in Cloud Run / `infra/Dockerfile`)
- `HOST` (default `0.0.0.0`) · `NODE_ENV` (`development` | `test` | `production`, default `development`)
- `LOG_LEVEL` (`fatal` | `error` | `warn` | `info` | `debug` | `trace` | `silent`, default `info`)
- `APP_BASE_URL` (canonical web origin for invite URLs and email links; defaults to `http://localhost:5173` in `development`/`test`; strictly required `https:` origin without path/query/hash in `NODE_ENV=production`)
- `INVITE_TOKEN_ENCRYPTION_KEY` (32-byte key as 64-char hex or canonical base64, e.g. `openssl rand -hex 32`; strictly required in `NODE_ENV=production`, fail-closed on malformed values in all environments; uses a deterministic dev-only fallback with a startup warning when omitted in `development`/`test`)
- `RESEND_API_KEY` / `EMAIL_FROM_ADDRESS` (optional; when `RESEND_API_KEY` is set, `EMAIL_FROM_ADDRESS` is fail-closed required and validated against control chars, commas, semicolons, and malformed brackets/addresses; omitting `RESEND_API_KEY` falls back to `ConsoleNotificationSender` with a startup warning in `production`)
- `INTERNAL_JOB_SECRET` (optional shared secret for `X-Internal-Job-Secret` timing-safe auth on `POST /internal/jobs/flush-wishlist-digests`; requires `>= 32` chars in `production`, zero control chars)
- `INTERNAL_JOB_OIDC_AUDIENCE` / `INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` (optional Cloud Scheduler / Cloud Run OIDC JWT verification; `INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` is fail-closed required whenever `INTERNAL_JOB_OIDC_AUDIENCE` is configured in production (`NODE_ENV=production`) while remaining optional in `development`/`test`, and setting service account email without audience fails startup closed in all environments; if neither `INTERNAL_JOB_SECRET` nor `INTERNAL_JOB_OIDC_AUDIENCE` is configured, the sweeper returns `503`)
- `FIREBASE_PROJECT_ID` (default `ssanta-local-dev` for local emulators; set `ssanta-7d0b4` for production)
- `FIREBASE_STORAGE_BUCKET` (optional private GCS bucket name, e.g., `ssanta-7d0b4-avatars`, validated against GCS naming rules with zero control chars or `..`; when unset, `PUT /api/v1/me/avatar` fails closed with `503` and `GET /api/v1/avatars/:avatarId` returns `404`)
- `FIREBASE_AUTH_EMULATOR_HOST` / `FIRESTORE_EMULATOR_HOST` / `FIREBASE_STORAGE_EMULATOR_HOST` (optional; e.g., `127.0.0.1:9099`, `127.0.0.1:8080`, and `127.0.0.1:9199` for credential-free local Firebase Emulator Suite development)
- Live Firebase (`ssanta-7d0b4`): omit emulator host env vars and authenticate via Cloud Run Application Default Credentials (ADC) or `GOOGLE_APPLICATION_CREDENTIALS` pointing to an outside-repo service account JSON file.

## Commands

```bash
npm run build --workspace=@ssanta/backend
npm run typecheck --workspace=@ssanta/backend
npm run test --workspace=@ssanta/backend
npm run dev --workspace=@ssanta/backend
```

## Seeding Test Members (Local Dev & E2E)

Populate a group with verified `@ssanta.test` (RFC 2606 reserved) accounts and clean them up afterward using `scripts/seed-group-members.ts` (refuses to run when `NODE_ENV=production` and automatically loads `backend/.env` for emulator or dev Firebase settings):

```bash
# Seed 5 members via short invite code, raw token, or invite URL
npm run seed:members -- --code ABCD-EFGH
npm run seed:members -- --token <rawToken> --count 8 --locale ru
npm run seed:members -- --url http://localhost:5173/invite/<rawToken> --count 3

# Clean up a seeded run (removes from group, deletes users/{uid} & Firebase Auth accounts)
npm run seed:members -- --cleanup <runId> --group <groupId>
```

For automated E2E tests, import `seedTestMembers`, `cleanupSeededMembers`, and `assertNonProductionSeedEnv` directly from `backend/scripts/seed-group-members-lib.ts` with injected repositories and auth clients.

## Related Documentation

- Package Architecture: [docs/architecture.md](docs/architecture.md)
- API Contract: [../docs/architecture/api-contract.md](../docs/architecture/api-contract.md)
- Architecture Guidelines: [../docs/architecture/architecture-guidelines.md](../docs/architecture/architecture-guidelines.md)
