# 2026-12-11 — Align Firebase Hosting Cloud Run Rewrite Region (`us-central1`) & Headers

## What Changed

- Added root `firebase.json` (`"public": "web/dist"`, Firestore rules/indexes under `firebase/`, Cloud Run `/api/**` rewrite to `ssanta-backend` in `us-central1`, and security/caching headers) and root `.firebaserc` so `firebase deploy --only hosting` runs cleanly from the repository root without path traversal outside `firebase/`.
- Added `.gcloudignore` to exclude `node_modules/`, `dist/`, `docs/`, and test files from `gcloud builds submit` staging uploads (reducing upload size from ~494 MB to < 1 MB).
- Updated `firebase/firebase.json` Hosting rewrite target from placeholder `europe-west1` to `us-central1` so `ssanta-backend` on Cloud Run is co-located with the live `ssanta-7d0b4` Cloud Firestore database (`nam5`), and added matching security/caching headers.
- Synchronized `firebase/docs/architecture.md` and `infra/README.md` with the `us-central1` region.

## Why

- Matches the live `ssanta-7d0b4` Firestore multi-region (`nam5`) to minimize backend-to-Firestore latency and prepares `firebase.json` for live Firebase Hosting + Cloud Run deployment on `https://ssanta-7d0b4.web.app`.
