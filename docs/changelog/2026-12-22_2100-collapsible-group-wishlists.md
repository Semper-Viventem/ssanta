# 2026-12-22 21:00 UTC — Collapsible Group Wishlists Card & Match-First Ordering

## What Changed

- **Pinned assigned recipient wishlist first (`web/src/ui/GroupWishlistsCard.tsx`):** Added pure `orderWishlistsGifteeFirst` helper so the participant's assigned match (`isAssignedGiftee === true`) is always rendered at the top of the Group Wishlists list (client-side defense-in-depth alongside backend ordering), keeping it immediately visible in the collapsed preview.
- **Collapsible fixed-height container with `"Show all"` / `"Show less"` toggle (`web/src/ui/GroupWishlistsCard.tsx`):**
  - Capped the collapsed list preview to `max-h-[32rem]` (`overflow-clip`) with a bottom gradient fade overlay (`pointer-events-none`, `aria-hidden="true"`) and an accessible full-width `"Show all"` / `"Show less"` toggle button (`aria-expanded`, `aria-controls`).
  - Added `useListDomOverflow` using `ResizeObserver` across both collapsed and expanded states so real DOM height measurement governs collapsibility once measured (suppressing fade/toggle when content already fits within `32rem`), with a count-threshold fallback (`> 1` wishlist or `> 4` items) prior to measurement and in layoutless environments, and per-group state reset when switching groups.
- **Localized toggle labels (`shared/src/i18n/locales/en.json`, `shared/src/i18n/locales/ru.json`):** Added `wishlists.showAllButton` (`"Show all"` / `"Показать все"`) and `wishlists.showLessButton` (`"Show less"` / `"Свернуть"`).
- **Automated tests (`web/tests/WishlistsUi.test.tsx`):** Added unit tests covering giftee-first ordering, collapsed preview + fade + expand/collapse toggle, group-switch reset, exact 4-vs-5 item threshold, stubbed `ResizeObserver` lifecycle and viewport-resize updates while expanded, non-overflowing multi-wishlist suppression, cross-group DOM overflow isolation, and React 19 `<StrictMode>` double-mount safety.
- **Documentation (`docs/features/006-wishlists-and-qa/plan.md`, `web/README.md`, `web/docs/architecture.md`):** Documented collapsible `GroupWishlistsCard` behavior and giftee-first pinning.

## Why

- In active groups where many members publish wishlists, the Group Wishlists card could grow to dozens of items and force long scrolling down the group page.
- Collapsing the card to a fixed height with a `"Show all"` toggle while pinning the user's assigned match on top keeps the group screen compact and immediately answers the primary question ("what does my match want?") without hiding the rest of the group's public wishlists.
