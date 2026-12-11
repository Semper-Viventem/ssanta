# `infra/` — Container, CI & Deployment Runbook

Production container packaging, CI verification pipeline, and deployment/DNS runbooks for **Secret Santa (`ssanta`)**.

## Contents

- [`Dockerfile`](Dockerfile) — Multi-stage `node:22-alpine` container for `@ssanta/backend` (Cloud Run and VPS portable).
- [`../.dockerignore`](../.dockerignore) — Minimal build context excluding secrets, docs, tests, and non-backend workspace sources while preserving workspace manifests for `npm ci`.
- [`../.github/workflows/ci.yml`](../.github/workflows/ci.yml) — GitHub Actions PR/push verification workflow (format, lint, typecheck, build, Vitest suites, Firestore Emulator rules tests, and Docker build check).
- [`docs/architecture.md`](docs/architecture.md) — Deployment topology, edge routing, scheduled jobs, and VPS portability design.

---

## 1. Local Docker Build & Run

Build from the **repository root** so all workspace manifests are in the build context:

```bash
docker build -f infra/Dockerfile -t ssanta-backend .
```

Run the production container locally and verify `GET /api/v1/health` (`infra/Dockerfile` defaults to `NODE_ENV=production`, where `APP_BASE_URL` and `INVITE_TOKEN_ENCRYPTION_KEY` are fail-closed required; pass `-e NODE_ENV=development` instead for quick local dev smoke checks):

```bash
docker run --rm -p 8080:8080 \
  -e LOG_LEVEL=info \
  -e APP_BASE_URL=https://example.com \
  -e INVITE_TOKEN_ENCRYPTION_KEY=$(openssl rand -hex 32) \
  ssanta-backend
curl -i http://127.0.0.1:8080/api/v1/health
```

> **Note on local port coordination:** Local non-container dev runs `@ssanta/backend` on `3001` so it does not collide with the Firestore Emulator (`8080`). When running the Docker container alongside the Firestore Emulator, map a different host port (e.g., `-p 3001:8080`).

### Local Development Port Map

| Service | Default Port | Notes |
| --- | --- | --- |
| Vite Dev Server (`@ssanta/web`) | `5173` | Proxies `/api/*` to `http://127.0.0.1:3001` |
| Fastify Dev Server (`@ssanta/backend`) | `3001` | Avoids collision with Firestore Emulator |
| Container / Cloud Run (`infra/Dockerfile`) | `8080` | `ENV PORT=8080`, `ENV HOST=0.0.0.0` |
| Cloud Firestore Emulator | `8080` | Configured in `firebase/firebase.json` |
| Firebase Auth Emulator | `9099` | Configured in `firebase/firebase.json` |
| Firebase Emulator Suite UI | `4000` | Configured in `firebase/firebase.json` |

---

## 2. Primary Deployment Topology (Google Cloud + Firebase)

Live GCP/Firebase provisioning happens in Milestone M5; the locked topology is:

1. **Static SPA (`web/dist`):** Deployed to **Firebase Hosting** over global CDN with SPA fallback (`** -> /index.html`).
2. **Backend API (`@ssanta/backend`):** Built from `infra/Dockerfile` and deployed to **Google Cloud Run** (`serviceId: ssanta-backend`, co-located in `us-central1` alongside Cloud Firestore `nam5` on `ssanta-7d0b4`). Firebase Hosting rewrites `/api/**` to Cloud Run (see `firebase/firebase.json`), keeping web and API same-origin.
3. **Scheduled Background Jobs (M5):** **Cloud Scheduler** sends an authenticated `POST` to `POST /internal/jobs/flush-wishlist-digests` directly on the Cloud Run service URL every **5 minutes** using a Cloud Run IAM OIDC service-account token. Because `/internal/**` is outside Firebase Hosting's `/api/**` rewrite, it is never publicly reachable through the web domain.

---

## 3. VPS Portability Guide (Docker + Caddy/Nginx)

`infra/Dockerfile` has zero Cloud Run-specific runtime dependencies. To host on a personal Linux VPS:

1. Build `web/dist` (`npm run build --workspace=@ssanta/web`) and copy static assets to `/var/www/ssanta`.
2. Run the container bound strictly to loopback with a restricted env file:
   ```bash
   docker run -d --name ssanta-backend --restart unless-stopped \
     -p 127.0.0.1:8080:8080 --env-file /etc/ssanta/backend.env ssanta-backend
   ```
3. Place **Caddy** (automatic Let's Encrypt TLS) or **Nginx** in front:
   - Reverse-proxy `/api/*` -> `http://127.0.0.1:8080`
   - Do **not** proxy `/internal/*` to the public internet
   - Serve `/var/www/ssanta` with `try_files {path} /index.html` for client-side routes
4. Schedule a host `cron` job every 5 minutes (M5+) calling `http://127.0.0.1:8080/internal/jobs/flush-wishlist-digests` with the configured `INTERNAL_JOB_SECRET` header.

---

## 4. GoDaddy Custom Domain DNS & TLS Checklist

Configure these DNS records in the GoDaddy DNS zone prior to M5 production launch:

### Web & API Custom Domain
- **Firebase Hosting (Primary):**
  - Add the custom domain in Firebase Console -> Hosting.
  - Create the Firebase-provided `TXT` domain-ownership verification record in GoDaddy.
  - Create the Firebase-provided `A` records (`@` / subdomain) and wait for automatic Google-managed HTTPS/TLS certificate provisioning.
- **VPS Alternative:**
  - Point `A` (and `AAAA` if IPv6 is enabled) records to the VPS public IP; Caddy/Certbot provisions Let's Encrypt TLS automatically.

### Transactional Email Authentication (Resend on GoDaddy, M5)
- **SPF (`TXT`):** Publish Resend's required `TXT` record on the verified sending domain/subdomain (e.g., `send.<yourdomain>`).
- **DKIM (`TXT`):** Publish Resend's domain-verification DKIM `TXT` record(s) exactly as generated in the Resend dashboard.
- **DMARC (`TXT`):** Publish `_dmarc.<yourdomain>` (e.g., `v=DMARC1; p=quarantine; rua=mailto:...`, tightening to `p=reject` after verifying delivery).
- Verify all three records show **Verified** in Resend before enabling live email delivery.

---

## 5. Runtime Environment Variables & Secrets

Never commit `.env*` files or secrets to Git. Inject production secrets via **GCP Secret Manager** (Cloud Run) or a root-owned `0600` env file (VPS).

| Variable | Milestone | Default / Required | Purpose |
| --- | --- | --- | --- |
| `NODE_ENV` | M1 | `production` (container) | Runtime mode (`development` / `test` / `production`) |
| `PORT` | M1 | `3001` dev / `8080` container | HTTP listen port (overridden by Cloud Run automatically) |
| `HOST` | M1 | `0.0.0.0` | HTTP bind interface |
| `LOG_LEVEL` | M1 | `info` | Pino structured log threshold (`debug`, `info`, `warn`, `error`) |
| `FIREBASE_PROJECT_ID` | M2 | Required in prod | Target Firebase / GCP project for `firebase-admin` |
| `INVITE_TOKEN_ENCRYPTION_KEY` | M2 | Secret (32 bytes) | AES-256-GCM key encrypting active group invite tokens at rest (introduced in M2 / Feature `003` alongside `APP_BASE_URL`) |
| `APP_BASE_URL` | M2 | Required in prod (HTTPS origin); defaults to `http://localhost:5173` in local dev/test | Public HTTPS origin used to construct shareable invite URLs (introduced in M2 / Feature `003`) and notification links (M5) |
| `RESEND_API_KEY` | M5 | Secret | Resend API credential behind `NotificationSender` port |
| `EMAIL_FROM_ADDRESS` | M5 | Required in prod | Verified custom-domain sender address for Resend |
| `INTERNAL_JOB_SECRET` | M5 (VPS) | Secret (VPS only) | Authenticates internal cron calls when not using Cloud Run IAM OIDC |

---

## Related Documentation

- Package Architecture: [`docs/architecture.md`](docs/architecture.md)
- Tech Stack & Hosting Spec: [`../docs/architecture/tech-stack.md`](../docs/architecture/tech-stack.md)
- System Architecture Overview: [`../docs/architecture/overview.md`](../docs/architecture/overview.md)
- API Contract: [`../docs/architecture/api-contract.md`](../docs/architecture/api-contract.md)
