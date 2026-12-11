# `@ssanta/backend`

Trusted Fastify 5 + TypeScript + Zod + Pino + Firebase Admin API for **Secret Santa (`ssanta`)**, mediating `/api/v1/*` endpoints, enforcing secrecy/authorization invariants, redacting sensitive log fields, and abstracting outbound notifications.

## Responsibilities

- **HTTP (`src/http/`):** Fastify server factory (`buildServer`), `GET /api/v1/health` (`Cache-Control: no-store`), `GET`/`PATCH /api/v1/me`, all 18 verified group/invite/member endpoints (`groups-route.ts`, `invites-route.ts`, `members-route.ts`), all 7 verified M3 exclusion/draw/assignment/match-graph endpoints (`exclusions-route.ts`, `draw-route.ts`), and all 5 verified M4 per-group wishlist and dual-thread anonymous Q&A endpoints (`wishlists-route.ts`, `qa-route.ts`) with strict `@ssanta/shared` path-param/query/body Zod validation, Bearer token & verified-email hooks (`auth-hook.ts`), mandatory `Cache-Control: no-store` on secrecy/credential/wishlist/Q&A routes, global security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`), `Retry-After` headers on `429 RATE_LIMITED`, and sanitized `ApiErrorEnvelope` mapping.
- **Application & Ports (`src/application/`, `src/ports/`):** Pure framework-free use cases (`getHealthStatus`, profile bootstrap/update, group lifecycle, invite link & short-code credentials/preview/join, member leave/remove/admin-participation, exclusions CRUD, draw/re-draw, self-only assignment, match-graph disclosure, per-group wishlists, and dual-thread anonymous Q&A with opaque base64url cursor codec and per-UID rate limiting), `AppError` (including `422 MIN_PARTICIPANTS_NOT_MET` / `DRAW_INFEASIBLE`, `400 SPOILER_CONFIRMATION_REQUIRED`, `409 CONFLICT` `errors.qaThreadPaused`, and `400 VALIDATION_ERROR` `errors.invalidPaginationCursor`), and focused ports (`Clock`, `NotificationSender`, `TokenVerifier`, `UserProfileRepository`, `GroupRepository`, `DrawRepository`, `WishlistRepository`, `QaRepository`, `InviteTokenCipher`, `RateLimiter`).
- **Adapters & Config (`src/adapters/`, `src/config/`):** Firebase Admin bootstrap (`firebase-admin.ts`), `FirebaseTokenVerifier`, `FirestoreUserProfileRepository`, `FirestoreGroupRepository`, `FirestoreDrawRepository`, `FirestoreWishlistRepository` (server-side `SANTA_ONLY` visibility filtering, `A-6` non-participating Admin draft hiding, item `createdAt`/`updatedAt` preservation, and strict read-before-write atomic `wishlistDigests` debounced upsert), `FirestoreQaRepository` (dual-thread `asSanta`/`asGiftee` identity masking, strict active-round pair isolation returning `404` before cursor or status checks, chronological cursor pagination, and zero-`senderUid` atomic message writes), `AesGcmInviteTokenCipher`, `InMemoryRateLimiter`, privacy-safe `ConsoleNotificationSender`, Zod-validated `ServerConfig`, and Pino `REDACTED_LOG_PATHS` + `serializers.req` invite URL/referer redaction.

## Environment Variables

Copy [`.env.example`](.env.example) to `backend/.env` for local development (never commit real credentials):

- `PORT` (default `3001`, integer `1..65535`; overridden to `8080` in Cloud Run / `infra/Dockerfile`)
- `HOST` (default `0.0.0.0`) · `NODE_ENV` (`development` | `test` | `production`, default `development`)
- `LOG_LEVEL` (`fatal` | `error` | `warn` | `info` | `debug` | `trace` | `silent`, default `info`)
- `APP_BASE_URL` (canonical web origin for generated invite URLs; defaults to `http://localhost:5173` in `development`/`test`; strictly required `https:` origin without path/query/hash in `NODE_ENV=production`)
- `INVITE_TOKEN_ENCRYPTION_KEY` (32-byte key as 64-char hex or canonical base64, e.g. `openssl rand -hex 32`; strictly required in `NODE_ENV=production`, fail-closed on malformed values in all environments; uses a deterministic dev-only fallback with a startup warning when omitted in `development`/`test`)
- `FIREBASE_PROJECT_ID` (default `ssanta-local-dev` for local emulators; set `ssanta-7d0b4` for production)
- `FIREBASE_AUTH_EMULATOR_HOST` / `FIRESTORE_EMULATOR_HOST` (optional; e.g., `127.0.0.1:9099` and `127.0.0.1:8080` for credential-free local Firebase Emulator Suite development)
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
