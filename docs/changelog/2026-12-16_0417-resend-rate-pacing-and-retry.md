# 2026-12-16 04:17 UTC — Resend Outbound Rate Pacing & Transient Retry

## Summary

Added process-wide outbound rate pacing and idempotency-preserving transient retry (`429 rate_limit_exceeded`, `5xx`, and Resend SDK v6 network errors) to `ResendNotificationSender` to eliminate rate-limit email drops on multi-recipient draws, invite batches, and wishlist digest sweeps.

## What Changed

- **Outbound Rate Pacer & Retry Policy (`backend/src/adapters/resend-rate-pacer.ts`):**
  - Implemented `OutboundRatePacer` (`DEFAULT_RESEND_MIN_INTERVAL_MS = 550` ms, ~1.8 req/s) serializing outbound Resend calls process-wide with `while`-loop re-checks so concurrent `deferUntil(untilMs)` cooldown bumps are honored immediately without deadlock.
  - Added strict RFC 9110 `Retry-After` parsing (case-insensitive delta-seconds and HTTP-date clamped to `[minIntervalMs, 10_000 ms]`), capped exponential backoff (`1000/2000/4000/8000` ms, cap `10_000 ms`), and option normalization (`normalizeNonNegativeMs`, `normalizeMaxRetries`).
  - Classified transient failures (`429` / `rate_limit_exceeded`, `500..599` / `internal_server_error`, and Resend SDK v6 `application_error` with `statusCode: null`) separately from fail-fast permanent `4xx` (`400`, `401`, `403`, `422`) and non-transient `429` quota exhaustion (`daily_quota_exceeded`, `monthly_quota_exceeded`).
- **Resend Adapter (`backend/src/adapters/resend-notification-sender.ts`):**
  - Short-circuits suppressed `@ssanta.test` / `@santa.test` domains before acquiring a pacing slot (zero outbound API calls, zero pacing delay).
  - Retries retryable failures up to `DEFAULT_RESEND_MAX_RETRIES = 4` times (5 total attempts) reusing the exact deterministic `idempotencyKey`, advancing shared `deferUntil` cooldown on `429` rate limits (even on final exhausted attempt), and logging strictly sanitized zero-PII metadata.
- **Tests & Docs:** Extracted shared `backend/tests/support/virtual-clock.ts`, added `backend/tests/email-batch-dispatcher.test.ts` (including 12-recipient 2 req/s draw simulations), expanded `backend/tests/resend-notification-sender.test.ts` (23 tests), and synchronized `backend/README.md`, `backend/docs/architecture.md`, and Feature 007 `spec.md`/`plan.md`.

## Why

A live 12-member production draw dispatched 12 Resend emails in 202 ms via `EMAIL_DISPATCH_CONCURRENCY = 5`, triggering Resend `HTTP 429 rate_limit_exceeded` on 2 recipients before Resend created message records. Centralizing rate pacing and idempotent `429`/transient retries inside the shared `ResendNotificationSender` protects all four outbound email flows (`DRAW_READY`/`REDRAW_READY`, `GROUP_INVITE`, `WISHLIST_DIGEST`, `ANONYMOUS_QA_MESSAGE`) without breaking port contracts or risking duplicate deliveries.
