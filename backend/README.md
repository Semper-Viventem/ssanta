# `@ssanta/backend`

Trusted Fastify 5 + TypeScript + Zod + Pino API for **Secret Santa (`ssanta`)**, mediating `/api/v1/*` endpoints, enforcing secrecy/authorization invariants, redacting sensitive log fields, and abstracting outbound notifications.

## Responsibilities

- **HTTP (`src/http/`):** Fastify server factory (`buildServer`), `GET /api/v1/health` (`Cache-Control: no-store`), global security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`), and sanitized `ApiErrorEnvelope` mapping.
- **Application & Ports (`src/application/`, `src/ports/`):** Pure framework-free use cases (`getHealthStatus`) and ports (`Clock`, `NotificationSender`).
- **Adapters & Config (`src/adapters/`, `src/config/`):** Privacy-safe `ConsoleNotificationSender` M1 stub, Zod-validated `ServerConfig`, and Pino `REDACTED_LOG_PATHS`.

## Environment Variables

- `PORT` (default `3001`, integer `1..65535`; overridden to `8080` in Cloud Run / `infra/Dockerfile`)
- `HOST` (default `0.0.0.0`) · `NODE_ENV` (`development` | `test` | `production`, default `development`)
- `LOG_LEVEL` (`fatal` | `error` | `warn` | `info` | `debug` | `trace` | `silent`, default `info`)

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
