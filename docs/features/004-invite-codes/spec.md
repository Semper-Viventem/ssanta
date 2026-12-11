# Feature Specification: 004 — Short Human-Typeable Invite Codes & Join-by-Code Flow

- **Status:** Implemented
- **Related Product Requirements:** `PR-2`, `PR-3`, `A-3`, `A-12`, `A-17` (from [docs/product/requirements.md](../../product/requirements.md))
- **Target Milestone:** `M2` *(Extension to Milestone M2, stacked directly on Feature `003` Groups, Member Controls & Shareable Invite Links)*
- **Technical Plan:** [plan.md](plan.md)

## 1. Problem Statement & User Value

With Feature `003` complete, organizers can create private **Secret Santa (`ssanta`)** groups and share unguessable 256-bit invite URLs (`/invite/:token`). However, in real-world family, friend, and office exchanges, participants frequently communicate across devices or channels where pasting or clicking a long URL is awkward:

- Reading an invite out loud in a room, during a video call, or from a printed party flyer or office whiteboard.
- Typing an invite on a phone when the organizer shared it on a desktop screen (or vice versa).
- Chat apps that wrap, truncate, or strip long URLs.

Adding **Short Human-Typeable Invite Codes** (such as `K9M4-X7P2`) alongside existing shareable invite URLs extends Milestone `M2` with a fast, frictionless way to join a private exchange without weakening privacy, access control, or simplicity:

- **Effortless Cross-Device Joining (`PR-2`):** Every new group automatically receives both a shareable invite URL and an 8-character, case-insensitive, unambiguous short code formatted as `XXXX-XXXX`. Verified participants can click **"Join with code"** directly from the Dashboard, type the code (with or without dashes or spaces, in any case), preview the group, and join in one click.
- **Forgiving Paste Support:** If a participant pastes a full `/invite/<token>` link into the Join-by-Code input by mistake, the web client detects it cleanly and routes directly to `/invite/<token>` instead of rejecting the input.
- **Unified Admin Lifecycle Control (`PR-2`, `PR-3`, `A-3`):** Invite codes share the exact same lifecycle as shareable invite links. Pausing, re-enabling, rotating, revoking, archiving, or deleting a group applies atomically to both the link and the short code — zero duplicate toggles or inconsistent states.
- **Privacy-First, Ad-Free & Tracking-Free (`A-12`, `A-17`):** Join-by-code endpoints strictly require an authenticated, email-verified account, accept codes only in `POST` JSON request bodies (keeping codes out of URLs, browser history, and `Referer` headers), enforce stricter 10-minute sliding-window rate limits, store only hashed indexes and domain-separated AES-256-GCM ciphertexts behind default-deny Firestore Security Rules, and introduce zero ads or tracking.

## 2. User Stories

- As a **group admin**, I want my group to automatically have a short, easy-to-read invite code (e.g., `K9M4-X7P2`) alongside the shareable link, with its own **Copy code** button, so that I can read it aloud or send it quickly in any chat.
- As a **group admin**, I want pausing, re-enabling, rotating, or revoking my group's invite to apply atomically to both the link and the short code so that I have one simple control surface and can immediately invalidate a leaked code.
- As a **signed-in, verified participant**, I want a **"Join with code"** button on my Dashboard that opens a dedicated `/join` page where I can type a short invite code (regardless of letter case, hyphens, or surrounding spaces), preview the group details, and join with one click — or jump straight into the group if I am already a member.
- As a **signed-in, verified participant**, if I accidentally paste a full invite link into the Join-by-Code box, I want the app to recognize it and take me straight to the link's invite preview instead of showing a confusing format error.
- As a **group admin of an existing group created before Feature `004`**, I want my existing invite link to keep working seamlessly and to see clear guidance that rotating the invite generates a short code alongside the new link.

## 3. Functional Requirements & Acceptance Criteria

- [x] **AC-1 (Shared Invite Code Format, Normalization, Schemas & `en`/`ru` i18n Parity):**
  - `@ssanta/shared` exports named constants: `INVITE_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ'` (30 unambiguous characters excluding `0`, `1`, `I`, `L`, `O`, `U` to prevent visual confusion and accidental offensive words, yielding $30^8 = 656.1 \times 10^9$ combinations / ~39.26 bits of entropy), `INVITE_CODE_LENGTH = 8`, `INVITE_CODE_SEGMENT_LENGTH = 4`, `INVITE_CODE_SEPARATOR = '-'`, `MAX_INVITE_CODE_INPUT_LENGTH = 32`, `MAX_INVITE_CODE_GENERATION_ATTEMPTS = 5`, `INVITE_CODE_PREVIEW_RATE_LIMIT_MAX = 10`, `INVITE_CODE_PREVIEW_RATE_LIMIT_WINDOW_MS = 600_000`, `INVITE_CODE_JOIN_RATE_LIMIT_MAX = 5`, `INVITE_CODE_JOIN_RATE_LIMIT_WINDOW_MS = 600_000`, `INVITES_CODE_PREVIEW_ENDPOINT_PATH = '/api/v1/invites/code/preview'`, `INVITES_CODE_JOIN_ENDPOINT_PATH = '/api/v1/invites/code/join'`, and `FIRESTORE_COLLECTIONS.inviteCodes = 'inviteCodes'`.
  - Pure helper `normalizeInviteCode(raw: string): string | null` trims input, removes whitespace (`\s+`) and hyphens (`-`), uppercases ASCII letters, and validates exact length `8` with every character present in `INVITE_CODE_ALPHABET`; returns the canonical 8-character uppercase string (`XXXXXXXX`) or `null`.
  - Pure helper `formatInviteCode(canonical: string): string` formats a valid 8-character canonical string as `XXXX-XXXX` (e.g., `K9M4X7P2` -> `K9M4-X7P2`).
  - `.strict()` `InviteCodeRequestSchema` validates `{ code }` (trimmed `1..32` chars, zero ASCII control characters, valid via `normalizeInviteCode`). When parsed with `InviteCodeRequestSchema.safeParse(input)`, failures on `code` emit `400 VALIDATION_ERROR` with top-level `messageKey: 'errors.invalidInviteCode'` and `details: { fields: [{ path: 'code', messageKey: 'errors.invalidInviteCode' }] }`, whereas `.strict()` unrecognized extra keys emit `400 VALIDATION_ERROR` with top-level `messageKey: 'errors.validationFailed'` (matching all other `.strict()` endpoints).
  - Admin invite/group DTO schemas are extended with `inviteCode`: `CreateGroupResponseSchema.inviteCode` and `RotateInviteResponseSchema.inviteCode` are **non-null `InviteCodeSchema`** (`string`, formatted `XXXX-XXXX`); ONLY `InviteCredentialsSchema.inviteCode` and `UpdateInviteSettingsResponseSchema.inviteCode` are `InviteCodeSchema.nullable()` (`string | null`). `RevokeInviteResponseSchema` remains unchanged.
  - `en.json` and `ru.json` maintain 1:1 key parity covering all new `dashboard.*`, `invites.*`, `joinByCode.*`, and `errors.invalidInviteCode` keys as well as refreshed existing link+code copy (§6).
- [x] **AC-2 (Domain-Separated Ciphertext, Hashed Index & Collision-Safe Atomic Generation):**
  - `@ssanta/backend` generates invite codes uniformly using CSPRNG (`crypto.randomInt(0, INVITE_CODE_ALPHABET.length)`), computes `codeHash = SHA-256(canonicalCode)`, and encrypts `canonicalCode` with AES-256-GCM (`v1.<ivB64>.<tagB64>.<ctB64>`) using domain-separated Additional Authenticated Data **`${groupId}:invite-code`** so invite-code ciphertexts can never be transplanted across groups OR swapped with invite-token ciphertexts (`groupId` AAD).
  - On group creation (`POST /api/v1/groups`), invite rotation (`POST /api/v1/groups/:groupId/invite/rotate`), and re-enabling after revoke (`PATCH /api/v1/groups/:groupId/invite`), the backend checks `tx.get(inviteCodes/{codeHash})` during the Firestore transaction Read Phase; if a collision exists, it retries with a freshly generated candidate up to `MAX_INVITE_CODE_GENERATION_ATTEMPTS = 5` times, failing closed with `500 INTERNAL_ERROR` if all attempts collide.
  - `inviteCodes/{codeHash}` stores `{ groupId, createdAt }`; `groups/{groupId}` stores server-only `inviteCodeHash` and `inviteCodeCiphertext`. Raw invite codes are never stored in plaintext in Firestore or written to logs.
- [x] **AC-3 (Shared Invite Lifecycle Across Link & Code + Legacy Backward Compatibility):**
  - **Create (`POST /api/v1/groups`):** Atomically creates both `inviteTokens/{tokenHash}` and `inviteCodes/{codeHash}` and returns formatted `inviteCode` (`XXXX-XXXX`) alongside `inviteToken` and `inviteUrl` (`Cache-Control: no-store`).
  - **Retrieve (`GET /api/v1/groups/:groupId/invite`):** Decrypts `inviteCodeCiphertext` (when non-null) using `${groupId}:invite-code` AAD and returns formatted `inviteCode` (`XXXX-XXXX`), or `null` when revoked or on a legacy pre-Feature-004 group (`Cache-Control: no-store`).
  - **Pause (`PATCH /api/v1/groups/:groupId/invite { inviteEnabled: false }`):** Pauses both link and code without deleting or rotating either (`inviteCode: null`, `hasActiveToken: true` in response; Admin UI preserves displayed link and code).
  - **Re-Enable After Pause (`inviteEnabled: true` while `hasActiveToken: true`):** Re-enables both link and code without rotating (`inviteCode: null` in response).
  - **Re-Enable After Revoke (`inviteEnabled: true` while revoked):** Atomically generates both a fresh `inviteToken` and a fresh `inviteCode`, returning formatted `inviteCode` alongside `inviteToken` and `inviteUrl` (`Cache-Control: no-store`).
  - **Rotate (`POST /api/v1/groups/:groupId/invite/rotate`):** Atomically deletes old `inviteTokens/{oldTokenHash}` and old `inviteCodes/{oldCodeHash}` (when non-null), mints a strictly distinct invite code (rejecting any same-code candidate as a collision), creates both new lookup docs, updates hashes and ciphertexts, preserves `inviteEnabled` unchanged, and returns non-null formatted `inviteCode` (`Cache-Control: no-store`). The old code immediately returns `404 NOT_FOUND`.
  - **Revoke (`DELETE /api/v1/groups/:groupId/invite`):** Atomically deletes both `inviteTokens/{oldTokenHash}` and `inviteCodes/{oldCodeHash}` (when non-null), clears `inviteTokenHash`, `inviteTokenCiphertext`, `inviteCodeHash`, `inviteCodeCiphertext` to `null`, sets `inviteEnabled: false`, and preserves `group.status`. The revoked code immediately returns `404 NOT_FOUND`.
  - **Permanent Delete (`DELETE /api/v1/groups/:groupId`):** Phase 1 atomically deletes both `inviteTokens/{tokenHash}` and `inviteCodes/{codeHash}` (when non-null) alongside members and the group document.
  - **Legacy Pre-Feature-004 Groups:** Existing `groups/{groupId}` documents lacking `inviteCodeHash` and `inviteCodeCiphertext` parse cleanly with both fields defaulted to `null`, keep link joining working unchanged, and receive a short code upon the next invite rotation or revoke-and-re-enable.
- [x] **AC-4 (Authenticated & Verified Code Preview and Join Endpoints + Stricter Rate Limits):**
  - `POST /api/v1/invites/code/preview` (`200 OK`, `Cache-Control: no-store`): requires valid Firebase ID token (`401 UNAUTHENTICATED`) AND `email_verified === true` (`403 EMAIL_NOT_VERIFIED`), enforces sliding-window rate limit **`10` requests / `10` minutes (`600_000` ms)** per UID (`invite-code-preview:<uid>`, returning `429 RATE_LIMITED` + clamped `Retry-After >= 1` + `{ retryAfterSeconds }`), validates `{ code }` via `InviteCodeRequestSchema.safeParse(input)` (failures on `code` emit `400 VALIDATION_ERROR` with top-level `messageKey: 'errors.invalidInviteCode'` and `details: { fields: [{ path: 'code', messageKey: 'errors.invalidInviteCode' }] }`; `.strict()` unrecognized extra keys emit `400 VALIDATION_ERROR` with top-level `messageKey: 'errors.validationFailed'`), hashes the canonical code, resolves `inviteCodes/{codeHash}` with mandatory `group.inviteCodeHash === codeHash` cross-check, and returns standard `InvitePreview` (or `404 NOT_FOUND` with `errors.invalidInvite` on unknown, rotated, revoked, or stale codes).
  - `POST /api/v1/invites/code/join` (`201 Created` on new join / `200 OK` on idempotent already-member, `Cache-Control: private, no-cache`): requires valid Firebase ID token AND `email_verified === true`, enforces sliding-window rate limit **`5` requests / `10` minutes (`600_000` ms)** per UID (`invite-code-join:<uid>`, returning `429 RATE_LIMITED` + clamped `Retry-After >= 1`), validates `{ code }` via `InviteCodeRequestSchema.safeParse(input)` with the exact same `400 VALIDATION_ERROR` mapping (`errors.invalidInviteCode` for `code` failures; `errors.validationFailed` for unrecognized extra keys), auto-bootstraps user profile if needed, atomically joins via `inviteCodes/{codeHash}` + `group.inviteCodeHash === codeHash` cross-check with identical conflict/capacity semantics (`404 NOT_FOUND` with `errors.invalidInvite`, `409 GROUP_ARCHIVED`, `409 INVITE_DISABLED`, `409 CONFLICT` with `errors.groupFull`), and returns standard `JoinGroupResponse`.
- [x] **AC-5 (Firestore Default-Deny Security Rules Coverage):**
  - `firebase/firestore.rules` remains 100% global default-deny (`allow read, write: if false;`).
  - `firebase/tests/firestore.rules.test.ts` adds `FIRESTORE_COLLECTIONS.inviteCodes` to the canonical collection fixtures and verifies that all 4 actor profiles (unauthenticated, group admin, participating member, non-member) are denied `get`, `list`, `create`, `update`, and `delete` on `inviteCodes`.
- [x] **AC-6 (Web Admin Invite Card, Dashboard CTA & Join-by-Code Flow `/join`):**
  - **`GroupInviteCard`:** Displays both the shareable invite URL (`Copy link`) and the formatted short invite code (`XXXX-XXXX`) with its own **Copy code** button, clipboard fallback selection, and localized copied/fallback status feedback. Transient `initialInvite` handoff from `CreateGroupRoute` includes `inviteCode` and is still immediately scrubbed from `history.state`. For legacy groups where `hasActiveToken === true` and `inviteCode === null`, hides the code input cleanly and renders a concise localized hint suggesting link rotation to generate a code.
  - **`DashboardPage`:** Renders a secondary **"Join with code"** CTA button next to **"Create group"** (and in the zero-groups empty state) linking to `/join`.
  - **Join-by-Code (`/join`):** Protected behind verified auth (`A-17`: unauthenticated visitors redirect to `/auth?returnTo=%2Fjoin`; unverified users redirect to `/verify-email?returnTo=%2Fjoin`; zero unauthenticated API calls). Accepts short codes case-insensitively with or without hyphens/spaces, strictly detects pasted invite links via `extractInviteTokenFromInput` (accepting only relative paths `/invite/<seg>` or `invite/<seg>` with optional single trailing `/` and query/hash stripped, or `http:`/`https:` URLs matching `/invite/<seg>` with optional single trailing `/`; rejecting `javascript:`, `data:`, protocol-relative `//host/...`, and extra path segments `/invite/a/b`; wrapping `decodeURIComponent` in `try/catch` to return `null` on `URIError`; rejecting decoded `.`, `..`, `/`, and `\`; validating the decoded token with `InviteTokenParamsSchema`; and navigating strictly to the internal route `` `/invite/${encodeURIComponent(token)}` ``), previews valid codes via `POST /api/v1/invites/code/preview` (redirecting immediately to `/groups/:groupId` when `alreadyMember === true`), reuses a shared stateless `InvitePreviewCard` with the exact 4-branch `!canJoin` notice precedence (`ARCHIVED` -> `DRAWN` -> `!inviteEnabled` -> full) or one-click **Join group** (`POST /api/v1/invites/code/join` -> `/groups/:groupId`), surfaces clean localized `404` / `429` (with retry-after duration) / validation feedback, and provides a **"Try another code"** action to return to the input state.

## 4. UX & Interaction States

All new and updated screens render inside `AppShellLayout` using Tailwind CSS v4 breakpoints (**Compact** `< 600px`, **Medium** `600px–839px`, **Expanded** `>= 840px`) with `>= 48px` (`min-h-12`) touch targets, accessible labels/live regions, visible focus rings, and zero `User-Agent` sniffing:

- **Default / Loaded State:**
  - **Dashboard (`/`):** Header action bar renders **"Create group"** (primary button) and **"Join with code"** (secondary button) wrapping cleanly on Compact viewports and aligned inline on Medium/Expanded viewports.
  - **Admin `GroupInviteCard` (`/groups/:groupId`):** Shows two clearly labeled read-only credential rows when an invite is active:
    1. Shareable invite link (`input` + **Copy link** button)
    2. Short invite code (`K9M4-X7P2` in clear wide-tracked monospace typography + **Copy code** button)
    Followed by the unified Pause/Enable, Rotate, and Revoke controls (with updated confirmation copy clarifying that rotating/revoking applies to both the link and the short code).
  - **Join-by-Code Entry (`/join`):** Centered single-column card with heading, concise instruction showing the example format (`K9M4-X7P2`), labeled input (`autoComplete="off"`, `spellCheck={false}`, `autoCapitalize="characters"`, placeholder `K9M4-X7P2`), primary **"Find group"** (`"Найти группу"`) submit button, and **"Back to dashboard"** link.
  - **Join-by-Code Preview (`/join` after valid lookup):** Renders the shared `InvitePreviewCard` (group name, status pill, organizer display name, formatted budget, formatted exchange date, description/house rules, **Join group** primary button when `canJoin`, or 4-branch status notice when `!canJoin`), plus **"Try another code"** and **"Back to dashboard"** actions.
- **Loading State:**
  - Submitting a code on `/join` disables the input and submit button, displays localized progress text (`aria-live="polite"`), and prevents duplicate requests.
  - Clicking **Join group** disables the join action with localized `"Joining..."` feedback.
  - Automatic redirect when `alreadyMember === true` shows a brief localized loading state while navigating to `/groups/:groupId`.
- **Empty State:**
  - **Dashboard with zero groups:** Empty state card presents both **"Create your first group"** (primary) and **"Join with code"** (secondary) CTAs, with helper text referencing both invite links and short invite codes.
  - **Revoked Invite (Admin `GroupInviteCard`):** Displays the single revoked status card with **"Enable & generate new invite"** (which mints both a new link and a new short code).
  - **Legacy Group Without Code (Admin `GroupInviteCard`):** Displays the active shareable link row normally and replaces the short-code input with a subtle muted note (`invites.legacyCodeHint`) informing the Admin that rotating the invite will also generate a short code.
- **Error State:**
  - **Client-Side Format Validation (`/join`):** Submitting an empty input or a string that fails `normalizeInviteCode` (and is not a recognized `/invite/<token>` link) displays an inline localized validation alert (`errors.invalidInviteCode`) without firing a network request.
  - **Invalid / Rotated / Revoked Code (`404 NOT_FOUND`):** Displays a clean localized alert (`invites.invalidOrRevokedCode`) revealing zero group existence details, keeping the input focused/editable so the user can fix a typo immediately.
  - **Rate Limited (`429 RATE_LIMITED`):** Displays a localized rate-limit alert including the formatted `retryAfterSeconds` duration (using `Intl.NumberFormat` unit formatting, matching `InvitePage`).
  - **Join Failure (`409` / network error):** Displays an inline `role="alert"` inside the preview card while keeping **"Try another code"** and **"Back to dashboard"** accessible.
- **Edge Cases:**
  - **Case, Spaces & Hyphens:** Inputs such as `k9m4-x7p2`, `K9M4 X7P2`, `k9m4x7p2`, and `  k9-m4-x7-p2  ` normalize identically to `K9M4X7P2`.
  - **Ambiguous Characters:** Entering excluded characters (`0`, `O`, `1`, `I`, `L`, `U`) fails validation cleanly with `errors.invalidInviteCode` (explaining that codes use 8 unambiguous letters/digits like `K9M4-X7P2`).
  - **Pasting a Full Invite Link into `/join`:** Pasting an `http:`/`https:` URL (`https://example.com/invite/abc123...`) or relative path (`/invite/abc123...` or `invite/abc123...`, with optional single trailing `/` and query/hash stripped) whose decoded segment passes `InviteTokenParamsSchema` (and is not `.`, `..`, nor contains `/` or `\`) navigates strictly to the internal route `` `/invite/${encodeURIComponent(token)}` `` without calling `/api/v1/invites/code/preview`. Unsafe schemes (`javascript:`, `data:`), protocol-relative URLs (`//host/invite/...`), extra path segments (`/invite/a/b`), or malformed percent-encoding are rejected cleanly as invalid input.
  - **Unauthenticated or Unverified Visit to `/join`:** Redirects via `returnTo=%2Fjoin` to `/auth` or `/verify-email` with zero backend API calls and returns the user seamlessly to `/join` once verified.
  - **Already-Member Submitting Code:** `POST /api/v1/invites/code/preview` returns `alreadyMember: true`; web immediately redirects to `/groups/:groupId`. Submitting directly to `POST /api/v1/invites/code/join` returns idempotent `200 OK` `{ groupId, joined: false, alreadyMember: true }`.
  - **Clipboard Fallback:** When `navigator.clipboard.writeText` is unavailable or rejects, clicking **Copy code** focuses and selects the read-only code input and shows the localized fallback copy hint (`invites.copyCodeFallbackNotice`).
  - **Compact Mobile Viewport (`320px`–`375px`):** Long Cyrillic labels, Dashboard header CTAs, and `GroupInviteCard` link/code rows stack cleanly with zero horizontal overflow.

## 5. Privacy & Security Requirements

- **Assignment Secrecy:** Feature `004` never reads or returns draw assignments, exclusions, or wishlists. `POST /api/v1/invites/code/preview` returns the exact sanitized `InvitePreview` DTO (zero member roster, organizer email, exclusions, or assignments).
- **Admin Match-Graph Access Control:** Not touched by Feature `004`. All Admin invite credential routes (`GET/PATCH/DELETE /groups/:groupId/invite`, `POST /groups/:groupId/invite/rotate`) remain strictly verified against `group.adminUid === request.authUser.uid`.
- **Invite Code Privacy, Anti-Enumeration & Brute-Force Protection (`A-12`, `A-17`):**
  - Both `/api/v1/invites/code/preview` and `/api/v1/invites/code/join` require a valid Firebase ID token **and** `email_verified === true` (`401 UNAUTHENTICATED` / `403 EMAIL_NOT_VERIFIED`). Unauthenticated visitors never see private group metadata.
  - Codes are submitted strictly in `POST` JSON request bodies — **never** in URL paths or query parameters — eliminating leakage into browser history, server access-log URLs, proxy logs, and `Referer` headers.
  - Stricter per-UID 10-minute sliding-window rate limits (`10 / 10 min` for preview; `5 / 10 min` for join) bound online guessing to negligible probability against the $30^8 = 656.1 \times 10^9$ code space.
  - Every lookup via `inviteCodes/{codeHash}` cross-checks `group.inviteCodeHash === codeHash` before returning preview metadata or permitting a join, preventing stale-index access.
  - Raw invite codes are never stored in plaintext in Firestore: `inviteCodes/{codeHash}` stores only `SHA-256(canonicalCode)`, and `groups/{groupId}.inviteCodeCiphertext` uses AES-256-GCM with domain-separated AAD `${groupId}:invite-code`.
  - `POST /api/v1/invites/code/preview` and all credential-returning Admin endpoints emit `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.
- **Logging & Error Redaction (`architecture-guidelines.md` §5.3):**
  - `backend/src/config/logger.ts` adds `'inviteCode'`, `'inviteCodeHash'`, and `'inviteCodeCiphertext'` to `SENSITIVE_LOG_FIELDS` (propagating into `REDACTED_LOG_PATHS`).
  - Request logging (`serializeRequest`) logs zero request bodies and zero headers; raw invite codes never appear in Pino logs, `auditEvents` metadata, or `ApiErrorEnvelope` payloads.
- **Ad-Free & Tracking-Free Compliance:** Zero third-party ads, analytics SDKs, or tracking scripts/pixels are introduced anywhere in `shared/`, `backend/`, `firebase/`, or `web/`.

## 6. Internationalization (i18n) & Notifications Impact

- **User-Facing Strings (`web/` via `@ssanta/shared`):**
  - Zero hardcoded user-facing strings in `web/src/`.
  - Synchronized `en.json` and `ru.json` additions & refreshes (1:1 parity enforced by Vitest):
    - **New keys:**
      - `dashboard.*`: `joinWithCodeAction` (plus refreshed `dashboard.emptyBody` referencing both invite links and short invite codes).
      - `invites.*`: `codeLabel`, `copyCode`, `codeCopiedNotice`, `copyCodeFallbackNotice`, `legacyCodeHint`, `invalidOrRevokedCode`.
      - `joinByCode.*`: `heading`, `subtitle`, `inputLabel`, `inputPlaceholder`, `inputHint`, `submitAction` (**"Find group"** / **"Найти группу"**), `submittingAction`, `tryAnotherCodeAction`.
      - `errors.*`: `errors.invalidInviteCode`, `errors.invalidInvite`.
    - **Refreshed existing keys (updated to naturally reflect both invite link and short code):**
      - `invites.sectionTitle`, `invites.pausedNotice`, `invites.enableLabel`, `invites.disableLabel`, `invites.rotateButton`, `invites.revokeButton`, `invites.revokeConfirmBody`, `invites.rotateConfirmBody`, `invites.revokedNotice`, `invites.enableAndGenerateButton`, `errors.inviteDisabled`.
- **Email Notifications (`backend/`):**
  - Zero outbound transactional emails are sent in Feature `004` (deferred to Milestone `M5` alongside Resend integration). When `M5` lands, optional invitation emails can include both the shareable URL and the short formatted invite code seamlessly from `groups/{groupId}`.
- **Locale & Formatting:**
  - Short invite codes are always displayed using ASCII uppercase letters/digits (`XXXX-XXXX`) identically across `en` and `ru` locales so participants with different interface languages share the exact same code.
  - Budget, exchange date, and rate-limit `retryAfterSeconds` formatting reuses the existing locale-aware `Intl.NumberFormat` and `Intl.DateTimeFormat` (`timeZone: 'UTC'`) utilities.

## 7. Documented Assumptions & Rationale

- **Assumption 1 (30-Character Unambiguous Alphabet Excluding `0`, `1`, `I`, `L`, `O`, `U`):** Use `INVITE_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ'` with `INVITE_CODE_LENGTH = 8` (`XXXX-XXXX`) — *Rationale:* Eliminates every visually ambiguous character (`0/O`, `1/I/L`) while also excluding `U` to avoid accidental profanity in randomly generated 4-character segments; $30^8 \approx 6.56 \times 10^{11}$ (~39.26 bits) provides ample collision resistance and brute-force resistance when paired with verified-account auth and 10-minute rate limits.
- **Assumption 2 (`POST` JSON Body for Code Preview & Join):** Use `POST /api/v1/invites/code/preview` and `POST /api/v1/invites/code/join` instead of `GET /api/v1/invites/code/:code` — *Rationale:* Keeps human-typeable codes out of URL paths, browser history, proxy access logs, and `Referer` headers, eliminating accidental disclosure while remaining cleanly RESTful alongside existing `/invites/:token` routes.
- **Assumption 3 (Domain-Separated AAD `${groupId}:invite-code`):** Bind `${groupId}:invite-code` as AES-256-GCM AAD for `inviteCodeCiphertext` while leaving `inviteTokenCiphertext` AAD as `groupId` — *Rationale:* Maintains 100% backward compatibility with existing Feature `003` encrypted tokens while making ciphertext substitution between a group's token field and code field cryptographically impossible.
- **Assumption 4 (Dedicated Rate-Limit Buckets & 10-Minute Windows for Code Endpoints):** Enforce `10 / 10 min` (`invite-code-preview:<uid>`) and `5 / 10 min` (`invite-code-join:<uid>`) separately from token link buckets (`invite-preview:<uid>` `30 / min`, `invite-join:<uid>` `20 / min`) — *Rationale:* Accounts for the lower entropy of 8-character codes relative to 256-bit tokens without penalizing legitimate link clicks, keeps bucket prefix naming consistent across all invite routes, and guarantees genuine users who make 1–2 typos remain completely unaffected.
- **Assumption 5 (Legacy Group Graceful Upgrade):** Default missing `inviteCodeHash` / `inviteCodeCiphertext` fields on pre-Feature-004 groups to `null` rather than running a mandatory migration — *Rationale:* Keeps deployment zero-downtime and backward-compatible; Admins of legacy groups immediately obtain a short code the next time they rotate or regenerate the invite.

## 8. Out of Scope (Non-Goals)

- **Unauthenticated Code Lookup or Public Group Directory:** Strictly excluded (`A-17`); all code lookups require an authenticated, email-verified user.
- **Custom / Vanity Admin-Chosen Invite Codes:** Out of scope — custom strings weaken entropy and invite enumeration/squatting; codes are always CSPRNG-generated server-side.
- **Independent Enable/Disable or Independent Rotation of Code vs. Link:** Out of scope — link and code deliberately share one unified invite lifecycle for Admin clarity and security.
- **QR Code Generation or Email Delivery of Invite Codes:** QR rendering is not part of Feature `004`; optional invite emails remain scheduled for Milestone `M5`.
- **Gift Exclusions, Secret Santa Draw/Re-Draw, Wishlists, and Anonymous Q&A:** Deferred to Milestones `M3` and `M4`.
