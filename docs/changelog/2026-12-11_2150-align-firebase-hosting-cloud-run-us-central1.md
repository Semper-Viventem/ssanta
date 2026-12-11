# 2026-12-11 — Align Firebase Hosting Cloud Run Rewrite Region (`us-central1`) & Headers

## What Changed

- Updated `firebase/firebase.json` Hosting rewrite target from placeholder `europe-west1` to `us-central1` so `ssanta-backend` on Cloud Run is co-located with the live `ssanta-7d0b4` Cloud Firestore database (`nam5`).
- Added Firebase Hosting response headers in `firebase/firebase.json`:
  - Global security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`), keeping Google Sign-In popups intact.
  - `Cache-Control: no-cache` on `/index.html` and `Cache-Control: public, max-age=31536000, immutable` on content-hashed `/assets/**`.
- Synchronized `firebase/docs/architecture.md` and `infra/README.md` with the `us-central1` region.

## Why

- Matches the live `ssanta-7d0b4` Firestore multi-region (`nam5`) to minimize backend-to-Firestore latency and prepares `firebase.json` for live Firebase Hosting + Cloud Run deployment on `https://ssanta-7d0b4.web.app`.
