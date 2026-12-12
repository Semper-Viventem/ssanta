# `@ssanta/firebase-rules` Architecture

## Overview

`@ssanta/firebase-rules` establishes the defense-in-depth data perimeter for **Secret Santa (`ssanta`)**. Rather than splitting authorization logic between client-side Firestore Security Rules and server-side API handlers, `ssanta` locks Cloud Firestore globally against all direct client SDK access and routes 100% of application data operations through `@ssanta/backend` via the Firebase Admin SDK.

## Module Layout

```text
firebase/
├── .firebaserc                   # Local emulator alias ("ssanta-local-dev"; no live GCP ID)
├── firebase.json                 # Firestore rules/indexes, Hosting rewrites, Emulator ports
├── firestore.rules               # Global default-deny ruleset (allow read, write: if false)
├── firestore.indexes.json        # Canonical composite indexes & members.uid field override
├── package.json                  # Workspace scripts (typecheck, test:rules, test:rules:direct)
├── tsconfig.json                 # Extends root strict NodeNext config (noEmit: true)
├── vitest.config.ts              # Vitest config with emulator-safe test/hook timeouts
├── tests/
│   └── firestore.rules.test.ts   # 4-actor x 5-op x 13-collection + collectionGroup deny tests
├── README.md
└── docs/
    └── architecture.md
```

## Security & Secrecy Invariants

- **Zero Client Firestore Surface:** `firestore.rules` denies every `read` and `write` under `match /{document=**}`. Even an authenticated Group Admin (`uid === group.adminUid`) cannot bypass server-side checks for `SANTA_ONLY` wishlists, admin-only exclusions, opt-in admin match-graph disclosure, or anonymous Q&A sender masking.
- **Admin SDK Exclusivity:** `@ssanta/backend` authenticates to Cloud Firestore using IAM/service-account credentials via `firebase-admin`, which bypasses client rules after verifying Firebase ID tokens, email verification status, and domain secrecy invariants.
- **Static & Runtime Enforcement:** Root ESLint rules forbid `web/src/` from importing `firebase/firestore`, while `tests/firestore.rules.test.ts` continuously verifies runtime denial against seeded documents across all 13 canonical `FIRESTORE_COLLECTIONS` from `@ssanta/shared` plus `collectionGroup` queries on `members` and `wishlistDigests`.

## Indexes & Hosting Alignment

- **Composite Indexes (`firestore.indexes.json`):** Mirrors [data-model.md](../../docs/architecture/data-model.md) §5 verbatim:
  - `members` (`COLLECTION_GROUP`): `(uid ASC, joinedAt DESC)` + single-field `uid ASC` override (`COLLECTION` & `COLLECTION_GROUP`).
  - `qaThreads` (`COLLECTION`): `(drawId ASC, gifteeUid ASC)`, `(drawId ASC, santaUid ASC)`, and `(drawId ASC, status ASC)`.
  - `wishlistDigests`: `COLLECTION_GROUP` `(status ASC, sendAfterAt ASC)` for scheduled digest sweeps and `COLLECTION` `(drawId ASC, status ASC)` for atomic Re-Draw/invalidation cancellation.
- **Firebase Hosting Topology (`firebase.json` & `firebase/firebase.json`):** Serves static SPA assets from `web/dist` / `../web/dist` (with `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `no-cache` on `/index.html`, and immutable caching on `/assets/**`), proxies `/api/**` same-origin to Cloud Run service `ssanta-backend` (`us-central1`, co-located with Firestore `nam5`), and falls back `**` to `/index.html` for client-side routing. Hosting uses `Referrer-Policy: strict-origin-when-cross-origin` on `**` (instead of `no-referrer`) so cross-origin OAuth popups and redirects retain bare-origin compatibility without leaking URL paths or invite tokens, paired with an explicit `/api/**` Hosting header override rule keeping `Referrer-Policy: no-referrer` on Cloud Run API rewrites (matching Fastify's backend header). Serving on custom domain `santa.kulikov.software` also supports same-origin `VITE_FIREBASE_AUTH_DOMAIN=santa.kulikov.software` (eliminating Safari/Firefox third-party storage partitioning on OAuth redirects) once the custom origin and `/__/auth/handler` redirect URI are registered on the GCP Web OAuth 2.0 Client.
- **Fast Unit Test Isolation:** `firebase/package.json` intentionally omits a `"test"` script so root `npm test` stays fast and Java-free, while `npm run test:rules` explicitly launches the Firestore Emulator Suite for rules validation locally and in CI.
