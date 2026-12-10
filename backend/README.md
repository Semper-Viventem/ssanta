# `@ssanta/backend`

Trusted Fastify 5 + TypeScript + Zod + Pino + Firebase Admin API for **Secret Santa (`ssanta`)**, mediating `/api/v1/*` endpoints, enforcing secrecy/authorization invariants, redacting sensitive log fields, and abstracting outbound notifications.

## Responsibilities

- **HTTP (`src/http/`):** Fastify server factory (`buildServer`), `GET /api/v1/health` (`Cache-Control: no-store`), `GET`/`PATCH /api/v1/me` (`Cache-Control: private, no-cache`), Bearer token & verified-email hooks (`auth-hook.ts`), global security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`), and sanitized `ApiErrorEnvelope` mapping.
- **Application & Ports (`src/application/`, `src/ports/`):** Pure framework-free use cases (`getHealthStatus`, `getOrBootstrapUserProfile`, `updateUserProfile`), `AppError`, and ports (`Clock`, `NotificationSender`, `TokenVerifier`, `UserProfileRepository`).
- **Adapters & Config (`src/adapters/`, `src/config/`):** Firebase Admin bootstrap (`firebase-admin.ts`), `FirebaseTokenVerifier`, `FirestoreUserProfileRepository` (idempotent `createIfAbsent` and `<= 500`-op chunked member snapshot fan-out), privacy-safe `ConsoleNotificationSender` stub, Zod-validated `ServerConfig`, and Pino `REDACTED_LOG_PATHS`.

## Environment Variables

Copy [`.env.example`](.env.example) to `backend/.env` for local development (never commit real credentials):

- `PORT` (default `3001`, integer `1..65535`; overridden to `8080` in Cloud Run / `infra/Dockerfile`)
- `HOST` (default `0.0.0.0`) · `NODE_ENV` (`development` | `test` | `production`, default `development`)
- `LOG_LEVEL` (`fatal` | `error` | `warn` | `info` | `debug` | `trace` | `silent`, default `info`)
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

## Related Documentation

- Package Architecture: [docs/architecture.md](docs/architecture.md)
- API Contract: [../docs/architecture/api-contract.md](../docs/architecture/api-contract.md)
- Architecture Guidelines: [../docs/architecture/architecture-guidelines.md](../docs/architecture/architecture-guidelines.md)
