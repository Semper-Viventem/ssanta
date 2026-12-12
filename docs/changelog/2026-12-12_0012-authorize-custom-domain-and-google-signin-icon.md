# 2026-12-12 — Authorize Custom Domain `santa.kulikov.software` & Add Google Sign-In Brand Icon

## What Changed

- **Firebase Auth & Cloud Run Live Config (`ssanta-7d0b4`):**
  - Added `santa.kulikov.software` to Firebase Auth `authorizedDomains` via the Identity Toolkit Admin API so Google Sign-In popups work on the custom domain.
  - Updated Cloud Run `ssanta-backend` `APP_BASE_URL` to `https://santa.kulikov.software` so generated shareable invite links point to the custom domain.
- **Google Sign-In Branding (`web/src/ui/AuthPage.tsx`):**
  - Added `GoogleBrandMark` (official 4-color Google "G" SVG, `aria-hidden="true"`) and `GoogleSignInButton` following Google Identity Branding Guidelines (crisp white background, neutral border, dark text, centered icon + label, `min-h-12` touch target).
  - Updated `web/tests/BootstrapShell.test.tsx` to assert the Google Sign-In button renders the decorative SVG emblem alongside its localized label.

## Why

- Firebase Auth rejects Google Sign-In on custom Hosting domains until the domain is registered in `authorizedDomains`, and Google's Sign-In branding guidelines require the official 4-color "G" mark on Sign-In with Google buttons.
