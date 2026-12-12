# 2026-12-12 01:36 UTC — Implement Feature 007 (Transactional Email Notifications, Debounced Wishlist Digests & Launch Hardening)

## Summary

Implemented **Feature `007`** ([spec.md](../features/007-email-notifications-and-launch-hardening/spec.md), [plan.md](../features/007-email-notifications-and-launch-hardening/plan.md)) across `@ssanta/shared`, `@ssanta/backend`, `@ssanta/web`, and `infra/`, delivering all four v1 privacy-first transactional email categories via Resend behind `NotificationSender`, a fail-closed internal wishlist-digest sweeper endpoint, and the inline Admin invite-email composer in the web UI.

## What Changed

- **`@ssanta/shared`:**
  - Added notification schemas and constants (`shared/src/contracts/notifications.ts`) for `POST /api/v1/groups/:groupId/invite/emails` and `POST /internal/jobs/flush-wishlist-digests`.
  - Added pure, tracking-free, HTML/CRLF-escaped `en` and `ru` email template renderers (`shared/src/domain/email-templates.ts`) covering `GROUP_INVITE`, `DRAW_READY`, `REDRAW_READY`, `WISHLIST_UPDATED`, and compile-time discriminated `ANONYMOUS_QA_MESSAGE` (`SANTA -> GIFTEE` carries zero Santa identity).
  - Completed `en`/`ru` i18n copy for email templates, invite-email form UI, and error messages, and removed the retired `invites.inviteEmailsComingSoon` placeholder key.
- **`@ssanta/backend`:**
  - Implemented `ResendNotificationSender` (`resend` SDK with `{ data, error }` handling, `idempotencyKey` support, and zero PII/provider-message leakage) alongside safe offline `ConsoleNotificationSender` fallback, fail-closed env validation (including mandatory `INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` when `INTERNAL_JOB_OIDC_AUDIENCE` is configured in `NODE_ENV=production`), and expanded Pino log redaction (`email`, `emails`, `recipientEmail`, `to`, `digestId`, `x-internal-job-secret`, `resendApiKey`).
  - Implemented `POST /api/v1/groups/:groupId/invite/emails` with admin-only authorization, `1..20` deduped recipient batches, `5 / 10 min` rate limiting, pre-write invite ciphertext decryption verification (`409 INVITE_ROTATE_REQUIRED` before consuming quota), atomic `100`/group quota reservation, and compensating quota refund on total `500` provider failure.
  - Wired non-blocking `DRAW_READY`, `REDRAW_READY`, and `ANONYMOUS_QA_MESSAGE` dispatch (honoring `notificationPrefs.anonymousQa !== false` only for Q&A; Draw/Re-Draw remain mandatory) using recipient preferred locales.
  - Implemented fail-closed `POST /internal/jobs/flush-wishlist-digests` (outside `/api/v1/*`) supporting timing-safe `X-Internal-Job-Secret` and pinned Google Cloud Scheduler OIDC auth, atomic `PENDING -> SENT / CANCELLED` claim semantics, and non-PII SHA-256 idempotency keys.
- **`@ssanta/web`:**
  - Added `GroupInviteEmailsForm` inside `GroupInviteCard` (`web/src/ui/GroupInviteEmailsForm.tsx`, `web/src/state/invite-email-input.ts`, `web/src/state/use-group-detail.ts`, `web/src/adapters/groups-client.ts`) with comma/newline/semicolon parsing, deduplication, remaining-quota display & client validation, render-time `groupId` reset, synchronous double-submit ref guard, monotonic generation/unmount guards, and localized `en`/`ru` feedback banners.
- **`infra/` & Documentation:**
  - Documented Resend GoDaddy DNS (SPF/DKIM/DMARC), Cloud Run secret mounting, Cloud Scheduler OIDC job setup, and VPS cron fallback across `infra/README.md`, `infra/docs/architecture.md`, `backend/README.md`, `backend/docs/architecture.md`, `web/README.md`, `web/docs/architecture.md`, `shared/README.md`, `shared/docs/architecture.md`, `docs/architecture/api-contract.md`, `docs/features/README.md`, and `docs/product/roadmap.md`.

## Decisions & Rationale

- **Fail-Closed Production OIDC Principal Pinning:** Because `ssanta-backend` serves public `/api/v1/*` traffic on Cloud Run, Google's OIDC issuer can mint tokens for any external Google principal targeting the service URL. Startup validation in `backend/src/config/env.ts` therefore requires `INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` whenever `INTERNAL_JOB_OIDC_AUDIENCE` is set in `NODE_ENV=production`.
- **Defer Live Resend/Scheduler Deployment Until User Confirmation:** All code and tests (`323` workspace tests + `57` Firestore Emulator security rules tests = `380` total) are verified locally and delivered via `< 750`-line stacked Pull Requests; live Resend DNS records, Secret Manager secrets, and Cloud Scheduler provisioning remain gated on explicit user confirmation.
