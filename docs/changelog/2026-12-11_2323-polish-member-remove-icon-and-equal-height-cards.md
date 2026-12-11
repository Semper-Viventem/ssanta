# Polish Member Remove Icon Button and Equal-Height Grid Cards

- **Date (UTC):** 2026-12-11 23:23 UTC
- **Scope:** `web`
- **Related Docs:** [web/README.md](../../web/README.md), [2026-12-11_2302-fix-invite-recovery-and-adaptive-group-ux.md](./2026-12-11_2302-fix-invite-recovery-and-adaptive-group-ux.md)

## What Changed

- Replaced the full-width text `"Remove"` button in `web/src/ui/GroupMemberList.tsx` with a compact inline square icon button (`h-12 w-12 medium:h-9 medium:w-9`, WCAG AA `text-stone-500` resting contrast) containing an `aria-hidden="true"` `UserMinus` SVG icon, `aria-label`, and `title` bound to `members.removeButton`, aligned cleanly on the right edge of each member row.
- Kept the regular-member `"Leave group"` button compact (`self-start`, `min-h-12 medium:min-h-9`, `text-xs`) so mobile touch targets stay `>= 48px` while desktop sidebar rows (`wide:col-span-4`) fit cleanly in both `en` and `ru` without horizontal overflow.
- Aligned side-by-side desktop cards to equal row heights (`items-stretch` + `h-full min-w-0` on card `<section>`/`<article>` roots) across:
  - Wishlists row (`GroupWishlistsCard` + `MyWishlistCard`, with `mt-auto` on `WishlistSaveBar` for balanced vertical spacing).
  - Admin controls 2-column grid in `GroupDetailPage.tsx` (flattening the two nested column stacks into a direct `items-stretch` 2-column grid across `GroupDrawCard`, `GroupExclusionsCard`, `GroupAdminSettingsPanel`, and `GroupDangerZoneCard`).
  - Dashboard groups grid (`DashboardPage.tsx` + `GroupSummaryCard.tsx`).
- Updated `web/tests/GroupDetailComponents.test.tsx` to assert the icon-only remove button has no visible text, renders an `aria-hidden="true"` SVG, preserves its accessible label/title, and triggers `onRequestRemoveMember`.

## Why

- The previous full-width `"Remove"` text button stacked below each member inside the desktop sidebar created excessive visual prominence for a destructive admin action and inflated sidebar height.
- Side-by-side cards in `items-start` grids and nested admin column wrappers left uneven bottom edges and awkward vertical voids whenever paired cards had different content heights (such as an empty `GroupWishlistsCard` beside `MyWishlistCard`, or `GroupDrawCard` beside `GroupExclusionsCard`).
