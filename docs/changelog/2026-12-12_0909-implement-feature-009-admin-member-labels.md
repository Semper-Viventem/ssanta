# 2026-12-12 09:09 UTC — Implement Feature 009 (Group-Scoped Admin Member Labels)

## Summary

Implemented **Feature `009`** ([spec.md](../features/009-group-member-admin-labels/spec.md), [plan.md](../features/009-group-member-admin-labels/plan.md)) end-to-end across `@ssanta/shared`, `@ssanta/backend`, and `@ssanta/web`, enabling group Admins to assign, edit, or clear an optional group-scoped `adminLabel` (`1..60` trimmed chars, zero ASCII control characters) on any active group member (including themselves) without altering global `displayName`, disrupting active draws, or triggering emails, while rendering labels consistently across all group UI surfaces (with instant zero-refetch cross-card live sync) and Santa-facing emails without ever exposing Secret Santa identities.

## What Changed

- **`@ssanta/shared`:**
  - Added `MAX_MEMBER_ADMIN_LABEL_LENGTH = 60` in `shared/src/domain/constants.ts` and `'MEMBER_LABEL_UPDATED'` in `AUDIT_EVENT_TYPES` (`shared/src/domain/enums.ts`).
  - Added pure member-name formatting helpers `resolveMemberNameParts` and `formatMemberDisplayName` in `shared/src/domain/member-name.ts` (placing `adminLabel` first with `(displayName)` secondary when distinct, and deduplicating case-insensitive Unicode matches).
  - Added `MemberAdminLabelSchema`, `NullableMemberAdminLabelInputSchema` (rejecting ASCII control characters prior to whitespace normalization while normalizing blank/space-only inputs to `null`), `UpdateMemberLabelRequestSchema`, `UpdateMemberLabelResponseSchema`, and explicit `UpdateMemberLabelRequestInput`, and extended `GroupMemberSchema`, `GifteeSummarySchema`, `MatchGraphMemberSchema`, and `WishlistOwnerSummarySchema` with `adminLabel` while keeping `GifteeQaThreadSummarySchema` structurally free of Santa identity fields.
  - Updated `renderWishlistUpdatedEmail` and the `recipientRole: 'SANTA'` branch of `renderAnonymousQaMessageEmail` to accept optional `gifteeAdminLabel`, sanitize inputs prior to formatting, and render formatted giftee names while leaving `recipientRole: 'GIFTEE'`, draw, re-draw, and invite emails untouched.
  - Added all 12 localized `members.*` and `errors.memberAdminLabelInvalid` i18n keys to both `en.json` and `ru.json`.
- **`@ssanta/backend`:**
  - Added `'adminLabel'` and `'gifteeAdminLabel'` to Pino's `SENSITIVE_LOG_FIELDS` redaction list (`backend/src/config/logger.ts`) with independent depth-2 wildcard redaction coverage.
  - Added `PATCH /api/v1/groups/:groupId/members/:memberUid/label` (`backend/src/http/members-route.ts`, `backend/src/application/member-use-cases.ts`, `backend/src/adapters/firestore-group-invite-member-ops.ts`) with verified-email + group-Admin authorization, `409 GROUP_ARCHIVED` guard, `Cache-Control: no-store`, idempotent no-op detection, backward-compatible `StoredMemberSchema` default (`null`), global profile fan-out preservation, zero draw/email side effects, and zero-PII `MEMBER_LABEL_UPDATED` (`{ hasLabel }`) audit logging.
  - Propagated `adminLabel` across draw, match-graph, wishlist, and Santa Q&A read mappers, updated `sortMatchGraphPairs` and `sortOtherWishlists` to sort deterministically by `formatMemberDisplayName` with `uid` tiebreaker, and wired `gifteeAdminLabel` strictly into Santa-recipient wishlist digest and Q&A notification paths.
- **`@ssanta/web`:**
  - Added `GroupsApiClient.updateMemberLabel`, isolated `useMemberLabelAction` in `use-group-detail.ts` (with synchronous double-submit & group-switch guards), and pure memoized cross-card label reconcilers in `web/src/state/reconcile-member-labels.ts` wired into `group-routes.tsx` for instant zero-refetch updates across sibling group cards without closing an open match graph.
  - Added `MemberLabelInlineEditor` and integrated inline Admin editing, dual-name display, and primary-name avatar initials into `GroupMemberList`, plus consistent `formatMemberDisplayName` rendering across `MyAssignmentCard`, `GroupWishlistsCard`, `GroupExclusionsCard`, `GroupDrawCard`, `AnonymousQaCard` (`asSanta` only), and `GroupDetailPage`'s remove-member confirmation dialog.
- **Documentation & Tests:**
  - Added comprehensive unit, contract (`T-18`), log-redaction, Santa-anonymity, reconciler, and React UI tests across `shared/tests/`, `backend/tests/`, and `web/tests/`.
  - Updated `docs/features/009-group-member-admin-labels/{spec,plan}.md` (including the verified `< 750`-line 5-PR stack `PR 1 -> PR 2 -> PR 3a -> PR 3b -> PR 3c`), `docs/features/README.md`, and `docs/product/roadmap.md`, marking Feature `009` `Implemented` and Milestone `M6` `Complete`.

## Decisions & Rationale

- **Pure Cross-Card Label Reconciliation (`reconcile-member-labels.ts`):** Deriving live labels from `detail.group.members` synchronously via memoized reconcilers avoids adding `adminLabel` to `memberSyncKey` (preventing redundant `GET /exclusions` and `GET /wishlists` calls) and preserves an already-disclosed `MatchGraphPanel` without re-triggering spoiler confirmation.
- **5-PR Stack Split (`PR 1 -> PR 2 -> PR 3a -> PR 3b -> PR 3c`):** Splitting the Web UI work into `PR 3b` (`MemberLabelInlineEditor` + `GroupMemberList` + tests) and `PR 3c` (remaining group UI surfaces + tests + docs + changelog) keeps every PR in the stack strictly under the 750-line hand-written non-`.md` review ceiling while compiling and passing all tests independently.
- **Compile-Time & Runtime Santa Anonymity:** Structurally omitting Santa `adminLabel` / `displayName` fields from `GifteeQaThreadSummarySchema`, `QaNotificationContext` (`recipientRole: 'GIFTEE'`), and `AnonymousQaEmailInput` (`recipientRole: 'GIFTEE'`) ensures group labels can never unmask a Secret Santa across API payloads, UI panels, logs, or outbound emails.
