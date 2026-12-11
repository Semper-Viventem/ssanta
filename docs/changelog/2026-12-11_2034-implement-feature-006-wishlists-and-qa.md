# 2026-12-11 — Implement Feature 006 (Wishlists & Dual-Thread Anonymous Q&A — Milestone M4)

## What Changed

- **`@ssanta/shared`:**
  - Added Wishlist (`shared/src/contracts/wishlist.ts`) and Anonymous Q&A (`shared/src/contracts/qa.ts`) `.strict()` Zod contracts, `isValidHttpOrHttpsUrl` (with control-character rejection), named constants (`MAX_WISHLIST_ITEM_TITLE_LENGTH`, `MAX_WISHLIST_ITEM_URL_LENGTH`, `MAX_QA_CURSOR_LENGTH`, `QA_MESSAGE_RATE_LIMIT_MAX`, `QA_MESSAGE_RATE_LIMIT_WINDOW_MS`), and Q&A / digest enums (`QaParticipantRole`, `QaThreadStatus`, `QaThreadDocumentStatus`, `WishlistDigestStatus`).
  - Added synchronized 1:1 `en`/`ru` i18n keys (`wishlists.*`, `qa.*`, `assignment.*`, `errors.*`) and unit tests (`shared/tests/wishlist-qa-contracts.test.ts`).
- **`@ssanta/backend`:**
  - Added focused `WishlistRepository` and `QaRepository` ports, pure `wishlist-ordering.ts` and `qa-cursor.ts` helpers, Wishlist & Q&A use cases (`30 / 10 min` per-UID Q&A send rate limit), and Fastify routes (`GET /wishlists`, `PUT /wishlists/me`, `GET /qa/threads`, `GET/POST /qa/threads/:threadId/messages`) emitting `Cache-Control: no-store`.
  - Expanded Pino `SENSITIVE_LOG_FIELDS` to redact wishlist and Q&A content (`title`, `body`, `messages`, `notes`, `items`, `wishlist`, `wishlists`, `ownWishlist`, `otherWishlists`, `asSanta`, `asGiftee`).
  - Implemented transactional `FirestoreWishlistRepository` (server-side `SANTA_ONLY` vs. `EVERYONE` filtering, `A-6` non-participating Admin draft hiding, per-item `createdAt`/`updatedAt` preservation, and read-before-write debounced `PENDING` `wishlistDigests/{drawId}_{gifteeUid}` upserts on post-draw item edits) and `FirestoreQaRepository` (strict 2-field composite-index queries, `assertActiveRoundParticipant` with `isParticipating === true` enforced strictly before cursor lookup and `409` write-status checks, chronological `createdAt ASC` opaque-cursor pagination, and zero-`senderUid` message storage), wired live in `backend/src/index.ts`.
  - Added comprehensive HTTP contract/secrecy/logger-spy tests (`wishlists-qa-api.test.ts`) and strict `FakeFirestore` transaction/pagination tests (`firestore-wishlist-repository.test.ts`, `firestore-qa-repository.test.ts`).
- **`@ssanta/web`:**
  - Added `wishlist-qa-client.ts` (composed into `GroupsApiClient`), `formatWishlistPrice`, and race-safe state hooks (`useGroupWishlists` with security-context resets & `memberSyncKey` sync, `useQaThreadMessages` with deterministic `(createdAt ASC, id ASC)` merge & abort recovery, and `useGroupQa` with unarchive reload & zero unauthorized `/qa/threads` calls).
  - Built festive Christmas UI components (`WishlistItemList`, `WishlistItemEditor`, `MyWishlistCard`, `GroupWishlistsCard`, `QaThreadPanel`, `AnonymousQaCard`) strictly without `adapters/` imports and with zero wishlist item claiming, wired into `MyAssignmentCard`, `GroupDetailPage`, and `GroupDetailRoute`, plus full unit/integration/secrecy tests in `en` and `ru`.
- **Docs & Roadmap:** Marked Feature `006` as `Implemented` and Milestone `M4` as `Complete` across `docs/features/006-wishlists-and-qa/{spec,plan}.md`, `docs/features/README.md`, `docs/product/roadmap.md`, and package READMEs/architecture docs.

## Why

- Completes Milestone `M4` (`PR-6`, `PR-7`), enabling per-group wishlists with strict server-enforced privacy (`SANTA_ONLY` vs. `EVERYONE`), post-draw debounced digest queueing ready for Milestone `M5` email delivery, and dual-thread anonymous Q&A with zero Santa identity leakage.
