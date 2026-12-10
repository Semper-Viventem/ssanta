# Implement Feature 002: Authentication, User Profiles & Firebase Runtime Wiring

- **Date (UTC):** 2026-12-10 23:24 UTC
- **Scope:** `shared`, `backend`, `firebase`, `web`, `features`, `changelog`
- **Related Docs:** [002-auth-and-profiles/spec.md](../features/002-auth-and-profiles/spec.md) · [002-auth-and-profiles/plan.md](../features/002-auth-and-profiles/plan.md) · [api-contract.md](../architecture/api-contract.md) · [data-model.md](../architecture/data-model.md)

## What Changed

- **PR 1 (`feat/002-pr1-shared-auth-profile-contracts`):** Added `@ssanta/shared` profile contracts (`HttpsUrlSchema`, `NotificationPrefsSchema`, `UserProfileSchema`, `UpdateProfileRequestSchema`), named constants (`MAX_DISPLAY_NAME_LENGTH`, `MAX_AVATAR_URL_LENGTH`, `ME_ENDPOINT_PATH`, `FIRESTORE_BATCH_LIMIT`), weighted `Accept-Language` resolver, 1:1 `en`/`ru` auth/verification/profile/nav/dashboard/error i18n bundles, `firebase/.firebaserc` `"production": "ssanta-7d0b4"` alias, static ESLint ban on `firebase/analytics`, unit tests, and `shared/` + `firebase/` docs.
- **PR 2 (`feat/002-pr2-backend-auth-core-and-me-api`):** Added `TokenVerifier` and `UserProfileRepository` ports, `AppError`, `getOrBootstrapUserProfile` and `updateUserProfile` use cases, sanitized `ZodIssue` error mapping, `requireAuthenticatedUser` / `requireVerifiedEmail` Fastify hooks, `GET` / `PATCH /api/v1/me` routes (`Cache-Control: private, no-cache`), extended Pino PII/token redaction fields, and full contract/middleware/redaction test coverage.
- **PR 3 (`feat/002-pr3-backend-firebase-admin-adapters`):** Wired `firebase-admin` (`FirebaseTokenVerifier`, `FirestoreUserProfileRepository` with race-safe `createIfAbsent` and `<= 500`-op chunked `collectionGroup('members')` snapshot fan-out), `backend/.env.example`, unit/fan-out/emulator smoke tests, and `backend/` docs.
- **PR 4 (`feat/002-pr4-web-auth-adapters-and-state`):** Added `firebase/auth`-only adapter (with HMR-safe emulator connection), `MeApiClient`, hardened `sanitizeReturnToPath`, `auth-error-keys`, 5-state `AuthContext` (with Email/Password registration `displayName` coordination and locale sync), `web/.env.example`, and adapter/state unit tests.
- **PR 5a (`feat/002-pr5a-web-auth-ui-components`) & PR 5b (`feat/002-pr5b-web-router-and-auth-tests`):** Split original PR 5 cleanly into two stacked PRs to stay under the 750-line cap — adding widened `TranslateFn`, stateless `AppShellLayout`, `AuthPage`/`EmailAuthForm`/`PasswordResetForm`, `VerifyEmailPage`, `EmailVerificationBanner`, `AuthStatusFeedback`, `DashboardPlaceholderPage`, React Router v8 route gating (`/auth`, `/verify-email`, `/`, `/profile`), and migrated/expanded auth & verification UI tests.
- **PR 6 (`feat/002-pr6-web-profile-editor-and-docs`):** Added `useProfileEditor`, decomposed `ProfilePage` (`ProfileAvatarPreview` with `onError` & Latin/Cyrillic initials fallback, `ProfileNotificationSection` with optional toggles and non-toggleable Draw/Re-Draw notice), retired `ProfileRoutePlaceholder`, added `web/tests/ProfilePage.test.tsx`, updated `web/` docs, and marked Feature `002` `Implemented`.

## Why

- Establishes verified user identity (Google + Email/Password with email verification gate), persistent user profiles, live `en`/`ru` locale synchronization, and strict backend-only Cloud Firestore access (`firebase/auth` only on `web/`, default-deny `firestore.rules`, `firebase-admin` in `backend/`) as the prerequisite for Feature `003` Groups & Shareable Invite Links.
- Splitting PR 5 into PR 5a (stateless UI components) and PR 5b (router wiring + tests) preserved small, independently compilable, green PRs comfortably below the 750-line hand-written review cap while keeping every acceptance criterion (`AC-1`..`AC-9`) verified end-to-end.
