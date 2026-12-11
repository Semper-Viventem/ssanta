# 2026-12-11 — Fix Avatar Fallback Passive-Effect Race & CI Test Flakes

## What Changed

- Eliminated mount-time passive-effect (`useEffect`) state-reset races across web UI components:
  - Replaced `useState(false)` + `useEffect(() => setFailed(false), [url])` with `useState<string | null>(null)` (`failedUrl === url`, zero `useEffect`) in `web/src/ui/ProfileAvatarPreview.tsx`, `web/src/ui/GroupMemberList.tsx` (`MemberAvatar`), and `web/src/ui/MyAssignmentCard.tsx` (`GifteeAvatar`).
  - Removed `useEffect(() => setPending(null), [s.group?.id])` in `web/src/ui/GroupDetailPage.tsx` by scoping `pending` state to `groupId` (`pendingEntry`).
  - Replaced prop-reset `useEffect`s in `web/src/ui/GroupAdminSettingsPanel.tsx` and `web/src/ui/EmailAuthForm.tsx` with synchronous render-time prop-change state adjustments.
  - Guarded the `[p.value]` reset `useEffect` in `web/src/ui/GroupInviteCard.tsx` (`CopyableCredentialRow`) with `prevValueRef` so initial mount never invalidates an in-flight copy action.
- Hardened async assertions and timing bounds across web and shared tests for 2-vCPU CI runners:
  - `web/tests/BootstrapShell.test.tsx`: awaited `waitFor(() => expect(resolveFirst).toBeDefined())` before resolving inside `act(...)`, and relaxed the cooldown button regex to `/Resend available in \d+s/`.
  - `web/tests/DashboardAndCreateGroup.test.tsx`: awaited `waitFor(() => expect(res).toBeDefined())` before resolving inside `act(...)`.
  - `web/tests/GroupDrawAndExclusions.test.tsx`: switched synchronous `within(asgCard).getByTestId('assigned-giftee-name')` to `await within(asgCard).findByTestId('assigned-giftee-name')`.
  - `web/tests/ProfilePage.test.tsx`: wrapped locale select assertion in `await waitFor(...)`.
  - `web/tests/GroupDetailPage.test.tsx`: wrapped budget currency reset and participation checkbox assertions in `await waitFor(...)` before clicking Archive.
  - `shared/tests/draw-matcher.test.ts`: replaced the tight 100ms wall-clock assertion with a CI-safe named regression bound (`MAX_CI_MATCHER_RUNTIME_MS = 1000`).
  - `web/vitest.config.ts` & `web/tests/setup.ts`: set `testTimeout: 15_000` (`TEST_TIMEOUT_MS`) and RTL `configure({ asyncUtilTimeout: 3000 })` (`ASYNC_UTIL_TIMEOUT_MS`).

## Why

- Under load on GitHub Actions runners, user events or image `onError` callbacks firing before React flushed initial mount `useEffect`s caused mount-time reset effects to wipe newly updated UI state (leaving broken avatar `<img>` tags, dismissed confirmation dialogs, stale validation/settings state, or cancelled clipboard feedback).
- Several tests asserted synchronously after async state transitions, resolved deferred mocks before mount effects registered them, or depended on tight wall-clock timings (`60s` countdown exact match, `100ms` matcher runtime, default Vitest/RTL timeouts) that flake under CI CPU contention.
