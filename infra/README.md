# `infra/` — Container, CI & Deployment Runbook

Production container packaging, CI verification pipeline, and deployment/DNS/scheduler runbooks for **Secret Santa (`ssanta`)**.

## Contents

- [`Dockerfile`](Dockerfile) — Multi-stage `node:22-alpine` container for `@ssanta/backend` (Cloud Run and VPS portable).
- [`../.dockerignore`](../.dockerignore) — Minimal build context excluding secrets, docs, tests, and non-backend workspace sources while preserving workspace manifests for `npm ci`.
- [`../.github/workflows/ci.yml`](../.github/workflows/ci.yml) — GitHub Actions PR/push verification workflow (format, lint, typecheck, build, Vitest suites, Firestore Emulator rules tests, Docker build check, and Alpine `sharp` native WebP smoke test).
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
| Firebase Storage Emulator | `9199` | Optional local emulator for profile avatar uploads (`FIREBASE_STORAGE_EMULATOR_HOST`) |
| Firebase Emulator Suite UI | `4000` | Configured in `firebase/firebase.json` |

---

## 2. Primary Deployment Topology (Google Cloud + Firebase — `ssanta-7d0b4`)

Production runs on GCP/Firebase project `ssanta-7d0b4` (`https://santa.kulikov.software`):

1. **Static SPA (`web/dist`):** Deployed to **Firebase Hosting** over global CDN with SPA fallback (`** -> /index.html`).
2. **Backend API (`@ssanta/backend`):** Built from `infra/Dockerfile` and deployed to **Google Cloud Run** (`serviceId: ssanta-backend`, region `us-central1`, co-located alongside Cloud Firestore `nam5`). Firebase Hosting rewrites `/api/**` to Cloud Run (see `firebase/firebase.json`), keeping web and API same-origin.
3. **Scheduled Wishlist Digest Sweeper (`flush-wishlist-digests`):** **Cloud Scheduler** sends an authenticated `POST` every **5 minutes** directly to the Cloud Run service URL (`POST https://<cloud-run-service-url>/internal/jobs/flush-wishlist-digests`). Because `/internal/**` is outside Firebase Hosting's `/api/**` rewrite, it is never publicly reachable through the web domain.

### Provisioning Private Avatar Storage Bucket (`ssanta-7d0b4-avatars`)

Create a private Cloud Storage bucket in `us-central1` (within GCP's 5 GB `us-central1` free tier) with uniform bucket-level access and public access prevention enforced, grant `roles/storage.objectAdmin` strictly to the Cloud Run backend service account, and mount `FIREBASE_STORAGE_BUCKET=ssanta-7d0b4-avatars` on `ssanta-backend`:

```bash
gcloud storage buckets create gs://ssanta-7d0b4-avatars \
  --project=ssanta-7d0b4 \
  --location=us-central1 \
  --uniform-bucket-level-access \
  --public-access-prevention

gcloud storage buckets add-iam-policy-binding gs://ssanta-7d0b4-avatars \
  --member="serviceAccount:ssanta-backend-sa@ssanta-7d0b4.iam.gserviceaccount.com" \
  --role="roles/storage.objectAdmin"
```

*(Direct bucket URLs remain blocked; all avatar reads are served via `GET /api/v1/avatars/:avatarId` and cached at the Firebase Hosting CDN edge with `Cache-Control: public, max-age=31536000, immutable`.)*

### Provisioning Cloud Scheduler (`flush-wishlist-digests`)

Create a dedicated least-privilege service account with `roles/run.invoker` on `ssanta-backend`, mount both `INTERNAL_JOB_OIDC_AUDIENCE` and `INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` on Cloud Run (`INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` is fail-closed required whenever `INTERNAL_JOB_OIDC_AUDIENCE` is configured in `NODE_ENV=production`), and create the scheduler job:

```bash
gcloud scheduler jobs create http flush-wishlist-digests \
  --location=us-central1 \
  --schedule="*/5 * * * *" \
  --uri="https://<cloud-run-service-url>/internal/jobs/flush-wishlist-digests" \
  --http-method=POST \
  --headers="Content-Type=application/json" \
  --message-body="{}" \
  --oidc-service-account-email="ssanta-scheduler@ssanta-7d0b4.iam.gserviceaccount.com" \
  --oidc-token-audience="https://<cloud-run-service-url>"
```

*(Alternatively, mount `INTERNAL_JOB_SECRET` via GCP Secret Manager and send it in the `X-Internal-Job-Secret` header; if neither `INTERNAL_JOB_SECRET` nor `INTERNAL_JOB_OIDC_AUDIENCE` is configured, the endpoint fails closed with HTTP `503`.)*

---

## 3. VPS Portability Guide (Docker + Caddy/Nginx)

`infra/Dockerfile` has zero Cloud Run-specific runtime dependencies. To host on a personal Linux VPS:

1. Build `web/dist` (`npm run build --workspace=@ssanta/web`) and copy static assets to `/var/www/ssanta`.
2. Run the container bound strictly to loopback with a restricted `0600` env file:
   ```bash
   docker run -d --name ssanta-backend --restart unless-stopped \
     -p 127.0.0.1:8080:8080 --env-file /etc/ssanta/backend.env ssanta-backend
   ```
3. Place **Caddy** (automatic Let's Encrypt TLS) or **Nginx** in front:
   - Reverse-proxy `/api/*` -> `http://127.0.0.1:8080`
   - Do **not** proxy `/internal/*` to the public internet
   - Serve `/var/www/ssanta` with `try_files {path} /index.html` for client-side routes
4. Schedule a host `cron` job every 5 minutes calling loopback directly with `INTERNAL_JOB_SECRET`:
   ```cron
   */5 * * * * curl -fsS -X POST -H "X-Internal-Job-Secret: $INTERNAL_JOB_SECRET" http://127.0.0.1:8080/internal/jobs/flush-wishlist-digests > /dev/null
   ```

---

## 4. GoDaddy Custom Domain DNS & TLS Checklist

Configure these DNS records in the GoDaddy DNS zone for `santa.kulikov.software`:

### Web & API Custom Domain
- **Firebase Hosting (Primary):**
  - Add the custom domain in Firebase Console -> Hosting.
  - Create the Firebase-provided `TXT` domain-ownership verification record in GoDaddy.
  - Create the Firebase-provided `A` records (`@` / subdomain) and wait for automatic Google-managed HTTPS/TLS certificate provisioning.
  - Firebase Hosting responses (`firebase.json` & `firebase/firebase.json`) emit `Referrer-Policy: strict-origin-when-cross-origin` (preserving bare-origin OAuth popup/redirect compatibility without leaking paths or invite tokens), while backend `/api/**` Fastify responses keep `Referrer-Policy: no-referrer`.
- **VPS Alternative:**
  - Point `A` (and `AAAA` if IPv6 is enabled) records to the VPS public IP; Caddy/Certbot provisions Let's Encrypt TLS automatically.

### Same-Origin Firebase Auth Custom Domain (Google OAuth)
To eliminate cross-origin third-party storage partitioning on Safari/Firefox during Google OAuth redirect sign-in, configure the custom domain as the same-origin Firebase `authDomain` (`VITE_FIREBASE_AUTH_DOMAIN=santa.kulikov.software` in `@ssanta/web`):
1. Open **Google Cloud Console -> APIs & Services -> Credentials** for project `ssanta-7d0b4` and edit the **Web OAuth 2.0 Client** used by Firebase Auth.
2. Add `https://santa.kulikov.software` under **Authorized JavaScript origins**.
3. Add `https://santa.kulikov.software/__/auth/handler` under **Authorized redirect URIs**.
4. Confirm `santa.kulikov.software` is listed under **Firebase Console -> Authentication -> Settings -> Authorized domains**, then deploy `@ssanta/web` built with `VITE_FIREBASE_AUTH_DOMAIN=santa.kulikov.software`.

### Transactional Email Authentication (Resend on GoDaddy)
1. Add the sending domain (e.g., `santa.kulikov.software` or `send.santa.kulikov.software`) in the Resend dashboard.
2. Publish the Resend-generated DNS records in GoDaddy:
   - **SPF (`TXT` / `MX`):** Publish Resend's required SPF `TXT` (and bounce `MX` if using the `send` subdomain) record.
   - **DKIM (`TXT`):** Publish Resend's domain-verification DKIM `TXT` record(s) exactly as generated in Resend.
   - **DMARC (`TXT`):** Publish `_dmarc.santa.kulikov.software` (e.g., `v=DMARC1; p=quarantine; rua=mailto:...`, tightening to `p=reject` after verifying delivery).
3. **Disable Open & Click Tracking** in Resend domain settings to preserve strict privacy-first, tracking-free compliance.
4. Confirm all records show **Verified** in Resend, store `RESEND_API_KEY` in GCP Secret Manager, and mount it into Cloud Run `ssanta-backend` alongside `EMAIL_FROM_ADDRESS="Secret Santa <noreply@santa.kulikov.software>"`.

---

## 5. Runtime Environment Variables & Secrets

Never commit `.env*` files or secrets to Git. Inject production secrets via **GCP Secret Manager** (Cloud Run) or a root-owned `0600` env file (VPS).

| Variable | Milestone | Default / Required | Purpose |
| --- | --- | --- | --- |
| `NODE_ENV` | M1 | `production` (container) | Runtime mode (`development` / `test` / `production`) |
| `PORT` | M1 | `3001` dev / `8080` container | HTTP listen port (overridden by Cloud Run automatically) |
| `HOST` | M1 | `0.0.0.0` | HTTP bind interface |
| `LOG_LEVEL` | M1 | `info` | Pino structured log threshold (`debug`, `info`, `warn`, `error`) |
| `FIREBASE_PROJECT_ID` | M2 | Required in prod | Target Firebase / GCP project for `firebase-admin` (`ssanta-7d0b4`) |
| `INVITE_TOKEN_ENCRYPTION_KEY` | M2 | Secret (32 bytes) | AES-256-GCM key encrypting active group invite tokens & codes at rest |
| `APP_BASE_URL` | M2 | Required in prod (HTTPS origin); defaults to `http://localhost:5173` in local dev/test | Public HTTPS origin used to construct shareable invite URLs and notification links |
| `RESEND_API_KEY` | M5 | Optional secret (falls back to console stub if unset) | Resend API credential behind `NotificationSender` port |
| `EMAIL_FROM_ADDRESS` | M5 | Required when `RESEND_API_KEY` is set | Verified custom-domain sender address (e.g., `Secret Santa <noreply@santa.kulikov.software>`) |
| `INTERNAL_JOB_SECRET` | M5 | Optional secret (`>= 32` chars in prod) | Timing-safe `X-Internal-Job-Secret` auth for `/internal/jobs/flush-wishlist-digests` (VPS cron or header auth) |
| `INTERNAL_JOB_OIDC_AUDIENCE` | M5 | Optional HTTPS URL | Expected `aud` claim for Cloud Scheduler OIDC Bearer JWT verification on `/internal/jobs/flush-wishlist-digests` |
| `INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` | M5 | Required when `INTERNAL_JOB_OIDC_AUDIENCE` is set in `NODE_ENV=production` (optional in dev/test; requires `INTERNAL_JOB_OIDC_AUDIENCE`) | Pins Cloud Scheduler OIDC token `email` (`email_verified: true`) to a dedicated invoker service account |
| `FIREBASE_STORAGE_BUCKET` | M6 | Optional GCS bucket name (e.g., `ssanta-7d0b4-avatars`); uploads return `503` when unset | Private Cloud Storage bucket storing normalized `avatars/{uuid-v4}.webp` profile photos |
| `FIREBASE_STORAGE_EMULATOR_HOST` | M6 | Optional `host:port` (e.g., `127.0.0.1:9199`) | Local Firebase Storage Emulator host for development and testing |

---

## Related Documentation

- Package Architecture: [`docs/architecture.md`](docs/architecture.md)
- Tech Stack & Hosting Spec: [`../docs/architecture/tech-stack.md`](../docs/architecture/tech-stack.md)
- System Architecture Overview: [`../docs/architecture/overview.md`](../docs/architecture/overview.md)
- API Contract: [`../docs/architecture/api-contract.md`](../docs/architecture/api-contract.md)
