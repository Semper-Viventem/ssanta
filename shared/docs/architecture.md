# `@ssanta/shared` Architecture

## Overview

`@ssanta/shared` is the innermost Clean Architecture ring of the `ssanta` monorepo. Both `@ssanta/backend` (Node.js 22 ESM) and `@ssanta/web` (Vite 7 / React 19) consume compiled ESM exports and TypeScript declarations from `shared/dist/` so domain rules, wire contracts, and localization keys never drift across clients and server.

## Module Layout

```text
shared/
├── src/
│   ├── domain/
│   │   ├── enums.ts            # GroupStatus, DrawStatus, FeasibilityDiagnosticKind, AuditEventType, MemberRole, Locale, etc.
│   │   ├── constants.ts        # Domain limits (incl. MAX_MEMBER_ADMIN_LABEL_LENGTH, wishlist reminder cooldown, MAX_WISHLIST_ITEM_PHOTOS=10 & WebP/upload limits), matcher bounds, validation regexes, rate-limit bounds, API paths, collections
│   │   ├── member-name.ts      # Pure resolveMemberNameParts & formatMemberDisplayName helpers
│   │   ├── draw-matcher.ts     # Pure Hopcroft-Karp feasibility, Hall conflict diagnostics & randomized derangement solver
│   │   └── email-templates.ts  # Pure HTML-escaped, control-char-stripped en/ru transactional email renderers (incl. renderWishlistReminderEmail)
│   ├── contracts/
│   │   ├── common.ts           # 17 canonical ApiErrorCode values & strict ApiErrorEnvelopeSchema
│   │   ├── health.ts           # Strict HealthResponseSchema for GET /api/v1/health
│   │   ├── profile.ts          # NotificationPrefs, UserProfile, UpdateProfileRequest, HttpsUrl, AvatarUrl & AvatarIdParam schemas
│   │   ├── group-validation.ts # Calendar date, budget pair, description & FirestoreDocId validators
│   │   ├── group.ts            # GroupIdParams, GroupSummary, GroupWishlistReminderMeta, GroupDetail, Create/Update/Archive/Delete schemas
│   │   ├── invite.ts           # InviteTokenParams, InvitePreview, InviteCredentials, Rotate/Revoke/Toggle schemas
│   │   ├── invite-code.ts      # normalizeInviteCode, formatInviteCode, InviteCodeSchema & InviteCodeRequestSchema
│   │   ├── member.ts           # GroupMemberParams, MemberAdminLabel, GroupMember (with hasWishlist), UpdateMemberLabel, RemoveMember & AdminParticipation schemas
│   │   ├── draw.ts             # Exclusions, FeasibilitySummary, Draw/Redraw, MyAssignment & MatchGraph schemas
│   │   ├── wishlist.ts         # isValidHttpOrHttpsUrl, buildWishlistPhotoApiPath, WishlistPhotoIdSchema, WishlistItemPhotoSchema, photoIds, Upload/DeleteWishlistItemPhotoResponseSchema, PutMyWishlistRequest, Own/Other wishlist & response schemas
│   │   ├── qa.ts               # GroupQaThreadParams, ListQaMessagesQuery, dual-thread summaries & message schemas
│   │   └── notifications.ts    # NotificationKind, NormalizedEmailAddress, invite emails, wishlist reminders & digest flush schemas
│   ├── i18n/
│   │   ├── locales/            # en.json & ru.json source bundles (1:1 key parity enforced by tests)
│   │   └── keys.ts             # Recursive I18nMessageKey type, I18nMessageKeySchema, locale resolvers
│   └── index.ts                # Package public barrel
└── tests/
    ├── contracts.test.ts       # Contract schemas, enums, limits, and Firestore collection constants
    ├── draw-matcher.test.ts    # Hopcroft-Karp feasibility, Hall conflicts, dense N=100, randomness & draw contracts
    ├── group-contracts.test.ts # Group/invite/member DTOs, path params, calendar date & budget validation
    ├── i18n.test.ts            # en/ru key parity, non-empty values, and locale resolution
    ├── invite-code.test.ts     # Short invite code constants, normalization, formatting & request schemas
    ├── member-label.test.ts    # Member name formatting, MemberAdminLabel schemas, DTO round-trips & Santa-only email label tests
    ├── notifications.test.ts   # Invite email/digest contracts, en/ru email templates, XSS/CRLF/secrecy guards
    ├── profile.test.ts         # Profile/avatar schemas, AvatarUrl/AvatarIdParam/HTTPS validators & Accept-Language resolver
    └── wishlist-qa-contracts.test.ts # Wishlist URL/price/item/photo schemas, buildWishlistPhotoApiPath, strict Q&A query/message schemas & secrecy guards
```

## Key Design Invariants

- **Strict Wire Contracts:** `HealthResponseSchema` and `ApiErrorEnvelopeSchema` use `.strict()` so accidental fields (such as backend `version`, raw English `message` prose, or `requestId`) fail contract validation immediately.
- **Typed Localization Parity:** `I18N_RESOURCES` binds `ru.json` to `typeof en.json` at compile time, while `tests/i18n.test.ts` asserts exact runtime key parity and non-empty trimmed strings across all supported locales.
- **Pure & Portable ESM:** Compiled via TypeScript 5.x `NodeNext` with explicit `.js` specifiers and standard `with { type: 'json' }` import attributes, exposing `./dist/index.js` and `./dist/index.d.ts` via `package.json` `"exports"`. Zero framework or I/O dependencies keep the package ready for future mobile clients.
