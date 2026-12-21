# 2026-12-21 00:14 UTC — Wishlist Immediate Auto-Save & `EVERYONE` Default Visibility

## Summary

Removed the two-step `"Save wishlist"` button in favor of immediate auto-save on every item or visibility change, switched new-wishlist default visibility to `"Everyone in the group"` (`EVERYONE`) with `"Only my Secret Santa"` (`SANTA_ONLY`) as the second option, and deferred non-reset wishlist reloads while a save `PUT` is in flight.

## What Changed

- **Hook Concurrency Guard (`web/src/state/use-group-wishlists.ts`, `web/tests/wishlist-qa-hooks.test.tsx`):**
  - Deferred non-reset `fetchList(false)` reloads via `pendingReload` whenever `saveWishlist` `PUT` is in flight, running the deferred refresh after `PUT` settles so stale `GET` responses cannot overwrite freshly saved state.
  - Preserved immediate `fetchList(true)` hard resets on security-context transitions (e.g., `DRAWN -> REDRAW_REQUIRED`) while invalidating stale in-flight saves.
- **Immediate Auto-Save & Default Visibility UI (`web/src/ui/MyWishlistCard.tsx`, `web/src/ui/WishlistItemEditor.tsx`, `shared/src/i18n/locales/{en,ru}.json`):**
  - Removed the separate `"Save wishlist"` button and unused `wishlists.saveButton` i18n key; adding (`"Add to list"`), editing (`"Update item"`), removing an item, or toggling visibility on a saved wishlist immediately calls `PUT /api/v1/groups/:groupId/wishlists/me`.
  - Changed `DEFAULT_VISIBILITY` to `'EVERYONE'` and placed `'EVERYONE'` first and `'SANTA_ONLY'` second in `VisibilityFieldset` (keeping pre-first-item visibility toggles local-only until the first gift idea is added).
  - Derived rendered items directly from authoritative `ws.ownWishlist?.items ?? []`, kept the item editor open with typed inputs on save failure for instant retry, cleared stale `editorMode` when an edited item disappears on reload, and guarded optimistic `savingVisibility` with `saveSecurityKey` and a monotonic request token.
- **Docs & Tests:** Updated `A-2` and wishlist UX across `docs/product/{requirements,roadmap}.md`, `docs/architecture/{data-model,api-contract}.md`, `docs/features/006-wishlists-and-qa/{spec,plan}.md`, `web/README.md`, and `web/docs/architecture.md`; updated and expanded `WishlistsUi.test.tsx`, `wishlist-qa-hooks.test.tsx`, and `GroupDetailWishlistsQa.test.tsx`.

## Why

A production participant added gift ideas via `"Add to list"` and navigated away without clicking the separate `"Save wishlist"` button at the bottom of the card, losing her unsaved local draft before any `PUT /wishlists/me` request reached the server. Auto-saving immediately on every mutation eliminates lost drafts, and defaulting new wishlists to `EVERYONE` (with `SANTA_ONLY` one click away) matches user expectations while keeping server-side `SANTA_ONLY` secrecy intact.
