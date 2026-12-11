# Technical Plan: 004 — Short Human-Typeable Invite Codes & Join-by-Code Flow

- **Status:** Implemented
- **Product Specification:** [spec.md](spec.md)
- **Affected Packages:** `shared`, `firebase`, `backend`, `web` *(plus source-of-truth doc updates in `docs/product/`, `docs/architecture/`, and `docs/features/`)*

## 1. Architecture & Design Summary

Feature `004` extends Milestone `M2` (stacked cleanly on Feature `003` `feat/003-pr15-web-invite-flow-and-docs`) by adding **Short Human-Typeable Invite Codes** (`XXXX-XXXX`, 8 characters from a 30-character unambiguous alphabet) and a verified **Join-by-Code Flow** (`/join`) across all four monorepo packages while strictly preserving Clean Architecture inward boundaries ([architecture-guidelines.md](../../architecture/architecture-guidelines.md)) and code craft discipline ([engineering-principles.md](../../architecture/engineering-principles.md)).

```mermaid
flowchart TB
    subgraph Shared["@ssanta/shared (Pure Domain, Contracts & i18n)"]
        CodeHelpers["INVITE_CODE_* constants, normalizeInviteCode, formatInviteCode"]
        CodeSchemas["InviteCodeSchema, InviteCodeRequestSchema + inviteCode on Admin DTOs"]
        CodeI18n["en.json & ru.json (joinByCode.*, invites.*, dashboard.*, errors.invalidInviteCode)"]
    end

    subgraph Web["@ssanta/web (React 19 + React Router v8 + firebase/auth ONLY)"]
        WebRoutes["App.tsx + routes/group-routes.tsx (/join verified route + initialInvite.inviteCode handoff)"]
        WebUI["ui/ (DashboardPage CTA, GroupInviteCard code row, shared InvitePreviewCard, JoinByCodePage)"]
        WebState["state/ (useJoinByCode, invite-input-parser, updated useGroupDetail)"]
        WebAdapters["adapters/groups-client.ts (previewInviteByCode, joinGroupByCode)"]
    end

    subgraph Backend["@ssanta/backend (Fastify 5 + firebase-admin)"]
        BackendHTTP["http/invites-route.ts (POST /api/v1/invites/code/preview, POST /api/v1/invites/code/join)"]
        BackendApp["application/ (invite-use-cases.ts, group-lifecycle-use-cases.ts + collision-safe minting)"]
        BackendPorts["ports/ (InviteTokenCipher code ops, GroupRepository code lookup/join/lifecycle)"]
        BackendAdapters["adapters/ (AesGcmInviteTokenCipher with groupId:invite-code AAD, FirestoreGroupRepository + collision retry)"]
    end

    subgraph Firebase["Cloud Firestore (Default-Deny Rules)"]
        FirestoreCollections["groups/{groupId} (+inviteCodeHash, inviteCodeCiphertext), inviteTokens/{tokenHash}, inviteCodes/{codeHash}"]
    end

    WebRoutes --> WebState
    WebRoutes --> WebUI
    WebUI -->|"i18n keys & types"| Shared
    WebState --> WebAdapters
    WebState --> Shared
    WebAdapters -->|"HTTPS POST JSON + Bearer ID Token"| BackendHTTP

    BackendHTTP -->|"Zod validation"| CodeSchemas
    BackendHTTP --> BackendApp
    BackendApp --> CodeHelpers
    BackendApp --> BackendPorts
    BackendAdapters -.->|"implements"| BackendPorts
    BackendAdapters -->|"Atomic transactions + collision retry"| FirestoreCollections
```

### Key Architectural & Boundary Decisions

- **Strict Layer Isolation (ESLint-Enforced):**
  - `shared/` remains 100% pure TypeScript + `zod` with zero Node `crypto`, framework, or Firebase imports (CSPRNG code generation stays strictly inside `backend/src/adapters/aes-gcm-invite-token-cipher.ts`).
  - `backend/src/ports/` extends `InviteTokenCipher` and `GroupRepository` cleanly without introducing `fastify`, `firebase-admin`, or `application/` imports.
  - `web/src/ui/` extracts a stateless `InvitePreviewCard.tsx` shared by both `InvitePage.tsx` and `JoinByCodePage.tsx` (Pragmatic DRY) and a reusable `CopyableCredentialRow` inside `GroupInviteCard.tsx`, while keeping `useGroupDetail` lean and extracting a small route helper in `App.tsx` so `ShellRoutes` and every UI component stay `< 100` physical lines with zero `adapters/` imports and zero hardcoded user-facing strings.
- **Cryptographic Domain Separation & Zero-Plaintext Persistence:**
  - `inviteTokenCiphertext` retains AAD `Buffer.from(groupId, 'utf8')` for 100% backward compatibility with Feature `003` documents.
  - `inviteCodeCiphertext` uses domain-separated AAD `Buffer.from(`${groupId}:invite-code`, 'utf8')` so code and token ciphertexts can never be swapped within the same group or transplanted across groups.
  - `inviteCodes/{codeHash}` mirrors `inviteTokens/{tokenHash}` as a server-only O(1) lookup collection keyed by `SHA-256(canonicalCode)`, storing strictly `{ groupId, createdAt }`.
- **Collision-Safe Transactional Minting & Distinct Rotation:**
  - `createGroup`, `rotateGroupInvite`, and `updateGroupInviteEnabled` (when regenerating from a revoked state) verify `!(await tx.get(inviteCodes/{codeHash})).exists` during the Firestore Read Phase before queueing writes — and `rotateGroupInvite` additionally treats `next.codeHash === g.inviteCodeHash` as a collision so rotation is guaranteed to mint a strictly distinct code and immediately invalidate the old one. On collision, an internal retryable sentinel (`InviteCodeCollisionError`) aborts the transaction and retries with a freshly generated candidate up to `MAX_INVITE_CODE_GENERATION_ATTEMPTS = 5` times, failing closed with `500 INTERNAL_ERROR` if exhausted.
- **Transport & Log Privacy:**
  - Code preview and join endpoints use `POST` JSON bodies (`POST /api/v1/invites/code/preview` and `POST /api/v1/invites/code/join`) so raw codes never enter URLs, browser history, or `Referer` headers.
  - `backend/src/config/logger.ts` adds `'inviteCode'`, `'inviteCodeHash'`, and `'inviteCodeCiphertext'` to `SENSITIVE_LOG_FIELDS` (propagating into `REDACTED_LOG_PATHS`) and updates `API_INVITE_URL_PATTERN` with negative lookahead `(?!code(?:\/|$))` so `/api/v1/invites/code/preview` and `/api/v1/invites/code/join` log cleanly while `/api/v1/invites/<token>` remains redacted.

## 2. Documentation Updates Required First

Per [AGENTS.md](../../../AGENTS.md) §1.1 and [docs/workflow/development-workflow.md](../../workflow/development-workflow.md), all source-of-truth documentation updates land prior to (or in PR 1 alongside) implementation, and package docs stay synchronized within their owning PRs:

- [x] [docs/product/requirements.md](../../product/requirements.md) & [docs/product/roadmap.md](../../product/roadmap.md): Document short human-typeable invite codes and Join-by-Code under `PR-2` / `M2` *(updated alongside Feature `004` spec approval)*.
- [x] [docs/architecture/data-model.md](../../architecture/data-model.md) §3, §4.2, §4.3a, §6.3, §7: Add `INVITE_CODE_*` constants, `groups/{groupId}.inviteCodeHash` / `inviteCodeCiphertext`, `inviteCodes/{codeHash}` collection, rules coverage matrix, and atomic transaction rows *(updated alongside Feature `004` spec approval)*.
- [x] [docs/architecture/api-contract.md](../../architecture/api-contract.md) §1.6, §1.7, §3.3, §3.4: Add `POST /api/v1/invites/code/preview` and `POST /api/v1/invites/code/join`, stricter 10-min rate limits, `Cache-Control: no-store`, and `inviteCode` fields on Admin invite/group DTOs *(updated alongside Feature `004` spec approval)*.
- [x] [docs/features/README.md](../README.md): Track Feature `004` (`004-invite-codes`) status transitions (`Draft -> Approved -> Implemented`).
- [x] Package-level docs updated in their owning PRs:
  - `shared/README.md` & `shared/docs/architecture.md` (PR 1)
  - `firebase/README.md` (if collection count is referenced — PR 1)
  - `backend/README.md` & `backend/docs/architecture.md` (PR 3)
  - `web/README.md` & `web/docs/architecture.md` (PR 5)
- [x] Completion changelog entry in `docs/changelog/2026-12-11_0636-implement-feature-004-invite-codes.md` and Feature `004` `Implemented` status updates (PR 5).

## 3. Detailed Design by Module

### 3.1 Shared Domain, Validation & Contracts (`shared/` — `@ssanta/shared`)

- **Named Constants (`shared/src/domain/constants.ts`):**
  - `INVITE_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ'` *(30 unambiguous chars; excludes `0`, `1`, `I`, `L`, `O`, `U`)*
  - `INVITE_CODE_LENGTH = 8`
  - `INVITE_CODE_SEGMENT_LENGTH = 4`
  - `INVITE_CODE_SEPARATOR = '-'`
  - `MAX_INVITE_CODE_INPUT_LENGTH = 32`
  - `MAX_INVITE_CODE_GENERATION_ATTEMPTS = 5`
  - `INVITE_CODE_PREVIEW_RATE_LIMIT_MAX = 10`
  - `INVITE_CODE_PREVIEW_RATE_LIMIT_WINDOW_MS = 600_000` *(10 minutes)*
  - `INVITE_CODE_JOIN_RATE_LIMIT_MAX = 5`
  - `INVITE_CODE_JOIN_RATE_LIMIT_WINDOW_MS = 600_000` *(10 minutes)*
  - `INVITES_CODE_PREVIEW_ENDPOINT_PATH = '/api/v1/invites/code/preview'`
  - `INVITES_CODE_JOIN_ENDPOINT_PATH = '/api/v1/invites/code/join'`
  - Add `inviteCodes: 'inviteCodes'` to `FIRESTORE_COLLECTIONS` *(13 canonical collections total)*.
- **Pure Invite Code Helpers & Schemas (`shared/src/contracts/invite-code.ts`, re-exported from `shared/src/index.ts` — additive in PR 1):**
  - `normalizeInviteCode(raw: string): string | null`:
    - Rejects strings containing `ASCII_CONTROL_CHAR_PATTERN`.
    - Strips whitespace and hyphens (`raw.trim().replace(/[\s-]+/g, '').toUpperCase()`).
    - Validates `cleaned.length === INVITE_CODE_LENGTH` and every character belongs to `INVITE_CODE_ALPHABET` (`Set` membership check).
    - Returns canonical 8-char uppercase string (`XXXXXXXX`) or `null`.
  - `formatInviteCode(canonical: string): string`:
    - Validates via `normalizeInviteCode(canonical)` (throwing `RangeError('Invalid invite code')` if invalid) and returns `${normalized.slice(0, INVITE_CODE_SEGMENT_LENGTH)}${INVITE_CODE_SEPARATOR}${normalized.slice(INVITE_CODE_SEGMENT_LENGTH)}` (`XXXX-XXXX`).
  - `InviteCodeSchema`:
    - Validates canonical formatted display string `XXXX-XXXX` (`length === INVITE_CODE_LENGTH + 1`, separator `'-'` at index `INVITE_CODE_SEGMENT_LENGTH`, and `normalizeInviteCode(v) !== null`).
  - `InviteCodeRequestSchema` (`.strict()`):
    - `{ code: z.string().refine((v) => !ASCII_CONTROL_CHAR_PATTERN.test(v), 'errors.invalidInviteCode').pipe(z.string().trim().min(1, 'errors.invalidInviteCode').max(MAX_INVITE_CODE_INPUT_LENGTH, 'errors.invalidInviteCode')).transform(...) }` normalizing `code` via `normalizeInviteCode` and emitting a Zod custom issue (`'errors.invalidInviteCode'`) when `null`.
    - Export `type InviteCodeRequest = z.output<typeof InviteCodeRequestSchema>` (`{ code: string }` in canonical 8-char form) and `type InviteCodeRequestInput = z.input<typeof InviteCodeRequestSchema>`.
    - Note: backend use cases parse request payloads with `InviteCodeRequestSchema.safeParse(input)` so failures on `code` emit `400 VALIDATION_ERROR` with top-level `messageKey: 'errors.invalidInviteCode'` (`details.fields = [{ path: 'code', messageKey: 'errors.invalidInviteCode' }]`), whereas `.strict()` unrecognized extra keys emit `400 VALIDATION_ERROR` with top-level `messageKey: 'errors.validationFailed'`.
- **DTO Schema Updates (`shared/src/contracts/group.ts` & `shared/src/contracts/invite.ts` — all `.strict()`, landed in PR 3 so PR 1 & PR 2 keep `backend/` and `web/` 100% green):**
  - `CreateGroupResponseSchema`: add **non-null** `inviteCode: InviteCodeSchema` *(always populated with formatted `"XXXX-XXXX"` on creation)*.
  - `RotateInviteResponseSchema`: add **non-null** `inviteCode: InviteCodeSchema` *(always populated with formatted `"XXXX-XXXX"` on rotation)*.
  - `InviteCredentialsSchema`: add `inviteCode: InviteCodeSchema.nullable()` *(`null` when revoked or on legacy pre-Feature-004 groups)*.
  - `UpdateInviteSettingsResponseSchema`: add `inviteCode: InviteCodeSchema.nullable()` *(populated with formatted `"XXXX-XXXX"` when regenerated after revoke; `null` on pause or re-enable without regeneration)*.
  - `RevokeInviteResponseSchema`: unchanged (`{ groupId, inviteEnabled: false, hasActiveToken: false }`).
- **Typed i18n Bundles (`shared/src/i18n/locales/en.json` & `ru.json` — additive + copy refresh in PR 1):**
  - Add synchronized 1:1 keys:
    - `dashboard.joinWithCodeAction` (plus refreshed `dashboard.emptyBody` mentioning invite links or short invite codes).
    - `invites.codeLabel`, `invites.copyCode`, `invites.codeCopiedNotice`, `invites.copyCodeFallbackNotice`, `invites.legacyCodeHint`, `invites.invalidOrRevokedCode`.
    - `joinByCode.heading`, `joinByCode.subtitle`, `joinByCode.inputLabel`, `joinByCode.inputPlaceholder`, `joinByCode.inputHint`, `joinByCode.submitAction` (`"Find group"` / `"Найти группу"`), `joinByCode.submittingAction`, `joinByCode.tryAnotherCodeAction`.
    - `errors.invalidInviteCode`, `errors.invalidInvite`.
  - Refresh existing keys so Admin/error copy accurately reflects both invite link and short code:
    - `invites.sectionTitle`, `invites.pausedNotice`, `invites.enableLabel`, `invites.disableLabel`, `invites.rotateButton`, `invites.revokeButton`, `invites.revokeConfirmBody`, `invites.rotateConfirmBody`, `invites.revokedNotice`, `invites.enableAndGenerateButton`, `errors.inviteDisabled`.

### 3.2 Backend API & Trusted Server Logic (`backend/` — `@ssanta/backend`)

- **Logging Redaction (`backend/src/config/logger.ts` — PR 2):**
  - Append `'inviteCode'`, `'inviteCodeHash'`, and `'inviteCodeCiphertext'` to `SENSITIVE_LOG_FIELDS` (automatically covered at root, `*.field`, and `*.*.field` in `REDACTED_LOG_PATHS`).
  - Update `API_INVITE_URL_PATTERN` with a negative lookahead `(?!code(?:\/|$))` (`/\/api\/v1\/invites\/(?!code(?:\/|$))[^/?#]+/gi`) so static code routes (`/api/v1/invites/code/preview` and `/api/v1/invites/code/join`) log cleanly while tokenized URLs (`/api/v1/invites/<token>` and `/api/v1/invites/<token>/join`) remain redacted as `/api/v1/invites/[REDACTED]`.
  - Confirm `serializeRequest` continues to emit zero request bodies and zero headers.
- **Cipher Port & AES-GCM Adapter (`backend/src/ports/invite-token-cipher.ts`, `backend/src/adapters/aes-gcm-invite-token-cipher.ts` — PR 2):**
  - Extend `InviteTokenCipher` with:
    - `generateInviteCode(): string` — returns an 8-character canonical string generated uniformly with `node:crypto` `randomInt(0, INVITE_CODE_ALPHABET.length)`.
    - `encryptInviteCode(canonicalCode: string, groupId: string): string` — AES-256-GCM (`v1.<ivB64>.<tagB64>.<ctB64>`) with domain-separated AAD `${groupId}:invite-code` (`INVITE_CODE_AAD_SUFFIX = ':invite-code'`).
    - `decryptInviteCode(ciphertext: string, groupId: string): string` — decrypts with AAD `${groupId}:invite-code`, failing closed with generic `Error('Invalid invite code ciphertext')` on any tampering, wrong `groupId`, or token-to-code ciphertext swap.
  - Reuse `hashToken(canonicalCode)` for deterministic lowercase 64-char hex `SHA-256(canonicalCode)` hashing.
  - Extract a shared internal AES-GCM encrypt/decrypt helper inside `AesGcmInviteTokenCipher` so `encryptToken`/`decryptToken` (AAD `groupId`) and `encryptInviteCode`/`decryptInviteCode` (AAD `${groupId}:invite-code`) share one audited implementation without duplication.
- **Group Repository Port & Wiring (`backend/src/ports/group-repository.ts`, `backend/src/build-server.ts`, `InMemoryGroupRepository` — PR 2):**
  - Extend `GeneratedInviteToken` (or add `GeneratedInviteCredentials` / `GeneratedInviteCode`) so creation, rotation, and revoke-regeneration carry `{ tokenHash, tokenCiphertext, codeHash, codeCiphertext }` via a factory callback `() => GeneratedInviteCredentials` (enabling collision retry cleanly at the repository boundary while keeping CSPRNG/crypto out of the repository).
  - Update `StoredGroupInviteRecord` to include `readonly inviteCodeCiphertext: string | null`.
  - Update `CreateGroupRecordInput` to accept `readonly generateInvite: () => GeneratedInviteCredentials` (or `readonly inviteToken` + `readonly generateInviteCode: () => GeneratedInviteCode`), and update `rotateGroupInvite` / `updateGroupInviteEnabled` to accept a fresh-credentials generator callback so collision retries mint a new code candidate cleanly.
  - Add lookup and join methods:
    - `findInvitePreviewByCodeHash(codeHash: string, callerUid: string): Promise<InvitePreview | null>`
    - `joinGroupByCodeHash(codeHash: string, member: MemberSnapshotInput, now: Date): Promise<JoinGroupResponse>`
  - Update `UNCONFIGURED_GROUP_REPOSITORY` in `backend/src/build-server.ts` and the test `InMemoryGroupRepository` alongside `FirestoreGroupRepository`, with minimal call-site adaptation in `group-lifecycle-use-cases.ts` and `invite-use-cases.ts` in PR 2 so existing routes stay 100% green before DTOs expand in PR 3.
- **Application Use Cases (`backend/src/application/group-lifecycle-use-cases.ts`, `backend/src/application/invite-use-cases.ts` — full DTO & code endpoints in PR 3):**
  - Extract a shared `mintInviteCredentials(cipher, groupId)` helper returning `{ rawToken, rawCode, generated: { tokenHash, tokenCiphertext, codeHash, codeCiphertext } }` and tracking the committed candidate's `rawToken` / `rawCode` across sequential retry attempts.
  - Extract a shared `parseInviteCodeRequest(input: unknown): string` helper using `InviteCodeRequestSchema.safeParse(input)`:
    - If `!parsed.success` and the Zod issues are on path `'code'` (format, length, alphabet, control chars, or missing/non-string `code`), throw `validationError('errors.invalidInviteCode', { fields: [{ path: 'code', messageKey: 'errors.invalidInviteCode' }] })`.
    - If `!parsed.success` due to `.strict()` unrecognized extra keys (or non-object root payload), emit `400 VALIDATION_ERROR` with top-level `messageKey: 'errors.validationFailed'` (matching all other `.strict()` endpoints).
  - **`createGroup`:** Mints both token and code via generator callback; returns `{ group, inviteToken, inviteUrl, inviteCode: formatInviteCode(rawCode) }` (non-null `inviteCode`).
  - **`getGroupInviteCredentials`:** Decrypts `inviteTokenCiphertext` (if non-null) and `inviteCodeCiphertext` (if non-null via `decryptInviteCode`, formatting via `formatInviteCode`); returns `inviteCode: string | null`.
  - **`rotateGroupInvite`:** Mints both fresh token and strictly distinct code via generator callback; returns `{ inviteToken, inviteUrl, inviteCode: formatInviteCode(rawCode), inviteEnabled, rotatedAt }` (non-null `inviteCode`).
  - **`updateGroupInviteSettings`:** When `generatedFreshToken === true` (re-enabling after revoke), returns `{ ...rest, inviteToken, inviteUrl, inviteCode: formatInviteCode(rawCode) }`; otherwise returns `inviteToken: null, inviteUrl: null, inviteCode: null`.
  - **`getInvitePreviewByCode` (new):**
    - Consumes `RateLimiter` bucket `invite-code-preview:${authUser.uid}` (consistent with existing `invite-preview:` prefix) with `INVITE_CODE_PREVIEW_RATE_LIMIT_MAX` (`10`) and `INVITE_CODE_PREVIEW_RATE_LIMIT_WINDOW_MS` (`600_000`) -> `429 RATE_LIMITED` + `Retry-After` if exceeded.
    - Parses body via `parseInviteCodeRequest(input)` (`InviteCodeRequestSchema.safeParse(input)`).
    - Computes `codeHash = cipher.hashToken(canonicalCode)` and calls `groupRepository.findInvitePreviewByCodeHash(codeHash, authUser.uid)`.
    - Throws `notFoundError('errors.invalidInvite')` when `null` (`notFoundError(messageKey)` is already parameterized in `backend/src/application/app-error.ts`); validates response with `InvitePreviewSchema`.
  - **`joinGroupByCode` (new):**
    - Consumes `RateLimiter` bucket `invite-code-join:${authUser.uid}` (consistent with existing `invite-join:` prefix) with `INVITE_CODE_JOIN_RATE_LIMIT_MAX` (`5`) and `INVITE_CODE_JOIN_RATE_LIMIT_WINDOW_MS` (`600_000`) -> `429 RATE_LIMITED` + `Retry-After` if exceeded.
    - Parses body via `parseInviteCodeRequest(input)` (`InviteCodeRequestSchema.safeParse(input)`).
    - Bootstraps caller profile via `getOrBootstrapUserProfile`, computes `codeHash = cipher.hashToken(canonicalCode)`, and calls `groupRepository.joinGroupByCodeHash(codeHash, snap, clock.now())` (throwing `notFoundError('errors.invalidInvite')` if unknown/revoked/stale).
    - Validates response with `JoinGroupResponseSchema`.
- **HTTP Transport (`backend/src/http/invites-route.ts` — PR 3):**
  - Register both static code endpoints (explicitly before `:token` routes for clarity) behind `preHandler: [createRequireAuthenticatedUser(d.tokenVerifier), requireVerifiedEmail]`:
    - `POST /api/v1/invites/code/preview` -> `200 OK`, `Cache-Control: no-store`.
    - `POST /api/v1/invites/code/join` -> `201 Created` when `res.joined === true`, `200 OK` when `res.alreadyMember === true`, `Cache-Control: private, no-cache`.
  - Confirm `error-mapper.ts` continues emitting `Retry-After` header for `429 RATE_LIMITED` and forwards `notFoundError('errors.invalidInvite')` as `404 NOT_FOUND` (`notFoundError(messageKey)` is already parameterized in `app-error.ts`).
- **Firestore Repository Implementation (`backend/src/adapters/firestore-group-mappers.ts`, `firestore-group-repository.ts`, `firestore-group-invite-member-ops.ts` — PR 2):**
  - **`StoredGroupSchema` & `StoredInviteCodeSchema` (`firestore-group-mappers.ts`):**
    - Add `inviteCodeHash: Str.nullable().optional().default(null)` and `inviteCodeCiphertext: Str.nullable().optional().default(null)` to `StoredGroupSchema` so legacy pre-Feature-004 documents parse seamlessly as `null`.
    - Add `StoredInviteCodeSchema = z.object({ groupId: Str, createdAt: Ts })` and `parseStoredInviteCode`.
  - **Collision Retry Helper (`runWithInviteCodeCollisionRetry`):**
    - Runs up to `MAX_INVITE_CODE_GENERATION_ATTEMPTS` (`5`) outer iterations.
    - In each iteration, lazily memoizes one generated candidate so Firestore contention retries inside `runTransaction` reuse the same candidate, while catching `InviteCodeCollisionError` clears the candidate and advances the outer loop.
    - If all 5 attempts collide, throws a sanitized `Error('Failed to allocate unique invite code')` (mapped to `500 INTERNAL_ERROR` with zero secrets).
  - **Transactional Read-Before-Write Operations:**
    - `createGroup`: inside `runTransaction`, reads `tx.get(inviteCodes/{codeHash})` first; if `exists`, throws `InviteCodeCollisionError`; else writes `groups/{groupId}` (including `inviteCodeHash`, `inviteCodeCiphertext`), `members/{adminUid}`, `inviteTokens/{tokenHash}`, `inviteCodes/{codeHash}` (`{ groupId, createdAt }`), and `GROUP_CREATED` audit event.
    - `rotateGroupInvite`: inside `runActiveAdminTx`, checks `next.codeHash === g.inviteCodeHash || (await tx.get(codeRef)).exists` during the Read Phase and treats **either** condition as `InviteCodeCollisionError`, guaranteeing that rotation always mints a strictly distinct code and immediately invalidates the old one; then deletes old `inviteTokens/{oldTokenHash}` and old `inviteCodes/{oldCodeHash}` (when non-null), creates both new lookup docs, updates `inviteTokenHash`, `inviteTokenCiphertext`, `inviteCodeHash`, `inviteCodeCiphertext` (preserving `inviteEnabled`), and writes `INVITE_LINK_ROTATED`.
    - `revokeGroupInvite`: deletes `inviteTokens/{oldTokenHash}` and `inviteCodes/{oldCodeHash}` (when non-null), sets all four hash/ciphertext fields to `null` and `inviteEnabled: false`, writes `INVITE_LINK_REVOKED`.
    - `updateGroupInviteEnabled`: when `input.inviteEnabled && g.inviteTokenHash === null`, checks `tx.get(inviteCodes/{fresh.codeHash})` in the Read Phase alongside `readInvalidationIfDrawn` before queueing writes; creates both `inviteTokens/{fresh.tokenHash}` and `inviteCodes/{fresh.codeHash}`, writes all four hash/ciphertext fields, and preserves draw-invalidation semantics. When pausing or re-enabling a non-revoked group, leaves both token and code hashes/ciphertexts untouched.
    - `deleteGroup`: Phase 1 transaction deletes `inviteCodes/{group.inviteCodeHash}` (when non-null) alongside `inviteTokens/{group.inviteTokenHash}`, all `members/*`, and `groups/{groupId}` (`<= 103` writes, comfortably below Firestore's 500-write transaction limit).
    - `findInvitePreviewByCodeHash` & `joinGroupByCodeHash`: share a clean internal preview/join helper with `findInvitePreviewByTokenHash` / `joinGroupByTokenHash` (Pragmatic DRY) that **parameterizes `notFoundKey`** so existing token routes stay strictly on `errors.notFound` (zero side effect on token endpoints), while code routes read `inviteCodes/{codeHash}`, load `groups/{groupId}`, strictly cross-check `g.inviteCodeHash === codeHash`, and return `null` / throw `notFoundError('errors.invalidInvite')` (`404 NOT_FOUND`, matching `api-contract.md` §3.4) on missing, revoked, or stale lookup docs.

### 3.3 Web Frontend (`web/` — `@ssanta/web`)

- **Adapters (`web/src/adapters/groups-client.ts`):**
  - Add two methods to `GroupsApiClient` and `createGroupsApiClient`:
    - `previewInviteByCode(code: string, signal?: AbortSignal): Promise<S.InvitePreview>` -> `POST /api/v1/invites/code/preview` with `{ code }`, validated with `S.InvitePreviewSchema`.
    - `joinGroupByCode(code: string, signal?: AbortSignal): Promise<S.JoinGroupResponse>` -> `POST /api/v1/invites/code/join` with `{ code }`, validated with `S.JoinGroupResponseSchema`.
- **State Layer (`web/src/state/`):**
  - `invite-input-parser.ts` (pure helper — PR 5):
    - `extractInviteTokenFromInput(raw: string): string | null`:
      - Trims input and accepts ONLY:
        1. Relative invite paths matching `/invite/<seg>` or `invite/<seg>` (optional single trailing `/`, query `?` and hash `#` stripped; strictly rejecting protocol-relative `//host/...` and extra path segments `/invite/a/b`), OR
        2. `http:` / `https:` URLs parsed via `new URL(...)` whose pathname matches `/invite/<seg>` (optional single trailing `/`; strictly rejecting `javascript:`, `data:`, any other protocol, or extra segments `/invite/a/b`).
      - Wraps `decodeURIComponent(seg)` in `try/catch` (returning `null` on `URIError`).
      - Rejects decoded segments equal to `.` or `..`, or containing `/` or `\`.
      - Validates the decoded token with `InviteTokenParamsSchema` (`safeParse({ token })`), returning the validated `token` or `null`.
      - Callers (`JoinByCodeRoute`) always navigate strictly to the internal route `` `/invite/${encodeURIComponent(token)}` `` (never directly to the raw pasted string).
  - `use-join-by-code.ts` (PR 5):
    - Manages `rawInput`, `validationErrorKey`, `lookupStatus` (`'idle' | 'loading' | 'ready' | 'not-found' | 'rate-limited' | 'error'`), `preview`, `errorKey`, `retryAfterSeconds`, `isJoining`, `joinErrorKey`, `joinRetryAfterSeconds`.
    - On submit:
      1. Checks `extractInviteTokenFromInput(rawInput)` -> if matched, invokes `onDetectedInviteLink(token)` immediately (zero code API calls).
      2. Validates with `normalizeInviteCode(rawInput)` -> if `null`, sets `validationErrorKey = 'errors.invalidInviteCode'` (zero network calls).
      3. Calls `groupsApiClient.previewInviteByCode(canonicalCode, signal)`:
         - On `alreadyMember === true`, calls `onAlreadyMember(preview.groupId)`.
         - On `200 OK`, stores `preview` + `submittedCode` and transitions to `'ready'`.
         - On `404` -> `'not-found'`; on `429` -> `'rate-limited'` + `retryAfterSeconds`; else `'error'`.
    - Exposes `joinGroup()` (calls `groupsApiClient.joinGroupByCode(submittedCode)` -> `onJoined(res.groupId)`), `resetToInput()` ("Try another code"), and cleans up in-flight `AbortController` on unmount.
  - `use-group-detail.ts` (minimal type alignment in PR 3; full handoff/preservation in PR 4):
    - Extend `InitialInviteCredentials` with `readonly inviteCode: string | null`.
    - Update `InvFields`, `REVOKED` (`inviteCode: null`), `patchInv` (preserving `prev.inviteCredentials?.inviteCode ?? null` when `hasActiveToken && inviteToken === null && inviteUrl === null && inviteCode === null`), and `rotateInvite` / `updateInviteSettings` handlers so `inviteCode` stays synchronized across creation handoff, pause/re-enable, rotate, regenerate, and revoke — keeping `useGroupDetail` lean and strictly **`< 100` physical lines** (extracting tiny pure state helpers if needed).
- **Stateless UI Components (`web/src/ui/` — every component `< 100` physical lines, zero hardcoded strings, zero `adapters/` imports):**
  - `InvitePreviewCard.tsx` *(extracted from `InvitePage.tsx` for Pragmatic DRY — PR 5)*:
    - Exports `InvitePreviewCard`, `resolveCannotJoinNoticeKey`, and `formatErrorWithRetryAfter`.
    - Accepts `preview`, `isJoining`, `joinErrorKey`, `joinRetryAfterSeconds`, `onJoin`, `locale`, `t`, and optional `onTryAnotherCode` so both `InvitePage` (`/invite/:token`) and `JoinByCodePage` (`/join`) render identical preview cards, status pills, 4-branch `!canJoin` notices, and join controls.
  - `InvitePage.tsx` (PR 5): delegates preview rendering to `InvitePreviewCard`.
  - `JoinByCodePage.tsx` (PR 5): renders the accessible entry form (input with `autoCapitalize="characters"`, `spellCheck={false}`, `autoComplete="off"`, inline validation/404/429 alerts, **"Find group"** / **"Найти группу"** submit button, back-to-dashboard link) when entering a code, and delegates to `InvitePreviewCard` (with `onTryAnotherCode`) once a preview is loaded.
  - `GroupInviteCard.tsx` (PR 4):
    - Extracts a reusable `CopyableCredentialRow` subcomponent inside `GroupInviteCard.tsx` (keeping both `CopyableCredentialRow` and `GroupInviteCard` strictly **`< 100` physical lines** per ESLint rules) to render both the invite link row (`Copy link`) and — when `inv.inviteCode !== null` — the short invite code row (`inv.inviteCode` read-only input + `Copy code` button with independent copy/fallback state and timer).
    - When `inv.hasActiveToken && inv.inviteCode === null` (legacy pre-Feature-004 group), omits the code input and displays a muted localized hint (`invites.legacyCodeHint`).
  - `DashboardPage.tsx` (PR 4):
    - Renders **"Join with code"** (`<Link to="/join" className="ui-b2 inline-flex shrink-0 items-center justify-center">`) beside **"Create group"** in both the header action group and the empty state card.
- **Routing (`web/src/App.tsx`, `web/src/routes/group-routes.tsx`):**
  - PR 4: Update `CreateGroupRoute` and `readInitialInvite` to pass and parse `inviteCode` in `InitialInviteNavState` (still immediately scrubbed from `history.state` via `onClearInitialInvite`).
  - PR 5: Add `JoinByCodeRoute` in `web/src/routes/group-routes.tsx` wiring `useJoinByCode` (`onDetectedInviteLink` -> `navigate('/invite/' + encodeURIComponent(token))`, `onAlreadyMember` / `onJoined` -> `navigate('/groups/' + encodeURIComponent(groupId), { replace: true })`).
  - PR 5: Add `<Route path="/join" element={verified(<JoinByCodeRoute locale={locale} groupsApiClient={groups} t={t} />)} />` in `web/src/App.tsx` (extracting a small helper so `ShellRoutes` stays strictly **`< 100` physical lines**), enforcing verified auth (`A-17`) with automatic `/auth?returnTo=%2Fjoin` and `/verify-email?returnTo=%2Fjoin` redirects.

### 3.4 Firebase Rules, Indexes & Emulator Config (`firebase/`)

- **`firebase/firestore.rules`:** Remains strictly global default-deny (`allow read, write: if false;`) — zero rule edits required.
- **`firebase/firestore.indexes.json`:** Zero new composite indexes required (`inviteCodes/{codeHash}` is strictly an O(1) direct document read/write/delete).
- **`firebase/tests/firestore.rules.test.ts`:**
  - Add `FIRESTORE_COLLECTIONS.inviteCodes` fixture (`existingDocId: 'code-hash-1'`, `seedData: { groupId: GROUP_ID }`) to `COLLECTION_FIXTURES`.
  - Update the canonical collection coverage test description from 12 to 13 collections, ensuring all 4 actor profiles fail `get`, `list`, `create`, `update`, and `delete` on `inviteCodes`.

### 3.5 Infrastructure & Deployment (`infra/`)

- Zero new environment variables, Cloud Run secrets, DNS records, or Dockerfile changes required (`INVITE_TOKEN_ENCRYPTION_KEY` is reused cleanly with domain-separated AAD `${groupId}:invite-code`).

## 4. Testing Strategy

- **Unit Tests (`shared/` — Vitest, PR 1):**
  - `shared/tests/invite-code.test.ts`:
    - `normalizeInviteCode`: accepts formatted (`K9M4-X7P2`), lowercase (`k9m4x7p2`), whitespace/multi-hyphen (`  k9m4 - x7p2  `); rejects ambiguous characters (`0`, `O`, `1`, `I`, `L`, `U`), wrong lengths (`7`, `9`), symbols, and ASCII control characters.
    - `formatInviteCode`: formats `K9M4X7P2` -> `K9M4-X7P2`; throws `RangeError` on invalid input.
    - `InviteCodeSchema` & `InviteCodeRequestSchema`: normalizes valid codes, rejects empty/overlong/malformed `code` with `'errors.invalidInviteCode'`, and rejects unrecognized extra fields via `.strict()`.
  - `en.json` / `ru.json` 1:1 key parity and non-empty string verification (including all new keys and all 11 refreshed link+code keys).
- **Firebase Security Rules Tests (`firebase/` — Emulator Suite, PR 1):**
  - `npm run test:rules` confirms all 13 canonical collections (including `inviteCodes`) reject direct client `get`, `list`, `create`, `update`, and `delete` across all 4 actor profiles.
- **Backend Cipher, Logger & Firestore Transaction Tests (`backend/` — Vitest + deterministic Fake Firestore, PR 2):**
  - `AesGcmInviteTokenCipher`: `generateInviteCode` length `8` and alphabet membership over repeated samples; `hashToken` determinism on canonical codes; `encryptInviteCode`/`decryptInviteCode` round-trip; tampered ciphertext rejection; cross-group AAD rejection (`grp-a` vs `grp-b`); **token/code AAD domain-separation test** (`decryptInviteCode(encryptToken(x, 'grp-a'), 'grp-a')` and `decryptToken(encryptInviteCode(x, 'grp-a'), 'grp-a')` both fail closed).
  - `logger.ts`: confirms `inviteCode`, `inviteCodeHash`, and `inviteCodeCiphertext` are redacted to `[REDACTED]`, AND confirms `redactInviteUrl` preserves `/api/v1/invites/code/preview` and `/api/v1/invites/code/join` intact via `(?!code(?:\/|$))` while continuing to mask `/api/v1/invites/<token>` and `/api/v1/invites/<token>/join`.
  - `FirestoreGroupRepository` transaction & legacy tests:
    - `createGroup`, `rotateGroupInvite`, and `updateGroupInviteEnabled` (after revoke) atomically write/replace `inviteCodes/{codeHash}` and `groups/{groupId}.inviteCodeHash` / `inviteCodeCiphertext`.
    - **Collision retry & same-code rejection tests:** injecting colliding `inviteCodes/{codeHash}` docs for the first 1–4 candidates succeeds on the next fresh candidate; exhausting all `MAX_INVITE_CODE_GENERATION_ATTEMPTS` (`5`) fails closed without partial writes; `rotateGroupInvite` rejects any candidate where `next.codeHash === g.inviteCodeHash` and retries to guarantee a strictly distinct code.
    - `findInvitePreviewByCodeHash` and `joinGroupByCodeHash` reject stale `inviteCodes/{codeHash}` documents whose `codeHash !== group.inviteCodeHash`, using `errors.invalidInvite` while existing token lookup/join helpers remain strictly on `errors.notFound` (parameterized `notFoundKey`).
    - `revokeGroupInvite` and `deleteGroup` Phase 1 atomically delete `inviteCodes/{codeHash}` alongside `inviteTokens/{tokenHash}`.
    - **Legacy pre-Feature-004 group tests:** group docs without `inviteCodeHash`/`inviteCodeCiphertext` parse with `null`, continue working for link preview/join/pause/re-enable, and gain a code upon rotation or revoke+re-enable.
- **Shared DTO Contract Tests & Backend HTTP/Rate-Limit/Zero-Leak Tests (`shared/` + `backend/` + minimal `web/` fixture check, PR 3):**
  - `shared/tests/group-contracts.test.ts`: confirms `CreateGroupResponseSchema.inviteCode` and `RotateInviteResponseSchema.inviteCode` strictly require non-null formatted `XXXX-XXXX` (rejecting `null`), while `InviteCredentialsSchema.inviteCode` and `UpdateInviteSettingsResponseSchema.inviteCode` accept both formatted `XXXX-XXXX` and `null` (rejecting malformed strings).
  - HTTP contract tests for `POST /api/v1/invites/code/preview` and `POST /api/v1/invites/code/join`:
    - `401 UNAUTHENTICATED` and `403 EMAIL_NOT_VERIFIED` rejections.
    - `.safeParse()` validation error mapping: malformed/empty/ambiguous `code` returns `400 VALIDATION_ERROR` with top-level `messageKey: 'errors.invalidInviteCode'` and `details.fields = [{ path: 'code', messageKey: 'errors.invalidInviteCode' }]`; `.strict()` unrecognized extra body keys return `400 VALIDATION_ERROR` with top-level `messageKey: 'errors.validationFailed'`.
    - Case/hyphen/whitespace-insensitive preview (`200 OK`, `Cache-Control: no-store`) and join (`201 Created` new join, `200 OK` idempotent `alreadyMember`).
    - `404 NOT_FOUND` (`errors.invalidInvite`) for unknown, rotated, or revoked codes, while token routes stay on `errors.notFound`.
    - `409 GROUP_ARCHIVED`, `409 INVITE_DISABLED` (paused or `DRAWN`), and `409 CONFLICT` (`errors.groupFull`).
    - Stricter rate limits: 11th preview request within 10 min returns `429 RATE_LIMITED` + `Retry-After >= 1`; 6th join request within 10 min returns `429 RATE_LIMITED` + `Retry-After >= 1`.
    - Group create / Admin invite get / rotate / revoke / pause / re-enable / regenerate return expected `inviteCode` values (non-null `XXXX-XXXX` on create/rotate; `XXXX-XXXX` or `null` on get/update).
    - Zero-leak log assertion: `POST /api/v1/invites/code/{preview,join}` log streams contain zero raw invite codes.
  - Full `web/` build & test suite green with minimal ~30-line DTO fixture alignment.
- **Web Admin Invite Card, Client & Dashboard Tests (`web/` — Vitest + Testing Library, PR 4):**
  - `groups-client.test.ts`: `previewInviteByCode` and `joinGroupByCode` send `POST` JSON `{ code }`, forward `AbortSignal`, and validate response schemas.
  - `DashboardAndCreateGroup.test.tsx`: renders **"Join with code"** CTA in both loaded and empty states linking to `/join`; `CreateGroupRoute` -> `GroupDetailRoute` handoff includes `inviteCode` and scrubs `history.state`.
  - `use-group-detail.test.tsx` & `GroupDetailPage.test.tsx`: `GroupInviteCard` (with `CopyableCredentialRow`) displays formatted code (`K9M4-X7P2`), **Copy code** clipboard success + fallback selection feedback, legacy `inviteCode === null` hint, and preserves code across pause/re-enable while updating on rotate/regenerate and clearing on revoke.
- **Web Join-by-Code Parser, Flow & Route Tests (`web/` — Vitest + Testing Library, PR 5):**
  - `invite-input-parser` unit tests: accepts relative `/invite/<seg>` and `invite/<seg>` (optional single trailing `/`, query/hash stripped) and `http:`/`https:` URLs matching `/invite/<seg>`; rejects `javascript:`, `data:`, protocol-relative `//host/...`, extra path segments `/invite/a/b`, malformed percent-encoding (`URIError`), decoded `.`/`..`/`/`/`\`, and tokens failing `InviteTokenParamsSchema`.
  - `JoinByCodePage.test.tsx` & `/join` route tests: unauthenticated redirect to `/auth?returnTo=%2Fjoin` and unverified redirect to `/verify-email?returnTo=%2Fjoin` (zero API calls); invalid format inline error (zero API calls); pasted valid invite link navigates strictly to `` `/invite/${encodeURIComponent(token)}` `` without calling code preview API; valid code preview -> one-click join -> `/groups/:groupId`; `alreadyMember: true` immediate redirect; shared `InvitePreviewCard` 4-branch `!canJoin` notices (`ARCHIVED`, `DRAWN`, paused, full); `404` & `429` (`retryAfterSeconds`) error states; **"Try another code"** reset; `en`/`ru` localization parity.

## 5. Planned Commit Stack

All 6 stacked PRs (`pr01`, `pr02a`, `pr02b`, `pr03`, `pr04`, `pr05`) landed sequentially on top of `feat/003-pr15-web-invite-flow-and-docs` (splitting PR 2 into `pr02a` cipher/logger/ports + `pr02b` Firestore storage to keep every PR strictly under `750` hand-written changed lines and 100% compilable/green across all unit, contract, rules, and UI tests):

1. **PR 1 (`feat/004-pr01-invite-codes-spec-and-shared`, ~400 code+test lines):** Approved Feature `004` specs/docs + **purely additive** `@ssanta/shared` additions (`INVITE_CODE_*` constants, `FIRESTORE_COLLECTIONS.inviteCodes`, `shared/src/contracts/invite-code.ts` with `normalizeInviteCode`, `formatInviteCode`, `InviteCodeSchema`, `InviteCodeRequestSchema`, re-exported from `index.ts`, synchronized `en`/`ru` i18n keys including refreshed link+code copy, unit tests in `shared/tests/invite-code.test.ts`, `shared/` docs) + `firebase/tests/firestore.rules.test.ts` `inviteCodes` default-deny coverage. *(Does NOT mutate the 4 existing DTO schemas yet, so `backend/` and `web/` stay 100% green.)*
2. **PR 2 (`feat/004-pr02-backend-invite-codes-storage`, ~580 code+test lines):** `backend/` `logger.ts` (`inviteCode`/`inviteCodeHash`/`inviteCodeCiphertext` redaction + negative lookahead `(?!code(?:\/|$))` on `API_INVITE_URL_PATTERN`), `InviteTokenCipher` & `AesGcmInviteTokenCipher` (`generateInviteCode`, `encryptInviteCode`, `decryptInviteCode` with `${groupId}:invite-code` AAD), `GroupRepository` port + `UNCONFIGURED_GROUP_REPOSITORY` (`build-server.ts`) + `InMemoryGroupRepository` + `FirestoreGroupRepository` (`firestore-group-mappers.ts`, `firestore-group-repository.ts`, `firestore-group-invite-member-ops.ts` with collision-retry helper up to `MAX_INVITE_CODE_GENERATION_ATTEMPTS = 5`, same-code rejection on rotate, legacy `null` fallback, `deleteGroup` Phase 1 cleanup, `group.inviteCodeHash === codeHash` cross-check, parameterized `notFoundKey`), minimal call-site adaptation in `group-lifecycle-use-cases.ts` & `invite-use-cases.ts` (so existing routes compile & pass), plus cipher, logger, and Firestore transaction tests.
3. **PR 3 (`feat/004-pr03-shared-dto-and-backend-code-api`, ~540 code+test lines):** Add `inviteCode` to the 4 existing `@ssanta/shared` DTO schemas (`CreateGroupResponseSchema` & `RotateInviteResponseSchema` non-null `InviteCodeSchema`; `InviteCredentialsSchema` & `UpdateInviteSettingsResponseSchema` `InviteCodeSchema.nullable()`) + `shared/tests/group-contracts.test.ts`, populate `inviteCode` in `backend/` use cases, add `POST /api/v1/invites/code/preview` (`10 / 10 min`) and `POST /api/v1/invites/code/join` (`5 / 10 min`) with `.safeParse()` error mapping, contract/rate-limit/zero-leak log tests, `backend/` docs, AND the minimal ~30-line `web/` type/fixture alignment (`use-group-detail.ts` + 3 `web/tests/` fixture files) so the entire monorepo compiles & passes green.
4. **PR 4 (`feat/004-pr04-web-admin-code-card-and-dashboard`, ~480 code+test lines):** `web/` `GroupsApiClient` (`previewInviteByCode`, `joinGroupByCode` + tests in `groups-client.test.ts`), `CreateGroupRoute` / `useGroupDetail` full `inviteCode` handoff/scrubbing/preservation (keeping `useGroupDetail` `< 100` lines), `GroupInviteCard` refactored with reusable `CopyableCredentialRow` (staying `< 100` lines) showing both link & short code + Copy code + legacy hint, `DashboardPage` "Join with code" CTA (`/join`), and updated `use-group-detail.test.tsx`, `GroupDetailPage.test.tsx`, `DashboardAndCreateGroup.test.tsx`.
5. **PR 5 (`feat/004-pr05-web-join-by-code-flow-and-docs`, ~580 code+test lines):** `web/` `invite-input-parser.ts` (strict `extractInviteTokenFromInput`), `use-join-by-code.ts`, shared stateless `InvitePreviewCard.tsx` (DRY reused by both `InvitePage.tsx` and `JoinByCodePage.tsx`), `JoinByCodePage.tsx`, `JoinByCodeRoute` in `group-routes.tsx`, `/join` route in `App.tsx` (extracting a small helper so `ShellRoutes` stays `< 100` lines), `JoinByCodePage.test.tsx`, `web/` docs, Feature `004` status -> `Implemented` & completion changelog.

## 6. Risks & Open Questions

- **Risk 1 — Online Guessing of 8-Character Codes:** 8 characters from a 30-character alphabet yields ~39.26 bits of entropy ($6.56 \times 10^{11}$ codes), much smaller than 256-bit invite URLs.
  - *Mitigation:* Mandatory Firebase Auth + verified email gate (`A-17`), strict per-UID 10-minute sliding-window rate limits (`10` preview / `5` join), `POST`-only JSON transport, and uniform `404 NOT_FOUND` responses with zero group existence hints.
- **Risk 2 — In-Memory Rate Limiter Across Multi-Instance Cloud Run Scaling:** `InMemoryRateLimiter` tracks sliding windows per backend container instance.
  - *Mitigation:* Single-instance scaling handles v1 traffic cleanly, and the `RateLimiter` port isolates storage cleanly so a shared store (e.g., Memorystore/Redis) can drop in later with zero use-case changes if multi-instance concurrency grows.
- **Risk 3 — Cross-Field Ciphertext Substitution:** Sharing `INVITE_TOKEN_ENCRYPTION_KEY` between `inviteTokenCiphertext` and `inviteCodeCiphertext` could allow field swapping if both used identical AAD.
  - *Mitigation:* Explicit AAD domain separation (`groupId` for tokens vs. `${groupId}:invite-code` for codes), enforced and unit-tested in PR 2.
- **Risk 4 — Legacy Groups Created Before Feature `004`:** Existing Firestore group documents lack `inviteCodeHash` and `inviteCodeCiphertext`.
  - *Mitigation:* `StoredGroupSchema` defaults both optional fields to `null`, `InviteCredentialsSchema` and `UpdateInviteSettingsResponseSchema` type `inviteCode` as `string | null` (while `CreateGroupResponseSchema` and `RotateInviteResponseSchema` guarantee non-null `string`), and `GroupInviteCard` cleanly displays a localized hint explaining that rotating the invite generates a short code.
- **Open Questions:** None — all format, lifecycle, rate-limit, backward-compatibility, and UX decisions are locked for Spec Review.
