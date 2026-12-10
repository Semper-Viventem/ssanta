# `@ssanta/backend` Architecture

## Overview

`@ssanta/backend` enforces strict inward Clean Architecture layering (`http -> application -> ports <- adapters`, plus `config` and `@ssanta/shared`). Server wiring (`buildServer`) is decoupled from `src/index.ts` so contract, header, and error-envelope tests execute in memory via `server.inject()`.

## Module Layout

```text
backend/
├── src/
│   ├── config/       # env.ts (ServerConfig), logger.ts (Pino REDACTED_LOG_PATHS)
│   ├── ports/        # clock.ts (Clock, SystemClock), notification-sender.ts (NotificationSender)
│   ├── application/  # get-health-status.ts (pure health use case)
│   ├── adapters/     # console-notification-sender.ts (privacy-safe M1 stub)
│   ├── http/         # error-mapper.ts, health-route.ts, build-server.ts
│   └── index.ts      # Process entrypoint with SIGINT/SIGTERM graceful shutdown
└── tests/
    ├── env.test.ts               # Config defaults, overrides, invalid port rejection
    ├── health.test.ts            # Health contract, headers, 400/404/500 error envelopes
    └── logger-redaction.test.ts  # Pino secret redaction & ConsoleNotificationSender privacy
```

## Boundary & Secrecy Invariants

- **Inward Dependency Rule:** `src/application/` and `src/ports/` never import `fastify`, `firebase-admin`, `resend`, `src/http/`, or `src/adapters/` (statically enforced by root `eslint.config.mjs`).
- **Log Redaction by Default:** `REDACTED_LOG_PATHS` censors `req.headers.authorization`, `req.headers.cookie`, and top-level/nested `email`, `emails`, `inviteToken`, `inviteUrl`, `inviteTokenHash`, `inviteTokenCiphertext`, `assignments`, `pairs`, `giverUid`, `receiverUid`, `santaUid`, `gifteeUid`, `password`, and `token` to `"[REDACTED]"`.
- **Sanitized Errors & Headers:** Every response emits `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`; errors emit strict `ApiErrorEnvelope` payloads using typed `@ssanta/shared` `errors.*` keys without raw prose, `requestId`, or stack traces.
- **Milestone Extensions:** Firebase Admin Auth/Firestore adapters land in M2 behind `src/ports/`; Resend replaces `ConsoleNotificationSender` in M5 without changing use cases.
