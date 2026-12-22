# `@ssanta/shared`

Pure, runtime-neutral TypeScript domain models, named limits, Zod API contracts, and typed `en`/`ru` i18n bundles shared across `@ssanta/backend`, `@ssanta/web`, and future mobile clients.

## Responsibilities

- **Domain Enums, Constants, Member Name Formatting, Pure Matcher & Email Templates (`src/domain/`):** Canonical enums (`GroupStatus`, `PreArchiveGroupStatus`, `AuditEventType` including `MEMBER_LABEL_UPDATED` and `WISHLIST_REMINDER_SENT`, `WishlistVisibility`, `WishlistDigestStatus`, `QaParticipantRole`, `QaThreadDocumentStatus`, `QaThreadStatus`, `ExclusionDirection`, `DrawStatus`, `FeasibilityReasonCode`, `FeasibilityDiagnosticKind`, `MemberRole`, `Locale`), domain limits from [data-model.md](../docs/architecture/data-model.md) (including `MAX_REJECTION_SAMPLING_ATTEMPTS`, `MAX_MEMBER_ADMIN_LABEL_LENGTH`, group/description/currency/doc-id/invite-token/invite-code/email/wishlist/Q&A bounds, avatar upload/processing/cache/UUIDv4 bounds, wishlist reminder 24-hour cooldown & rate-limit bounds, digest sweep batch & dispatch concurrency bounds, and avatar/invite/Q&A rate-limit bounds), pure group-scoped member name formatting (`resolveMemberNameParts`, `formatMemberDisplayName`), pure exclusion-aware Secret Santa matcher (`normalizeExclusionRule`, `checkDrawFeasibility` with Hopcroft-Karp & Hall conflict diagnostics, and `generateSecretSantaAssignments` with injectable CSPRNG `randomInt`), pure localized HTML + plain-text transactional email renderers (`escapeHtml`, `stripControlChars`, `interpolateTemplate`, `renderGroupInviteEmail`, `renderDrawReadyEmail`, `renderRedrawReadyEmail`, `renderWishlistUpdatedEmail`, `renderWishlistReminderEmail`, `renderAnonymousQaMessageEmail` with Santa-only `gifteeAdminLabel` formatting), API path constants (`HEALTH_ENDPOINT_PATH`, `ME_ENDPOINT_PATH`, `ME_AVATAR_ENDPOINT_PATH`, `AVATARS_ENDPOINT_PATH`, `GROUPS_ENDPOINT_PATH`, `INVITES_ENDPOINT_PATH`, `INVITES_CODE_PREVIEW_ENDPOINT_PATH`, `INVITES_CODE_JOIN_ENDPOINT_PATH`, `INTERNAL_FLUSH_WISHLIST_DIGESTS_PATH`), and all 13 canonical `FIRESTORE_COLLECTIONS` names.
- **API Contracts (`src/contracts/`):** Strict runtime Zod schemas and pure validators for health (`HealthResponseSchema`), user profiles & avatars (`UserProfileSchema`, `UpdateProfileRequestSchema`, `AvatarMutationResponseSchema`, `HttpsUrlSchema`, `AvatarUrlSchema`, `AvatarIdParamSchema`, `isValidUploadedAvatarPath`, `isValidAvatarUrl`), groups/lifecycle (`GroupWishlistReminderMetaSchema`, `GroupDetailSchema`, `CreateGroupRequestSchema`, `UpdateGroupRequestSchema`, `ArchiveGroupResponseSchema`, `UnarchiveGroupResponseSchema`, `DeleteGroupRequestSchema`), shareable invite links (`InvitePreviewSchema`, `InviteCredentialsSchema`, `JoinGroupResponseSchema`, `RotateInviteResponseSchema`, `RevokeInviteResponseSchema`, `UpdateInviteSettingsRequestSchema`), short human-typeable invite codes (`normalizeInviteCode`, `formatInviteCode`, `InviteCodeSchema`, `InviteCodeRequestSchema`), member controls & group-scoped admin labels (`MemberAdminLabelSchema`, `NullableMemberAdminLabelInputSchema`, `GroupMemberSchema` including admin-only `hasWishlist`, `UpdateMemberLabelRequestSchema`, `UpdateMemberLabelResponseSchema`, `RemoveMemberRequestSchema`, `UpdateAdminParticipationRequestSchema`), exclusions & draw lifecycle (`GroupExclusionParamsSchema`, `FeasibilitySummarySchema`, `ExclusionRuleSchema`, `CreateExclusionRequestSchema`, `ExecuteRedrawRequestSchema`, `DrawRoundSummarySchema`, `GifteeSummarySchema`, `MyAssignmentResponseSchema`, `DiscloseMatchGraphRequestSchema`, `MatchGraphMemberSchema`, `DiscloseMatchGraphResponseSchema`), per-group wishlists (`isValidHttpOrHttpsUrl`, `WishlistItemInputSchema`, `PutMyWishlistRequestSchema`, `WishlistItemSchema`, `OwnWishlistSchema`, `WishlistOwnerSummarySchema`, `OtherWishlistSchema`, `GetGroupWishlistsResponseSchema`), dual-thread anonymous Q&A (`GroupQaThreadParamsSchema`, `ListQaMessagesQuerySchema`, `SendQaMessageRequestSchema`, `SantaQaThreadSummarySchema`, `GifteeQaThreadSummarySchema`, `ListQaThreadsResponseSchema`, `QaMessageSchema`, `ListQaMessagesResponseSchema`), transactional email notifications (`NOTIFICATION_KINDS` including `WISHLIST_REMINDER`, `NotificationKindSchema`, `NormalizedEmailAddressSchema`, `deduplicateEmails`, `SendInviteEmailsRequestSchema`, `SendInviteEmailsResponseSchema`, `FlushWishlistDigestsResponseSchema`, `SendWishlistRemindersResponseSchema`), strict path-parameter schemas (`FirestoreDocIdSchema`, `GroupIdParamsSchema`, `GroupMemberParamsSchema`, `InviteTokenParamsSchema`, `AvatarIdParamSchema`), and standardized error envelopes (`ApiErrorCodeSchema`, `ApiErrorEnvelopeSchema`) aligned with [api-contract.md](../docs/architecture/api-contract.md).
- **Internationalization (`src/i18n/`):** Complete 1:1 `en.json` and `ru.json` locale bundles (covering `app`, `language`, `nav`, `health`, `auth`, `verification`, `profile`, `dashboard`, `groups`, `invites`, `joinByCode`, `members`, `exclusions`, `draw`, `assignment`, `wishlists`, `qa`, `errors`, `emails`, `common`), recursive dot-key union type (`I18nMessageKey`), runtime `I18nMessageKeySchema`, `I18N_RESOURCES`, `flattenTranslationKeys`, `resolveSupportedLocale`, and `resolveAcceptLanguageLocale`.

## Boundary Rules

- Zero framework, UI, HTTP, database, or Node.js I/O imports (only runtime dependency: `zod`).
- Statically enforced via root `eslint.config.mjs` `no-restricted-imports`.

## Commands

Run from repository root or inside `shared/`:

```bash
npm run build --workspace=@ssanta/shared
npm run typecheck --workspace=@ssanta/shared
npm run test --workspace=@ssanta/shared
```

## Related Documentation

- Package Architecture: [docs/architecture.md](docs/architecture.md)
- Data Model: [../docs/architecture/data-model.md](../docs/architecture/data-model.md)
- API Contract: [../docs/architecture/api-contract.md](../docs/architecture/api-contract.md)
