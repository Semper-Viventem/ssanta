# 2026-12-11 — Approve Feature 006 (Wishlists & Dual-Thread Anonymous Q&A) Spec & Plan

## What Changed

- Authored and approved the Milestone `M4` product specification ([docs/features/006-wishlists-and-qa/spec.md](../features/006-wishlists-and-qa/spec.md)) and technical implementation plan ([docs/features/006-wishlists-and-qa/plan.md](../features/006-wishlists-and-qa/plan.md)) after completing an independent fresh-context review-and-fix loop (`0 High, 0 Medium` remaining).
- Synchronized additive contract and data-model clarifications in [docs/architecture/api-contract.md](../architecture/api-contract.md) and [docs/architecture/data-model.md](../architecture/data-model.md), including:
  - Strict `caller.isParticipating === true` enforcement in `assertActiveRoundParticipant` so post-draw opted-out Admins uniformly receive `404 NOT_FOUND` on Q&A thread message endpoints (`A-6`).
  - Five named bounds/rate-limit constants (`MAX_WISHLIST_ITEM_TITLE_LENGTH`, `MAX_WISHLIST_ITEM_URL_LENGTH`, `MAX_QA_CURSOR_LENGTH`, `QA_MESSAGE_RATE_LIMIT_MAX`, `QA_MESSAGE_RATE_LIMIT_WINDOW_MS`), `Cache-Control: no-store` on `PUT /wishlists/me`, and strict base-10 `limit` + regex-validated base64url pagination cursor rules.
  - Item-change-only trigger for debounced `PENDING` `wishlistDigests/{drawId}_{gifteeUid}` upserts (`WISHLIST_DIGEST_DEBOUNCE_MINUTES = 15`) and `changeCount` reset semantics when re-queued from `SENT` or `CANCELLED`.
  - Strict 2-field Firestore composite index usage on `qaThreads` (zero extra indexes needed) and expanded Pino log redaction (`title`, `body`, `messages`, `wishlist`, `wishlists`, `ownWishlist`, `otherWishlists`, `items`, `notes`, `asSanta`, `asGiftee`).
- Registered Feature `006` in [docs/features/README.md](../features/README.md) (`Approved`) and marked Milestone `M4` as `In Progress` in [docs/product/roadmap.md](../product/roadmap.md).

## Why

- Enforces the Spec-Before-Plan-Before-Code discipline and closes secrecy, pagination, Firestore indexing, and PR-sizing edge cases before writing `@ssanta/shared`, `backend/`, and `web/` code.
