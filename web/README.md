# `@ssanta/web`

Responsive React 19 + Vite 7 + React Router v8 + Tailwind CSS v4 + `i18next` SPA for **Secret Santa (`ssanta`)**.

## Responsibilities & Boundaries

- **UI (`src/ui/`):** Stateless components (`AppShellLayout`, `AuthPage`/`EmailAuthForm`/`PasswordResetForm`, `VerifyEmailPage`, `EmailVerificationBanner`, `AuthStatusFeedback`, `DashboardPlaceholderPage`, `ProfilePage`/`ProfileAvatarPreview`/`ProfileNotificationSection`, `LanguageSwitcher`, `HealthStatusBadge`) with zero hardcoded strings (`@ssanta/shared` `en`/`ru` bundles), CSS-only Compact / Medium (`600px`) / Expanded (`840px`) breakpoints, and `>= 48px` touch targets. Never imports `src/adapters/`.
- **State (`src/state/`):** `AuthContext` (5-state `AuthStatus`, registration `displayName` coordination, locale sync), `useProfileEditor` (dirty tracking, client validation, minimal `PATCH /api/v1/me` assembly), `auth-error-keys`, `return-to` open-redirect/auth-loop sanitizer, and `useHealthCheck`.
- **Adapters (`src/adapters/`):** `firebase-auth.ts` (imports strictly `firebase/app` and `firebase/auth`, optional Auth Emulator connection), `api-client.ts` (`GET`/`PATCH /api/v1/me` with Bearer ID token & `Accept-Language`), `i18n.ts` (`<html lang>` sync), and `health-client.ts`. All app data goes through relative `/api/v1/*` paths (proxied to `http://127.0.0.1:3001` in dev); ESLint blocks `@ssanta/backend`, `firebase-admin`, `firebase/firestore`, and `firebase/analytics`.
- **Routes (`src/App.tsx`):** `/auth` (public), `/verify-email` (authenticated unverified gate), `/` (verified Dashboard landing shell), `/profile` (authenticated profile editor, unverified allowed with `EmailVerificationBanner`).

## Local Setup

Copy [`.env.example`](.env.example) to `web/.env.local`. Default values target the local Firebase Auth Emulator (`http://127.0.0.1:9099`, project `ssanta-local-dev`) with zero live credentials required; for `ssanta-7d0b4`, set `VITE_USE_FIREBASE_EMULATORS=false` and supply the public Firebase Web App config.

## Commands

```bash
npm run dev --workspace=@ssanta/web
npm run build --workspace=@ssanta/web
npm run typecheck --workspace=@ssanta/web
npm run test --workspace=@ssanta/web
```

- Architecture: [docs/architecture.md](docs/architecture.md) · Guidelines: [../docs/architecture/architecture-guidelines.md](../docs/architecture/architecture-guidelines.md)
