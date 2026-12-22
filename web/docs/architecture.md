# `@ssanta/web` Architecture

`@ssanta/web` is the browser SPA for `ssanta` (React 19, Vite 7, React Router v8, TypeScript 5.x strict ESM/Bundler, Tailwind CSS v4, `i18next`, `firebase/auth`), consuming domain contracts and `en`/`ru` localization bundles directly from `@ssanta/shared`.

## Module Layout

```text
web/
├── .env.example                      # Firebase Auth Emulator defaults vs. ssanta-7d0b4 Web config
├── index.html                        # HTML5 mount shell (#root)
├── vite.config.ts / vitest.config.ts # React + Tailwind v4, port 5173 /api proxy, jsdom + RTL
├── src/
│   ├── styles/theme.css              # Tailwind v4 @theme breakpoints, shell max-width & UI tokens
│   ├── adapters/
│   │   ├── firebase-auth.ts          # firebase/app + firebase/auth ONLY (+ HMR-safe emulator connect, popup-first + redirect fallback & consumeRedirectResult)
│   │   ├── google-oauth-environment.ts # Embedded in-app WebView detector & PII-free 5-min TTL sessionStorage redirect marker
│   │   ├── http-client.ts            # Shared authenticated JSON/204/binary client, timeouts & Retry-After parsing
│   │   ├── api-client.ts             # GET/PATCH /api/v1/me & PUT/DELETE /api/v1/me/avatar typed adapter
│   │   ├── groups-client.ts          # Composes all 33 /api/v1/groups* & /api/v1/invites* Zod-validated adapters
│   │   ├── wishlist-qa-client.ts     # Per-group wishlist, Admin wishlist reminders & anonymous Q&A methods (6 endpoints)
│   │   ├── health-client.ts          # GET /api/v1/health Zod HTTP adapter
│   │   └── i18n.ts                   # i18next setup & <html lang> / document.title sync
│   ├── routes/
│   │   └── group-routes.tsx          # Route wrappers (Dashboard, CreateGroup, GroupDetail + applyOwnWishlistSaved wiring, Invite, JoinByCode)
│   ├── state/
│   │   ├── AuthContext.tsx           # 5-state AuthStatus, StrictMode-safe single-shot consumeRedirectResult/authErrorKey, registration displayName, avatar mutations & locale sync
│   │   ├── auth-error-keys.ts        # Maps AuthClientError & ApiClientError -> I18nMessageKey
│   │   ├── formatters.ts             # Locale currency, wishlist price, UTC-safe ISO date & timestamp formatters
│   │   ├── invite-email-input.ts     # Pure multi-delimiter invite email list parser & shared Zod validator
│   │   ├── invite-input-parser.ts    # Strict pasted-link extractor & short invite-code parser
│   │   ├── reconcile-member-labels.ts # Pure memoized cross-card adminLabel sync & code-point re-sorting (0 extra fetches)
│   │   ├── return-to.ts              # Open-redirect & auth-loop safe returnTo sanitizer
│   │   ├── use-profile-editor.ts     # Profile draft, client validation, external sync & minimal PATCH
│   │   ├── use-avatar-upload.ts      # Client-side avatar validation, in-flight lock, uid-switch & unmount guards
│   │   ├── use-groups-list.ts        # Dashboard GET /api/v1/groups hook with AbortController guard
│   │   ├── use-create-group-form.ts  # Create Group state, shared validation & initialInvite handoff
│   │   ├── use-group-detail.ts       # Group detail, Admin invite fetch, history.state scrub, mutations, invite emails, wishlist reminders, member labels, applyOwnWishlistSaved & applyDrawCompleted
│   │   ├── use-group-exclusions.ts   # Admin-only exclusions CRUD & live feasibility refreshed on roster changes
│   │   ├── use-group-draw.ts         # Admin draw/re-draw (in-flight lock) & strictly ephemeral match graph state
│   │   ├── use-my-assignment.ts      # Participating-member GET /my-assignment hook (0 calls for non-participants)
│   │   ├── use-group-wishlists.ts    # Per-group wishlists hook (reloads on draw/status/roster, normalizes items.length === 0 -> null, aborts stale reads & defers non-reset reload during save)
│   │   ├── use-qa-thread-messages.ts # Single Q&A thread pagination, deterministic (createdAt, id) merge & send guard
│   │   ├── use-group-qa.ts           # Dual-thread anonymous Q&A hook (0 calls when non-participating or not drawn)
│   │   ├── use-invite-preview.ts     # Verified-only invite preview/join hook (0 API calls unauth, A-17)
│   │   ├── use-join-by-code.ts       # Join-by-Code lookup, pasted-link detection & join state hook
│   │   └── use-health-check.ts       # Unidirectional health hook + AbortController lifecycle
│   ├── ui/                           # Stateless components (zero adapters/ imports, <100 lines/fn)
│   │   ├── AppShellLayout.tsx        # Responsive header, nav links, LanguageSwitcher & main landmark
│   │   ├── AuthPage.tsx / EmailAuthForm.tsx / PasswordResetForm.tsx   # Centered max-w-2xl auth flows
│   │   ├── VerifyEmailPage.tsx / EmailVerificationBanner.tsx / AuthStatusFeedback.tsx # Centered max-w-2xl status/verify views
│   │   ├── DashboardPage.tsx / GroupSummaryCard.tsx / CreateGroupPage.tsx # 2-col desktop DashboardPage & centered max-w-2xl CreateGroupPage
│   │   ├── GroupDetailPage.tsx       # Priority-ordered workspace (wide 8/4 split: MyAssignmentCard, 2-col
│   │   │                             #   collapsible GroupWishlistsCard (giftee-first pinned, "Show all"/"Show less") + MyWishlistCard, AnonymousQaCard + QaThreadPanel;
│   │   │                             #   expandable GroupMemberList (+ admin-only hasWishlist badge & MemberLabelInlineEditor) capped at 5 rows with currentUser pinned &
│   │   │                             #   embedded GroupInviteCard + GroupInviteEmailsForm footer) + separate GroupAdminControlsSection
│   │   │                             #   (expanded 2-col GroupDrawCard, GroupExclusionsCard, GroupWishlistReminderPanel,
│   │   │                             #   GroupAdminSettingsPanel, GroupDangerZoneCard) + ConfirmActionDialog
│   │   ├── InvitePreviewCard.tsx     # Shared stateless preview card + 4-branch !canJoin notices
│   │   ├── InvitePage.tsx            # Centered max-w-2xl A-17 generic unauth prompt & verified link preview/join
│   │   ├── JoinByCodePage.tsx        # Centered max-w-2xl verified /join code entry form + InvitePreviewCard delegation
│   │   ├── UserAvatar.tsx            # Shared sm/md/lg avatar primitive (AvatarUrlSchema + Festive Initials fallback)
│   │   ├── ProfilePage.tsx / ProfileAvatarPreview.tsx / ProfileAvatarControls.tsx / ProfileNotificationSection.tsx # Centered max-w-2xl profile editor & avatar upload/removal
│   │   └── LanguageSwitcher.tsx / HealthStatusBadge.tsx / types.ts
│   └── App.tsx / main.tsx            # React Router v8 routes (/, /join, /groups/new, /groups/:groupId, /invite/:token, /profile, /auth, /verify-email)
└── tests/                            # setup.ts, auth/return-to/profile, client/formatters, dashboard/create, group detail, invite emails form, draw hooks, exclusions/draw/reveal UI, wishlist/Q&A client, hooks, UI & integration tests, InvitePage & JoinByCodePage tests
```

## Key Design Invariants

- **Strict Inward Layering:** `src/App.tsx` and `src/routes/group-routes.tsx` compose `src/ui/` and `src/state/`; `src/state/` calls `src/adapters/`; `src/adapters/` depends on `@ssanta/shared`. Root `eslint.config.mjs` blocks `src/ui/` from importing `src/adapters/` and permanently bans `@ssanta/backend`, `firebase-admin`, `firebase/firestore`, and `firebase/analytics` across `web/src/`.
- **Firebase Auth-Only Browser Perimeter & Invite Privacy (`A-17`):** Firebase Client SDK usage is strictly limited to `firebase/app` and `firebase/auth` (zero Firebase Client Storage SDK). All persistent profile, avatar upload/removal, group, member, and invite reads/writes go through `@ssanta/backend` (`/api/v1/me`, `/api/v1/me/avatar`, `/api/v1/groups*`, `/api/v1/invites*`), and uploaded avatars render natively via `<img src="/api/v1/avatars/:avatarId" referrerPolicy="no-referrer" />` inside `<UserAvatar>`. On `/invite/:token`, unauthenticated visitors see only a generic localized sign-in prompt with zero API calls, and unverified visitors redirect to `/verify-email?returnTo=...` before any invite metadata is fetched; `/join` is strictly gated behind verified authentication (`/auth?returnTo=%2Fjoin` and `/verify-email?returnTo=%2Fjoin`) and submits short invite codes exclusively via `POST` JSON bodies.
- **Google OAuth Client Resilience & Privacy-Safe Redirect Tracking:** `signInWithGoogle()` in `firebase-auth.ts` (backed by `google-oauth-environment.ts`) first detects unambiguous embedded in-app WebViews (Telegram, WhatsApp, Instagram, Facebook `FBAN`/`FBAV`/`FB_IAB`, LINE, WeChat, Snapchat, LinkedIn, TikTok, Twitter, Android `; wv)`, and iOS `WKWebView` without Safari/browser markers) and fails fast with localized `auth.errors.inAppBrowser` guidance rather than letting Google render a dead-end `403 disallowed_useragent`. Otherwise it creates `GoogleAuthProvider` with `prompt: 'select_account'`, tries `signInWithPopup` first, and on `auth/popup-blocked` or `auth/operation-not-supported-in-this-environment` falls back to `signInWithRedirect` after writing a PII-free, 5-minute TTL `sessionStorage` timestamp marker (`ssanta:google-redirect-pending`). On app mount, `AuthProvider` invokes optional `authClient.consumeRedirectResult()` (wrapping `getRedirectResult(auth)`) via a React `<StrictMode>`-safe single-shot consumption guard (preventing dev double-mount from dropping redirect state), surfacing redirect errors via `authErrorKey` in `AuthContext` (rendered in `AuthPage` and cleared on tab switch / next action / sign-in) and mapping both `auth/web-storage-unsupported` and a `null` redirect result with `auth.currentUser === null` while a fresh marker existed (e.g., Safari/Firefox third-party storage partitioning on cross-origin `authDomain`) to `redirect-failed` (`auth.errors.redirectFailed`). All `AuthClientError` codes resolve via `auth-error-keys.ts` to localized `@ssanta/shared` `auth.errors.*` keys (`invalidCredentials`, `emailAlreadyInUse`, `weakPassword`, `tooManyRequests`, `popupClosed`, `popupBlocked`, `inAppBrowser`, `accountExistsWithDifferentCredential`, `redirectFailed`, `unauthorizedDomain`, `networkError`, `unknown`).
- **CSS-Only Responsive Tokens & Desktop Layout:** `src/styles/theme.css` defines `--breakpoint-medium: 37.5rem` (`600px`), `--breakpoint-expanded: 52.5rem` (`840px`), `--breakpoint-wide: 75rem` (`1200px`), and `--container-shell: 80rem` (`1280px`), with `>= 48px` (`min-h-12`) interactive touch targets. Focused auth, feedback, form, profile, and invite views (`AuthPage`, `VerifyEmailPage`, `AuthStatusFeedback`, `CreateGroupPage`, `ProfilePage`, `InvitePage`, `JoinByCodePage`) center at `max-w-2xl`; `DashboardPage` renders a 2-column desktop group grid (`expanded:grid-cols-2`); and `GroupDetailPage` uses a priority-ordered participant workspace (`wide:grid-cols-12` 8/4 split placing assignment, 2-column wishlists with collapsible `GroupWishlistsCard` pinning the assigned recipient first behind a `"Show all"`/`"Show less"` toggle, and Q&A beside the expandable `GroupMemberList` with `currentUser` pinned in the 5-row collapsed preview and embedded `GroupInviteCard`) above a visually separated `admin-controls-section` (`expanded:grid-cols-2`).
- **Typed Localization:** UI components accept `TranslateFn = (key: I18nMessageKey, params?: Readonly<Record<string, string | number>>) => string`, preventing key typos and hardcoded copy while updating synchronously on locale changes.
- **Ephemeral Admin Match Graph, Live Label Sync & Secrecy Boundaries:** Disclosed assignment pairs from `POST /api/v1/groups/:groupId/draw/disclose` are gated behind an explicit confirmation dialog on every view, kept strictly in component-local React `useState` inside `useGroupDraw` (never persisted to `localStorage`, `sessionStorage`, URL, or `history.state`), and automatically cleared on hide, re-draw, `activeDrawId`/group change, or unmount. Admin member label edits (`PATCH /api/v1/groups/:groupId/members/:memberUid/label`) patch `group.members` directly and propagate live across `MyAssignmentCard`, `GroupWishlistsCard`, `GroupExclusionsCard`, `AnonymousQaCard` (`asSanta` only), and any open `MatchGraphPanel` via `reconcile-member-labels.ts` without firing redundant fetches or closing the match graph. Non-admin `MEMBER` views never render `GroupExclusionsCard`, `GroupDrawCard`, `GroupWishlistReminderPanel`, or wishlist status badges (`hasWishlist` is strictly `null` from the backend) and issue zero Admin API calls. Inside `GroupMemberList`, `ADMIN` callers see a privacy-safe wishlist status badge derived strictly from `member.hasWishlist` (`boolean | null`) on participating members (never revealing `SANTA_ONLY` vs. `EVERYONE`, item count, or contents), while `GroupWishlistReminderPanel` inside `GroupAdminControlsSection` dispatches `POST /api/v1/groups/:groupId/wishlists/reminders` and reflects the server's 24-hour cooldown (`wishlistReminder.lastSentAt` / `nextAvailableAt`). Wishlist visibility filtering (`SANTA_ONLY` vs. `EVERYONE`) and anonymous Q&A Santa-identity masking are enforced server-side and reflected cleanly in the UI: non-participating Admins issue zero `/qa/threads` calls and see no wishlist editor controls, external wishlist URLs only render for validated `http://`/`https://` links with `rel="noopener noreferrer" target="_blank"`, and Giftee Q&A panels render strictly the localized `"Your Secret Santa"` alias with zero Santa identity or `adminLabel` fields.
- **Immediate-Save Wishlist UX, Empty-Wishlist Normalization & Concurrency Guard (`A-2`, Feature `010`):** `MyWishlistCard` defaults new wishlists to `EVERYONE` (*"Everyone in the group"*) with `SANTA_ONLY` (*"Only my Secret Santa"*) as the second radio option, derives its rendered items directly from authoritative `ws.ownWishlist?.items ?? []` (zero local multi-step unsaved item draft), and has no separate `"Save wishlist"` button (or `wishlists.saveButton` key). Adding (`"Add to list"`), updating (`"Update item"`), or removing (`"Remove"`) an item — or toggling visibility once a wishlist exists — persists immediately via `PUT /api/v1/groups/:groupId/wishlists/me`; while `ownWishlist === null`, toggling visibility updates only the local selection without writing an empty 0-item wishlist document until the first item is added. Removing the last item unpublishes the wishlist on the server and `useGroupWishlists` normalizes `items.length === 0 -> null` for `ownWishlist`, while `group-routes.tsx` passes `onWishlistSaved` and `onOwnWishlistSynced` callbacks invoking `useGroupDetail.applyOwnWishlistSaved(hasWishlist)` so a participating Admin's `GroupMemberList` badge and `GroupWishlistReminderPanel` missing-wishlist count stay live-synced without redundant group refetches. On add/edit save error, `WishlistItemEditor` stays open with typed inputs preserved alongside inline `saveErrorKey` for immediate retry; on visibility/remove error, the card stays aligned with server state and renders `saveErrorKey`. `useGroupWishlists` defers non-reset `fetchList(false)` reloads (`pendingReload`) while a `saveWishlist` `PUT` is in flight so a concurrent `GET` cannot overwrite freshly saved state.
