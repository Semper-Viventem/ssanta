# Approve Feature 002 Specification & Plan: Authentication, Profiles & Firebase Runtime Wiring

- **Date (UTC):** 2026-12-10 22:22 UTC
- **Scope:** `features`, `arch`, `product`, `changelog`
- **Related Docs:** [002-auth-and-profiles/spec.md](../features/002-auth-and-profiles/spec.md) · [002-auth-and-profiles/plan.md](../features/002-auth-and-profiles/plan.md) · [api-contract.md](../architecture/api-contract.md) · [data-model.md](../architecture/data-model.md) · [roadmap.md](../product/roadmap.md)

## What Changed
- Authored and approved Feature `002` ([spec.md](../features/002-auth-and-profiles/spec.md) and [plan.md](../features/002-auth-and-profiles/plan.md)) covering Milestone M2 Part 1: `@ssanta/shared` profile contracts & `en`/`ru` auth/profile i18n bundles, `@ssanta/backend` `firebase-admin` ID-token verification & Firestore `GET`/`PATCH /api/v1/me` (with chunked member snapshot fan-out), `@ssanta/web` `firebase/auth`-only UI & React Router v7 shell + Profile editor, and the `ssanta-7d0b4` `production` alias in `firebase/.firebaserc`.
- Reconciled [docs/architecture/api-contract.md](../architecture/api-contract.md) §3.2 (`createdAt`/`updatedAt` timestamps, auto-bootstrap on direct `PATCH /api/v1/me`, single-write `email` sync, empty/whitespace `avatarUrl` normalization to `null`) and [docs/architecture/data-model.md](../architecture/data-model.md) §3 (`MAX_DISPLAY_NAME_LENGTH = 80`, `MAX_AVATAR_URL_LENGTH = 2048`, `FIRESTORE_BATCH_LIMIT = 500`) ahead of implementation.
- Updated [docs/product/roadmap.md](../product/roadmap.md), [docs/features/README.md](../features/README.md), and [README.md](../../README.md) to reflect Milestone M1 complete and Milestone M2 in progress (split cleanly into Feature `002` Auth/Profiles and Feature `003` Groups/Invites).

## Why
- Splitting Milestone M2 into two vertical features (`002-auth-and-profiles` and `003-groups-and-invites`) and structuring Feature `002` into a 6-PR stack keeps every PR independently compilable, green, and under 750 hand-written source + test lines.
- Independent fresh-context spec/plan review-and-fix loops resolved 2 High and 7 Medium findings (including the Firebase Email/Password registration `displayName` token-refresh race, `FirebaseTokenVerifier` outage-vs-401 separation, hardened `sanitizeReturnToPath`, uniform `'profile-error'` handling across all routes, and `avatarUrl` normalization parity) down to `0 High, 0 Medium` before writing code.
