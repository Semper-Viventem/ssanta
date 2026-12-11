# `@ssanta/backend` Architecture

## Overview

`@ssanta/backend` enforces strict inward Clean Architecture layering (`http -> application -> ports <- adapters`, plus `config` and `@ssanta/shared`). Server wiring (`buildServer`) is decoupled from `src/index.ts` so HTTP contract, header, auth, and error-envelope tests execute in memory via `server.inject()` with typed fakes, while `src/index.ts` wires live Firebase Admin adapters.

## Module Layout

```text
backend/
├── .env.example      # Documented local emulator (ssanta-local-dev) vs. live (ssanta-7d0b4) env vars
├── src/
│   ├── config/       # env.ts (ServerConfig, APP_BASE_URL, INVITE_TOKEN_ENCRYPTION_KEY), logger.ts (Pino redaction + serializers.req)
│   ├── ports/        # clock.ts, notification-sender.ts, token-verifier.ts, user-profile-repository.ts, group-repository.ts, invite-token-cipher.ts, rate-limiter.ts
│   ├── application/  # app-error.ts, health, profile, group-lifecycle, invite, and member use cases
│   ├── adapters/     # firebase-admin.ts, firebase-token-verifier.ts, firestore-user-profile-repository.ts, firestore-group-repository.ts, firestore-group-mappers.ts, firestore-group-invite-member-ops.ts, aes-gcm-invite-token-cipher.ts, in-memory-rate-limiter.ts, console-notification-sender.ts
│   ├── http/         # auth-hook.ts, error-mapper.ts, health-route.ts, me-route.ts, groups-route.ts, invites-route.ts, members-route.ts, build-server.ts
│   └── index.ts      # Process entrypoint wiring live Firestore, AES-GCM cipher, rate limiter & graceful shutdown
└── tests/            # Unit, Fastify inject contract, log-redaction, crypto, rate-limiter & deterministic fake-Firestore transaction suites
```

## Boundary & Secrecy Invariants

- **Inward Dependency Rule:** `src/application/` and `src/ports/` never import `fastify`, `firebase-admin`, `resend`, `src/http/`, or `src/adapters/` (statically enforced by root `eslint.config.mjs`).
- **Firebase Runtime Wiring:** `createFirebaseAdminClients` initializes `firebase-admin` idempotently using emulator env hosts (`ssanta-local-dev`, zero credentials) locally and ADC / `GOOGLE_APPLICATION_CREDENTIALS` (`ssanta-7d0b4`) in live environments. `FirebaseTokenVerifier` maps only explicit token-rejection codes and invalid `uid`/`email` claims to `401 UNAUTHENTICATED`, propagating unexpected infrastructure failures as sanitized `500 INTERNAL_ERROR` responses. `FirestoreUserProfileRepository` handles `ALREADY_EXISTS` races (`6` / `'already-exists'`) and chunks `collectionGroup('members')` snapshot fan-out into `<= FIRESTORE_BATCH_LIMIT` (`500`) writes per batch.
- **Groups, Invites & Encryption:** `FirestoreGroupRepository` executes all multi-document group, invite, and member mutations inside strict read-before-write Firestore transactions (`DRAWN -> REDRAW_REQUIRED` invalidation, pending `wishlistDigests` cancellation, atomic `exclusions`/`wishlists` cleanup with `A-6` Admin wishlist preservation, O(1) `participatingCount`, collision-safe `inviteCodes/{codeHash}` allocation with `MAX_INVITE_CODE_GENERATION_ATTEMPTS = 5`, legacy pre-004 `null` fallback, and two-phase permanent delete). `AesGcmInviteTokenCipher` hashes raw tokens and canonical short invite codes with SHA-256 (`inviteTokens/{tokenHash}`, `inviteCodes/{codeHash}`) and encrypts stored ciphertexts (`v1.<iv>.<tag>.<ct>`) with domain-separated AAD (`groupId` for tokens, `${groupId}:invite-code` for short codes); `InMemoryRateLimiter` enforces bounded sliding-window quotas with `Retry-After` headers (including `10 / 10 min` for `POST /api/v1/invites/code/preview` and `5 / 10 min` for `POST /api/v1/invites/code/join`).
- **Log Redaction by Default:** `REDACTED_LOG_PATHS` censors sensitive headers (`authorization`, `cookie`, `referer`) and fields (`email`, `displayName`, `inviteToken`, `inviteUrl`, `inviteCode`, `inviteCodeHash`, `inviteCodeCiphertext`, `inviteTokenEncryptionKey`, `assignments`, `santaUid`, `gifteeUid`, etc.) to `"[REDACTED]"`, while `serializers.req` strips headers and redacts `/api/v1/invites/:token` and `/invite/:token` URL paths while preserving `/api/v1/invites/code/{preview,join}` cleanly.
- **Sanitized Errors & Headers:** Every response emits `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`; `/api/v1/me` emits `Cache-Control: private, no-cache`. Errors emit strict `ApiErrorEnvelope` payloads using typed `@ssanta/shared` `errors.*` keys without raw prose, `requestId`, or stack traces.
- **Milestone Extensions:** Resend replaces `ConsoleNotificationSender` in M5 without changing use cases.
