# 2026-12-12 19:28 UTC — Google OAuth Client Hardening & Same-Origin `authDomain`

## Summary

Hardened browser Google Sign-In/Sign-Up reliability across mobile, Safari, Firefox, popup-blocked environments, and embedded in-app WebViews, and enabled same-origin Firebase Auth (`santa.kulikov.software`) alongside Hosting header alignment.

## What Changed

- **Embedded WebView & Redirect Environment Guard (`web/src/adapters/google-oauth-environment.ts`):**
  - Added deterministic detection for embedded in-app WebViews (Telegram, WhatsApp, Instagram, Facebook `FBAN`/`FBAV`/`FB_IAB`, LINE, WeChat, Snapchat, LinkedIn, TikTok/`musical_ly`, Twitter, Android `; wv)`, and iOS `WKWebView`) so clicking "Continue with Google" surfaces actionable localized guidance (`auth.errors.inAppBrowser`) instead of hitting Google's dead-end `403 disallowed_useragent`.
  - Added a PII-free, 5-minute TTL `sessionStorage` timestamp marker (`ssanta:google-redirect-pending`) to detect redirect returns dropped by browser storage partitioning.
- **Firebase Auth Adapter (`web/src/adapters/firebase-auth.ts`):**
  - Configured `GoogleAuthProvider` with `prompt: 'select_account'`.
  - Kept `signInWithPopup` as primary flow and added automatic fallback to `signInWithRedirect` on `auth/popup-blocked` and `auth/operation-not-supported-in-this-environment`, with marker cleanup if redirect initiation fails.
  - Added `consumeRedirectResult()` with per-`Auth` in-flight `WeakMap` coalescing, mapping `auth/popup-blocked`, `auth/account-exists-with-different-credential`, `auth/unauthorized-domain`, `auth/operation-not-supported-in-this-environment`, and `auth/web-storage-unsupported` to typed `AuthErrorCode` values and throwing `redirect-failed` if a fresh pending redirect returns with no session.
- **Auth State, UI & Localized Copy (`shared/src/i18n/locales/{en,ru}.json`, `web/src/state/AuthContext.tsx`, `web/src/state/auth-error-keys.ts`, `web/src/ui/AuthPage.tsx`, `web/src/App.tsx`):**
  - Added 5 localized `auth.errors.*` keys in `en` and `ru` (`popupBlocked`, `inAppBrowser`, `accountExistsWithDifferentCredential`, `redirectFailed`, `unauthorizedDomain`).
  - Added React 19 `<StrictMode>`-safe single-shot mount-time `consumeRedirectResult()` handling in `AuthProvider`, exposing `authErrorKey` and `clearAuthError` independently from `onAuthStateChanged` so redirect errors survive `onAuthStateChanged(null)` and clear cleanly on tab switch, retry, or sign-in.
- **Firebase Hosting & Custom Domain Config (`firebase.json`, `firebase/firebase.json`, `web/.env.example`, docs):**
  - Changed Firebase Hosting default `Referrer-Policy` to `strict-origin-when-cross-origin` with an explicit subsequent `/api/**` override preserving `Referrer-Policy: no-referrer` on Cloud Run API rewrites.
  - Registered `https://santa.kulikov.software` (Authorized JavaScript origin) and `https://santa.kulikov.software/__/auth/handler` (Authorized redirect URI) on the GCP Web OAuth 2.0 Client and switched production builds to same-origin `VITE_FIREBASE_AUTH_DOMAIN=santa.kulikov.software`.
- **Tests:** Added `web/tests/google-auth-client.test.ts` (16 tests) and expanded `web/tests/auth-state.test.tsx` (including a React `<StrictMode>` single-shot redirect deduplication regression test) and `web/tests/BootstrapShell.test.tsx`.

## Why

Production diagnostics showed zero backend `/api/v1/me` errors while multiple Gmail users fell back to email/password sign-up after failing client-side Google OAuth. Relying solely on `signInWithPopup` against cross-origin `ssanta-7d0b4.firebaseapp.com` caused silent or generic failures on mobile/Safari/popup-blocked browsers and embedded messenger WebViews. Combining same-origin `authDomain`, automatic redirect fallback, `<StrictMode>`-safe redirect error recovery, and clear localized guidance resolves these client-side failure modes without relaxing backend security headers or privacy invariants.
