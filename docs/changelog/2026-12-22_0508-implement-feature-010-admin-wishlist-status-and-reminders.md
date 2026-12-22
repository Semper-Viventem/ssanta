# 2026-12-22 05:08 UTC — Implement Feature 010: Admin Wishlist Status Indicator, Empty-Wishlist Blocking & 24h Cooldown Wishlist Reminders

## Summary

Implemented Feature `010` end-to-end across `@ssanta/shared`, `@ssanta/backend`, and `@ssanta/web`: enforced the empty-wishlist == no-wishlist invariant, added a secrecy-preserving Admin-only `hasWishlist` readiness pill in the member list, and added a 24-hour-cooldown Admin wishlist reminder email action (`POST /api/v1/groups/:groupId/wishlists/reminders`).

## What Changed

- **Shared Contracts, Templates & i18n (`@ssanta/shared`):**
  - Added `WISHLIST_REMINDER_COOLDOWN_HOURS` (`24`), `WISHLIST_REMINDER_COOLDOWN_MS`, `WISHLIST_REMINDER_RATE_LIMIT_MAX/WINDOW_MS`, `WISHLIST_REMINDER_SENT` audit event, `WISHLIST_REMINDER` notification kind, `WISHLIST_REMINDER_COOLDOWN` error code, `GroupMember.hasWishlist` (`boolean | null`), `GroupDetail.wishlistReminder` (`{ lastSentAt, nextAvailableAt } | null`), `SendWishlistRemindersResponseSchema`, `renderWishlistReminderEmail`, and 23 `en`/`ru` i18n keys.
- **Backend Empty-Wishlist Invariant, Admin Readiness & Reminders (`@ssanta/backend`):**
  - Updated `FirestoreWishlistRepository.putMyWishlist` to reject empty wishlist publication (`400 VALIDATION_ERROR` `errors.wishlistEmptyNotAllowed`) when no published items exist, and to atomically delete the Firestore doc and cancel any `PENDING` `wishlistDigest` (preserving `SENT` digests) when removing the last item; updated `listWishlists` and `getMyAssignment` to treat legacy 0-item docs as absent.
  - Populated strictly boolean `hasWishlist` (participating members only; never leaking visibility, item count, or contents) and `wishlistReminder` strictly for `ADMIN` callers across `createGroup`, `findGroupDetail`, `updateGroup`, and `updateMemberLabel` (zero `wishlists` reads for non-Admins).
  - Added `WishlistReminderRepository` / `FirestoreWishlistReminderRepository`, `sendWishlistReminders`, and `POST /api/v1/groups/:groupId/wishlists/reminders` with atomic 24-hour cooldown enforcement (`429 WISHLIST_REMINDER_COOLDOWN` + `Retry-After` + `details.nextAvailableAt`), zero-missing no-op without burning cooldown, conditional rollback on zero resolved/delivered emails (`500` `errors.wishlistReminderDeliveryFailed`), and `missingUids` Pino log redaction.
- **Web UI, Live Sync & Tests (`@ssanta/web`):**
  - Normalized empty `items: []` wishlists to `null` in `useGroupWishlists`, wired `onWishlistSaved`/`onOwnWishlistSynced` -> `useGroupDetail.applyOwnWishlistSaved`, added Admin-only `MemberWishlistStatusPill` in `GroupMemberList`, and added `GroupWishlistReminderPanel` inside `GroupAdminControlsSection` in `GroupDetailPage` with `groupId`-scoped feedback and React `<StrictMode>` safety.
  - Full test suite green across all workspaces (485/485 tests: 61 shared, 232 backend, 192 web).

## Why

Because `SANTA_ONLY` wishlists are invisible to everyone except the assigned Santa, group Admins previously had no way to see which participants still needed to add gift ideas or nudge only those participants without spoiling assignments. Treating empty wishlists as absent and adding a 24-hour-cooldown reminder protects Resend quota while ensuring every Santa has gift ideas before the exchange.
