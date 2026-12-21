# 2026-12-21 00:40 UTC — Keep Wishlist Action Bar Directly Below Content

## Summary

Removed `mt-auto` from `WishlistActionBar` inside `MyWishlistCard` so the **"Add gift idea"** button and save feedback stay directly beneath the wishlist content instead of being pushed down to the bottom of tall equal-height desktop grid rows.

## What Changed

- **`web/src/ui/MyWishlistCard.tsx`:** Removed `mt-auto` from `WishlistActionBar` and added `data-testid="wishlist-action-bar"`, keeping equal-height desktop cards (`h-full`) while placing `"Add gift idea"` right below *"No gift ideas yet"* or the last item.
- **`web/tests/WishlistsUi.test.tsx`:** Added regression assertions verifying `wishlist-action-bar` does not have `mt-auto` and immediately follows the empty-state block.
- **`docs/features/006-wishlists-and-qa/plan.md`:** Documented the direct-below-content `WishlistActionBar` placement invariant.

## Why

In desktop two-column layouts where `GroupWishlistsCard` is tall (e.g., 12 participants with long public wishlists), `mt-auto` pushed `"Add gift idea"` to the very bottom of `MyWishlistCard` beneath a large blank gap, making the primary action easy to miss without scrolling all the way down.
