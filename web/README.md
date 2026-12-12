# `@ssanta/web`

Responsive React 19 + Vite 7 + React Router v8 + Tailwind CSS v4 + `i18next` SPA for **Secret Santa (`ssanta`)**.

## Responsibilities & Boundaries

- **UI (`src/ui/`):** Stateless components (`AppShellLayout`, centered `max-w-2xl` `AuthPage`/`EmailAuthForm`/`PasswordResetForm`, `VerifyEmailPage`, `EmailVerificationBanner`, `AuthStatusFeedback`, 2-column desktop `DashboardPage`/`GroupSummaryCard`, centered `max-w-2xl` `CreateGroupPage`, priority-ordered `GroupDetailPage` composed into `GroupHeaderCard`, `wide` 8/4 participant workspace with `MyAssignmentCard` + 2-column `GroupWishlistsCard`/`MyWishlistCard` + `AnonymousQaCard`/`QaThreadPanel` alongside expandable `GroupMemberList` with embedded `GroupInviteCard`/`CopyableCredentialRow`/`GroupInviteEmailsForm`, plus separate `admin-controls-section` hosting `GroupDrawCard`/`GroupExclusionsCard`/`GroupAdminSettingsPanel`/`GroupDangerZoneCard` and `ConfirmActionDialog`, centered `max-w-2xl` `InvitePreviewCard`/`InvitePage`/`JoinByCodePage`, `ProfilePage`/`ProfileAvatarPreview`/`ProfileNotificationSection`, `LanguageSwitcher`, `HealthStatusBadge`) with zero hardcoded strings (`@ssanta/shared` `en`/`ru` bundles), CSS-only Compact / Medium (`600px`) / Expanded (`840px`) / Wide (`1200px`) breakpoints inside a `1280px` (`--container-shell: 80rem`) shell, and `>= 48px` touch targets. Never imports `src/adapters/`.
- **State (`src/state/`):** `AuthContext` (5-state `AuthStatus`, registration `displayName` coordination, locale sync), `useProfileEditor`, `useGroupsList`, `useCreateGroupForm`, `useGroupDetail` (role-gated invite fetch, immediate `history.state` credential scrubbing, atomic `applyDrawCompleted` sync, and `sendInviteEmails` quota-updating action), `invite-email-input` (pure multi-delimiter invite email parser & shared Zod validator), `useGroupExclusions` (Admin-only exclusion & feasibility state synced on roster changes), `useGroupDraw` (Admin draw/re-draw with synchronous in-flight guard & strictly ephemeral component-state match graph), `useMyAssignment` (participating-member assignment reveal), `useGroupWishlists` (per-group wishlists synced on draw/status/participation/roster changes with abort-on-save guard), `useGroupQa` & `useQaThreadMessages` (participating effectively-drawn dual-thread anonymous Q&A with deterministic chronological pagination merge), `useInvitePreview` (verified-only fetch enforcing `A-17`), `invite-input-parser` (strict pasted-link & short-code parser), `useJoinByCode`, `formatters` (locale currency, wishlist price formatting & UTC-safe calendar dates), `auth-error-keys`, `return-to` open-redirect/auth-loop sanitizer, and `useHealthCheck`.
- **Adapters (`src/adapters/`):** `firebase-auth.ts` (imports strictly `firebase/app` and `firebase/auth`, optional Auth Emulator connection), `http-client.ts` (shared authenticated JSON/204 transport with Bearer token, `Accept-Language`, timeout & `Retry-After` parsing), `api-client.ts` (`/api/v1/me`), `groups-client.ts` + `wishlist-qa-client.ts` (all 31 `/api/v1/groups*` and `/api/v1/invites*` endpoints including invite codes, Admin invite emails, exclusions, draw/re-draw, assignment reveal, confirmed match-graph disclosure, per-group wishlists, and dual-thread anonymous Q&A), `i18n.ts` (`<html lang>` sync), and `health-client.ts`. All app data goes through relative `/api/v1/*` paths (proxied to `http://127.0.0.1:3001` in dev); ESLint blocks `@ssanta/backend`, `firebase-admin`, `firebase/firestore`, and `firebase/analytics`.
- **Routes (`src/App.tsx` + `src/routes/group-routes.tsx`):** `/auth` (public), `/verify-email` (authenticated unverified gate), `/` (verified Dashboard), `/join` (verified Join-by-Code flow with `A-17` redirects, pasted `/invite/:token` link detection, shared preview & one-click join), `/groups/new` (verified Create Group), `/groups/:groupId` (verified Group Detail), `/invite/:token` (publicly reachable with `A-17` zero-API-call generic prompt when unauthenticated, `/verify-email?returnTo=...` redirect when unverified, and preview/join/already-member redirect when verified), and `/profile` (authenticated profile editor, unverified allowed with `EmailVerificationBanner`).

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
