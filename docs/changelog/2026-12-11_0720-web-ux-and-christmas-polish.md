# 2026-12-11 — Web UX & Christmas Theme Polish

- **Date (UTC):** 2026-12-11 07:20 UTC
- **Scope:** `shared`, `web`, `changelog`
- **Related PRs:** `feat/004-pr06a-web-currency-and-invite-polish`, `feat/004-pr06b-web-christmas-ux-polish` (stacked on Feature `004`)

## What Changed

- **Human-Readable Currency Selector (USD Default):** Added `DEFAULT_BUDGET_CURRENCY` (`'USD'`) and `COMMON_BUDGET_CURRENCIES` in `@ssanta/shared` plus `formatCurrencyOptionLabel` (`Intl.DisplayNames` + narrow currency symbol) in `@ssanta/web`. Replaced the raw 3-letter ISO text input on Create Group and Group Settings with a localized `<select>` defaulting to `USD` (sending `null`/`null` when the budget amount is left empty).
- **Invite Flow Hardening:** Added a synchronous in-flight double-submit lock in `useJoinByCode` (preventing wasted server rate-limit slots) and unmount/rotation timer guards on async clipboard calls in `CopyableCredentialRow`.
- **Scalable Language Dropdown Popover:** Replaced the 2-button toggle in `LanguageSwitcher` with an accessible popover listbox (`aria-haspopup="listbox"`, Escape & outside-click dismissal) ready to scale cleanly beyond two languages.
- **Festive Christmas Mood & Unified Dashboard:** Updated `theme.css` and `AppShellLayout` with warm holiday pine-emerald/cranberry/snow-cream styling, added a localized **"Merry Christmas!"** banner at the top of `DashboardPage`, removed the user-facing **Service Status** (`HealthStatusBadge`) block from the Dashboard, and deduplicated the empty state into a single welcoming card with one **Create group** and one **Join with code** action row.
- **Streamlined Profile & Sign-Out Placement:** Removed the **Avatar URL** input (retaining read-only avatar/initials preview until object-storage uploads arrive), removed the redundant Profile subtitle, removed **Sign out** from the top header/toolbar, and placed **Sign out** cleanly in its own bottom section on `ProfilePage`.

## Why

- Directly addresses live usability testing feedback to make `ssanta` feel warm, festive, uncluttered, and effortless for everyday Secret Santa participants rather than a B2B SaaS console.
