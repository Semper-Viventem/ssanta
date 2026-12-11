# `@ssanta/backend` Architecture

## Overview

`@ssanta/backend` enforces strict inward Clean Architecture layering (`http -> application -> ports <- adapters`, plus `config` and `@ssanta/shared`). Server wiring (`buildServer`) is decoupled from `src/index.ts` so HTTP contract, header, auth, and error-envelope tests execute in memory via `server.inject()` with typed fakes, while `src/index.ts` wires live Firebase Admin adapters.

## Module Layout

```text
backend/
├── .env.example      # Documented local emulator (ssanta-local-dev) vs. live (ssanta-7d0b4) env vars
├── src/
│   ├── config/       # env.ts (ServerConfig), logger.ts (Pino REDACTED_LOG_PATHS)
│   ├── ports/        # clock.ts, notification-sender.ts, token-verifier.ts, user-profile-repository.ts
│   ├── application/  # app-error.ts, get-health-status.ts, get-or-bootstrap-user-profile.ts, update-user-profile.ts
│   ├── adapters/     # firebase-admin.ts, firebase-token-verifier.ts, firestore-user-profile-repository.ts, console-notification-sender.ts
│   ├── http/         # auth-hook.ts, error-mapper.ts, health-route.ts, me-route.ts, build-server.ts
│   └── index.ts      # Process entrypoint wiring Firebase Admin adapters + graceful shutdown
└── tests/
    ├── env.test.ts                               # Config defaults, Firebase env overrides, invalid port rejection
    ├── health.test.ts                            # Health contract, headers, 400/404/500 error envelopes
    ├── logger-redaction.test.ts                  # Pino PII/secret redaction & ConsoleNotificationSender privacy
    ├── me-api.test.ts                            # Auth hooks & GET/PATCH /api/v1/me contract tests
    ├── firebase-admin.test.ts                    # Emulator vs. live ADC AppOptions & idempotent app reuse
    ├── firebase-token-verifier.test.ts           # Claim validation, explicit 401 codes, sanitized 500 propagation
    └── firestore-user-profile-repository.test.ts # createIfAbsent conflicts & <=500-op fan-out chunking
```

## Boundary & Secrecy Invariants

- **Inward Dependency Rule:** `src/application/` and `src/ports/` never import `fastify`, `firebase-admin`, `resend`, `src/http/`, or `src/adapters/` (statically enforced by root `eslint.config.mjs`).
- **Firebase Runtime Wiring:** `createFirebaseAdminClients` initializes `firebase-admin` idempotently using emulator env hosts (`ssanta-local-dev`, zero credentials) locally and ADC / `GOOGLE_APPLICATION_CREDENTIALS` (`ssanta-7d0b4`) in live environments. `FirebaseTokenVerifier` maps only explicit token-rejection codes and invalid `uid`/`email` claims to `401 UNAUTHENTICATED`, propagating unexpected infrastructure failures as sanitized `500 INTERNAL_ERROR` responses. `FirestoreUserProfileRepository` handles `ALREADY_EXISTS` races (`6` / `'already-exists'`) and chunks `collectionGroup('members')` snapshot fan-out into `<= FIRESTORE_BATCH_LIMIT` (`500`) writes per batch.
- **Log Redaction by Default:** `REDACTED_LOG_PATHS` censors `req.headers.authorization`, `req.headers.cookie`, and top-level/nested `email`, `emails`, `displayName`, `displayNameSnapshot`, `avatarUrl`, `avatarUrlSnapshot`, `idToken`, `inviteToken`, `inviteUrl`, `inviteTokenHash`, `inviteTokenCiphertext`, `assignments`, `pairs`, `giverUid`, `receiverUid`, `santaUid`, `gifteeUid`, `password`, and `token` to `"[REDACTED]"`.
- **Sanitized Errors & Headers:** Every response emits `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`; `/api/v1/me` emits `Cache-Control: private, no-cache`. Errors emit strict `ApiErrorEnvelope` payloads using typed `@ssanta/shared` `errors.*` keys without raw prose, `requestId`, or stack traces.
- **Milestone Extensions:** Resend replaces `ConsoleNotificationSender` in M5 without changing use cases.
