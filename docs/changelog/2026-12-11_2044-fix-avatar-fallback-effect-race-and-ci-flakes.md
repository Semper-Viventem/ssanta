# 2026-12-11 — Fix Avatar Fallback Passive-Effect Race & CI Test Flakes

## What Changed

- Replaced `useState(false)` + `useEffect(() => setFailed(false), [url])` with `useState<string | null>(null)` (`failedUrl === url`, zero `useEffect`) in:
  - `web/src/ui/ProfileAvatarPreview.tsx`
  - `web/src/ui/GroupMemberList.tsx` (`MemberAvatar`)
  - `web/src/ui/MyAssignmentCard.tsx` (`GifteeAvatar`)
- Updated `web/tests/BootstrapShell.test.tsx` (`transitions from loading to healthy and supports manual refresh`) to await `waitFor(() => expect(resolveFirst).toBeDefined())` before resolving the deferred mock inside `act(...)`.

## Why

- Under load on GitHub Actions runners, an image `onError` event firing before React flushed the initial mount `useEffect` caused `useEffect(() => setImgFailed(false), [url])` to reset `imgFailed` back to `false` (leaving a broken `<img>` instead of the initials fallback and flaking `ProfilePage.test.tsx` on PRs `#53` and `#63`).
- In `BootstrapShell.test.tsx`, `screen.findByText(en.health.loading)` could resolve synchronously before `useHealthCheck`'s mount effect invoked `healthFetcher`, causing `resolveFirst?.(...)` to silently no-op.
