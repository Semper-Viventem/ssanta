# 2026-12-12 07:17 UTC — Suppress Outbound Resend Emails for Reserved Test Account Domains

## Summary

Added automatic outbound suppression in `ResendNotificationSender` for synthetic test accounts using `@ssanta.test`, `@santa.test`, and their subdomains so running Draw, Re-Draw, Q&A, wishlist digests, or invite-email tests with seeded test accounts never drains Resend free-tier quota or triggers provider bounces.

## What Changed

- **`backend/src/adapters/resend-notification-sender.ts`:**
  - Exported `SUPPRESSED_TEST_EMAIL_DOMAINS = ['ssanta.test', 'santa.test']` and pure `isSuppressedTestEmail(email)` (case-insensitive exact-domain and `.`-delimited subdomain matching with trailing-dot normalization; does not match lookalike domains such as `mysanta.test` or real domains such as `santa.kulikov.software`).
  - Short-circuited `ResendNotificationSender.sendEmail` before invoking the Resend SDK when `isSuppressedTestEmail(message.to)` is `true`, logging strictly `{ transport: 'resend', category, locale, idempotencyKey, suppressed: true, suppressedReason: 'test_email_domain' }` with zero PII.
- **`backend/tests/resend-notification-sender.test.ts`:**
  - Added unit coverage verifying exact/subdomain/case/trailing-dot suppression, non-suppression of lookalike and real domains, zero Resend SDK calls, and zero PII in logs.
- **Documentation:** Updated `docs/features/007-email-notifications-and-launch-hardening/{spec,plan}.md`, `backend/README.md`, and `backend/docs/architecture.md`.

## Decisions & Rationale

- **Enforce at the `ResendNotificationSender` adapter boundary:** Enforcing suppression centrally in the Resend transport guarantees zero Resend API calls across all four v1 notification categories (plus any future category) without duplicating checks across use cases, while keeping `ConsoleNotificationSender` free to log local stub dispatches when Resend is unconfigured.
- **Cover both `ssanta.test` and `santa.test`:** The repository's member seed script (`backend/scripts/seed-group-members-lib.ts`) generates `@ssanta.test` addresses, and manual test accounts may use `@santa.test`; suppressing both domains (and their subdomains) protects quota across both automated and manual test rosters.
