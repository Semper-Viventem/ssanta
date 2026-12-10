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
│   │   ├── firebase-auth.ts          # firebase/app + firebase/auth ONLY (+ HMR-safe emulator connect)
│   │   ├── api-client.ts             # GET/PATCH /api/v1/me with Bearer token, Accept-Language & timeout
│   │   ├── health-client.ts          # GET /api/v1/health Zod HTTP adapter
│   │   └── i18n.ts                   # i18next setup & <html lang> / document.title sync
│   ├── state/
│   │   ├── AuthContext.tsx           # 5-state AuthStatus, registration displayName & locale sync
│   │   ├── auth-error-keys.ts        # Maps AuthClientError & ApiClientError -> I18nMessageKey
│   │   ├── return-to.ts              # Open-redirect & auth-loop safe returnTo sanitizer
│   │   ├── use-profile-editor.ts     # Profile draft, client validation, external sync & minimal PATCH
│   │   └── use-health-check.ts       # Unidirectional health hook + AbortController lifecycle
│   ├── ui/                           # Stateless components (zero adapters/ imports, <100 lines/fn)
│   │   ├── AppShellLayout.tsx        # Responsive header, nav links, LanguageSwitcher & main landmark
│   │   ├── AuthPage.tsx              # Sign In / Create Account tabs, Google button & reset toggle
│   │   ├── EmailAuthForm.tsx / PasswordResetForm.tsx
│   │   ├── VerifyEmailPage.tsx / EmailVerificationBanner.tsx / AuthStatusFeedback.tsx
│   │   ├── DashboardPlaceholderPage.tsx
│   │   ├── ProfilePage.tsx           # Full editable profile form & verification status
│   │   ├── ProfileAvatarPreview.tsx  # HTTPS avatar <img> with onError & Cyrillic-safe initials fallback
│   │   ├── ProfileNotificationSection.tsx # Optional toggles + mandatory Draw/Re-Draw notice (A-15)
│   │   └── LanguageSwitcher.tsx / HealthStatusBadge.tsx / types.ts
│   └── App.tsx / main.tsx            # React Router v8 routes (/auth, /verify-email, /, /profile)
└── tests/                            # setup.ts, return-to, auth-state, BootstrapShell & ProfilePage tests
```

## Key Design Invariants

- **Strict Inward Layering:** `src/App.tsx` composes `src/ui/` and `src/state/`; `src/state/` calls `src/adapters/`; `src/adapters/` depends on `@ssanta/shared`. Root `eslint.config.mjs` blocks `src/ui/` from importing `src/adapters/` and permanently bans `@ssanta/backend`, `firebase-admin`, `firebase/firestore`, and `firebase/analytics` across `web/src/`.
- **Firebase Auth-Only Browser Perimeter:** Firebase Client SDK usage is strictly limited to `firebase/app` and `firebase/auth` (Google Sign-In, Email/Password, email verification, password reset, ID tokens). All persistent profile reads/writes go through `@ssanta/backend`'s `/api/v1/me` endpoints.
- **CSS-Only Responsive Tokens:** `src/styles/theme.css` defines `--breakpoint-medium: 37.5rem` (`600px`), `--breakpoint-expanded: 52.5rem` (`840px`), and `--container-shell: 40rem` (`640px`), with `>= 48px` (`min-h-12`) interactive touch targets.
- **Typed Localization:** UI components accept `TranslateFn = (key: I18nMessageKey, params?: Readonly<Record<string, string | number>>) => string`, preventing key typos and hardcoded copy while updating synchronously on locale changes.
