# `@ssanta/shared` Architecture

## Overview

`@ssanta/shared` is the innermost Clean Architecture ring of the `ssanta` monorepo. Both `@ssanta/backend` (Node.js 22 ESM) and `@ssanta/web` (Vite 7 / React 19) consume compiled ESM exports and TypeScript declarations from `shared/dist/` so domain rules, wire contracts, and localization keys never drift across clients and server.

## Module Layout

```text
shared/
├── src/
│   ├── domain/
│   │   ├── enums.ts        # GroupStatus, WishlistVisibility, ExclusionDirection, MemberRole, Locale
│   │   └── constants.ts    # Domain limits, API paths, 12 FIRESTORE_COLLECTIONS
│   ├── contracts/
│   │   ├── common.ts       # 14 canonical ApiErrorCode values & strict ApiErrorEnvelopeSchema
│   │   ├── health.ts       # Strict HealthResponseSchema for GET /api/v1/health
│   │   └── profile.ts      # NotificationPrefs, UserProfile, UpdateProfileRequest, HttpsUrl schemas
│   ├── i18n/
│   │   ├── locales/        # en.json & ru.json source bundles (1:1 key parity enforced by tests)
│   │   └── keys.ts         # Recursive I18nMessageKey type, I18nMessageKeySchema, locale resolvers
│   └── index.ts            # Package public barrel
└── tests/
    ├── contracts.test.ts   # Contract schemas, enums, limits, and Firestore collection constants
    ├── i18n.test.ts        # en/ru key parity, non-empty values, and locale resolution
    └── profile.test.ts     # Profile schemas, HTTPS URL validator, and Accept-Language resolver
```

## Key Design Invariants

- **Strict Wire Contracts:** `HealthResponseSchema` and `ApiErrorEnvelopeSchema` use `.strict()` so accidental fields (such as backend `version`, raw English `message` prose, or `requestId`) fail contract validation immediately.
- **Typed Localization Parity:** `I18N_RESOURCES` binds `ru.json` to `typeof en.json` at compile time, while `tests/i18n.test.ts` asserts exact runtime key parity and non-empty trimmed strings across all supported locales.
- **Pure & Portable ESM:** Compiled via TypeScript 5.x `NodeNext` with explicit `.js` specifiers and standard `with { type: 'json' }` import attributes, exposing `./dist/index.js` and `./dist/index.d.ts` via `package.json` `"exports"`. Zero framework or I/O dependencies keep the package ready for future mobile clients.
