# `@ssanta/shared`

Pure, runtime-neutral TypeScript domain models, named limits, Zod API contracts, and typed `en`/`ru` i18n bundles shared across `@ssanta/backend`, `@ssanta/web`, and future mobile clients.

## Responsibilities

- **Domain Enums & Constants (`src/domain/`):** Canonical enums (`GroupStatus`, `WishlistVisibility`, `ExclusionDirection`, `MemberRole`, `Locale`), domain limits from [data-model.md](../docs/architecture/data-model.md) (including `MAX_DISPLAY_NAME_LENGTH`, `MAX_AVATAR_URL_LENGTH`, `FIRESTORE_BATCH_LIMIT`), API path constants (`HEALTH_ENDPOINT_PATH`, `ME_ENDPOINT_PATH`), and all 12 canonical `FIRESTORE_COLLECTIONS` names.
- **API Contracts (`src/contracts/`):** Runtime Zod schemas for `GET /api/v1/health` (`HealthResponseSchema`), user profiles (`NotificationPrefsSchema`, `UserProfileSchema`, `UpdateProfileRequestSchema`, `HttpsUrlSchema`, `isValidHttpsUrl`), and standardized error envelopes (`ApiErrorCodeSchema`, `ApiErrorEnvelopeSchema`) aligned with [api-contract.md](../docs/architecture/api-contract.md).
- **Internationalization (`src/i18n/`):** Complete 1:1 `en.json` and `ru.json` locale bundles (covering `app`, `language`, `nav`, `health`, `auth`, `verification`, `profile`, `dashboard`, `errors`, `common`), recursive dot-key union type (`I18nMessageKey`), runtime `I18nMessageKeySchema`, `I18N_RESOURCES`, `flattenTranslationKeys`, `resolveSupportedLocale`, and `resolveAcceptLanguageLocale`.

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
