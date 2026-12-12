# `infra/` Architecture

## Overview

`infra/` defines the runtime container boundary, edge routing topology, CI verification pipeline, and VPS portability contract for **Secret Santa (`ssanta`)**. It enforces two core architectural goals from [tech-stack.md](../../docs/architecture/tech-stack.md) and [overview.md](../../docs/architecture/overview.md):

1. **Same-Origin Secrecy Perimeter:** Browser clients talk to a single GoDaddy custom domain; static SPA assets and `/api/v1/*` requests share one origin while Cloud Firestore remains unreachable directly from clients (`allow read, write: if false`).
2. **Zero Cloud Lock-In on Compute:** `@ssanta/backend` ships as a standard non-root stateless OCI container (`infra/Dockerfile`) that runs identically on Google Cloud Run and on a personal VPS behind Caddy or Nginx.

## Production Deployment Topology

```mermaid
flowchart LR
    Browser["Browser (Desktop / Mobile)"]
    Domain["GoDaddy Custom Domain (HTTPS / TLS)"]

    subgraph Edge["Edge Layer (Firebase Hosting or VPS Caddy/Nginx)"]
        Static["Static SPA Assets (web/dist)"]
        ApiProxy["Reverse Proxy (/api/**)"]
    end

    subgraph Compute["Stateless Backend Container (Cloud Run or VPS Docker)"]
        Backend["@ssanta/backend (Fastify 5, Port 8080, non-root node)"]
    end

    subgraph DataAndMail["Managed Platform Services"]
        Auth["Firebase Auth"]
        Firestore["Cloud Firestore (Default-Deny Rules)"]
        Storage["Private Cloud Storage (Uniform IAM, No Public Access)"]
        Resend["Resend Email API (SPF/DKIM/DMARC)"]
    end

    Scheduler["Cloud Scheduler (IAM OIDC) or VPS Cron"]

    Browser -->|"HTTPS"| Domain
    Browser -->|"firebase/auth only"| Auth
    Domain --> Static
    Domain --> ApiProxy
    ApiProxy -->|"/api/v1/*"| Backend
    Scheduler -->|"POST /internal/jobs/flush-wishlist-digests"| Backend
    Backend -->|"firebase-admin"| Firestore
    Backend -->|"firebase-admin/storage"| Storage
    Backend -->|"Verify ID Token"| Auth
    Backend -->|"M5+ NotificationSender"| Resend
```

## Container Build & Runtime Design (`infra/Dockerfile`)

`infra/Dockerfile` uses a two-stage `node:22-alpine` build optimized for minimal attack surface and deterministic npm v10 workspace resolution:

- **Stage 1 (`builder`):** Copies root `package.json`, `package-lock.json`, `tsconfig.base.json`, and all four workspace manifests (`shared`, `backend`, `web`, `firebase`) so `npm ci` validates the workspace lockfile strictly. Installs only `@ssanta/shared`, `@ssanta/backend`, and root TypeScript build dependencies (`--workspace=@ssanta/shared --workspace=@ssanta/backend --include-workspace-root`), then compiles `@ssanta/shared` before `@ssanta/backend`.
- **Stage 2 (`runner`):** Starts from a clean `node:22-alpine` image, installs production-only dependencies (`npm ci --omit=dev --workspace=@ssanta/shared --workspace=@ssanta/backend`), clears the npm cache, and copies only compiled `shared/dist` and `backend/dist` artifacts. Because `shared/package.json` stays in place alongside the workspace symlink in `node_modules/@ssanta/shared`, Node.js 22 native ESM `"exports"` resolution resolves `@ssanta/shared` cleanly at runtime.
- **Hardening Defaults:** Runs as the unprivileged `node` user (`USER node`), sets `NODE_ENV=production`, `HOST=0.0.0.0`, and `PORT=8080`, and excludes tests, docs, `.git`, `.env*`, and unrelated workspace source trees via `.dockerignore`.

## Edge Routing & Internal Job Isolation

- **Public Routes (`/api/**`):** Rewritten by Firebase Hosting (or VPS reverse proxy) to `@ssanta/backend`. All sensitive responses and all `4xx`/`5xx` error responses set `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`. Uploaded profile avatars (`GET /api/v1/avatars/:avatarId`) are served exclusively by `@ssanta/backend` from the private Cloud Storage bucket with `Content-Type: image/webp`, `Content-Security-Policy: default-src 'none'; sandbox`, and `Cache-Control: public, max-age=31536000, immutable` so Firebase Hosting's CDN caches them at the edge while keeping the bucket 100% private.
- **Internal Scheduled Routes (`/internal/jobs/*`):** Strictly excluded from public edge rewrites. `POST /internal/jobs/flush-wishlist-digests` fails closed (`503`) if neither `INTERNAL_JOB_SECRET` nor `INTERNAL_JOB_OIDC_AUDIENCE` is configured. On GCP, Cloud Scheduler invokes Cloud Run directly every 5 minutes (`--http-method=POST --headers="Content-Type=application/json" --message-body="{}"`) with an IAM OIDC token verified against `INTERNAL_JOB_OIDC_AUDIENCE` and `INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` (fail-closed required in `NODE_ENV=production`; optional only in `development`/`test`); on a VPS, host cron calls loopback (`127.0.0.1:8080`) with a timing-safe `X-Internal-Job-Secret` header.

## CI Quality Gate (`.github/workflows/ci.yml`)

Every Pull Request (including stacked PRs targeting non-`master` base branches) and push to `master` executes a single deterministic `verify` job on `ubuntu-latest` with Node.js 22, Temurin Java 21 (for the Firestore Emulator), least-privilege `contents: read` permissions, and PR concurrency cancellation:

1. `npm ci` — reproducible lockfile install
2. `npm run format:check` — Prettier compliance
3. `npm run build` — topological production build (`shared`, `backend`, `web`)
4. `npm run lint` — ESLint 9 strict TypeScript + Clean Architecture layer-boundary rules (also pre-builds `@ssanta/shared` for clean-checkout safety)
5. `npm run typecheck` — strict TypeScript 5.x verification across all 4 workspaces (also pre-builds `@ssanta/shared` for clean-checkout safety)
6. `npm test` — Vitest unit, API contract, and React component tests
7. `npm run test:rules` — Firestore Emulator default-deny security rules matrix
8. `docker build -f infra/Dockerfile -t ssanta-backend:ci .` — verifies production container buildability
9. `docker run --rm ssanta-backend:ci node -e "..."` — verifies `sharp` native Alpine/musl libvips WebP encoding inside the runner container

## Related Documentation

- Operational Runbook: [`../README.md`](../README.md)
- Tech Stack & Hosting Spec: [`../../docs/architecture/tech-stack.md`](../../docs/architecture/tech-stack.md)
- Architecture & Secrecy Guidelines: [`../../docs/architecture/architecture-guidelines.md`](../../docs/architecture/architecture-guidelines.md)
- Data Model: [`../../docs/architecture/data-model.md`](../../docs/architecture/data-model.md)
- API Contract: [`../../docs/architecture/api-contract.md`](../../docs/architecture/api-contract.md)
