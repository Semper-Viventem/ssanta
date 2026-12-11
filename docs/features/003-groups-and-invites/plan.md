# Technical Plan: 003 — Groups, Member Controls & Shareable Invite Links

- **Status:** Implemented
- **Product Specification:** [spec.md](spec.md)
- **Affected Packages:** `shared`, `backend`, `web` *(plus source-of-truth doc sync in `docs/architecture/`)*

## 1. Architecture & Design Summary

Feature `003` implements the complete **Groups, Member Controls & Shareable Invite Links** slice (16 authenticated + email-verified HTTP endpoints across [api-contract.md](../../architecture/api-contract.md) §3.3, §3.4 link routes, and §3.5) while preserving strict Clean Architecture inward boundaries ([architecture-guidelines.md](../../architecture/architecture-guidelines.md)), code craft discipline ([engineering-principles.md](../../architecture/engineering-principles.md)), and the locked Milestone M1 stack ([tech-stack.md](../../architecture/tech-stack.md)).

```mermaid
flowchart TB
    subgraph Shared["@ssanta/shared (Pure Domain, Contracts & i18n)"]
        GroupContracts["Group, Member, Invite & Audit Zod Schemas + Constants"]
        GroupValidators["validateBudgetPair, isValidIsoCalendarDate, normalizeDescription"]
        GroupI18n["en.json & ru.json (groups.*, invites.*, members.*, dashboard.*, errors.*)"]
    end

    subgraph Web["@ssanta/web (React 19 + React Router v8 + firebase/auth ONLY)"]
        WebRoutes["App.tsx + routes/group-routes.tsx (/, /groups/new, /groups/:groupId, /invite/:token, /profile, /auth, /verify-email)"]
        WebUI["ui/ (DashboardPage, CreateGroupPage, GroupDetailPage + 5 cards, InvitePage, ConfirmActionDialog)"]
        WebState["state/ (useGroupsList, useCreateGroupForm, useGroupDetail, useInvitePreview)"]
        WebAdapters["adapters/ (http-client.ts, api-client.ts, groups-client.ts)"]
    end

    subgraph Backend["@ssanta/backend (Fastify 5 + firebase-admin)"]
        BackendHTTP["http/ (groups-route.ts, invites-route.ts, members-route.ts, auth-hook.ts)"]
        BackendApp["application/ (group lifecycle, invite & member use cases + AppError)"]
        BackendPorts["ports/ (GroupRepository, InviteTokenCipher, RateLimiter)"]
        BackendAdapters["adapters/ (FirestoreGroupRepository, AesGcmInviteTokenCipher, InMemoryRateLimiter)"]
    end

    subgraph Firebase["Cloud Firestore (Default-Deny Rules)"]
        FirestoreCollections["groups/{groupId}, inviteTokens/{tokenHash}, members/{uid}, exclusions, wishlists, draws, wishlistDigests, auditEvents"]
    end

    WebRoutes --> WebState
    WebRoutes --> WebUI
    WebUI -->|"i18n keys & types"| Shared
    WebState --> WebAdapters
    WebState --> Shared
    WebAdapters -->|"HTTPS + Bearer ID Token (/api/v1/groups*, /api/v1/invites*)"| BackendHTTP

    BackendHTTP -->|"Zod validation"| GroupContracts
    BackendHTTP --> BackendApp
    BackendApp --> GroupValidators
    BackendApp --> BackendPorts
    BackendAdapters -.->|"implements"| BackendPorts
    BackendAdapters -->|"Admin SDK atomic transactions"| FirestoreCollections
```

### Key Architectural & Boundary Decisions

- **Strict Layer Isolation (ESLint-Enforced):**
  - `shared/` remains 100% pure TypeScript + `zod` with zero framework, Node `crypto`, or Firebase imports.
  - `backend/src/ports/` defines `GroupRepository`, `InviteTokenCipher`, and `RateLimiter` with zero `fastify`, `firebase-admin`, or `application/` imports.
  - `backend/src/application/` contains single-purpose use cases (`< 100` physical lines each) depending strictly on `@ssanta/shared` and `backend/src/ports/`.
  - `web/src/ui/` contains stateless presentational components (`< 100` physical lines each) with zero `web/src/adapters/` imports and zero hardcoded user-facing strings; route composition wrappers live in `web/src/routes/group-routes.tsx` so `web/src/ui/**` stays 100% compliant with `eslint.config.mjs`.
- **Transactional Integrity & Server-Authoritative Authorization:**
  - Every multi-document mutation runs inside a single Cloud Firestore `runTransaction(...)` block matching [data-model.md](../../architecture/data-model.md) §7 verbatim, preventing race conditions on `memberCount`, `inviteTokens/{tokenHash}`, post-draw invalidation (`DRAWN -> REDRAW_REQUIRED`), exclusion cleanup, and archival.
  - All 16 routes enforce `preHandler: [requireAuthenticatedUser, requireVerifiedEmail]` and derive actor identity exclusively from `request.authUser.uid`.
- **Defense-in-Depth Token & Log Privacy:**
  - Raw invite tokens never touch Firestore in plaintext (SHA-256 hash in `inviteTokens/{tokenHash}` + AES-256-GCM ciphertext with `groupId` AAD in `groups/{groupId}.inviteTokenCiphertext`).
  - `backend/src/config/logger.ts` defines `serializers.req` directly inside `createLoggerOptions()` (returning `{ method: req.method, url: redactInviteUrl(req.url), hostname: req.hostname, remoteAddress: req.ip ?? req.socket?.remoteAddress, remotePort: req.socket?.remotePort }` without `headers`) redacting both `/\/api\/v1\/invites\/[^/?#]+/gi` and `/\/invite\/[^/?#]+/gi`, and adds `referer` paths to `SENSITIVE_HEADER_PATHS` so path-embedded or `Referer`-embedded invite tokens never appear in HTTP access logs.
- **Unauthenticated Invite Privacy (`A-17`):**
  - `/invite/:token` is routed outside hard auth redirects in `web/src/App.tsx` so unauthenticated visitors see a clean generic localized sign-in/join prompt with **zero API requests** and zero private group metadata, then return seamlessly via `?returnTo=/invite/:token` after signing in and verifying email.

## 2. Documentation Updates Required First

Per [docs/workflow/development-workflow.md](../../workflow/development-workflow.md) and [AGENTS.md](../../../AGENTS.md) §1.1, minor source-of-truth doc alignments land on `master` alongside the approved Feature `003` spec & plan prior to PR 1, and package docs stay synchronized within their respective PRs:

- [x] [docs/architecture/data-model.md](../../architecture/data-model.md) §3 & §4.2: Added `MAX_GROUP_NAME_LENGTH = 100`, `MAX_GROUP_DESCRIPTION_LENGTH = 2000`, and `ISO_CURRENCY_CODE_LENGTH = 3` to the §3 named-constants table, and updated `inviteTokenCiphertext` format notation in §4.2 to the versioned payload `v1.<ivB64>.<tagB64>.<ctB64>` *(landed on `master` prior to PR 1)*.
- [x] [infra/README.md](../../../infra/README.md): Updated `APP_BASE_URL` target milestone from `M5` to `M2` *(landed on `master` prior to PR 1)*.
- [x] [docs/features/README.md](../README.md): Track Feature `003` status transitions (`Draft -> Approved -> Implemented`) and list upcoming Feature `004` (`M3`).
- [x] Package-level docs updated in their owning PRs:
  - `shared/README.md` & `shared/docs/architecture.md` (PR 1)
  - `backend/README.md` & `backend/docs/architecture.md` (PR 6)
  - `web/README.md` & `web/docs/architecture.md` (PR 11)
- [x] Task changelog entry in `docs/changelog/YYYY-MM-DD_HHMM-implement-feature-003-groups-and-invites.md` and Feature `003` `Implemented` status updates (PR 11).

## 3. Detailed Design by Module

### 3.1 Shared Domain, Validation & Contracts (`shared/` — `@ssanta/shared`)

- **Named Constants (`shared/src/domain/constants.ts`):**
  - `MAX_GROUP_NAME_LENGTH = 100`
  - `MAX_GROUP_DESCRIPTION_LENGTH = 2000`
  - `ISO_CURRENCY_CODE_LENGTH = 3`
  - `MAX_FIRESTORE_DOC_ID_LENGTH = 128`
  - `MAX_INVITE_TOKEN_PARAM_LENGTH = 256`
  - `BUDGET_DECIMAL_FACTOR = 100`
  - `ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/`
  - `ISO_CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/`
  - `FIRESTORE_RESERVED_DOC_ID_PATTERN = /^__.*__$/`
  - `ASCII_CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/`
  - `WHITESPACE_CHAR_PATTERN = /\s/`
  - `GROUPS_ENDPOINT_PATH = '/api/v1/groups'`
  - `INVITES_ENDPOINT_PATH = '/api/v1/invites'`
- **Domain Enums (`shared/src/domain/enums.ts`):**
  - Add `PRE_ARCHIVE_GROUP_STATUSES = ['OPEN', 'DRAWN', 'REDRAW_REQUIRED'] as const`, `PreArchiveGroupStatus`, `PreArchiveGroupStatusSchema`.
  - Add `AUDIT_EVENT_TYPES` & `AuditEventTypeSchema` matching [data-model.md](../../architecture/data-model.md) §4.12 verbatim (`'GROUP_CREATED'`, `'INVITE_LINK_ROTATED'`, `'INVITE_LINK_REVOKED'`, `'INVITE_EMAILS_SENT'`, `'MEMBER_JOINED'`, `'MEMBER_LEFT'`, `'MEMBER_REMOVED'`, `'ADMIN_PARTICIPATION_TOGGLED'`, `'DRAW_EXECUTED'`, `'DRAW_INVALIDATED'`, `'REDRAW_EXECUTED'`, `'MATCH_GRAPH_DISCLOSED'`, `'GROUP_ARCHIVED'`, `'GROUP_UNARCHIVED'`).
- **Pure Validators (`shared/src/contracts/group-validation.ts`):**
  - `isValidIsoCalendarDate(value: string): boolean`: matches `ISO_DATE_PATTERN`, constructs `Date.UTC(year, month - 1, day)`, and verifies exact round-trip `(year, month, day)` match (rejecting `2026-02-30`, non-leap `2026-02-29`, month `13`, day `00`; accepting leap `2024-02-29`).
  - `isValidBudgetAmount(value: number): boolean`: checks `Number.isFinite(value) && value > 0 && value <= MAX_BUDGET_AMOUNT && Math.round(value * BUDGET_DECIMAL_FACTOR) / BUDGET_DECIMAL_FACTOR === value`.
  - `validateBudgetPair(budgetAmount: number | null, budgetCurrency: string | null): boolean`: returns `(budgetAmount === null) === (budgetCurrency === null)`.
  - `NullableGroupDescriptionSchema`: `z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().min(1).max(MAX_GROUP_DESCRIPTION_LENGTH, 'errors.groupDescriptionInvalid').nullable())`.
  - `BudgetAmountSchema`: `z.number().refine(isValidBudgetAmount, 'errors.budgetAmountInvalid')`.
  - `BudgetCurrencySchema`: `z.string().trim().regex(ISO_CURRENCY_CODE_PATTERN, 'errors.budgetCurrencyInvalid')`.
  - `IsoCalendarDateSchema`: `z.string().refine(isValidIsoCalendarDate, 'errors.exchangeDateInvalid')`.
  - `FirestoreDocIdSchema`: trimmed non-empty string (`<= MAX_FIRESTORE_DOC_ID_LENGTH` = `128` chars) with `.refine(...)` rejecting `'/'` (`!v.includes('/')`), `'.'`, `'..'`, reserved `FIRESTORE_RESERVED_DOC_ID_PATTERN` (`/^__.*__$/`), and `ASCII_CONTROL_CHAR_PATTERN` (`/[\u0000-\u001F\u007F]/`).
- **Group, Member & Invite Schemas (`shared/src/contracts/group.ts`, `shared/src/contracts/invite.ts`, `shared/src/contracts/member.ts`, re-exported from `shared/src/index.ts` — ALL path-parameter, request, and response DTO object schemas use `.strict()` to reject unexpected fields):**
  - **Path-Parameter Schemas (`api-contract.md` §1.3 — all `.strict()`, re-exported from `shared/src/index.ts`):**
    - `GroupIdParamsSchema` (`group.ts`): `z.object({ groupId: FirestoreDocIdSchema }).strict()`.
    - `GroupMemberParamsSchema` (`member.ts`): `z.object({ groupId: FirestoreDocIdSchema, memberUid: FirestoreDocIdSchema }).strict()`.
    - `InviteTokenParamsSchema` (`invite.ts`): `z.object({ token: z.string().trim().min(1).max(MAX_INVITE_TOKEN_PARAM_LENGTH).refine((v) => !WHITESPACE_CHAR_PATTERN.test(v) && !ASCII_CONTROL_CHAR_PATTERN.test(v), 'errors.validationFailed') }).strict()`.
  - **Groups (`group.ts` — all `.strict()`):**
    - `ActiveDrawRoundSchema`: `.strict()` `{ drawId: z.string().min(1), roundNumber: z.number().int().min(1), drawnAt: z.string().datetime() }`.
    - `GroupSummarySchema`: `.strict()` `{ id, name, status: GroupStatusSchema, role: MemberRoleSchema, isParticipating: z.boolean(), memberCount: z.number().int().min(1).max(MAX_GROUP_MEMBERS), exchangeDate: IsoCalendarDateSchema.nullable(), budgetAmount: BudgetAmountSchema.nullable(), budgetCurrency: BudgetCurrencySchema.nullable(), hasActiveAssignment: z.boolean() }`.
    - `ListGroupsResponseSchema`: `.strict()` `{ groups: z.array(GroupSummarySchema) }`.
    - `GroupMemberSchema`: `.strict()` `{ uid, displayName, avatarUrl: HttpsUrlSchema.nullable(), role: MemberRoleSchema, isParticipating: z.boolean(), joinedAt: z.string().datetime() }`.
    - `GroupCurrentUserSchema`: `.strict()` `{ uid, role: MemberRoleSchema, isParticipating: z.boolean() }`.
    - `GroupAdminMetaSchema`: `.strict()` `{ inviteEnabled: z.boolean(), hasActiveToken: z.boolean(), inviteEmailCount: z.number().int().min(0), inviteEmailCap: z.number().int().min(1) }`.
    - `GroupDetailSchema`: `.strict()` `{ id, name, description: z.string().nullable(), status: GroupStatusSchema, preArchiveStatus: PreArchiveGroupStatusSchema.nullable(), budgetAmount: BudgetAmountSchema.nullable(), budgetCurrency: BudgetCurrencySchema.nullable(), exchangeDate: IsoCalendarDateSchema.nullable(), createdAt: z.string().datetime(), updatedAt: z.string().datetime(), currentUser: GroupCurrentUserSchema, members: z.array(GroupMemberSchema), participatingCount: z.number().int().min(0), activeDrawRound: ActiveDrawRoundSchema.nullable(), invite: GroupAdminMetaSchema.nullable() }`.
    - `CreateGroupRequestSchema`: `.strict()` with `name` (trimmed `1..100`), optional `description` (normalized to `null`), optional `budgetAmount` (`BudgetAmountSchema.nullable()`), optional `budgetCurrency` (`BudgetCurrencySchema.nullable()`), optional `exchangeDate` (`IsoCalendarDateSchema.nullable()`), optional `isParticipating` (`z.boolean().default(true)`), plus `.refine(...)` enforcing `validateBudgetPair(input.budgetAmount ?? null, input.budgetCurrency ?? null)` with message `'errors.budgetPairInvalid'`.
    - `CreateGroupResponseSchema`: `.strict()` `{ group: GroupDetailSchema, inviteToken: z.string().min(1), inviteUrl: z.string().url() }`.
    - `UpdateGroupRequestSchema`: `.strict()` with optional `name`, `description`, `budgetAmount`, `budgetCurrency`, `exchangeDate`, requiring at least one defined field (merged-state biconditional budget check runs transactionally in `@ssanta/backend`; if both `budgetAmount` and `budgetCurrency` are supplied in the same payload, `superRefine` also validates `validateBudgetPair` immediately!).
    - `ArchiveGroupResponseSchema`: `.strict()` `{ id, status: z.literal('ARCHIVED'), preArchiveStatus: PreArchiveGroupStatusSchema, updatedAt: z.string().datetime() }`.
    - `UnarchiveGroupResponseSchema`: `.strict()` `{ id, status: PreArchiveGroupStatusSchema, preArchiveStatus: z.null(), updatedAt: z.string().datetime() }`.
    - `DeleteGroupRequestSchema`: `.strict()` `{ confirmDelete: z.literal(true, { errorMap: () => ({ message: 'errors.confirmDeleteRequired' }) }) }`.
  - **Invites (`invite.ts` — all `.strict()`):**
    - `InviteCredentialsSchema`: `.strict()` `{ inviteEnabled: z.boolean(), hasActiveToken: z.boolean(), inviteToken: z.string().min(1).nullable(), inviteUrl: z.string().url().nullable(), inviteEmailCount: z.number().int().min(0), inviteEmailCap: z.number().int().min(1) }`.
    - `InvitePreviewSchema`: `.strict()` `{ groupId, name, organizerDisplayName, budgetAmount: BudgetAmountSchema.nullable(), budgetCurrency: BudgetCurrencySchema.nullable(), exchangeDate: IsoCalendarDateSchema.nullable(), description: z.string().nullable(), status: GroupStatusSchema, inviteEnabled: z.boolean(), alreadyMember: z.boolean(), canJoin: z.boolean() }`.
    - `JoinGroupResponseSchema`: `.strict()` `{ groupId, joined: z.boolean(), alreadyMember: z.boolean() }`.
    - `RotateInviteResponseSchema`: `.strict()` `{ inviteToken: z.string().min(1), inviteUrl: z.string().url(), inviteEnabled: z.boolean(), rotatedAt: z.string().datetime() }`.
    - `RevokeInviteResponseSchema`: `.strict()` `{ groupId, inviteEnabled: z.literal(false), hasActiveToken: z.literal(false) }`.
    - `UpdateInviteSettingsRequestSchema`: `.strict()` `{ inviteEnabled: z.boolean(), confirmRedrawRequired: z.boolean().optional() }`.
    - `UpdateInviteSettingsResponseSchema`: `.strict()` `{ groupId, status: GroupStatusSchema, inviteEnabled: z.boolean(), hasActiveToken: z.boolean(), inviteToken: z.string().min(1).nullable(), inviteUrl: z.string().url().nullable() }`.
  - **Members (`member.ts` — all `.strict()`):**
    - `RemoveMemberRequestSchema`: `.strict()` `{ confirmRedrawRequired: z.boolean().optional() }`.
    - `RemoveMemberResponseSchema`: `.strict()` `{ groupId, removedUid, status: GroupStatusSchema, participatingCount: z.number().int().min(0), removedExclusionsCount: z.number().int().min(0) }`.
    - `UpdateAdminParticipationRequestSchema`: `.strict()` `{ isParticipating: z.boolean(), confirmRedrawRequired: z.boolean().optional() }`.
    - `UpdateAdminParticipationResponseSchema`: `.strict()` `{ groupId, status: GroupStatusSchema, isParticipating: z.boolean(), participatingCount: z.number().int().min(0), removedExclusionsCount: z.number().int().min(0) }`.
- **Typed i18n Bundles (`shared/src/i18n/locales/en.json` & `ru.json`):**
  - Extend both JSON files with 100% matching key trees for `dashboard.*` (retiring placeholder keys once PR 8 replaces `DashboardPlaceholderPage` — keeping old keys until PR 8 removes references so every PR compiles cleanly!), `groups.*`, `invites.*` (including `drawnNotice`), `members.*`, and new `errors.*` keys (`conflict`, `inviteDisabled`, `groupArchived`, `redrawConfirmationRequired`, `adminCannotLeave`, `cannotLeaveAfterDraw`, `cannotRemoveAdmin`, `groupFull`, `budgetPairInvalid`, `budgetAmountInvalid`, `budgetCurrencyInvalid`, `exchangeDateInvalid`, `groupNameInvalid`, `groupDescriptionInvalid`, `confirmDeleteRequired`).

### 3.2 Backend API & Trusted Server Logic (`backend/` — `@ssanta/backend`)

- **Runtime Configuration & Logging (`backend/src/config/`, `backend/.env.example`, `backend/package.json`):**
  - `backend/package.json`: update `"dev"` script to `"tsx watch --env-file-if-exists=.env src/index.ts"` so `npm run dev:backend` loads `backend/.env` automatically.
  - `backend/src/config/env.ts`:
    - Add `DEFAULT_APP_BASE_URL = 'http://localhost:5173'` and `INVITE_CIPHER_KEY_BYTES = 32`.
    - Parse `APP_BASE_URL`: when `NODE_ENV === 'production'`, strictly requires `APP_BASE_URL` to be set with an `https:` origin (no path beyond `/`, no query/hash) — throwing a fail-closed startup error if absent, malformed, or non-HTTPS. In `development` / `test`, defaults to `DEFAULT_APP_BASE_URL` (`'http://localhost:5173'`) and accepts an `http:` or `https:` origin (no path beyond `/`, no query/hash), normalized to `parsed.origin` without trailing slash.
    - Parse `INVITE_TOKEN_ENCRYPTION_KEY`: pure helper `decodeEncryptionKey(raw)` strictly validating either canonical 64-char hex (`/^[0-9a-fA-F]{64}$/`) OR strict RFC 4648 base64 syntax + round-trip normalization check yielding exactly `32` bytes (`Buffer`). A **non-empty invalid** `INVITE_TOKEN_ENCRYPTION_KEY` throws fail-closed in **all** environments. When absent/blank: throws fail-closed in `NODE_ENV === 'production'`, and falls back to a deterministic 32-byte dev key (`usingDevFallbackEncryptionKey: true`) strictly in `development` / `test` so `index.ts` emits a single sanitized `warn` log without logging any key bytes.
  - `backend/.env.example`: document `APP_BASE_URL=http://localhost:5173` and `INVITE_TOKEN_ENCRYPTION_KEY` (with example `openssl rand -hex 32` generation instruction).
  - `backend/src/config/logger.ts`:
    - Add `'inviteTokenEncryptionKey'` and `'INVITE_TOKEN_ENCRYPTION_KEY'` to `SENSITIVE_LOG_FIELDS`.
    - Add `'req.headers.referer'`, `'*.headers.referer'`, and `'headers.referer'` to `SENSITIVE_HEADER_PATHS`.
    - Define `serializers.req(req)` directly inside `createLoggerOptions()` so both `logger` and `loggerInstance` apply it. Because Fastify 5 passes a `FastifyRequest` where the client IP is `req.ip` and socket port is `req.socket?.remotePort`, return `{ method: req.method, url: redactInviteUrl(req.url), hostname: req.hostname, remoteAddress: req.ip ?? req.socket?.remoteAddress, remotePort: req.socket?.remotePort }` (explicitly omitting `headers`). `redactInviteUrl(url)` applies case-insensitive global regexes `/\/api\/v1\/invites\/[^/?#]+/gi` → `/api/v1/invites/[REDACTED]` and `/\/invite\/[^/?#]+/gi` → `/invite/[REDACTED]` so raw invite tokens in URL paths or referers are **never** written to server logs.
- **Error Constructors (`backend/src/application/app-error.ts`):**
  - Add named constructors: `forbiddenError()`, `conflictError(messageKey = 'errors.conflict', details?)`, `inviteDisabledError()`, `groupArchivedError()`, `rateLimitedError(retryAfterSeconds)` (HTTP `429`, `RATE_LIMITED`, `errors.rateLimited`, `{ retryAfterSeconds }`).
  - Update `backend/src/http/error-mapper.ts` to emit `Retry-After: <seconds>` HTTP header whenever `error instanceof AppError && error.code === 'RATE_LIMITED'` and `details.retryAfterSeconds` is present!
- **Ports (`backend/src/ports/` — zero `fastify` / `firebase-admin` / `application/` imports):**
  - `invite-token-cipher.ts`:
    - `InviteTokenCipher`: `{ generateRawToken(): string; hashToken(rawToken: string): string; encryptToken(rawToken: string, groupId: string): string; decryptToken(ciphertext: string, groupId: string): string }`.
  - `rate-limiter.ts`:
    - `RateLimitCheckResult`: `{ allowed: boolean; retryAfterSeconds: number }`.
    - `RateLimiter`: `{ consume(bucketKey: string, limit: number, windowMs: number, now: Date): RateLimitCheckResult }`.
  - `group-repository.ts`:
    - Domain record types (`StoredGroup`, `StoredGroupMember`, `StoredDrawRound`, `GroupDetailRecord`, `FindGroupDetailResult`, `GroupSummaryRecord`, `InvitePreviewRecord`, `JoinGroupResult`, `ArchiveGroupResult`, `UnarchiveGroupResult`, `RotateInviteResult`, `RevokeInviteResult`, `UpdateInviteSettingsResult`, `RemoveMemberResult`, `UpdateAdminParticipationResult`), where `FindGroupDetailResult` is the explicit discriminated union `{ kind: 'ok'; detail: GroupDetailRecord } | { kind: 'not-found' } | { kind: 'forbidden' }` so `404 NOT_FOUND` (missing group) vs `403 FORBIDDEN` (existing group, non-member) is crystal-clear across the port boundary.
    - `GroupRepository` interface with focused methods matching [data-model.md](../../architecture/data-model.md) §7:
      - `listUserGroups(uid: string): Promise<readonly GroupSummaryRecord[]>`
      - `findGroupDetail(groupId: string, callerUid: string): Promise<FindGroupDetailResult>`
      - `createGroup(input: CreateGroupRecordInput): Promise<GroupDetailRecord>`
      - `updateGroup(groupId: string, actorUid: string, patch: UpdateGroupRecordPatch, now: Date): Promise<GroupDetailRecord>`
      - `archiveGroup(groupId: string, actorUid: string, now: Date): Promise<ArchiveGroupResult>`
      - `unarchiveGroup(groupId: string, actorUid: string, now: Date): Promise<UnarchiveGroupResult>`
      - `deleteGroup(groupId: string, actorUid: string): Promise<void>`
      - `findInvitePreviewByTokenHash(tokenHash: string, callerUid: string): Promise<InvitePreviewRecord | null>`
      - `joinGroupByTokenHash(tokenHash: string, member: MemberSnapshotInput, now: Date): Promise<JoinGroupResult>`
      - `getGroupInviteRecord(groupId: string, actorUid: string): Promise<StoredGroupInviteRecord>`
      - `rotateGroupInvite(groupId: string, actorUid: string, nextToken: GeneratedInviteToken, now: Date): Promise<RotateInviteResult>`
      - `revokeGroupInvite(groupId: string, actorUid: string, now: Date): Promise<RevokeInviteResult>`
      - `updateGroupInviteEnabled(groupId: string, actorUid: string, input: UpdateInviteEnabledInput, generateFreshToken: () => GeneratedInviteToken, now: Date): Promise<UpdateInviteSettingsResult>`
      - `leaveGroup(groupId: string, memberUid: string, now: Date): Promise<void>`
      - `removeMember(groupId: string, actorUid: string, targetUid: string, confirmRedrawRequired: boolean, now: Date): Promise<RemoveMemberResult>`
      - `updateAdminParticipation(groupId: string, actorUid: string, isParticipating: boolean, confirmRedrawRequired: boolean, now: Date): Promise<UpdateAdminParticipationResult>`
- **Adapters (`backend/src/adapters/`):**
  - `aes-gcm-invite-token-cipher.ts` (`AesGcmInviteTokenCipher` using Node `node:crypto`):
    - `generateRawToken()`: `randomBytes(INVITE_TOKEN_BYTES).toString('base64url')` (`INVITE_TOKEN_BYTES = 32`).
    - `hashToken(rawToken)`: `createHash('sha256').update(rawToken, 'utf8').digest('hex')`.
    - `encryptToken(rawToken, groupId)`: 12-byte random IV (`AES_GCM_IV_BYTES = 12`), `createCipheriv('aes-256-gcm', key, iv)`, `cipher.setAAD(Buffer.from(groupId, 'utf8'))`, output `v1.${iv.toString('base64')}.${authTag.toString('base64')}.${ciphertext.toString('base64')}`.
    - `decryptToken(payload, groupId)`: strictly validates 4 dot-delimited parts (`version === 'v1'`), exact 12-byte IV & 16-byte tag (`AES_GCM_AUTH_TAG_BYTES = 16`), binds `Buffer.from(groupId, 'utf8')` as AAD, and fails closed (throws generic `Error('Invalid invite token ciphertext')`, never leaking raw key/ciphertext) on any mismatch or tampering.
  - `in-memory-rate-limiter.ts` (`InMemoryRateLimiter`):
    - Tracks sliding-window timestamps per `bucketKey` (`invite-preview:<uid>`, `invite-join:<uid>`) with bounded map eviction (`MAX_RATE_LIMIT_BUCKETS = 10_000`) to prevent unbounded memory growth; when count reaches `limit`, returns `{ allowed: false, retryAfterSeconds }` with clamped `retryAfterSeconds = Math.max(1, Math.ceil(remainingMs / 1000))`.
  - `firestore-group-repository.ts` + cohesive sub-helpers (`firestore-group-mappers.ts`, `firestore-group-invite-member-ops.ts` — keeping every file and function `< 100` physical lines!):
    - Implements all 16 repository methods via `firestore.runTransaction(...)` matching [data-model.md](../../architecture/data-model.md) §7 verbatim:
      - **Read-before-write transaction discipline:** Every Firestore transaction executes all `tx.get(...)` calls before any `tx.set` / `tx.update` / `tx.delete` call (mandatory Cloud Firestore SDK rule!).
      - **Normative formulas & edge-case guarantees:**
        - `listUserGroups`: short-circuits returning `[]` when `memberDocs.length === 0` (avoiding Cloud Firestore `firestore.getAll()` empty-array throw), preserves `joinedAt DESC` ordering, skips missing group docs (concurrent Phase-1 delete race), and computes `hasActiveAssignment = member.isParticipating && (group.status === 'DRAWN' || (group.status === 'ARCHIVED' && group.preArchiveStatus === 'DRAWN'))`.
        - `findGroupDetail`: returns `{ kind: 'not-found' }` when `groups/{groupId}` does not exist, `{ kind: 'forbidden' }` when the group exists but `members/{callerUid}` does not, and `{ kind: 'ok', detail }` otherwise; sorts `members[]` deterministically (Admin first, then `joinedAt ASC`).
        - `activeDrawRound` (`findGroupDetail` AND `updateGroup`): populated **only** when `status === 'DRAWN' || (status === 'ARCHIVED' && preArchiveStatus === 'DRAWN')` by reading `draws/{activeDrawId}` (in the Read Phase of `updateGroup`'s transaction before `tx.update`), and strictly `null` otherwise.
        - `findInvitePreviewByTokenHash`: resolves `organizerDisplayName` from `groups/{groupId}/members/{group.adminUid}.displayNameSnapshot` and computes `canJoin = !alreadyMember && inviteEnabled && (status === 'OPEN' || status === 'REDRAW_REQUIRED') && memberCount < MAX_GROUP_MEMBERS`.
        - **O(1) `participatingCount` calculation:** Because only the Admin can ever have `isParticipating === false`, `removeMember` and `updateAdminParticipation` compute `participatingCount = newMemberCount - (adminMember.isParticipating ? 0 : 1)` via a single `members/{adminUid}` read rather than scanning the entire `members` subcollection.
      - **Shared `invalidateActiveDrawInTransaction` helper:** Given `(tx, groupRef, group, actorUid, now)`, reads `pendingDigests` for `activeDrawId` during the read phase, then transitions `groups/{groupId}.status = 'REDRAW_REQUIRED'`, marks `draws/{activeDrawId}` `status = 'INVALIDATED', invalidatedAt = now`, sets all `PENDING` `wishlistDigests` for `activeDrawId` to `status = 'CANCELLED', updatedAt = now`, and appends `DRAW_INVALIDATED` audit event (`metadata: { previousStatus: 'DRAWN' }`). Reused across `updateGroupInviteEnabled`, `removeMember`, and `updateAdminParticipation` (DRY!).
      - **Shared `appendAuditEventInTransaction` helper:** Writes `groups/{groupId}/auditEvents/{randomUUID()}` with `{ id, groupId, type, actorUid, createdAt, metadata }` (strictly privacy-safe scalars).
      - **Merged-state budget validation in `updateGroup`:** Inside the transaction, merges incoming `budgetAmount`/`budgetCurrency` with persisted `group.budgetAmount`/`group.budgetCurrency` and invokes `@ssanta/shared`'s `validateBudgetPair` — throwing `validationError('errors.budgetPairInvalid')` if mismatched!
      - **Two-phase `deleteGroup`:** Phase 1 transaction verifies `group.adminUid === actorUid`, reads all `groups/{groupId}/members/*`, deletes `inviteTokens/{inviteTokenHash}` (if non-null), deletes every member doc (`<= 100`), and deletes `groups/{groupId}` (`<= 102` writes total). Phase 2 invokes `firestore.recursiveDelete(groupRef)` to purge all remaining nested subcollections (`exclusions`, `wishlists`, `draws/*/assignments`, `qaThreads/*/messages`, `wishlistDigests`, `auditEvents`), logging a sanitized operational error only if Phase 2 encounters a transient failure after Phase 1 already committed.
- **Application Use Cases (`backend/src/application/`):**
  - `group-lifecycle-use-cases.ts`: `listUserGroups`, `getGroupDetail`, `createGroup` (auto-bootstraps caller profile if absent, mints + encrypts invite token, builds `inviteUrl = `${appBaseUrl}/invite/${rawToken}``), `updateGroup`, `archiveGroup`, `unarchiveGroup`, `deleteGroup`.
  - `invite-use-cases.ts`: `getInvitePreview` (enforces `RateLimiter` `30/min`, hashes token, computes `canJoin`), `joinGroupByInvite` (enforces `RateLimiter` `20/min`, auto-bootstraps caller profile if absent, hashes token, delegates atomic join), `getGroupInviteCredentials` (Admin-only, decrypts `inviteTokenCiphertext` with `groupId` AAD), `rotateGroupInvite`, `revokeGroupInvite`, `updateGroupInviteSettings`.
  - `member-use-cases.ts`: `leaveGroup`, `removeGroupMember`, `updateAdminParticipation`.
- **HTTP Transport (`backend/src/http/`):**
  - `groups-route.ts` (7 routes): `GET /groups`, `POST /groups` (`no-store`), `GET /groups/:groupId`, `PATCH /groups/:groupId`, `POST /groups/:groupId/archive`, `POST /groups/:groupId/unarchive`, `DELETE /groups/:groupId` (`204`). Parses `request.params` on all `:groupId` routes via `GroupIdParamsSchema` (failing fast with `400 VALIDATION_ERROR` before invoking use cases or touching Firestore).
  - `invites-route.ts` (6 routes): `GET /invites/:token` (`no-store`), `POST /invites/:token/join` (`201` on new join / `200` on alreadyMember), `GET /groups/:groupId/invite` (`no-store`), `POST /groups/:groupId/invite/rotate` (`no-store`), `DELETE /groups/:groupId/invite`, `PATCH /groups/:groupId/invite` (`no-store`). Parses `request.params` via `InviteTokenParamsSchema` on `/invites/:token*` routes and `GroupIdParamsSchema` on `/groups/:groupId/invite*` routes (failing fast with `400 VALIDATION_ERROR` before invoking use cases or touching Firestore).
  - `members-route.ts` (3 routes): `POST /groups/:groupId/leave` (`204`), `DELETE /groups/:groupId/members/:memberUid`, `PATCH /groups/:groupId/admin-participation`. Parses `request.params` via `GroupIdParamsSchema` on `/leave` and `/admin-participation`, and via `GroupMemberParamsSchema` on `DELETE /groups/:groupId/members/:memberUid` (failing fast with `400 VALIDATION_ERROR` before invoking use cases or touching Firestore).
  - All 16 routes share `preHandler: [requireAuthenticatedUser, requireVerifiedEmail]`.
  - `build-server.ts` & `index.ts`: extend `ServerDependencies` with optional `groupRepository`, `inviteTokenCipher`, and `rateLimiter` (fail-closed stubs if omitted in health-only tests, preserving existing test compatibility; live `FirestoreGroupRepository`, `AesGcmInviteTokenCipher`, and `InMemoryRateLimiter` wired in `index.ts`).

### 3.3 Web Frontend (`web/` — `@ssanta/web`)

- **Adapters (`web/src/adapters/`):**
  - Extract `web/src/adapters/http-client.ts` (shared `ApiClientError`, `API_REQUEST_TIMEOUT_MS`, `authenticatedJsonRequest` & `authenticatedNoContentRequest` supporting `GET`, `POST`, `PATCH`, `DELETE`, Bearer token injection, `Accept-Language`, timeout abort, and `ApiErrorEnvelopeSchema` parsing) so `api-client.ts` (`MeApiClient`) and `groups-client.ts` (`GroupsApiClient`) share one clean transport layer.
  - `web/src/adapters/groups-client.ts`: exports `GroupsApiClient` covering all 16 endpoints, validating every response against its `@ssanta/shared` Zod schema (`ListGroupsResponseSchema`, `CreateGroupResponseSchema`, `GroupDetailSchema`, `ArchiveGroupResponseSchema`, `UnarchiveGroupResponseSchema`, `InvitePreviewSchema`, `JoinGroupResponseSchema`, `InviteCredentialsSchema`, `RotateInviteResponseSchema`, `RevokeInviteResponseSchema`, `UpdateInviteSettingsResponseSchema`, `RemoveMemberResponseSchema`, `UpdateAdminParticipationResponseSchema`).
- **State Layer (`web/src/state/`):**
  - `use-groups-list.ts`: loads `GET /api/v1/groups`, handles loading/loaded/error + `reload()`, cancels stale requests on unmount via `AbortController`.
  - `use-create-group-form.ts`: manages Create Group fields (`name`, `description`, `budgetAmount`, `budgetCurrency`, `exchangeDate`, `isParticipating`), client-side localized validation (reusing `@ssanta/shared` `validateBudgetPair`, `isValidBudgetAmount`, `isValidIsoCalendarDate`), submits `POST /api/v1/groups`, and passes initial `{ inviteToken, inviteUrl }` in React Router navigation state to `/groups/:groupId`.
  - `use-group-detail.ts`: loads `GET /api/v1/groups/:groupId`, manages Admin on-demand invite fetch (`GET /api/v1/groups/:groupId/invite`, hydrated immediately from router navigation state `initialInvite` right after group creation and immediately clearing transient `initialInvite` from `history.state` via `navigate(location.pathname, { replace: true, state: null })` so raw credentials never linger in browser session history), and exposes typed mutations (`updateGroup`, `archiveGroup`, `unarchiveGroup`, `deleteGroup`, `rotateInvite`, `revokeInvite`, `setInviteEnabled`, `leaveGroup`, `removeMember`, `setAdminParticipation`) with per-action busy/error state and automatic state refresh.
  - `use-invite-preview.ts`: strictly invoked only for verified authenticated callers; loads `GET /api/v1/invites/:token`, exposes `joinGroup()` (`POST /api/v1/invites/:token/join`), and surfaces typed status (`loading`, `ready`, `not-found`, `rate-limited`, `error`).
  - `formatters.ts`: pure locale-aware formatters (`formatBudget(amount, currency, locale)` via `Intl.NumberFormat`, `formatExchangeDate(isoDate, locale)` via `Intl.DateTimeFormat(..., { dateStyle: 'medium', timeZone: 'UTC' })` preventing timezone drift, plus `formatIsoTimestamp(isoTimestamp, locale, timeZone?)`).
- **Stateless UI Components (`web/src/ui/` — every component `< 100` lines, zero hardcoded strings, zero `adapters/` imports):**
  - `ConfirmActionDialog.tsx`: reusable accessible confirmation dialog (`role="dialog"`, `aria-modal="true"`, Escape-key close, cancel + confirm buttons with `min-h-12` touch targets and warning/danger variants).
  - `DashboardPage.tsx` (replaces and deletes `DashboardPlaceholderPage.tsx` in PR 8): user greeting, **"Create group"** primary button (`/groups/new`), responsive grid of `GroupSummaryCard` items, empty-state onboarding card when `groups.length === 0`, error/retry state, and `HealthStatusBadge`.
  - `CreateGroupPage.tsx`: clean responsive form for creating a new Secret Santa group with inline localized field errors and budget-pair guidance.
  - `GroupDetailPage.tsx` decomposed into 5 focused subcomponents:
    - `GroupHeaderCard.tsx`: group name, status badge, formatted budget & exchange date, house rules/description, participating count, and `REDRAW_REQUIRED` / `ARCHIVED` banners.
    - `GroupMemberList.tsx`: roster with avatar/initials fallback, role & non-participating organizer badges, Admin **Remove** action (with standard or post-draw `REDRAW_REQUIRED` confirmation), and non-admin **Leave group** button (in `OPEN`) or post-draw guidance (`A-9`).
    - `GroupInviteCard.tsx`: Admin-only card displaying shareable invite link (copy button with copied feedback + selectable read-only input fallback), Enable/Disable toggle (triggering `confirmRedrawRequired` dialog in `DRAWN`), Rotate Link button, Revoke Link button (with confirmation), and a brief M5 note for future optional invite emails.
    - `GroupAdminSettingsPanel.tsx`: Admin-only edit-details form (disabled in `ARCHIVED`) + Admin participation toggle (triggering `confirmRedrawRequired` dialog in `DRAWN` and explaining `A-6` draft wishlist privacy).
    - `GroupDangerZoneCard.tsx`: Admin-only Archive / Unarchive action + Permanently Delete Group action behind an explicit destructive confirmation dialog (`{ confirmDelete: true }`).
  - `InvitePage.tsx`:
    - Unauthenticated state (`A-17`): generic localized card + Sign In / Create Account link to `/auth?returnTo=%2Finvite%2F...` (**zero API calls**).
    - Verified state: redirects immediately to `/groups/:groupId` when `alreadyMember === true`; else renders `InvitePreviewCard` with one-click **Join group** when `canJoin === true`, or when `!canJoin` displays a localized notice following exact **4-branch precedence**: `status === 'ARCHIVED'` (`invites.archivedNotice`) → `status === 'DRAWN'` (`invites.drawnNotice`) → `!inviteEnabled` (`invites.pausedNotice`) → full (`invites.groupFullNotice`), plus clean 404/429 error views.
- **Routing (`web/src/App.tsx` + `web/src/routes/group-routes.tsx` — React Router v8):**
  - Place route wrappers in `web/src/routes/group-routes.tsx` so `App.tsx` stays well under 100 physical lines per function and `web/src/ui/**` remains 100% stateless and zero-adapter-import compliant with `eslint.config.mjs`.
  - Routes:
    - `/auth`, `/verify-email`, `/profile` (unchanged from Feature `002`, with `/verify-email` preserving `?returnTo=` if redirected from `/invite/:token` or `/groups/*`).
    - `/` → Verified-only `DashboardPage`.
    - `/groups/new` → Verified-only `CreateGroupPage`.
    - `/groups/:groupId` → Verified-only `GroupDetailPage`.
    - `/invite/:token` → Publicly reachable route: unauthenticated → generic `InvitePage` prompt (zero API calls); authenticated & unverified → `<Navigate to={verifyTo} replace />`; authenticated & verified → `InvitePage` preview/join flow!
    - `*` → `<Navigate to="/" replace />`.

### 3.4 Firebase Rules, Indexes & Emulator Config (`firebase/`)

- **`firebase/firestore.rules`:** Remains strictly global default-deny (`allow read, write: if false;`) — zero changes needed; `npm run test:rules` continues passing 100%.
- **`firebase/firestore.indexes.json`:** Already contains all indexes needed by Feature `003` ([data-model.md](../../architecture/data-model.md) §5):
  - `COLLECTION_GROUP` composite index on `members` (`uid ASC`, `joinedAt DESC`) for `GET /api/v1/groups`.
  - `COLLECTION` composite index on `wishlistDigests` (`drawId ASC`, `status ASC`) for cancelling `PENDING` digests on Archive and `DRAWN -> REDRAW_REQUIRED` transitions.
  - Built-in single-field index on `exclusions.participantUids` (`array-contains`) for atomic exclusion cleanup on Leave / Remove / Admin opt-out.

### 3.5 Infrastructure & Deployment (`infra/`)

- No breaking Dockerfile or CI changes required. `infra/Dockerfile` already builds `@ssanta/shared` and `@ssanta/backend`.
- Deployment documentation (`backend/.env.example`, `backend/README.md`) documents the two new runtime env vars (`INVITE_TOKEN_ENCRYPTION_KEY` as a Cloud Run secret / VPS env var, and `APP_BASE_URL` pointing to the canonical HTTPS web origin).

## 4. Testing Strategy

- **Unit Tests (`shared/` — Vitest, PR 1):**
  - `isValidIsoCalendarDate`: accepts `2026-12-25`, leap `2024-02-29`; rejects `2026-02-30`, non-leap `2026-02-29`, `2026-13-01`, `2026-00-01`, non-ISO formats.
  - `validateBudgetPair` & `CreateGroupRequestSchema` / `UpdateGroupRequestSchema`: accepts valid pairs and both-null; rejects half-configured budget, `0` / negative / `> MAX_BUDGET_AMOUNT` / `> 2` decimal places, lowercase or 2/4-letter currency codes; trims `name`, normalizes whitespace-only `description` to `null`, rejects empty `UpdateGroupRequestSchema` (`{}`) and `DeleteGroupRequestSchema` with `confirmDelete: false`.
  - `FirestoreDocIdSchema`, `GroupIdParamsSchema`, `GroupMemberParamsSchema`, and `InviteTokenParamsSchema`: accept valid doc IDs and tokens; reject empty/overlong values, `/` (path-segment traversal), `.`, `..`, reserved `__reserved__` (`/^__.*__$/`), whitespace (tokens), and ASCII control characters (`\x00`, `\n`, `\x7F`).
  - `AuditEventTypeSchema` matches [data-model.md](../../architecture/data-model.md) §4.12 enum values verbatim.
  - 1:1 `en.json` / `ru.json` key-parity and non-empty value test.
- **Backend Crypto, Rate-Limiter, Use-Case & HTTP Contract Tests (`backend/` — Vitest + Fastify `inject()`, PRs 2–4):**
  - **Env, Cipher, Logger & RateLimiter Tests (PR 2):** Updates existing production-config fixtures in `backend/tests/env.test.ts` with valid `APP_BASE_URL` and `INVITE_TOKEN_ENCRYPTION_KEY`; adds tests for `decodeEncryptionKey` canonical 64-char hex & strict RFC 4648 base64 round-trip decoding, non-empty invalid `INVITE_TOKEN_ENCRYPTION_KEY` throwing fail-closed in **all** environments, missing/blank key throwing in `NODE_ENV=production` and using deterministic dev fallback in `development`/`test`; `APP_BASE_URL` requiring `https:` origin in `NODE_ENV=production` (fail-closed if missing or `http:`) and defaulting to `http://localhost:5173` in `development`/`test`; AES-256-GCM round-trip, random IV uniqueness, SHA-256 hash determinism, **tampered ciphertext rejection**, and **cross-group AAD transplant rejection** (`encryptToken(tok, 'grp-a')` fails `decryptToken(ct, 'grp-b')`); Pino `createLoggerOptions()` `serializers.req` using Fastify 5 `req.ip` / `req.socket?.remotePort`, redacting case-insensitive `/\/api\/v1\/invites\/[^/?#]+/gi` and `/\/invite\/[^/?#]+/gi`, and omitting `headers`, plus `referer` header redaction; `InMemoryRateLimiter` window enforcement, bucket eviction, and `retryAfterSeconds = Math.max(1, Math.ceil(remainingMs / 1000))` clamping.
  - **Group Lifecycle Contract Tests (PR 3):** All 7 group routes using an in-memory `GroupRepository` fake: unauthenticated (`401`) and unverified (`403 EMAIL_NOT_VERIFIED`) rejections, **path-parameter negative tests** (`foo%2Fbar` URL-encoded `%2F` traversal, `.` / `..`, `__reserved__`, and control characters returning `400 VALIDATION_ERROR` before hitting repository), `POST /groups` (`201`, `Cache-Control: no-store`, initial invite credentials, auto-profile bootstrap), `GET /groups` ordering & `hasActiveAssignment` calculation (including `ARCHIVED` with `preArchiveStatus === 'DRAWN'`), `GET /groups/:groupId` (`invite` present ONLY for Admin, `null` for Member, `activeDrawRound` populated only for `DRAWN` or `ARCHIVED` with `preArchiveStatus === 'DRAWN'`, `403` for non-member via `{ kind: 'forbidden' }`, `404` for missing via `{ kind: 'not-found' }`, zero raw token/assignments), `PATCH /groups/:groupId` merged-state biconditional budget validation, `activeDrawRound` preservation, & `409 GROUP_ARCHIVED`, `archive` / `unarchive` round-trip & invalid-state rejections, `DELETE /groups/:groupId` requiring `{ confirmDelete: true }` & returning `204`.
  - **Invite & Member Contract + Secrecy Negative Tests (PR 4):** All 9 invite & member routes reusing PR 3's in-memory `GroupRepository` + `InMemoryRateLimiter`:
    - **Path-parameter negative tests:** URL-encoded `%2F` (`foo%2Fbar`), `.` / `..`, `__reserved__`, whitespace, and control characters on `:groupId`, `:memberUid`, and `:token` return `400 VALIDATION_ERROR` before invoking use cases or touching Firestore.
    - `GET /invites/:token` (`401` unauthenticated, `403` unverified, `404` unknown/rotated/revoked, `200` preview with `Cache-Control: no-store`, `organizerDisplayName` from Admin member snapshot, and `canJoin` matrix, `429 RATE_LIMITED` + `Retry-After`).
    - `POST /invites/:token/join` (`201` new member, `200` idempotent `alreadyMember`, `409 GROUP_ARCHIVED`, `409 INVITE_DISABLED` when disabled or `DRAWN`, `409 CONFLICT` with `errors.groupFull` at `MAX_GROUP_MEMBERS`, `429 RATE_LIMITED`).
    - `GET /groups/:groupId/invite` (`ADMIN` only, `403` for `MEMBER`, `no-store`, `null` when revoked), `POST /invite/rotate` (invalidates old hash, **preserves `inviteEnabled` when `false` or `DRAWN`**), `DELETE /invite` (revokes hash & disables joining), `PATCH /invite` (disable, re-enable regenerating fresh token from revoked state, re-open in `DRAWN` rejecting missing `confirmRedrawRequired: true` with `409` and transitioning to `REDRAW_REQUIRED` when confirmed).
    - `POST /leave` (`OPEN` member `204`, Admin `409`, `DRAWN`/`REDRAW_REQUIRED` `409`, `ARCHIVED` `409`), `DELETE /members/:uid` (Admin-only, self-removal `400`, missing `404`, `DRAWN` confirmation gate, `REDRAW_REQUIRED` transition), `PATCH /admin-participation` (idempotent no-op, `DRAWN` confirmation gate, `true -> false` exclusion cleanup).
    - **Log Redaction Negative Test (PR 4):** Captures live Pino output during `POST /groups`, `GET /invites/:token` (including a `Referer: https://app.example/invite/<rawToken>` header), `POST /invites/:token/join`, `GET /groups/:groupId/invite`, and `POST /groups/:groupId/invite/rotate` and asserts **zero occurrences** of raw invite tokens, invite URLs, encryption keys, or user emails in any log line!
- **Firestore Repository Transaction Tests (`backend/` — Vitest with deterministic fake Firestore, PRs 5–6):**
  - **PR 5 (Group Lifecycle Repo):** Verifies read-before-write transaction ordering, `listUserGroups` empty-result short-circuit (no empty `getAll()` call), `joinedAt DESC` ordering, missing group skip on concurrent delete, `hasActiveAssignment` formula, `findGroupDetail` `{ kind: 'ok' | 'not-found' | 'forbidden' }` & deterministic `members[]` sorting (Admin first, `joinedAt ASC`), `activeDrawRound` read in `findGroupDetail` and `updateGroup` Read Phase, merged-state budget validation, Archive `PENDING` digest cancellation, Unarchive restoration, and two-phase `deleteGroup`.
  - **PR 6 (Invite & Member Repo):** Verifies atomic `memberCount` increment/decrement, O(1) `participatingCount` via single `members/{adminUid}` read, `inviteTokens` old-hash deletion + new-hash creation, `organizerDisplayName` snapshot lookup & `canJoin` formula, atomic exclusion & wishlist cleanup on leave/remove, Admin `wishlists/{adminUid}` preservation on `isParticipating: false` (`A-6`), and `DRAWN -> REDRAW_REQUIRED` draw invalidation + `PENDING` `wishlistDigests` cancellation + `DRAW_INVALIDATED` audit event.
- **Firebase Security Rules Tests (`firebase/` — Vitest + Emulator Suite):**
  - `npm run test:rules` verifies 100% default-deny across all 12 collections and `collectionGroup` queries.
- **Web Component, State & Routing Tests (`web/` — Vitest + React Testing Library + `MemoryRouter`, PRs 7–11):**
  - **PR 7:** `http-client.ts`, `GroupsApiClient` request/response/error parsing across all 16 endpoints, and `formatters.ts` (`en`/`ru` currency formatting + UTC calendar date safety).
  - **PR 8:** `DashboardPage` (loading, empty state, populated group cards, error/retry), `CreateGroupPage` (validation including biconditional budget & invalid date, submission navigating to `/groups/:groupId` with transient `initialInvite`), and coordinated update to `web/tests/BootstrapShell.test.tsx` (injecting a mock `groupsApiClient` and updating assertions when retiring `DashboardPlaceholderPage.tsx`).
  - **PR 9 (`web/tests/GroupDetailComponents.test.tsx`):** Focused unit tests for `useGroupDetail` (`history.state` scrubbing immediately after `initialInvite` hydration, role-gated invite fetch), `ConfirmActionDialog` (keyboard `Escape`, confirm/cancel, disabled busy state), and `GroupMemberList` (Admin vs. Member action visibility, pre-draw Leave vs. post-draw guidance, Admin Remove action).
  - **PR 10 (`web/tests/GroupDetailPage.test.tsx`):** Focused tests for `GroupInviteCard` (copy clipboard + read-only fallback, toggle/regenerate/rotate/revoke), `GroupAdminSettingsPanel` (metadata editing & Admin participation toggle including `A-6` note & post-draw confirmation), `GroupDangerZoneCard`, and `GroupDetailPage` across Admin vs. Member roles and `OPEN`/`DRAWN`/`REDRAW_REQUIRED`/`ARCHIVED` states (Archive/Unarchive/Delete/Leave confirmation flows).
  - **PR 11:** `InvitePage` — **dedicated `A-17` secrecy test** asserting that visiting `/invite/secret-token` while unauthenticated renders ONLY the generic localized sign-in prompt and invokes `getInvitePreview` **0 times**, unverified users redirect to `/verify-email?returnTo=%2Finvite%2Fsecret-token`, verified already-members redirect directly to `/groups/:groupId`, verified new visitors preview & join cleanly, and all 4 `!canJoin` notice branches (`ARCHIVED` → `DRAWN` → `!inviteEnabled` → full) plus 404/429 states render accurate localized feedback in both `en` and `ru`.

## 5. Planned Commit Stack & Stacked PR Plan

Every PR is sized strictly under the **750-line** hand-written additions + deletions cap, ships with self-contained automated tests (`AGENTS.md` §1.3), compiles cleanly, lints cleanly, and passes full CI independently across a **12-PR stack** (`master <- PR 1 <- PR 2a <- PR 2b <- PR 3 <- ... <- PR 11`, splitting the original PR 2 into PR 2a and PR 2b so every PR stays strictly under 750 lines):

### PR 1 — `feat/003-pr1-shared-group-invite-contracts` *(Base: `master` · Est. ~570 hand-written lines)*
1. `feat(shared): add group, member, invite, and audit constants, .strict() DTO and path-parameter Zod schemas (FirestoreDocIdSchema, GroupIdParamsSchema, GroupMemberParamsSchema, InviteTokenParamsSchema), and biconditional/date validators`
2. `feat(shared): add synchronized en and ru i18n bundles for groups, invites, members, dashboard, and errors`
3. `test(shared): add unit tests for group/invite/member DTOs, strict path-parameter schemas (/, ., .., __reserved__, control chars, whitespace), calendar date and budget validation, and i18n parity`
4. `docs(shared): update shared README and architecture docs for Feature 003 contracts`

*PR 1 Verification Gate:* `npm run format:check && npm run build && npm run lint && npm run typecheck && npm test`.

### PR 2a — `feat/003-pr2a-backend-config-logging-errors` *(Base: `feat/003-pr1-shared-group-invite-contracts`)*
1. `feat(backend): add fail-closed prod INVITE_TOKEN_ENCRYPTION_KEY and APP_BASE_URL config, dev --env-file loading, .env.example, and Fastify 5 serializers.req URL + referer log redaction`
2. `feat(backend): add AppError helpers and Retry-After mapping`
3. `test(backend): update existing production-config fixtures in backend/tests/env.test.ts with valid APP_BASE_URL and INVITE_TOKEN_ENCRYPTION_KEY, and add fail-closed env, strict key decoding, log redaction, and error-mapper unit tests`

*PR 2a Verification Gate:* `npm run format:check && npm run build && npm run lint && npm run typecheck && npm test`.

### PR 2b — `feat/003-pr2b-backend-ports-crypto-ratelimit` *(Base: `feat/003-pr2a-backend-config-logging-errors`)*
1. `feat(backend): add InviteTokenCipher, RateLimiter, and GroupRepository ports`
2. `feat(backend): add AesGcmInviteTokenCipher (aes-gcm-invite-token-cipher.ts) and InMemoryRateLimiter adapters`
3. `test(backend): add AES-256-GCM AAD cipher and rate-limiter unit tests`

*PR 2b Verification Gate:* `npm run format:check && npm run build && npm run lint && npm run typecheck && npm test`.

### PR 3 — `feat/003-pr3-backend-groups-lifecycle-api` *(Base: `feat/003-pr2b-backend-ports-crypto-ratelimit` · Est. ~620 hand-written lines)*
1. `feat(backend): add 7 group lifecycle use cases, groups-route.ts (with GroupIdParamsSchema path validation), and optional build-server.ts DI`
2. `test(backend): add in-memory fake GroupRepository and Fastify inject contract tests for all 7 group lifecycle routes (including %2F, ., .., __reserved__, and control-char path-param 400 VALIDATION_ERROR tests)`

*PR 3 Verification Gate:* `npm run format:check && npm run build && npm run lint && npm run typecheck && npm test`.

### PR 4 — `feat/003-pr4-backend-invites-and-members-api` *(Base: `feat/003-pr3-backend-groups-lifecycle-api` · Est. ~660 hand-written lines)*
1. `feat(backend): add 9 invite and member use cases plus invites-route.ts and members-route.ts (with GroupIdParamsSchema, GroupMemberParamsSchema, and InviteTokenParamsSchema path validation)`
2. `test(backend): add invite, member, path-param negative (%2F, ., .., __reserved__, whitespace, control chars), rate-limit, secrecy negative, and live Pino zero-token-leak log tests reusing fake GroupRepository`

*PR 4 Verification Gate:* `npm run format:check && npm run build && npm run lint && npm run typecheck && npm test`.

### PR 5 — `feat/003-pr5-backend-firestore-groups-repo` *(Base: `feat/003-pr4-backend-invites-and-members-api` · Est. ~580 hand-written lines)*
1. `feat(backend): add FirestoreGroupRepository mappers and 7 transactional group lifecycle methods (including two-phase deleteGroup and empty getAll guard)`
2. `test(backend): add deterministic fake Firestore harness and group lifecycle transaction tests`

*PR 5 Verification Gate:* `npm run format:check && npm run build && npm run lint && npm run typecheck && npm test`.

### PR 6 — `feat/003-pr6-backend-firestore-invites-members` *(Base: `feat/003-pr5-backend-firestore-groups-repo` · Est. ~620 hand-written lines)*
1. `feat(backend): add FirestoreGroupRepository 9 transactional invite and member operations (DRAWN -> REDRAW_REQUIRED, digest cancellation, exclusion/wishlist cleanup, A-6 preservation, O(1) participatingCount)`
2. `feat(backend): wire live FirestoreGroupRepository, AesGcmInviteTokenCipher, and InMemoryRateLimiter in index.ts`
3. `test(backend): add Firestore invite and member transactional, invalidation, and cleanup tests`
4. `docs(backend): update backend README and architecture docs for groups, invites, and encryption config`

*PR 6 Verification Gate:* `npm run format:check && npm run build && npm run lint && npm run typecheck && npm test && npm run test:rules`.

### PR 7 — `feat/003-pr7-web-groups-client-and-formatters` *(Base: `feat/003-pr6-backend-firestore-invites-members` · Est. ~480 hand-written lines)*
1. `feat(web): extract shared authenticated http-client.ts, refactor api-client.ts, and add 16-endpoint groups-client.ts and locale formatters.ts`
2. `test(web): add http-client, GroupsApiClient, and locale budget/UTC calendar date formatter unit tests`

*PR 7 Verification Gate:* `npm run format:check && npm run build && npm run lint && npm run typecheck && npm test`.

### PR 8 — `feat/003-pr8-web-dashboard-and-create-group` *(Base: `feat/003-pr7-web-groups-client-and-formatters` · Est. ~600 hand-written lines)*
1. `feat(web): add use-groups-list.ts, use-create-group-form.ts, DashboardPage and GroupSummaryCard (retiring DashboardPlaceholderPage), CreateGroupPage, routes/group-routes.tsx, and /groups/new route`
2. `test(web): add DashboardPage and CreateGroupPage component/validation tests, and update web/tests/BootstrapShell.test.tsx to inject mock groupsApiClient and update assertions after retiring DashboardPlaceholderPage.tsx`

*PR 8 Verification Gate:* `npm run format:check && npm run build && npm run lint && npm run typecheck && npm test`.

### PR 9 — `feat/003-pr9-web-group-detail-components` *(Base: `feat/003-pr8-web-dashboard-and-create-group` · Est. ~560 hand-written lines)*
1. `feat(web): add use-group-detail.ts (clearing history.state after initialInvite hydration), ConfirmActionDialog, GroupHeaderCard, and GroupMemberList`
2. `test(web): add focused unit tests (web/tests/GroupDetailComponents.test.tsx) covering useGroupDetail (history.state scrubbing after initialInvite, role-gated invite fetch), ConfirmActionDialog (Escape, confirm/cancel, disabled busy state), and GroupMemberList (Admin vs Member action visibility)`

*PR 9 Verification Gate:* `npm run format:check && npm run build && npm run lint && npm run typecheck && npm test`.

### PR 10 — `feat/003-pr10-web-group-detail-page-and-tests` *(Base: `feat/003-pr9-web-group-detail-components` · Est. ~660 hand-written lines)*
1. `feat(web): add GroupInviteCard, GroupAdminSettingsPanel, GroupDangerZoneCard, GroupDetailPage, and /groups/:groupId wiring in web/src/routes/group-routes.tsx and web/src/App.tsx`
2. `test(web): add focused tests (web/tests/GroupDetailPage.test.tsx) covering GroupInviteCard (copy clipboard + fallback, toggle/regenerate/rotate/revoke), Admin settings/participation toggle, Archive/Delete/Leave confirmation flows, and DRAWN/REDRAW_REQUIRED/ARCHIVED states`

*PR 10 Verification Gate:* `npm run format:check && npm run build && npm run lint && npm run typecheck && npm test`.

### PR 11 — `feat/003-pr11-web-invite-flow-and-docs` *(Base: `feat/003-pr10-web-group-detail-page-and-tests` · Est. ~540 hand-written lines)*
1. `feat(web): add use-invite-preview.ts, InvitePage (A-17 zero-API-call unauthenticated prompt + 4-branch !canJoin notices + join flow), and /invite/:token route`
2. `test(web): add InvitePage A-17 zero-leak unauthenticated, unverified redirect, idempotent already-member, 4-branch !canJoin, and join flow tests`
3. `docs(web): update web README and architecture docs, add Feature 003 completion changelog, and mark Feature 003 Implemented`

*PR 11 Verification Gate:* Full monorepo verification (`format:check`, `build`, `lint`, `typecheck`, `test`, `test:rules`, `docker build -f infra/Dockerfile .`).

## 6. Risks & Open Questions

- **Path-Embedded & Referer Invite Token Logging (`GET/POST /api/v1/invites/:token`):** Standard Fastify request logging emits `req.url` and headers (including `Referer`), which would expose raw invite tokens in server logs.
  - *Mitigation:* Define Pino's `serializers.req(req)` directly inside `createLoggerOptions()` in `backend/src/config/logger.ts` returning `{ method: req.method, url: redactInviteUrl(req.url), hostname: req.hostname, remoteAddress: req.ip ?? req.socket?.remoteAddress, remotePort: req.socket?.remotePort }` (omitting `headers`) while redacting both `/\/api\/v1\/invites\/[^/?#]+/gi` and `/\/invite\/[^/?#]+/gi`, add `referer` paths to `SENSITIVE_HEADER_PATHS`, and verify with unit tests in PR 2 and an automated live log-capture test in PR 4.
- **Firestore Transaction Read-Before-Write Ordering:** Cloud Firestore transactions throw an error if any `tx.get(...)` runs after a `tx.set` / `tx.update` / `tx.delete`.
  - *Mitigation:* Structure every transaction helper in `FirestoreGroupRepository` into explicit `Read Phase` → `Validate Phase` → `Write Phase` steps, and enforce read-before-write ordering in the deterministic fake Firestore test harness in PRs 5–6 so violations fail unit tests immediately!
- **Key Rotation & Local Dev Restarts for `INVITE_TOKEN_ENCRYPTION_KEY`:** If a local developer forgets to set `INVITE_TOKEN_ENCRYPTION_KEY` in `backend/.env` and an ephemeral key were generated on every `tsx watch` reload, previously created emulator groups would fail decryption.
  - *Mitigation:* Require an explicit 32-byte `INVITE_TOKEN_ENCRYPTION_KEY` strictly in `NODE_ENV=production` (fail-closed), fail closed in all environments if a non-empty malformed value is provided, and use a deterministic non-production fallback with a sanitized startup warning strictly when absent/blank in `development`/`test`. Versioned ciphertext (`v1.<iv>.<tag>.<ct>`) keeps future production key rotation clean.
- **Timezone Drift on `exchangeDate` (`YYYY-MM-DD`):** Formatting date-only strings in the browser's local timezone can shift the displayed date by one day in negative UTC offsets.
  - *Mitigation:* Format `exchangeDate` strictly in `timeZone: 'UTC'` from `${exchangeDate}T00:00:00.000Z` in `web/src/state/formatters.ts` and cover UTC-offset safety in unit tests.
- **`DELETE` Requests With Empty vs. JSON Bodies in Fastify:** Fastify rejects `DELETE` requests carrying `Content-Type: application/json` with a zero-byte body.
  - *Mitigation:* `web/` sends `Content-Type: application/json` only when a request body is present (`DELETE /groups/:groupId` always sends `{ confirmDelete: true }`; `DELETE /groups/:groupId/members/:memberUid` sends `{ confirmRedrawRequired }` JSON body), and `backend/` parses `request.body === undefined ? {} : request.body` on optional-body endpoints (`archive`, `unarchive`, `rotate`, `revoke`, `join`, `leave`, `removeMember`) so omitted bodies default cleanly while explicit JSON `null` fails fast with `400 VALIDATION_ERROR`.
- **PR Size Discipline Across Backend & Web Slices:** Keeping every PR under 750 hand-written source + test lines with self-contained tests prevents oversized review diffs and satisfies `AGENTS.md` §1.3.
  - *Mitigation:* The plan splits Feature `003` into 12 focused, independently green, test-backed PRs (every single PR strictly under 750 additions + deletions), separating shared contracts (PR 1), backend config/logging/errors (PR 2a), ports/crypto/rate-limiter (PR 2b), lifecycle API (PR 3), invite/member API (PR 4), Firestore lifecycle repo (PR 5), Firestore invite/member repo (PR 6), web client/formatters (PR 7), dashboard/create (PR 8), group detail core components + tests (PR 9), group detail admin/invite cards, page & tests (PR 10), and invite flow/docs (PR 11).
