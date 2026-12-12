# 2026-12-12 — Approve Feature 007 (Transactional Email Notifications & Launch Hardening) Spec & Plan

## What Changed

- Authored and approved the Milestone `M5` product specification ([docs/features/007-email-notifications-and-launch-hardening/spec.md](../features/007-email-notifications-and-launch-hardening/spec.md)) and technical implementation plan ([docs/features/007-email-notifications-and-launch-hardening/plan.md](../features/007-email-notifications-and-launch-hardening/plan.md)) after completing an independent fresh-context review-and-fix loop (`0 High, 0 Medium, 0 Low` remaining).
- Synchronized cross-cutting architecture specifications in [docs/architecture/api-contract.md](../architecture/api-contract.md) and [docs/architecture/data-model.md](../architecture/data-model.md), including:
  - Resend Node SDK `{ data, error }` contract handling with sanitized errors and zero PII/recipient email leakage in logs.
  - `POST /api/v1/groups/:groupId/invite/emails` pre-write ciphertext validation, top-level validation `error.messageKey` extraction, per-Admin/group rate limit (`5 / 10 min`), and best-effort compensating quota refund on total (`500`) transport failure.
  - `POST /internal/jobs/flush-wishlist-digests` (§3.10) fail-closed dual-mode auth (`X-Internal-Job-Secret` or Google OIDC), Fastify 5 empty-body / Cloud Scheduler JSON compatibility, `503` unconfigured-auth status, and SHA-256 hashed non-PII idempotency keys.
  - Pure HTML-escaped, control-char-stripped, single-pass `en`/`ru` email templates in `@ssanta/shared` with structural secrecy (zero assignments, Santa identities, wishlist items, or Q&A message bodies in outbound emails).
- Registered Feature `007` (`Approved`) in [docs/features/README.md](../features/README.md) and updated Milestone `M5` status in [docs/product/roadmap.md](../product/roadmap.md).

## Why

- Establishes an audited, secrecy-verified specification and stacked PR plan before writing `@ssanta/shared`, `backend/`, and `web/` implementation code for Milestone `M5`.
