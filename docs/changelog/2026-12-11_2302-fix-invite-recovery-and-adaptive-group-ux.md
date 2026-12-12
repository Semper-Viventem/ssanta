# 2026-12-11 — Fix Invite Decrypt Recovery & Redesign Adaptive Wide-Screen Group Page UX

## What Changed

- **Backend Invite Key-Rotation Recovery (`@ssanta/backend`, `docs/architecture/api-contract.md`):**
  - Exported typed `InviteCiphertextDecryptionError` in `backend/src/ports/invite-token-cipher.ts` and threw it from `AesGcmInviteTokenCipher` on AES-GCM authentication/format failures.
  - Updated `getGroupInviteCredentials` (`backend/src/application/invite-use-cases.ts`) via `tryDecryptInviteCredentials` to catch `InviteCiphertextDecryptionError` only — returning `200 OK` (`Cache-Control: no-store`) with `hasActiveToken: false, inviteToken: null, inviteUrl: null, inviteCode: null` (or partial `inviteCode: null` if only the code ciphertext fails) instead of `500 INTERNAL_ERROR`, while still propagating unexpected non-decryption errors as `500`.
  - Added HTTP contract and cipher unit tests in `backend/tests/invites-members-api.test.ts` and `backend/tests/invite-token-cipher.test.ts`.
- **Shared Localization (`@ssanta/shared`):**
  - Added synchronized `en`/`ru` i18n keys (`groups.adminControlsHeading`, `groups.adminControlsBadge`, `groups.adminControlsSubtitle`, `members.showAllButton`, `members.showFewerButton`, `invites.regenerateNotice`, `invites.generateNewButton`).
- **Adaptive Wide-Screen Layout & Priority-Ordered Group UX (`@ssanta/web`):**
  - Added `--breakpoint-wide: 75rem` (`1200px`) and widened `--container-shell: 80rem` (`1280px`) in `web/src/styles/theme.css`, kept focused auth/feedback/form/invite pages centered at `max-w-2xl`, and arranged `DashboardPage` groups in a 2-column desktop grid.
  - Reordered `GroupDetailPage` into a priority-driven adaptive `wide:grid-cols-12` Participant Workspace (`MyAssignmentCard` → `GroupWishlistsCard` + `MyWishlistCard` → `AnonymousQaCard` in `wide:col-span-8`; merged expandable `GroupMemberList` + embedded `GroupInviteCard` in `wide:col-span-4`) and moved all Admin-only blocks (`GroupDrawCard`, `GroupExclusionsCard`, `GroupAdminSettingsPanel`, `GroupDangerZoneCard`) into a separate `admin-controls-section` 2-column grid.
  - Made `GroupMemberList` show `INITIAL_VISIBLE_MEMBERS = 5` by default (keeping `currentUser` visible in the 5th slot when collapsed at index `>= 5`) with an expandable toggle, added embedded stacking at `wide:` so narrow sidebars never overflow, and wired one-click `invites.generateNewButton` (`POST /invite/rotate`) recovery in `GroupInviteCard`.
  - Added unit and integration tests in `web/tests/GroupDetailComponents.test.tsx` and `web/tests/GroupDetailPage.test.tsx`, and synced `web/README.md` and `web/docs/architecture.md`.

## Why

- Eliminates the `500 INTERNAL_ERROR` encountered on `GET /invite` when opening a group whose invite ciphertext was encrypted under an older/dev key, and aligns the live Group page layout with user task priority and wide desktop monitors.
