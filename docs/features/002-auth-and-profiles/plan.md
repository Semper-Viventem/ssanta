# Technical Plan: 002 — Authentication, User Profiles & Firebase Runtime Wiring

- **Status:** Implemented
- **Product Specification:** [spec.md](spec.md)
- **Affected Packages:** `shared`, `backend`, `web`, `firebase`

## 1. Architecture & Design Summary

Feature `002` wires live **Firebase Authentication** (`web/` + `backend/`) and **Cloud Firestore** (`backend/` only via `firebase-admin`) into the Milestone M1 monorepo while strictly honoring Clean Architecture inward boundaries ([docs/architecture/architecture-guidelines.md](../../architecture/architecture-guidelines.md)), code craft standards ([docs/architecture/engineering-principles.md](../../architecture/engineering-principles.md)), and the locked M1 stack ([docs/architecture/tech-stack.md](../../architecture/tech-stack.md)).

```mermaid
flowchart TB
    subgraph Shared["@ssanta/shared (Pure Domain, Contracts & i18n)"]
        ProfileContracts["NotificationPrefsSchema, UserProfileSchema, UpdateProfileRequestSchema"]
        ProfileConstants["MAX_DISPLAY_NAME_LENGTH, MAX_AVATAR_URL_LENGTH, ME_ENDPOINT_PATH, FIRESTORE_BATCH_LIMIT"]
        LocaleHelpers["resolveSupportedLocale, resolveAcceptLanguageLocale, en.json & ru.json"]
    end

    subgraph Web["@ssanta/web (React 19 + React Router v8 + firebase/auth ONLY)"]
        WebRouter["App.tsx (Routes: /auth, /verify-email, /, /profile)"]
        WebUI["ui/ (AppShellLayout, AuthPage/EmailAuthForm/PasswordResetForm, VerifyEmailPage, EmailVerificationBanner, ProfilePage/ProfileAvatarPreview/ProfileNotificationSection, DashboardPlaceholderPage)"]
        WebState["state/ (AuthContext + AuthStatus, auth-error-keys, useProfileEditor, sanitizeReturnToPath)"]
        WebAdapters["adapters/ (firebase-auth.ts + google-oauth-environment.ts AuthClient, api-client.ts meClient)"]
    end

    subgraph Backend["@ssanta/backend (Fastify 5 + firebase-admin)"]
        BackendHTTP["http/ (auth-hook.ts, me-route.ts, error-mapper.ts, build-server.ts)"]
        BackendApp["application/ (app-error.ts, get-user-profile.ts, update-user-profile.ts)"]
        BackendPorts["ports/ (TokenVerifier, UserProfileRepository)"]
        BackendAdapters["adapters/ (firebase-admin.ts, FirebaseTokenVerifier, FirestoreUserProfileRepository)"]
    end

    subgraph Firebase["Firebase Auth & Cloud Firestore (Emulator / ssanta-7d0b4)"]
        FirebaseAuth["Firebase Auth (Google + Email/Password)"]
        FirestoreDB["Cloud Firestore (users/{uid}, collectionGroup members) — Default-Deny Rules"]
    end

    WebRouter --> WebState
    WebRouter --> WebUI
    WebUI -->|"i18n keys & types"| Shared
    WebState --> WebAdapters
    WebState --> Shared
    WebAdapters -->|"firebase/auth ONLY"| FirebaseAuth
    WebAdapters -->|"HTTPS + Bearer ID Token (/api/v1/me)"| BackendHTTP

    BackendHTTP -->|"Zod validation"| ProfileContracts
    BackendHTTP --> BackendApp
    BackendHTTP --> BackendPorts
    BackendApp --> BackendPorts
    BackendApp --> Shared
    BackendAdapters -.->|"implements"| BackendPorts
    BackendAdapters -->|"verifyIdToken"| FirebaseAuth
    BackendAdapters -->|"Admin SDK read/write + batch fan-out"| FirestoreDB
```

### Key Architectural & Boundary Decisions

- **Strict Layer Isolation (ESLint-Enforced):**
  - `backend/src/ports/` defines `TokenVerifier` and `UserProfileRepository` with **zero** `firebase-admin`, `fastify`, or `application/` imports.
  - `backend/src/application/` contains `AppError`, `getOrBootstrapUserProfile`, and `updateUserProfile` depending exclusively on `@ssanta/shared` and `backend/src/ports/`.
  - `web/src/adapters/firebase-auth.ts` imports **strictly** `firebase/app` and `firebase/auth` (ESLint permanently blocks `firebase/firestore`, `firebase/firestore/*`, `firebase/analytics`, and `firebase/analytics/*`).
  - `web/src/ui/` contains stateless presentational components with zero `web/src/adapters/` imports (all `AuthErrorCode -> I18nMessageKey` mapping lives in `web/src/state/`), zero hardcoded user-facing prose, and decomposed subcomponents keeping every function comfortably under 100 physical lines.
- **Testability by Construction:** Both `TokenVerifier` / `UserProfileRepository` (backend) and `AuthClient` / `MeApiClient` (web) sit behind typed interfaces so every unit, Fastify `inject()` contract, and React Testing Library test runs deterministically in milliseconds with zero live Google/Firebase network calls.
- **Local Emulator & Production Project Parity:** Local dev runs credential-free against Firebase Auth (`127.0.0.1:9099`) and Firestore (`127.0.0.1:8080`) emulators using project `ssanta-local-dev`; production targets `ssanta-7d0b4` via Application Default Credentials (Cloud Run) or `GOOGLE_APPLICATION_CREDENTIALS` (VPS) and `firebase/.firebaserc` alias `"production": "ssanta-7d0b4"`.
- **Single-Purpose Functions (< 100 Physical Lines):** Every route handler, use case, repository method, React hook, and component stays well under 100 physical lines with clear single-action domain names (avoiding vague `Manager`/`Helper`/`Utils`/`Handler` names).

## 2. Documentation Updates Required First

Per [docs/workflow/development-workflow.md](../../workflow/development-workflow.md) and [AGENTS.md](../../../AGENTS.md) §1.1, source-of-truth root architecture docs are updated on `master` alongside the Feature `002` spec & plan before PR 1 opens, and package-level docs stay in sync within each PR:

- [x] [docs/architecture/api-contract.md](../../architecture/api-contract.md) §3.2: Add `createdAt` and `updatedAt` (ISO 8601 UTC strings) to the `GET /api/v1/me` / `PATCH /api/v1/me` response example to match `UserProfileSchema` and [data-model.md](../../architecture/data-model.md) §4.1 *(completed on `master` alongside the Feature `002` spec & plan, prior to PR 1)*.
- [x] [docs/architecture/data-model.md](../../architecture/data-model.md) §3: Add `MAX_DISPLAY_NAME_LENGTH = 80`, `MAX_AVATAR_URL_LENGTH = 2048`, and `FIRESTORE_BATCH_LIMIT = 500` to the canonical named-constants table *(completed on `master` alongside the Feature `002` spec & plan, prior to PR 1)*.
- [x] [docs/features/README.md](../README.md): Track Feature `002` status transitions (`Draft -> Approved -> Implemented`).
- [x] Package-level docs updated in their respective PRs:
  - `shared/README.md` & `shared/docs/architecture.md` (PR 1)
  - `firebase/README.md` (PR 1 — `production: ssanta-7d0b4` alias)
  - `backend/README.md` & `backend/docs/architecture.md` (PR 3)
  - `web/README.md` & `web/docs/architecture.md` (PR 6)
- [x] Task changelog entry in [docs/changelog/2026-12-10_2324-implement-feature-002-auth-and-profiles.md](../../changelog/2026-12-10_2324-implement-feature-002-auth-and-profiles.md) and Feature `002` `Implemented` status updates (PR 6).

## 3. Detailed Design by Module

### 3.1 Shared Domain, Validation & Contracts (`shared/` — `@ssanta/shared`)

- **Named Constants (`shared/src/domain/constants.ts`):**
  - `MAX_DISPLAY_NAME_LENGTH = 80`
  - `MAX_AVATAR_URL_LENGTH = 2048` *(aligned verbatim with [data-model.md](../../architecture/data-model.md) §4.1 and [api-contract.md](../../architecture/api-contract.md) §3.2)*
  - `ME_ENDPOINT_PATH = '/api/v1/me'`
  - `FIRESTORE_BATCH_LIMIT = 500`
- **Profile Contracts (`shared/src/contracts/profile.ts`, re-exported from `shared/src/index.ts`):**
  - `HttpsUrlSchema`: `z.string().trim().max(MAX_AVATAR_URL_LENGTH).refine(isValidHttpsUrl, ...)` where `isValidHttpsUrl(value)` parses via `new URL(value)` and requires `parsed.protocol === 'https:'` and non-empty `parsed.hostname` (rejects `http:`, `javascript:`, `data:`, `blob:`, empty string).
  - `NotificationPrefsSchema`:
    ```ts
    export const DEFAULT_NOTIFICATION_PREFS = {
      wishlistUpdates: true,
      anonymousQa: true,
    } as const;

    export const NotificationPrefsSchema = z
      .object({
        wishlistUpdates: z.boolean(),
        anonymousQa: z.boolean(),
      })
      .strict();
    ```
  - `UserProfileSchema`:
    ```ts
    export const UserProfileSchema = z
      .object({
        uid: z.string().min(1),
        email: z.string().email(),
        emailVerified: z.boolean(),
        displayName: z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH),
        avatarUrl: HttpsUrlSchema.nullable(),
        locale: LocaleSchema,
        notificationPrefs: NotificationPrefsSchema,
        createdAt: z.string().datetime(),
        updatedAt: z.string().datetime(),
      })
      .strict();
    ```
  - `UpdateProfileRequestSchema`:
    ```ts
    const PartialNotificationPrefsSchema = z
      .object({
        wishlistUpdates: z.boolean().optional(),
        anonymousQa: z.boolean().optional(),
      })
      .strict()
      .refine(
        (prefs) => prefs.wishlistUpdates !== undefined || prefs.anonymousQa !== undefined,
        { message: 'At least one notification preference must be provided' },
      );

    const NullablePatchAvatarUrlSchema = z.preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
      HttpsUrlSchema.nullable(),
    );

    export const UpdateProfileRequestSchema = z
      .object({
        displayName: z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH).optional(),
        avatarUrl: NullablePatchAvatarUrlSchema.optional(),
        locale: LocaleSchema.optional(),
        notificationPrefs: PartialNotificationPrefsSchema.optional(),
      })
      .strict()
      .refine(
        (input) =>
          input.displayName !== undefined ||
          input.avatarUrl !== undefined ||
          input.locale !== undefined ||
          input.notificationPrefs !== undefined,
        { message: 'At least one editable profile field must be provided' },
      );
    ```
  - Exported inferred types: `NotificationPrefs`, `UserProfile`, `UpdateProfileRequest`, plus pure `isValidHttpsUrl(value: string): boolean`.
- **Locale Negotiation (`shared/src/i18n/keys.ts`):**
  - Add pure `resolveAcceptLanguageLocale(header?: string | null): Locale` parsing RFC 9110 `Accept-Language` weighted tags (e.g., `fr-FR,fr;q=0.9,ru-RU;q=0.8,en;q=0.7` → `'ru'`), respecting quality values (`q=0` ignored), picking the highest-priority supported locale, and falling back to `DEFAULT_LOCALE` (`'en'`).
- **Typed i18n Bundles (`shared/src/i18n/locales/en.json` & `ru.json`):**
  - Add synchronized keys across `en.json` and `ru.json` for:
    - `errors.unauthenticated`, `errors.emailNotVerified`, `errors.forbidden`, `errors.rateLimited`
    - `nav.*` (`primaryNavigation`, `dashboard`, `profile`, `signOut`)
    - `auth.*` (`signInTab`, `registerTab`, `signInHeading`, `registerHeading`, `resetHeading`, `emailLabel`, `passwordLabel`, `displayNameLabel`, `signInSubmit`, `registerSubmit`, `googleSignIn`, `orDivider`, `forgotPasswordLink`, `backToSignIn`, `sendResetSubmit`, `resetSentNotice`, `submitting`, `validation.*`, and `auth.errors.*` covering `invalidCredentials`, `emailAlreadyInUse`, `weakPassword`, `tooManyRequests`, `popupClosed`, `popupBlocked`, `inAppBrowser`, `accountExistsWithDifferentCredential`, `redirectFailed`, `unauthorizedDomain`, `networkError`, `unknown`)
    - `verification.*` (`heading`, `description`, `bannerTitle`, `bannerAction`, `resendButton`, `resendCooldown`, `resentNotice`, `checkStatusButton`, `stillUnverifiedNotice`, `goToProfileLink`)
    - `profile.*` (`heading`, `subtitle`, `displayNameLabel`, `avatarUrlLabel`, `avatarUrlHint`, `localeLabel`, `notificationsHeading`, `wishlistUpdatesLabel`, `wishlistUpdatesHint`, `anonymousQaLabel`, `anonymousQaHint`, `mandatoryDrawNotice`, `verifiedBadge`, `unverifiedBadge`, `saveButton`, `savingButton`, `savedNotice`, `validation.displayNameRequired`, `validation.displayNameTooLong`, `validation.avatarUrlInvalid`)
    - `dashboard.*` (`greeting`, `subtitle`, `upcomingGroupsTitle`, `upcomingGroupsBody`, `openProfileAction`)
    - `common.*` (`loading`, `retry`, `unexpectedError`, `profileLoadError`)
- **Static Privacy Guardrail (`eslint.config.mjs`, updated in PR 1):**
  - Add `'firebase/analytics'` to `WEB_RESTRICTED_PATHS` and `'firebase/analytics/*'` to `WEB_RESTRICTED_PATTERNS` so ESLint statically enforces the zero-analytics rule alongside the existing `firebase/firestore` ban.

### 3.2 Backend API & Trusted Server Logic (`backend/` — `@ssanta/backend`)

- **Dependencies & Configuration:**
  - Add `firebase-admin` (`^13.x`) to `backend/package.json`.
  - Update `backend/src/config/env.ts`: add optional `FIREBASE_PROJECT_ID` (`firebaseProjectId?: string`, defaulting to `'ssanta-local-dev'` when `FIREBASE_AUTH_EMULATOR_HOST` or `FIRESTORE_EMULATOR_HOST` is set), plus optional `FIREBASE_AUTH_EMULATOR_HOST` and `FIRESTORE_EMULATOR_HOST` awareness for diagnostics (never logged as secrets).
  - Create `backend/.env.example` documenting local emulator env vars (`PORT=3001`, `FIREBASE_PROJECT_ID=ssanta-local-dev`, `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099`, `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`) vs. production (`FIREBASE_PROJECT_ID=ssanta-7d0b4` with Cloud Run ADC or `GOOGLE_APPLICATION_CREDENTIALS`).
  - Update `backend/src/config/logger.ts`: add `'displayName'`, `'displayNameSnapshot'`, `'avatarUrl'`, `'avatarUrlSnapshot'`, and `'idToken'` to `SENSITIVE_LOG_FIELDS`.
- **Ports (`backend/src/ports/` — zero `firebase-admin` / `fastify` / `application/` imports):**
  - `token-verifier.ts`:
    - `VerifiedAuthUser`: `{ uid: string; email: string; emailVerified: boolean; displayName: string | null; avatarUrl: string | null }`.
    - `TokenVerifier`: `{ verifyIdToken(idToken: string): Promise<VerifiedAuthUser> }`.
  - `user-profile-repository.ts`:
    - `StoredUserProfile`: `{ uid: string; email: string; displayName: string; avatarUrl: string | null; locale: Locale; notificationPrefs: NotificationPrefs; createdAt: Date; updatedAt: Date }`.
    - `CreateUserProfileInput`: `{ uid, email, displayName, avatarUrl, locale, notificationPrefs, now }`.
    - `UpdateUserProfilePatch`: `{ email?: string; displayName?: string; avatarUrl?: string | null; locale?: Locale; notificationPrefs?: NotificationPrefs; updatedAt: Date; syncMemberSnapshots: boolean }`.
    - `UserProfileRepository`: `{ findByUid(uid: string): Promise<StoredUserProfile | null>; createIfAbsent(input: CreateUserProfileInput): Promise<StoredUserProfile>; updateWithMemberSnapshotFanout(uid: string, patch: UpdateUserProfilePatch): Promise<StoredUserProfile | null> }`.
- **Application Layer (`backend/src/application/` — zero `firebase-admin` / `fastify` imports):**
  - `app-error.ts`: `AppError` class (`statusCode`, `code: ApiErrorCode`, `messageKey: I18nMessageKey`, `details?: Record<string, unknown>`) plus named constructors (`unauthenticatedError`, `emailNotVerifiedError`, `forbiddenError`, `notFoundError`, `validationError`).
  - `get-user-profile.ts`:
    - `getOrBootstrapUserProfile(authUser, preferredLocale, repository, clock): Promise<UserProfile>`:
      1. Looks up `repository.findByUid(authUser.uid)`.
      2. If absent: computes initial `displayName` via `resolveInitialDisplayName(authUser.displayName, authUser.email)` (trimmed token name sliced to `<= 80`, falling back to trimmed email local-part sliced to `<= 80`), validates token `avatarUrl` via `isValidHttpsUrl` (else `null`), calls `repository.createIfAbsent(...)` with `preferredLocale` and `DEFAULT_NOTIFICATION_PREFS`.
      3. If present and `existing.email !== authUser.email`: persists updated lowercase `email` with `syncMemberSnapshots: false`.
      4. Maps `StoredUserProfile` + live `authUser.emailVerified` into `UserProfileSchema.parse(...)` (ISO 8601 UTC `createdAt` and `updatedAt`).
  - `update-user-profile.ts`:
    - `updateUserProfile(authUser, rawInput, preferredLocale, repository, clock): Promise<UserProfile>`:
      1. Validates `rawInput` with `UpdateProfileRequestSchema.parse(rawInput)`.
      2. Loads existing profile (or idempotently bootstraps via `getOrBootstrapUserProfile` if missing).
      3. Merges `notificationPrefs`, computes `syncMemberSnapshots = (nextDisplayName !== existing.displayName) || (nextAvatarUrl !== existing.avatarUrl)`, builds `UpdateUserProfilePatch` (honoring `exactOptionalPropertyTypes: true`, and including `email: authUser.email` in the same patch whenever `existing.email !== authUser.email` so email stays synced in a single Firestore write), and calls `repository.updateWithMemberSnapshotFanout(authUser.uid, patch)`.
      4. Throws `notFoundError()` if `updateWithMemberSnapshotFanout` returns `null` (e.g., concurrent deletion).
      5. Returns validated `UserProfile` with live `emailVerified: authUser.emailVerified`.
- **Adapters (`backend/src/adapters/`):**
  - `firebase-admin.ts`: `createFirebaseAdminClients(config: ServerConfig)` initializes `firebase-admin/app` idempotently (`getApps()`), using `projectId: config.firebaseProjectId` (and `applicationDefault()` only when neither emulator host env var is set), returning `{ auth: getAuth(app), firestore: getFirestore(app) }`.
  - `firebase-token-verifier.ts`: `FirebaseTokenVerifier` implementing `TokenVerifier`:
    - Calls `auth.verifyIdToken(idToken, false)`.
    - Validates `decoded.uid` (non-empty trimmed string) and `decoded.email` (`z.string().trim().toLowerCase().email()`), throwing `unauthenticatedError()` (`401 UNAUTHENTICATED`) when missing, blank, or malformed.
    - Maps **only** explicit Firebase token-rejection error codes (`auth/id-token-expired`, `auth/id-token-revoked`, `auth/argument-error`, `auth/invalid-id-token`, `auth/user-disabled`, `auth/user-not-found`) to `unauthenticatedError()` (`401 UNAUTHENTICATED`), never logging or echoing the raw token.
    - Rethrows unexpected infrastructure, network, or credential errors (sanitized — zero raw token or PII) so Fastify logs the outage and `error-mapper.ts` returns `500 INTERNAL_ERROR` rather than falsely returning `401`.
  - `firestore-user-profile-repository.ts`: `FirestoreUserProfileRepository` implementing `UserProfileRepository`:
    - Reads/writes `firestore.collection(FIRESTORE_COLLECTIONS.users).doc(uid)` using Firestore `Timestamp.fromDate(...)` / `timestamp.toDate()`.
    - `createIfAbsent`: executes `docRef.create(...)`; on `ALREADY_EXISTS` (checking both numeric gRPC `code === 6` and string `code === 'already-exists'`), re-reads `docRef.get()` and returns the existing document (race-safe concurrent bootstrap).
    - `updateWithMemberSnapshotFanout`:
      - Reads `users/{uid}` first; returns `null` if absent.
      - Builds Firestore update payload (`updatedAt: Timestamp.fromDate(patch.updatedAt)` + changed fields).
      - When `patch.syncMemberSnapshots === false`: updates `users/{uid}` directly.
      - When `patch.syncMemberSnapshots === true`: computes the merged `(nextDisplayName, nextAvatarUrl)` from the existing `users/{uid}` doc and `patch`, queries `firestore.collectionGroup(FIRESTORE_COLLECTIONS.members).where('uid', '==', uid).get()`, and commits the `users/{uid}` update plus all `members` snapshot updates — always writing both merged `displayNameSnapshot: nextDisplayName` and `avatarUrlSnapshot: nextAvatarUrl` (plus `updatedAt`) so any rare partial multi-batch failure self-heals on retry — across chunked `WriteBatch` commits where every batch has `<= FIRESTORE_BATCH_LIMIT` (`500`) operations (first batch holds `users/{uid}` + up to `499` member docs; subsequent batches hold up to `500` member docs each).
- **HTTP Transport (`backend/src/http/`):**
  - `error-mapper.ts`: Extend `mapErrorToHttpResponse` to recognize `AppError` (preserving its `statusCode`, `code`, `messageKey`, and sanitized `details`), map `ZodError` to `400 VALIDATION_ERROR` by converting each `ZodIssue` to `{ path: issue.path.join('.'), messageKey: isI18nMessageKey(issue.message) ? issue.message : 'errors.validationFailed' }` (emitting `details: { fields }` only when non-empty and never echoing raw input values or Zod prose), and preserve `500 INTERNAL_ERROR` fallback. Update `backend/tests/health.test.ts` line 91 in PR 2 to assert the new sanitized `details: { fields: [{ path: 'count', messageKey: 'errors.validationFailed' }] }` structure.
  - `auth-hook.ts`:
    - Module-augments `FastifyRequest` with `authUser?: VerifiedAuthUser`.
    - `createRequireAuthenticatedUserHook(tokenVerifier)`: extracts Bearer token from `request.headers.authorization` (strict `/^Bearer\s+(\S+)$/i`), verifies via `tokenVerifier.verifyIdToken(token)`, sets `request.authUser`, or throws `unauthenticatedError()`.
    - `requireVerifiedEmail`: checks `request.authUser` (`401 UNAUTHENTICATED` if absent) and `request.authUser.emailVerified === true` (else throws `emailNotVerifiedError()` → `403 EMAIL_NOT_VERIFIED`).
  - `me-route.ts`: Registers `GET /api/v1/me` and `PATCH /api/v1/me` (`ME_ENDPOINT_PATH`) with `preHandler: [requireAuthenticatedUser]` (unverified allowed per [api-contract.md](../../architecture/api-contract.md) §1.2 & §3.2), setting `Cache-Control: private, no-cache`.
  - `build-server.ts` & `index.ts`:
    - Extend `ServerDependencies` with optional `tokenVerifier?: TokenVerifier` and `userProfileRepository?: UserProfileRepository` (if omitted in isolated M1 health-only tests, fail-closed unconfigured stubs throw `500 INTERNAL_ERROR` only if `/api/v1/me` is hit, keeping existing M1 tests green!).
    - `backend/src/index.ts` initializes `createFirebaseAdminClients(config)` and wires `FirebaseTokenVerifier` + `FirestoreUserProfileRepository` into `buildServer(...)`.

### 3.3 Web Frontend (`web/` — `@ssanta/web`)

- **Dependencies & Environment:**
  - Add `firebase` (`^11.x`) and `react-router` (`^8.x`) to `web/package.json`.
  - Create `web/.env.example` documenting `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, `VITE_USE_FIREBASE_EMULATORS`, and `VITE_FIREBASE_AUTH_EMULATOR_URL`.
- **Adapters (`web/src/adapters/`):**
  - `firebase-auth.ts` + `google-oauth-environment.ts`:
    - Exports `AuthSessionUser`, `AuthErrorCode`, `AuthClientError`, `AuthClient`, `mapFirebaseAuthErrorCode`, and `createFirebaseAuthClient(env)` (with pure WebView/redirect-marker functions isolated in `google-oauth-environment.ts`).
    - Imports **strictly** from `firebase/app` and `firebase/auth` (never `firebase/firestore` or `firebase/analytics`).
    - When `VITE_USE_FIREBASE_EMULATORS === 'true'`, calls `connectAuthEmulator(auth, emulatorUrl, { disableWarnings: true })` once per auth instance (safe across Vite HMR).
    - `signInWithGoogle()` first checks `google-oauth-environment.ts` for unambiguous embedded in-app WebViews (Telegram, WhatsApp, Instagram, Facebook `FBAN`/`FBAV`/`FB_IAB`, LINE, WeChat, Snapchat, LinkedIn, TikTok, Twitter, Android `; wv)`, and iOS `WKWebView` without Safari/browser markers) and fails fast with a typed `AuthClientError` mapped to `auth.errors.inAppBrowser` rather than letting Google render `403 disallowed_useragent`. Otherwise it configures `GoogleAuthProvider` with `prompt: 'select_account'`, attempts `signInWithPopup` first, and on `auth/popup-blocked` or `auth/operation-not-supported-in-this-environment` writes a PII-free 5-minute TTL `sessionStorage` timestamp marker (`ssanta:google-redirect-pending`) and falls back to `signInWithRedirect`.
    - Optional `consumeRedirectResult()` wraps `getRedirectResult(auth)` on app mount, clearing the pending marker, mapping redirect errors via `mapFirebaseAuthErrorCode` (including `auth/web-storage-unsupported` → `redirect-failed`), and surfacing `redirect-failed` (`auth.errors.redirectFailed`) when `getRedirectResult` resolves to `null` with `auth.currentUser === null` while a fresh `ssanta:google-redirect-pending` marker was present (e.g., Safari/Firefox third-party storage partitioning on cross-origin `authDomain`).
    - `registerWithEmail(email, password, displayName)` MUST run `createUserWithEmailAndPassword` → `await updateProfile(credential.user, { displayName: trimmedName })` → `await credential.user.getIdToken(true)` (to mint a fresh JWT carrying the `name` claim) alongside `sendEmailVerification(credential.user)`.
    - `reloadCurrentUser()` calls `reload(currentUser)` followed by `currentUser.getIdToken(true)` so fresh `email_verified: true` claims propagate to `@ssanta/backend`.
  - `api-client.ts`:
    - Exports `ApiClientError`, `MeApiClient`, and `createMeApiClient(getIdToken, fetcher?, getLocale?)`.
    - Attaches `Authorization: Bearer <token>`, `Accept-Language: <locale>`, timeout via `AbortController` (`API_REQUEST_TIMEOUT_MS = 10_000`), and parses `ApiErrorEnvelopeSchema` on non-2xx responses and `UserProfileSchema` on `200 OK`.
- **State Layer (`web/src/state/`):**
  - `return-to.ts`:
    - `sanitizeReturnToPath(candidate?: string | null): string`:
      - Rejects empty inputs, inputs not starting with `/`, inputs starting with `//`, any backslash (`\`), or ASCII control characters (`[\u0000-\u001F\u007F]`).
      - Parses via `new URL(candidate, 'https://ssanta.local')` and verifies `parsed.origin === 'https://ssanta.local'` as well as `parsed.pathname.startsWith('/') && !parsed.pathname.startsWith('//')` (blocking dot-segment collapses like `/..//evil.com` or `/.//evil.com`).
      - Rejects case-insensitive auth-loop routes strictly on segment boundaries (`const normalized = parsed.pathname.toLowerCase(); normalized === '/auth' || normalized.startsWith('/auth/') || normalized === '/verify-email' || normalized.startsWith('/verify-email/')`).
      - Returns `${parsed.pathname}${parsed.search}${parsed.hash}` (otherwise `'/'`).
    - `buildAuthRedirectUrl(pathname: string, search?: string, target?: string): string`.
  - `auth-error-keys.ts`:
    - Maps `AuthErrorCode -> I18nMessageKey` (`mapAuthErrorCodeToMessageKey`, `resolveAuthErrorMessageKey`) inside `web/src/state/` so UI components (such as `AuthPage.tsx`) receive `I18nMessageKey | null` with **zero** `web/src/adapters/` imports.
  - `AuthContext.tsx` & `useAuth()`:
    - Accepts injectable `authClient` and `meClient` props (defaulting to live adapters in `main.tsx` and typed fakes in Vitest tests!).
    - Models authentication lifecycle with an explicit 5-state `AuthStatus` discriminated union:
      - `'initializing'` — awaiting initial `onAuthStateChanged` emission;
      - `'unauthenticated'` — no signed-in Firebase user;
      - `'loading-profile'` — Firebase user signed in, awaiting `GET /api/v1/me` bootstrap;
      - `'profile-error'` — Firebase user signed in, `GET /api/v1/me` failed (carries `profileErrorKey: I18nMessageKey | null`, `retryProfileBootstrap()`, and preserves `signOut()` so all routes (including `/auth` right after sign-in) render a retryable localized error view without stranding the user);
      - `'authenticated'` — Firebase user signed in and `profile: UserProfile` loaded.
    - On mount, invokes optional `authClient.consumeRedirectResult()` via a React `<StrictMode>`-safe single-shot consumption guard (preventing dev double-mount from dropping redirect state) and stores any mapped redirect failure in `authErrorKey: I18nMessageKey | null` (rendered in `AuthPage` and cleared on tab switch / next action / sign-in).
    - Coordinates `registerWithEmail` with `onAuthStateChanged`: defers automatic `GET /api/v1/me` bootstrap while registration is in flight, fetches `GET /api/v1/me` once `registerWithEmail` resolves (or in the catch path if the account was already created), and if the bootstrapped `profile.displayName !== trimmedName`, immediately follows up with `meClient.updateMyProfile({ displayName: trimmedName })`.
    - Syncs `profile.locale` into `i18next`, exposes `changeLocale(nextLocale)` (switches `i18next` immediately and persists via `PATCH /api/v1/me` when authenticated), `updateProfile(patch)`, `refreshVerificationStatus()` (reloads Firebase Auth user + forces ID token refresh + re-fetches `/api/v1/me` guarded against stale session races), `retryProfileBootstrap()`, and auth actions (`signInWithGoogle`, `signInWithEmail`, `registerWithEmail`, `sendVerificationEmail`, `sendPasswordReset`, `signOut`) returning/exposing mapped `I18nMessageKey` errors.
    - Clears all in-memory user/profile state immediately upon sign-out.
  - `use-profile-editor.ts`:
    - Manages form fields (`displayName`, `avatarUrl`, `locale`, `notificationPrefs`), client-side localized validation (`MAX_DISPLAY_NAME_LENGTH`, `isValidHttpsUrl`), `isDirty` diff calculation, empty `avatarUrl` → `null` normalization, minimal `UpdateProfileRequest` payload assembly, and `saving` / `saved` / `errorKey` status feedback.
- **Stateless UI Components (`web/src/ui/` — zero `adapters/` imports, zero hardcoded strings, `< 100` lines per component):**
  - **Translation Prop Signature (`TranslateFn`):** Widen `TranslateFn` to `(key: I18nMessageKey, params?: Readonly<Record<string, string | number>>) => string` across `App.tsx` and UI components to support interpolated messages (`dashboard.greeting`, `verification.resendCooldown`).
  - `AppShellLayout.tsx`: Responsive header with skip-to-content link, app title, conditional Dashboard/Profile `<Link>` navigation (`aria-current="page"`), `LanguageSwitcher`, conditional Sign Out button, and `<main id="main-content">`. Also retires M1 `web/src/ui/BootstrapShellPage.tsx` and migrates `web/tests/BootstrapShell.test.tsx` in PR 5.
  - `AuthPage.tsx` (decomposed with `EmailAuthForm.tsx` and `PasswordResetForm.tsx`): Sign In / Create Account tabs, Google Sign-In button, Email/Password form (with Display Name on Create Account), toggleable Password Reset panel, inline localized error alert consuming `I18nMessageKey | null`, `>= 48px` touch targets.
  - `EmailVerificationBanner.tsx` & `VerifyEmailPage.tsx`: Dedicated `/verify-email` screen (`VERIFICATION_RESEND_COOLDOWN_SECONDS = 60` resend cooldown, **"I've verified my email"** status check, Profile link, Sign Out) + compact reusable banner rendered inside `ProfilePage` when `!profile.emailVerified`.
  - `ProfilePage.tsx` (decomposed with `ProfileAvatarPreview.tsx` and `ProfileNotificationSection.tsx`): Avatar preview with `onError` initials fallback, account verification badge, editable Display Name and HTTPS Avatar URL fields, Preferred Language selector (`en`/`ru`), Notification Preferences toggles (`wishlistUpdates`, `anonymousQa`) + non-toggleable Draw/Re-Draw informational note (`A-15`), Save button, and Sign Out button.
  - `DashboardPlaceholderPage.tsx`: Authenticated landing view greeting `profile.displayName`, displaying M2 milestone status for upcoming Feature `003` Groups & Invite Links, link to `/profile`, and `HealthStatusBadge`.
- **Routing (`web/src/App.tsx` & `web/src/main.tsx`):**
  - React Router v8 routes (across **all** routes — including `/auth` right after sign-in — `'initializing'` and `'loading-profile'` render the shared localized loading indicator, and `'profile-error'` renders the shared retryable localized error view with **Retry** and **Sign out** so Recovery/Sign-Out always works):
    - `/auth` → public; redirects `'authenticated'` verified users to sanitized `returnTo` (or `/`), and `'authenticated'` unverified users to `/verify-email` (preserving `returnTo`).
    - `/verify-email` → authenticated only; redirects `'unauthenticated'` users to `/auth`, and redirects already-verified users to sanitized `returnTo` (or `/`).
    - `/` → protected + verified (`DashboardPlaceholderPage`); `'unauthenticated'` → `/auth?returnTo=...`; `'authenticated'` & unverified → `/verify-email?returnTo=...`.
    - `/profile` → protected (`ProfilePage`, unverified allowed); `'unauthenticated'` → `/auth?returnTo=%2Fprofile`.
    - `*` → `<Navigate to="/" replace />`.
  - `App.tsx` renders `<Routes>` inside `<AuthProvider>` (so `main.tsx` wraps `<BrowserRouter>` and tests wrap `<MemoryRouter>` cleanly!).

### 3.4 Firebase Rules, Indexes & Emulator Config (`firebase/` — `@ssanta/firebase-rules`)

- **`firebase/.firebaserc`:** Add `"production": "ssanta-7d0b4"` alongside `"default": "ssanta-local-dev"` so local emulators keep zero-credential defaults while `firebase use production` targets `ssanta-7d0b4`.
- **`firebase/firestore.rules`:** Remains strictly global default-deny (`allow read, write: if false;`) — zero client access opened.
- **`firebase/firestore.indexes.json`:** Already defines the `fieldOverrides` `COLLECTION_GROUP` single-field index on `members.uid` required for profile snapshot fan-out (`data-model.md` §5); no index change needed.

- **`firebase.json` & `firebase/firebase.json`:** Firebase Hosting sets `Referrer-Policy: strict-origin-when-cross-origin` on `**` (instead of `no-referrer`) so cross-origin OAuth popups/redirects retain bare-origin compatibility without leaking paths or invite tokens, paired with an explicit `/api/**` Hosting header override rule keeping `Referrer-Policy: no-referrer` on Cloud Run API rewrites (matching Fastify's backend header).

### 3.5 Infrastructure & Deployment (`infra/`)

- No Dockerfile or GitHub Actions workflow breaking changes required; `infra/Dockerfile` already builds `@ssanta/shared` and `@ssanta/backend` (which will cleanly include `firebase-admin`), and existing CI (`format:check`, `build`, `lint`, `typecheck`, `test`, `test:rules`, Docker build) runs all new Feature `002` suites automatically.
- `backend/.env.example` and `web/.env.example` document local emulator vs. `ssanta-7d0b4` runtime variables.
- Custom domain `santa.kulikov.software` can be configured as same-origin `VITE_FIREBASE_AUTH_DOMAIN=santa.kulikov.software` (eliminating cross-origin third-party storage partitioning on Safari/Firefox) once `https://santa.kulikov.software` (Authorized JavaScript origin) and `https://santa.kulikov.software/__/auth/handler` (Authorized redirect URI) are registered on the GCP project's Web OAuth 2.0 Client in Google Cloud Console (documented in [infra/README.md](../../../infra/README.md)).

## 4. Testing Strategy

- **Unit Tests (`shared/` — Vitest):**
  - `NotificationPrefsSchema`, `UserProfileSchema`, `UpdateProfileRequestSchema`: valid payloads, display name trimming & `> 80` rejection, `https://` URL acceptance vs. `http:`/`javascript:`/`data:`/`> 2048`/empty-string rejection on `HttpsUrlSchema`/`UserProfileSchema`, empty/whitespace `avatarUrl` normalization to `null` on `UpdateProfileRequestSchema`, empty patch `{}` and `{ notificationPrefs: {} }` rejection, unknown/immutable field (`uid`, `email`, `emailVerified`) rejection.
  - `resolveAcceptLanguageLocale`: weighted multi-locale headers (`fr-FR,ru;q=0.8,en;q=0.5`), `q=0` exclusion, malformed/empty headers fallback to `'en'`.
  - i18n key-parity test confirming 100% matching nested keys and non-empty values across `en.json` and `ru.json`.
- **Backend Use-Case, Repository & HTTP Contract Tests (`backend/` — Vitest + Fastify `inject()`):**
  - **Auth Middleware & Error Mapping Tests (PR 2):** Missing header, non-Bearer scheme, invalid token → `401 UNAUTHENTICATED`; verified vs. unverified token on `requireVerifiedEmail` test route → `403 EMAIL_NOT_VERIFIED` vs. `200 OK`; `ZodError` `details.fields` sanitized mapping (`{ path, messageKey }` with zero raw input values or Zod prose, including updated `backend/tests/health.test.ts` line 91); confirms zero raw tokens in error payloads or logs.
  - **`GET /api/v1/me` Contract Tests (PR 2):** First-login idempotent bootstrap (display name fallback from email local-part, `Accept-Language` locale negotiation, default `notificationPrefs`, invalid provider avatar URL sanitized to `null`), concurrent first-login race safety, live `emailVerified` reflected from token even when unverified, `Cache-Control: private, no-cache` + security headers.
  - **`PATCH /api/v1/me` Contract Tests (PR 2):** Updates `displayName`, `avatarUrl` (set, clear to `null`, and whitespace-only `"   "` normalized to `null`), `locale`, partial `notificationPrefs` merge; syncs changed `authUser.email` in the same `UpdateUserProfilePatch`; throws `404 NOT_FOUND` if repository update returns `null`; rejects `{}` and immutable fields (`uid`, `email`, `emailVerified`) with `400 VALIDATION_ERROR`; asserts `syncMemberSnapshots: true` ONLY when `displayName` or `avatarUrl` changed.
  - **Log Redaction Test (PR 2):** Asserts newly added `displayName`, `displayNameSnapshot`, `avatarUrl`, `avatarUrlSnapshot`, and `idToken` fields are redacted to `"[REDACTED]"`.
  - **Firebase Adapter & Repository Fan-Out Tests (PR 3):**
    - `FirebaseTokenVerifier`: validates `decoded.uid` and `decoded.email` (missing/blank/malformed → `401 UNAUTHENTICATED`), maps explicit Firebase token-rejection codes (`auth/id-token-expired`, `auth/id-token-revoked`, `auth/argument-error`, `auth/invalid-id-token`, `auth/user-disabled`, `auth/user-not-found`) → `401`, and rethrows unexpected infrastructure/network/credential errors so Fastify returns `500 INTERNAL_ERROR` (zero token/PII leakage).
    - `FirestoreUserProfileRepository`: unit-tested with a fake Firestore batch/query driver verifying exact `<= 500`-op chunking across `0`, `3`, and `1,050` member snapshot documents (3 batches: `1 + 499`, `500`, `51`), merged `(nextDisplayName, nextAvatarUrl)` fan-out writes for self-healing retries, and both numeric `code === 6` and string `code === 'already-exists'` handling in `createIfAbsent`.
    - **Optional Local Emulator Smoke Test:** Documented script/test guarded by `FIRESTORE_EMULATOR_HOST` verifying real `firebase-admin` round-trip against the local Firestore Emulator when running locally (never failing unit-only CI runs without emulators).
- **Firebase Security Rules Tests (`firebase/` — Vitest + Firestore Emulator):**
  - Existing `npm run test:rules` 12-collection + `collectionGroup` deny matrix continues passing 100%, confirming `users/{uid}` and `members` remain completely inaccessible to direct client SDK calls.
- **Web Adapter, State, Component & Route Tests (`web/` — Vitest + React Testing Library + `MemoryRouter`):**
  - **Adapters, State & Sanitizer Tests (PR 4):**
    - `sanitizeReturnToPath`: rejects `/\evil.com`, `//evil.com`, `/..//evil.com`, `/.//evil.com`, `https://evil.com`, ASCII control characters, `/auth`, `/AUTH`, `/auth?x=1`, `/Auth/reset`, `/verify-email`, `/Verify-Email`, `/verify-email/step`; allows `/author` and `/invite/abc?lang=ru`.
    - `AuthContext` & `firebase-auth` / `google-oauth-environment` / `api-client` adapters: 5-state `AuthStatus` transitions (`initializing` → `unauthenticated` / `loading-profile` → `profile-error` / `authenticated`), expanded `AuthErrorCode -> I18nMessageKey` mapping (including `popupBlocked`, `inAppBrowser`, `accountExistsWithDifferentCredential`, `redirectFailed` including `auth/web-storage-unsupported`, `unauthorizedDomain`), in-app WebView fail-fast detection, popup-to-redirect fallback + 5-minute TTL `ssanta:google-redirect-pending` marker, React `<StrictMode>`-safe single-shot mount-time `consumeRedirectResult()` + `authErrorKey` clearing, and a **dedicated Email/Password registration `displayName` persistence test** verifying newly registered users persist their entered trimmed `displayName` rather than their email local-part (covering both deferred bootstrap coordination after `updateProfile` + `getIdToken(true)` and fallback `PATCH /api/v1/me` repair if needed).
  - **Auth, Verification & Router UI Tests (PR 5):**
    - Migrated shell/health/language coverage from `BootstrapShell.test.tsx`, unauthenticated redirect to `/auth?returnTo=...`, Google Sign-In, Email/Password sign-in & registration (verifying persisted `displayName`), Password Reset flow, localized `auth.errors.*` display (zero raw error codes), `'profile-error'` retry + Sign Out screen, unverified user redirect to `/verify-email`, resend cooldown, `"I've verified my email"` refresh → redirect to `/` (or `returnTo`), unverified access to `/profile` shell with `EmailVerificationBanner`, sign-out clearing session, and live `en`/`ru` switching.
  - **Profile Editor Tests (PR 6):** Avatar preview & `onError`/null initials fallback, client validation for display name & HTTPS URL, clearing avatar URL sends `avatarUrl: null`, notification preference toggles + mandatory Draw/Re-Draw notice, dirty-state save button & success/error feedback, login locale sync into `i18next`, and signed-in header `LanguageSwitcher` persisting `{ locale }` via `PATCH /api/v1/me`.

## 5. Planned Commit Stack & Stacked PR Plan

Every PR is sized comfortably under the **750-line** hand-written cap (excluding generated `package-lock.json`), compiles cleanly, and passes full CI independently (`master <- PR 1 <- PR 2 <- PR 3 <- PR 4 <- PR 5a <- PR 5b <- PR 6`):

### PR 1 — `feat/002-pr1-shared-auth-profile-contracts` *(Base: `master` · Est. ~520 hand-written lines)*
1. `feat(shared): add profile schemas, validation constants, accept-language resolver, and en/ru auth/profile i18n keys`
2. `test(shared): add unit tests for profile schemas, https url validator, accept-language resolver, and i18n parity`
3. `chore(firebase): add production project alias ssanta-7d0b4 to .firebaserc, ban firebase/analytics in eslint, and update shared/firebase docs`

*PR 1 Verification Gate:* `npm run format:check && npm run build && npm run lint && npm run typecheck && npm test && npm run test:rules`.

### PR 2 — `feat/002-pr2-backend-auth-core-and-me-api` *(Base: `feat/002-pr1-shared-auth-profile-contracts` · Est. ~550 hand-written lines)*
1. `feat(backend): add env config, extended PII log redaction fields, TokenVerifier and UserProfileRepository ports, and AppError`
2. `feat(backend): add getOrBootstrapUserProfile, updateUserProfile, ZodIssue error mapping, auth hooks, /api/v1/me routes, and optional server DI`
3. `test(backend): add auth middleware, /api/v1/me contract, error-mapper (including health.test.ts), and PII log redaction tests using in-memory fakes`

*PR 2 Verification Gate:* `npm run format:check && npm run build && npm run lint && npm run typecheck && npm test && npm run test:rules`.

### PR 3 — `feat/002-pr3-backend-firebase-admin-adapters` *(Base: `feat/002-pr2-backend-auth-core-and-me-api` · Est. ~500 hand-written lines)*
1. `feat(backend): add firebase-admin dependency, .env.example, firebase-admin bootstrap, FirebaseTokenVerifier, and FirestoreUserProfileRepository`
2. `feat(backend): wire live FirebaseTokenVerifier and FirestoreUserProfileRepository in backend/src/index.ts`
3. `test(backend): add FirebaseTokenVerifier, FirestoreUserProfileRepository chunked fan-out / ALREADY_EXISTS, and emulator smoke tests`
4. `docs(backend): update backend README and architecture docs for Firebase Admin runtime wiring`

*PR 3 Verification Gate:* `npm run format:check && npm run build && npm run lint && npm run typecheck && npm test && npm run test:rules`.

### PR 4 — `feat/002-pr4-web-auth-adapters-and-state` *(Base: `feat/002-pr3-backend-firebase-admin-adapters` · Est. ~520 hand-written lines)*
1. `feat(web): add firebase/auth and react-router (^8.x) dependencies, .env.example, firebase-auth adapter, and api-client`
2. `feat(web): add hardened sanitizeReturnToPath, auth-error-keys mapping, and AuthContext with 5-state AuthStatus and registration coordination`
3. `test(web): add returnTo sanitizer, firebase-auth / api-client adapter, AuthStatus, and Email/Password registration displayName tests`

*PR 4 Verification Gate:* `npm run format:check && npm run build && npm run lint && npm run typecheck && npm test`.

### PR 5a & PR 5b — Web Auth UI & Router Split *(Implemented as two stacked PRs to stay cleanly under the 750-line cap)*

- **PR 5a (`feat/002-pr5a-web-auth-ui-components`, Base: `feat/002-pr4-web-auth-adapters-and-state`):**
  1. `feat(web): widen TranslateFn and add AppShellLayout, decomposed AuthPage (EmailAuthForm, PasswordResetForm), VerifyEmailPage, EmailVerificationBanner, AuthStatusFeedback, DashboardPlaceholderPage, and ProfileRoutePlaceholder`
- **PR 5b (`feat/002-pr5b-web-router-and-auth-tests`, Base: `feat/002-pr5a-web-auth-ui-components`):**
  1. `feat(web): wire React Router v8 routes and minimal /profile placeholder in App.tsx/main.tsx, retiring BootstrapShellPage`
  2. `test(web): migrate BootstrapShell tests and add auth flows, email verification gate, profile-error recovery, and routing UI tests`

*Note:* PR 5b shipped the minimal read-only `/profile` route placeholder (`ProfileRoutePlaceholder`, rendering `EmailVerificationBanner` for unverified users and the signed-in profile summary) so all routes compiled and passed tests independently; PR 6 replaces and deletes it with the full editable `ProfilePage` and `useProfileEditor`.

*PR 5a/5b Verification Gate:* `npm run format:check && npm run build && npm run lint && npm run typecheck && npm test`.

### PR 6 — `feat/002-pr6-web-profile-editor-and-docs` *(Base: `feat/002-pr5b-web-router-and-auth-tests`)*
1. `feat(web): add useProfileEditor hook and decomposed ProfilePage UI (ProfileAvatarPreview, ProfileNotificationSection)`
2. `test(web): add profile editor validation, save, avatar fallback, and signed-in locale sync tests`
3. `docs(web): update web README and architecture docs, add Feature 002 changelog entry, and mark Feature 002 Implemented`

*PR 6 Verification Gate:* Full monorepo verification (`format:check`, `build`, `lint`, `typecheck`, `test`, `test:rules`, `docker build -f infra/Dockerfile .`).

## 6. Risks & Open Questions

- **Firebase Auth Emulator HMR Double-Connect (`web/`):** In Vite dev mode, hot module reloads can re-evaluate module scope and trigger Firebase's `"Auth emulator already connected"` error.
  - *Mitigation:* Cache the initialized Firebase Auth instance on a module-scoped guard (or check `(auth as { emulatorConfig?: unknown }).emulatorConfig` / singleton map keyed by app name) inside `createFirebaseAuthClient`.
- **Stale `email_verified` Claim After Clicking Verification Link:** Firebase ID tokens cache `email_verified: false` until refreshed (~1 hour) even after the user clicks the email link.
  - *Mitigation:* `reloadCurrentUser()` explicitly executes `await reload(user)` followed by `await user.getIdToken(true)` before re-fetching `GET /api/v1/me`.
- **Partial Multi-Batch Fan-Out on > 500 Group Memberships:** A user belonging to more than 499 groups requires multiple Firestore `WriteBatch` commits when changing `displayName` or `avatarUrl`.
  - *Mitigation:* Commit `users/{uid}` together with the first `<= 499` member snapshots in Batch 1 so 99.99% of users update atomically in a single batch; chunk remaining memberships in deterministic `<= 500`-op batches. Any rare mid-fan-out network failure is idempotently healed on the next profile update.
- **React Router v8 Package Naming:** React Router v8 consolidates browser APIs directly into the `react-router` package (no separate `react-router-dom` required).
  - *Mitigation:* Pin `react-router` `^8.x` in `web/package.json` and import `BrowserRouter`, `MemoryRouter`, `Routes`, `Route`, `Navigate`, `Link`, `useLocation`, `useNavigate`, `useSearchParams` directly from `'react-router'`.
- **Public Firebase Web Config Keys (`web/.env.example`):** Firebase Web client config values (`VITE_FIREBASE_API_KEY`, etc.) are public client identifiers by Firebase design (never server secrets); real authorization is enforced exclusively by `firebase-admin` token verification in `@ssanta/backend` and default-deny `firebase/firestore.rules`.
