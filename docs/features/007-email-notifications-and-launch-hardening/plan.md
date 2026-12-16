# Technical Plan: 007 — Transactional Email Notifications, Debounced Wishlist Digests & Launch Hardening

- **Status:** Implemented
- **Product Specification:** [spec.md](spec.md)
- **Affected Packages:** `shared`, `backend`, `web`, `infra` *(global default-deny `firebase/firestore.rules` and the `wishlistDigests` `COLLECTION_GROUP` index `(status ASC, sendAfterAt ASC)` in `firebase/firestore.indexes.json` already exist and require zero schema/index changes)*

## 1. Architecture & Design Summary

Feature `007` completes Milestone `M5` across `@ssanta/shared`, `@ssanta/backend`, `@ssanta/web`, and `infra/` while strictly upholding Clean Architecture inward layer boundaries ([architecture-guidelines.md](../../architecture/architecture-guidelines.md)), Pragmatic SOLID & zero God Objects ([engineering-principles.md](../../architecture/engineering-principles.md)), function length `< 100` physical lines, PR size `< 750` hand-written changed lines, and zero-PII / secrecy-by-design invariants ([api-contract.md](../../architecture/api-contract.md), [data-model.md](../../architecture/data-model.md)).

```mermaid
flowchart TB
    subgraph Shared["@ssanta/shared (Pure Domain, Contracts, Email Templates & i18n)"]
        NotifyContracts["contracts/notifications.ts (Invite emails + Flush digest schemas & constants)"]
        EmailTemplates["domain/email-templates.ts (Pure HTML-escaped en/ru renderers — zero IO)"]
        Locales["i18n/locales/{en,ru}.json (emails.*, invites.*, errors.*)"]
    end

    subgraph Web["@ssanta/web (React 19 + React Router v8 + firebase/auth ONLY)"]
        WebUI["ui/GroupInviteEmailsForm.tsx (embedded inside GroupInviteCard.tsx)"]
        WebState["state/use-group-detail.ts (sendInviteEmails) + invite-email-input.ts"]
        WebAdapters["adapters/groups-client.ts (POST /api/v1/groups/:groupId/invite/emails)"]
    end

    subgraph Backend["@ssanta/backend (Fastify 5 + firebase-admin + Resend)"]
        HTTPPublic["http/{invites,draw,qa}-route.ts (Verified Firebase Auth + no-store)"]
        HTTPInternal["http/internal-jobs-route.ts + internal-job-auth.ts (Fail-closed Secret / OIDC)"]
        AppLayer["application/{invite-email,wishlist-digest}-use-cases.ts + notification-dispatcher.ts"]
        Ports["ports/{notification-sender,invite-email-repository,notification-target-repository,wishlist-digest-sweeper-repository,internal-job-oidc-verifier}.ts"]
        Adapters["adapters/{resend-notification-sender,resend-rate-pacer,console-notification-sender,google-oidc-token-verifier,firestore-invite-email-repository,firestore-notification-target-repository,firestore-wishlist-digest-repository}.ts"]
    end

    subgraph External["External Services & Cloud Firestore"]
        Firestore["Cloud Firestore (Default-Deny Security Rules + existing wishlistDigests index)"]
        Resend["Resend Transactional Email API (GoDaddy SPF/DKIM/DMARC)"]
        Scheduler["GCP Cloud Scheduler / VPS Cron (every 5 min -> /internal/jobs/flush-wishlist-digests)"]
    end

    WebUI --> Shared
    WebState --> WebAdapters
    WebState --> Shared
    WebAdapters -->|"HTTPS JSON + Bearer ID Token"| HTTPPublic
    Scheduler -->|"OIDC Bearer or X-Internal-Job-Secret"| HTTPInternal

    HTTPPublic --> AppLayer
    HTTPInternal --> AppLayer
    AppLayer --> EmailTemplates
    AppLayer --> Ports
    Adapters -.->|"implements"| Ports
    Adapters --> Firestore
    Adapters -->|"HTML + Text + Idempotency-Key (zero tracking)"| Resend
```

### Key Architectural & Boundary Decisions

- **Pure Localized Email Template Renderer in `@ssanta/shared`:** All 5 transactional email renderers (`renderGroupInviteEmail`, `renderDrawReadyEmail`, `renderRedrawReadyEmail`, `renderWishlistUpdatedEmail`, `renderAnonymousQaMessageEmail`) live in `shared/src/domain/email-templates.ts` with zero framework or IO dependencies, resolving 100% of prose from `I18N_RESOURCES[locale].translation.emails`, stripping CR/LF/control chars (`stripControlChars`) from all single-line user-controlled interpolated values across subjects, HTML, and plain-text bodies, HTML-escaping interpolated values via single-pass callback regex replacement without double-escaping, and using a discriminated union on `renderAnonymousQaMessageEmail` so passing Santa identity for `recipientRole: 'GIFTEE'` is a compile-time error.
- **Focused Narrow Backend Ports (Zero God Objects):** Instead of expanding `GroupRepository` (18 methods), `DrawRepository`, or `QaRepository`, Feature `007` introduces four narrow single-purpose ports:
  1. `InviteEmailRepository` (`reserveInviteEmailBatch`, `refundInviteEmailBatch`) — atomic quota reservation + pre-write ciphertext decryption validation + `INVITE_EMAILS_SENT` audit event, plus best-effort compensating quota refund on total `500` transport failure (`deliveredCount === 0`).
  2. `NotificationTargetRepository` (`findDrawNotificationContext`, `findQaNotificationContext`) — minimal read-only lookup for post-commit draw and Q&A email targets; structurally never reads `assignments` for draw emails and never reads `santaUid` profile/member docs when Santa messages Giftee.
  3. `WishlistDigestSweeperRepository` (`listDueWishlistDigests`, `claimDueWishlistDigest`) — bounded `collectionGroup('wishlistDigests')` query + per-digest atomic claim/cancel transaction.
  4. `InternalJobOidcVerifier` (`verifyOidcToken`) — cleanly isolates `google-auth-library` OIDC JWT verification from HTTP auth middleware so unit tests run deterministically offline.
- **Upgraded `NotificationSender` Port (`sendEmail`):** Replaces the M1 scaffold's `send(NotificationMessage)` placeholder with `sendEmail(message: OutboundEmailMessage)` carrying `{ category, to, locale, subject, html, text, idempotencyKey }`. Both `ResendNotificationSender` and `ConsoleNotificationSender` log strictly `{ transport, category, locale, idempotencyKey }` — **never** `to`, `subject`, `html`, or `text`.
- **Cloud Run–Safe Awaited Best-Effort Dispatch:** Draw, Re-Draw, and Q&A post-commit notification dispatches are awaited inside a `try/catch` (`Promise.allSettled` with `EMAIL_DISPATCH_CONCURRENCY = 5`) before returning HTTP `201` so Cloud Run's request-scoped CPU allocation never terminates in-flight emails, while provider/lookup failures never fail or roll back the committed API mutation.
- **Zero-Break Stacked Migration of `invites.inviteEmailsComingSoon`:** Because `web/src/ui/GroupInviteCard.tsx` references `t('invites.inviteEmailsComingSoon')` until PR 6, PR 1 adds all new `emails.*`, `invites.*`, and `errors.*` keys while keeping `invites.inviteEmailsComingSoon` intact; PR 6 replaces the placeholder with `<GroupInviteEmailsForm />` and removes `invites.inviteEmailsComingSoon` in the same commit so every intermediate PR compiles and passes 100% of tests.

## 2. Documentation Updates Required First

Per [AGENTS.md](../../../AGENTS.md) §1.1 and [docs/workflow/development-workflow.md](../../workflow/development-workflow.md):

- [x] `docs/features/007-email-notifications-and-launch-hardening/spec.md` & `plan.md` *(authored; must pass independent fresh-context `inherit` spec review loop with zero open High/Medium findings before coding begins)*.
- [x] `docs/features/README.md` & `docs/product/roadmap.md` *(updated to track M5 Feature `007` `In Review`)*.
- [x] `docs/architecture/api-contract.md` §1.5, §1.6, §1.7, §3.4, new §3.10 & §4: Documented `500 / 503` on `INTERNAL_ERROR` (§1.5), `Cache-Control: no-store` on `POST /invite/emails` and `POST /internal/jobs/flush-wishlist-digests`, named constants (`INVITE_EMAILS_RATE_LIMIT_MAX`, `INVITE_EMAILS_RATE_LIMIT_WINDOW_MS`, `MAX_EMAIL_LENGTH`, `MAX_WISHLIST_DIGEST_SWEEP_BATCH`), top-level `emails` validation `messageKey`s, undecryptable ciphertext handling (`409 INVITE_DISABLED` + `errors.inviteRotateRequired`), compensating quota refund on total transport failure (`500`) vs. conservative partial accounting (`200`), full internal sweeper contract including empty-body / `Content-Type` compatibility (§3.10), and mandatory email secrecy/idempotency test matrix entries (`T-15`, `T-16`).
- [x] `docs/architecture/data-model.md` §3, §4.11 & §7: Added the five Feature `007` named constants to the canonical constants table, aligned §4.11 wishlist-digest idempotency key to SHA-256 hashed `${groupId}:${digestId}` + `claimedAtIso`, and moved invite ciphertext decryption inside the atomic transaction prior to Firestore writes in §7 (with post-commit compensating refund on total `500` transport failure).
- [ ] Package-level docs updated inside their owning PRs:
  - `shared/README.md` & `shared/docs/architecture.md` (PR 1)
  - `backend/README.md` & `backend/docs/architecture.md` (PR 5)
  - `web/README.md`, `web/docs/architecture.md`, `infra/README.md` & `infra/docs/architecture.md` (PR 6)
- [ ] Completion changelog entry in `docs/changelog/YYYY-MM-DD_HHMM-implement-feature-007-email-notifications.md`, Feature `007` status -> `Implemented`, and Milestone `M5` -> `Complete` (PR 6).

## 3. Detailed Design by Module

### 3.1 Shared Domain, Validation, Contracts & Email Templates (`shared/` — `@ssanta/shared`)

- **Named Constants (`shared/src/domain/constants.ts`):**
  - Add:
    - `INVITE_EMAILS_RATE_LIMIT_MAX = 5`
    - `INVITE_EMAILS_RATE_LIMIT_WINDOW_MS = 600_000` (10 minutes)
    - `MAX_EMAIL_LENGTH = 254` (RFC 5321 upper bound)
    - `MAX_WISHLIST_DIGEST_SWEEP_BATCH = 50`
    - `EMAIL_DISPATCH_CONCURRENCY = 5`
    - `INTERNAL_FLUSH_WISHLIST_DIGESTS_PATH = '/internal/jobs/flush-wishlist-digests'`
  - Reuse existing constants: `MAX_INVITE_EMAILS_PER_GROUP = 100`, `MAX_INVITE_EMAILS_PER_REQUEST = 20`, `WISHLIST_DIGEST_DEBOUNCE_MINUTES = 15`, `ASCII_CONTROL_CHAR_PATTERN`, `FIRESTORE_COLLECTIONS`.
- **Notification Enums & Contracts (`shared/src/contracts/notifications.ts`, re-exported from `shared/src/index.ts`):**
  - `NOTIFICATION_KINDS = ['GROUP_INVITE', 'DRAW_READY', 'REDRAW_READY', 'WISHLIST_UPDATED', 'ANONYMOUS_QA_MESSAGE'] as const` (`NotificationKind`, `NotificationKindSchema`).
  - `NormalizedEmailAddressSchema`: validates string has zero `ASCII_CONTROL_CHAR_PATTERN`, trims, lowercases, enforces `1..MAX_EMAIL_LENGTH` (`254`), and passes `z.string().email('errors.inviteEmailInvalid')`.
  - `SendInviteEmailsRequestSchema` (`.strict()`):
    - `emails`: `z.array(NormalizedEmailAddressSchema).min(1, 'errors.inviteEmailsEmpty').max(MAX_INVITE_EMAILS_PER_REQUEST, 'errors.inviteEmailsTooMany')` transformed to deduplicated unique lowercase emails preserving first-seen order (`deduplicateEmails`). Because `.max(20)` runs **before** deduplication, abusive payloads with >20 raw entries are rejected immediately.
  - `SendInviteEmailsResponseSchema` (`.strict()`):
    - `{ sentCount: z.number().int().min(1).max(MAX_INVITE_EMAILS_PER_REQUEST), inviteEmailCount: z.number().int().min(0).max(MAX_INVITE_EMAILS_PER_GROUP), inviteEmailCap: z.number().int().min(1) }`.
  - `FlushWishlistDigestsResponseSchema` (`.strict()`):
    - `{ scannedCount: NonNegInt, sentCount: NonNegInt, cancelledCount: NonNegInt, skippedCount: NonNegInt, failedCount: NonNegInt }`.
- **Pure Localized Email Templates (`shared/src/domain/email-templates.ts`, re-exported from `shared/src/index.ts`):**
  - `RenderedEmail = { readonly subject: string; readonly html: string; readonly text: string }`.
  - `escapeHtml(value: string): string` — replaces `&`, `<`, `>`, `"`, `'` with canonical HTML entities.
  - `stripControlChars(value: string): string` — strips `\u0000-\u001F` and `\u007F` (including `\r`, `\n`), collapsing runs of whitespace. Applied to **all** single-line user-controlled interpolated values (`groupName`, `organizerDisplayName`, `gifteeDisplayName`) across **subject, HTML, AND plain-text bodies** (never subjects alone).
  - `interpolateTemplate(template: string, params: Readonly<Record<string, string | number>>, escapeValue?: (v: string) => string): string` — uses **single-pass callback regex replacement** (`template.replace(/\{\{(\w+)\}\}/g, (match, key) => ...)`) so replacement patterns like `$&` / `$1` and user text containing `{{groupName}}` are never re-interpolated or corrupted, and HTML rendering escapes interpolated values once without double-escaping literal template text.
  - Validates every CTA URL (`inviteUrl`, `groupUrl`) via `isValidHttpOrHttpsUrl` (reused from `contracts/wishlist.ts`) before emitting `<a href="...">`. Callers build `groupUrl` via `${appBaseUrl}/groups/${encodeURIComponent(groupId)}`.
  - Shared accessible, responsive, tracking-free HTML wrapper (`renderEmailShell`) using warm festive Secret Santa palette (evergreen `#14532d`, crimson `#9f1239`, cream `#fffbeb`, high-contrast dark slate text, single CTA button, plain fallback URL, and localized privacy footer — zero tracking pixels, zero remote image requests, zero ads).
  - Five focused single-purpose renderers (all reading prose exclusively from `I18N_RESOURCES[locale].translation.emails`):
    1. `renderGroupInviteEmail(input: GroupInviteEmailInput): RenderedEmail` (`locale`, `groupName`, `organizerDisplayName`, `inviteUrl`, `inviteCode: string | null`, `budgetAmount?: number | null`, `budgetCurrency?: string | null`, `exchangeDate?: string | null`). Formats optional budget via `Intl.NumberFormat` ONLY when **both** `budgetAmount !== null && budgetAmount !== undefined && budgetCurrency !== null && budgetCurrency !== undefined` (guarded against invalid currency codes so incomplete pairs or unexpected currency strings never throw), and formats optional `exchangeDate` via `Intl.DateTimeFormat` (`timeZone: 'UTC'`) guarded against invalid dates (`Number.isNaN(parsed.getTime())` omits the line cleanly instead of throwing `RangeError`).
    2. `renderDrawReadyEmail(input: DrawReadyEmailInput): RenderedEmail` (`locale`, `groupName`, `groupUrl`).
    3. `renderRedrawReadyEmail(input: RedrawReadyEmailInput): RenderedEmail` (`locale`, `groupName`, `groupUrl`).
    4. `renderWishlistUpdatedEmail(input: WishlistUpdatedEmailInput): RenderedEmail` (`locale`, `groupName`, `gifteeDisplayName`, `changeCount`, `groupUrl`) — uses `bodySingle` when `changeCount === 1`, `bodyMultiple` when `changeCount > 1`.
    5. `renderAnonymousQaMessageEmail(input: AnonymousQaEmailInput): RenderedEmail` where `AnonymousQaEmailInput` is a discriminated union:
       - `{ readonly recipientRole: 'GIFTEE'; readonly locale: Locale; readonly groupName: string; readonly groupUrl: string }`
       - `{ readonly recipientRole: 'SANTA'; readonly locale: Locale; readonly groupName: string; readonly gifteeDisplayName: string; readonly groupUrl: string }`
- **i18n Resource Bundles (`shared/src/i18n/locales/en.json` & `ru.json`):**
  - Add synchronized 1:1 `emails.*`, `invites.*`, and `errors.*` keys listed in [spec.md](spec.md) §6 (keeping `invites.inviteEmailsComingSoon` until PR 6 removes its last `web/` usage).

### 3.2 Backend API & Trusted Server Logic (`backend/` — `@ssanta/backend`)

- **Dependencies (`backend/package.json`) & Import Boundaries (`eslint.config.mjs`):**
  - Add `"resend"` (official Resend Node SDK) and `"google-auth-library"` (for Cloud Scheduler / Cloud Run OIDC JWT verification on `/internal/jobs/flush-wishlist-digests`).
  - Add `'google-auth-library'` to `SHARED_RESTRICTED_PATHS`, `WEB_RESTRICTED_PATHS`, and `BACKEND_CORE_FORBIDDEN_PATHS` in `eslint.config.mjs` alongside `'resend'` so `google-auth-library` stays strictly confined to `backend/src/adapters/`.
- **Environment Config (`backend/src/config/env.ts`):**
  - Extend `RawServerEnvSchema` and `ServerConfig` with optional fields:
    - `RESEND_API_KEY` → `resendApiKey?: string` (rejects ASCII control characters `\r`, `\n`, `\0` and internal whitespace)
    - `EMAIL_FROM_ADDRESS` → `emailFromAddress?: string` (validated by `parseEmailFromAddress`: rejects `\r`/`\n`/control chars, `,`, `;`, nested or unmatched `<` `>`, accepts either bare `user@domain.tld` or `Display Name <user@domain.tld>`, and validates the extracted email address strictly with `NormalizedEmailAddressSchema`)
    - `INTERNAL_JOB_SECRET` → `internalJobSecret?: string` (rejects ASCII control characters `\r`, `\n`, `\0`; when set in `production`, requires length `>= 32` characters to prevent weak secrets)
    - `INTERNAL_JOB_OIDC_AUDIENCE` → `internalJobOidcAudience?: string` (validated as clean `https://` URL origin or URL without credentials/fragments)
    - `INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` → `internalJobOidcServiceAccountEmail?: string` (validated email address; required whenever `INTERNAL_JOB_OIDC_AUDIENCE` is configured in `NODE_ENV=production`, optional in `development`/`test`)
  - Startup fail-closed invariants in `loadServerConfig`:
    - If `RESEND_API_KEY` is provided without `EMAIL_FROM_ADDRESS`, throws fail-closed (`'EMAIL_FROM_ADDRESS is required when RESEND_API_KEY is configured'`).
    - If `INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` is provided without `INTERNAL_JOB_OIDC_AUDIENCE`, throws fail-closed (`'INTERNAL_JOB_OIDC_AUDIENCE is required when INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL is configured'`).
    - If `INTERNAL_JOB_OIDC_AUDIENCE` is provided without `INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` in `NODE_ENV=production`, throws fail-closed (`'INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL is required when INTERNAL_JOB_OIDC_AUDIENCE is configured in production'`).
- **Pino Redaction (`backend/src/config/logger.ts`):**
  - Add `'req.headers.x-internal-job-secret'`, `'*.headers.x-internal-job-secret'`, `'headers.x-internal-job-secret'` to `SENSITIVE_HEADER_PATHS`.
  - Add `'to'`, `'recipient'`, `'recipients'`, `'html'`, `'text'`, `'subject'`, `'inviteEmail'`, `'inviteEmails'`, `'resendApiKey'`, `'RESEND_API_KEY'`, `'internalJobSecret'`, `'INTERNAL_JOB_SECRET'`, `'digestId'` to `SENSITIVE_LOG_FIELDS`.
- **Error Factories (`backend/src/application/app-error.ts`):**
  - Add `inviteEmailLimitReachedError(cap, sentCount, requestedCount)` (`409 INVITE_EMAIL_LIMIT_REACHED`, `'errors.inviteEmailLimitReached'`, `{ cap, sentCount, requestedCount }`), `inviteRotateRequiredError()` (`409 INVITE_DISABLED`, `'errors.inviteRotateRequired'`), `emailDeliveryFailedError()` (`500 INTERNAL_ERROR`, `'errors.emailDeliveryFailed'`), and `internalJobAuthNotConfiguredError()` (`503`, `code: 'INTERNAL_ERROR'`, `'errors.internalJobAuthNotConfigured'`).
- **Ports (`backend/src/ports/`):**
  - `notification-sender.ts`: `OutboundEmailMessage { category, to, locale, subject, html, text, idempotencyKey }` + `NotificationSender { sendEmail(message: OutboundEmailMessage): Promise<void> }`.
  - `invite-email-repository.ts`:
    - `InviteEmailRepository { reserveInviteEmailBatch(input: ReserveInviteEmailBatchInput): Promise<ReservedInviteEmailBatch>; refundInviteEmailBatch(groupId: string, recipientCount: number, now: Date): Promise<void> }`
    - `ReserveInviteEmailBatchInput` carries `{ groupId, actorUid, recipientCount, decryptCredentials, now }` so decryption validation executes atomically before any Firestore write; `refundInviteEmailBatch` provides the best-effort compensating transaction decrementing `inviteEmailCount` (clamped `>= 0`) on total `500` transport failure (`deliveredCount === 0`).
  - `notification-target-repository.ts`:
    - `findDrawNotificationContext(groupId: string, drawId: string): Promise<DrawNotificationContext | null>`
    - `findQaNotificationContext(groupId: string, threadId: string, senderRole: QaParticipantRole): Promise<QaNotificationContext | null>`
  - `wishlist-digest-sweeper-repository.ts`:
    - `listDueWishlistDigests(now: Date, limit: number): Promise<readonly DueWishlistDigestRef[]>`
    - `claimDueWishlistDigest(groupId: string, digestId: string, now: Date): Promise<ClaimWishlistDigestResult>` (`'skipped' | 'cancelled' | 'claimed'`)
  - `internal-job-oidc-verifier.ts`:
    - `InternalJobOidcVerifier { verifyIdToken(token: string, expectedAudience: string, expectedServiceAccountEmail?: string): Promise<boolean> }`
- **Adapters (`backend/src/adapters/`):**
  - `resend-rate-pacer.ts`:
    - Implements `OutboundRatePacer` enforcing process-wide outbound rate pacing across all notification flows (`GROUP_INVITE`, `DRAW_READY`, `REDRAW_READY`, `WISHLIST_UPDATED` digests, `ANONYMOUS_QA_MESSAGE`) with default `minIntervalMs = 550` (~1.8 req/s, safely below Resend's default 2 req/s API limit), while preserving `EMAIL_DISPATCH_CONCURRENCY = 5` in `dispatchBoundedEmailBatch` for batch worker orchestration.
    - Exposes `deferUntil(...)` so `429` rate-limit cooldown windows advance the shared pacer (even when an attempt exhausts `maxRetries`) and pause sibling queued sends, plus case-insensitive `Retry-After` parsing (supporting delta-seconds and HTTP-date, clamped to `[minIntervalMs, 10_000 ms]`) and capped exponential backoff (`1000 ms`, `2000 ms`, `4000 ms`, `8000 ms`, capped at `10_000 ms`).
  - `resend-notification-sender.ts`:
    - Defines minimal injectable `ResendEmailClient` matching the official `resend` v6 SDK contract: `emails.send(payload, options): Promise<{ readonly data: { readonly id: string } | null; readonly error: { readonly name?: string; readonly statusCode?: number | null; readonly message?: string } | null; readonly headers?: Readonly<Record<string, string>> | null }>`.
    - Exports `SUPPRESSED_TEST_EMAIL_DOMAINS = ['ssanta.test', 'santa.test']` and pure `isSuppressedTestEmail(email)` helper (matching exact domain or `.`-delimited subdomains, case-insensitive, stripping trailing dots); short-circuits and suppresses matching test accounts **before** acquiring a pacing slot (zero outbound API calls, zero artificial pacing delay, zero provider quota consumed) and logs strictly `{ transport: 'resend', category, locale, idempotencyKey, suppressed: true, suppressedReason: 'test_email_domain' }` (zero PII).
    - Acquires a slot from the shared `OutboundRatePacer` and calls `emails.send({ from, to: [msg.to], subject: msg.subject, html: msg.html, text: msg.text }, { idempotencyKey: msg.idempotencyKey })`.
    - Explicitly checks `if (result.error !== null)` **AND** catches thrown network/SDK exceptions:
      - Automatically retries retryable failures — `HTTP 429` / `rate_limit_exceeded` (excluding quota exhaustion), transient `5xx` / `internal_server_error`, Resend SDK v6 network/transport `application_error` with `statusCode: null`, and thrown transport errors — up to `DEFAULT_RESEND_MAX_RETRIES = 4` retries (5 total attempts) reusing the exact same deterministic `idempotencyKey`.
      - Computes retry delay by honoring Resend's case-insensitive `Retry-After` response header (delta-seconds or HTTP-date, clamped to `[minIntervalMs, 10_000 ms]`) or falling back to exponential backoff (`1000 ms`, `2000 ms`, `4000 ms`, `8000 ms`, capped at `10_000 ms`), and calls `deferUntil` on the shared pacer on `429` rate-limit errors even if the attempt exhausts `maxRetries` so sibling queued sends pause during the rate-limit window.
      - Fails fast with zero retries and no `deferUntil` cooldown stall on permanent `4xx` errors (`400`, `401`, `403`, `422 validation_error`) and non-transient `429` quota exhaustion (`daily_quota_exceeded`, `monthly_quota_exceeded`).
      - Logs strictly sanitized retry/failure metadata (`transport`, `category`, `locale`, `idempotencyKey`, `attempt`, `delayMs`, `errorName`, `statusCode` — **NEVER** `error.message`, `to`, `subject`, `html`, or `text`) and throws a sanitized `new Error('Resend email delivery failed')` when permanent or retries are exhausted. On success, logs strictly `{ transport: 'resend', category: msg.category, locale: msg.locale, idempotencyKey: msg.idempotencyKey }`.
  - `console-notification-sender.ts`: updated to `sendEmail(msg)` logging strictly `{ transport: 'console-stub', category, locale, idempotencyKey }`.
  - `google-oidc-token-verifier.ts`: wraps `google-auth-library` `OAuth2Client.verifyIdToken`, checking valid Google issuer, matching `audience`, and optional `email_verified === true && email === expectedServiceAccountEmail`.
  - `firestore-group-mappers.ts` & `backend/tests/support/fake-firestore.ts`: extend `FirestoreWhereOp` from `'==' | 'array-contains'` to `'==' | '<=' | 'array-contains'`. In `FakeFirestore`'s `matches()`, `'<='` MUST discriminate comparable kinds (`timestamp` via `Date.getTime()`, `number`, `string`) and return `false` whenever either side is `null`/`undefined`/`NaN` or `left.kind !== right.kind` before comparing `left.value <= right.value`, ensuring plain strings never match `Timestamp` queries and `collectionGroup('wishlistDigests').where('status', '==', 'PENDING').where('sendAfterAt', '<=', ts).orderBy('sendAfterAt', 'asc').limit(50)` matches Cloud Firestore semantics safely.
  - `firestore-invite-email-repository.ts`:
    - `reserveInviteEmailBatch`: single atomic `runTransaction` reading `groups/{groupId}`, `members/{actorUid}`, and `users/{actorUid}` (falling back to `DEFAULT_LOCALE` `'en'` if `users/{actorUid}` is missing); verifies group (`404`), Admin (`403`), not `ARCHIVED` (`409 GROUP_ARCHIVED`), `inviteEnabled && inviteTokenHash !== null && inviteTokenCiphertext !== null && status !== 'DRAWN'` (`409 INVITE_DISABLED`); invokes `decryptCredentials(inviteTokenCiphertext, inviteCodeCiphertext, groupId)` prior to any write — catching decryption errors (including `InviteCiphertextDecryptionError` from `fix/ux-pr01-invite-decrypt-recovery`) and mapping them cleanly to `inviteRotateRequiredError()` (`409 INVITE_DISABLED`, `'errors.inviteRotateRequired'`) without burning quota or writing audit events; checks `inviteEmailCount + recipientCount <= MAX_INVITE_EMAILS_PER_GROUP` (`409 INVITE_EMAIL_LIMIT_REACHED`); writes `groups/{groupId}.inviteEmailCount` + `INVITE_EMAILS_SENT` audit event (`metadata: { recipientCount }`).
    - `refundInviteEmailBatch`: atomic transaction reading `groups/{groupId}` (no-op if missing) and decrementing `inviteEmailCount` to `Math.max(0, group.inviteEmailCount - recipientCount)` (`updatedAt: now`).
  - `firestore-notification-target-repository.ts`:
    - `findDrawNotificationContext`: reads `groups/{groupId}`, `groups/{groupId}/members` (`isParticipating === true`), guards `memberRefs.length === 0` before calling `firestore.getAll(...)` (chunked safely if needed), and skips any missing `users/{uid}` documents gracefully; returns `{ groupId, groupName, drawId, recipients: [{ uid, email, locale }] }`. Zero `assignments` reads!
    - `findQaNotificationContext`: reads `groups/{groupId}` and `groups/{groupId}/qaThreads/{threadId}`; resolves `counterpartUid = senderRole === 'SANTA' ? thread.gifteeUid : thread.santaUid`; reads `users/{counterpartUid}` (`email`, `locale`, `notificationPrefs.anonymousQa`, returning `null` gracefully if missing); ONLY when `senderRole === 'GIFTEE'` reads `groups/{groupId}/members/{thread.gifteeUid}` (`displayNameSnapshot`). Zero Santa profile/member reads on `SANTA -> GIFTEE`!
  - `firestore-wishlist-digest-repository.ts`:
    - `listDueWishlistDigests(now, limit)`: queries `collectionGroup('wishlistDigests').where('status', '==', 'PENDING').where('sendAfterAt', '<=', Timestamp.fromDate(now)).orderBy('sendAfterAt', 'asc').limit(limit)` and extracts `{ groupId, digestId }` from parsed documents.
    - `claimDueWishlistDigest(groupId, digestId, now)`: single atomic read-before-write transaction reading `wishlistDigests/{digestId}`, `groups/{groupId}`, `members/{santaUid}`, `members/{gifteeUid}`, and `users/{santaUid}`; returns `{ outcome: 'skipped' }`, atomically updates to `'CANCELLED'` and returns `{ outcome: 'cancelled' }`, or atomically updates to `'SENT'` (`sentAt: now`) and returns `{ outcome: 'claimed', payload }`.
- **Application Use Cases & Dispatchers (`backend/src/application/`):**
  - `notification-dispatcher.ts`:
    - `hashForIdempotency(raw: string): string` — returns first 16 hex chars of `SHA-256(raw)` (zero PII in idempotency keys or logs).
    - `buildGroupUrl(appBaseUrl: string, groupId: string): string` — returns `${appBaseUrl}/groups/${encodeURIComponent(groupId)}`.
    - `dispatchBoundedEmailBatch(items, sendOne, concurrency = EMAIL_DISPATCH_CONCURRENCY)` — executes bounded worker-pool dispatch using `Promise.allSettled`, returning `{ attemptedCount, deliveredCount, failedCount }`.
    - `dispatchDrawNotifications(deps, { groupId, drawId, kind })` — best-effort `try/catch` wrapper fetching `DrawNotificationContext`, rendering `renderDrawReadyEmail` or `renderRedrawReadyEmail` per recipient locale with `buildGroupUrl(appBaseUrl, groupId)`, dispatching with `idempotencyKey = "${prefix}:${drawId}:${hashForIdempotency(r.uid)}"`, and logging strictly `{ groupId, category: kind, attemptedCount, deliveredCount, failedCount }`.
    - `dispatchQaNotification(deps, { groupId, threadId, messageId, senderRole })` — best-effort `try/catch` wrapper fetching `QaNotificationContext`, honoring `anonymousQaEnabled`, rendering `renderAnonymousQaMessageEmail` (discriminated union!) with `buildGroupUrl(appBaseUrl, groupId)`, dispatching with `idempotencyKey = "qa:${messageId}"`, and logging strictly non-PII delivery metadata.
  - `invite-email-use-cases.ts`:
    - `parseSendInviteEmailsRequest(input: unknown)` (mirroring `parseInviteCodeRequest`): calls `SendInviteEmailsRequestSchema.safeParse(input)`; extracts the first `emails`-path issue's `I18nMessageKey` (`'errors.inviteEmailsEmpty'`, `'errors.inviteEmailsTooMany'`, or `'errors.inviteEmailInvalid'`) and throws `validationError(messageKey, { fields })`, while `.strict()` unknown-field or non-object errors keep `'errors.validationFailed'`.
    - `sendGroupInviteEmails`: enforces per-Admin/group rate limit (`invite-emails:${authUser.uid}:${groupId}`, `5 / 10 min`), validates input via `parseSendInviteEmailsRequest`, calls `inviteEmailRepository.reserveInviteEmailBatch(...)` (passing `decryptCredentials` that catches decryption failures including `InviteCiphertextDecryptionError` and throws `inviteRotateRequiredError()`), renders localized email using Admin's locale, runs `dispatchBoundedEmailBatch`:
      - If `deliveredCount === 0` (total transport failure): runs a best-effort `try/catch` call to `inviteEmailRepository.refundInviteEmailBatch(groupId, uniqueEmails.length, now)` (logging strictly `{ groupId, errorName }` if refund fails) so provider outages never burn the 100-email group cap, then throws `emailDeliveryFailedError()` (`500 INTERNAL_ERROR`).
      - If `deliveredCount >= 1` (full or partial delivery): returns validated `SendInviteEmailsResponseSchema` (`200 OK`, where partial delivery retains conservative `inviteEmailCount` for the attempted batch and reports actual `deliveredCount` in `sentCount`).
  - `wishlist-digest-use-cases.ts`:
    - `flushDueWishlistDigests`: calls `listDueWishlistDigests(now, MAX_WISHLIST_DIGEST_SWEEP_BATCH)`, and for each candidate wraps **both** `claimDueWishlistDigest` and `renderWishlistUpdatedEmail` (using `buildGroupUrl(appBaseUrl, groupId)`) + `NotificationSender.sendEmail` (with `idempotencyKey = "wishlist-digest:${hashForIdempotency(groupId + ':' + digestId)}:${claimedAtIso}"`) inside the per-item `try/catch` so a single malformed doc or transient Firestore/Resend failure increments `failedCount` and logs strictly `{ groupId, errorName }` (**NEVER** `digestId`) without aborting remaining digests. Logs strictly `{ scannedCount, sentCount, cancelledCount, skippedCount, failedCount }` and returns validated `FlushWishlistDigestsResponseSchema`.
  - `draw-use-cases.ts` & `qa-use-cases.ts`:
    - After committing `executeDraw`, `executeRedraw`, or `sendQaMessage`, await `dispatchDrawNotifications` / `dispatchQaNotification` inside best-effort `try/catch` ONLY when `notificationTargetRepository` is provided (left `undefined` by default in `buildServer` so existing unit/contract tests without full `users/` fixtures stay decoupled, and wired unconditionally in `index.ts` and explicitly in notification tests).
- **HTTP Routes & Auth Middleware (`backend/src/http/`):**
  - `invites-route.ts`: register `POST /api/v1/groups/:groupId/invite/emails` with `[createRequireAuthenticatedUser, requireVerifiedEmail]` and `CACHE_NO_STORE`.
  - `internal-job-auth.ts`: `createRequireInternalJobAuth({ internalJobSecret, internalJobOidcAudience, internalJobOidcServiceAccountEmail, oidcVerifier })`:
    - If `!internalJobSecret && !internalJobOidcAudience` → throws `internalJobAuthNotConfiguredError()` (`503`).
    - Checks `X-Internal-Job-Secret` with constant-time `timingSafeEqual(sha256(expected), sha256(received))`.
    - Else checks `Authorization: Bearer <token>` via `oidcVerifier.verifyIdToken(...)` when `internalJobOidcAudience` is configured.
    - Otherwise throws `unauthenticatedError()` (`401 UNAUTHENTICATED`).
  - `internal-jobs-route.ts`: register `POST ${INTERNAL_FLUSH_WISHLIST_DIGESTS_PATH}` guarded by `createRequireInternalJobAuth`, emitting `CACHE_NO_STORE`, and returning `200 OK` `{ scannedCount, sentCount, cancelledCount, skippedCount, failedCount }`. Treats `req.body === undefined || req.body === null || req.body === ''` as `{}` before `EMPTY_BODY_SCHEMA.parse(...)` (configuring clean content-type/empty-body handling on the route so both bare `POST` with omitted `Content-Type` / empty body AND `Content-Type: application/json` with `{}` succeed cleanly, while non-empty/invalid bodies reject with `400 VALIDATION_ERROR`).
  - `build-server.ts` & `index.ts`: wire `ResendNotificationSender` in `index.ts` when `config.resendApiKey && config.emailFromAddress` are set (else `ConsoleNotificationSender`, logging a `warn` in `production`), wire `FirestoreInviteEmailRepository`, `FirestoreNotificationTargetRepository`, `FirestoreWishlistDigestRepository`, and `GoogleOidcTokenVerifier` in `index.ts` (leaving `notificationTargetRepository` `undefined` by default in `buildServer`), and extract a dedicated route registration helper in `build-server.ts` so `buildServer` stays comfortably `< 100` physical lines.

### 3.3 Web Frontend (`web/` — `@ssanta/web`)

- **API Client (`web/src/adapters/groups-client.ts`):**
  - Add `sendInviteEmails(groupId: string, input: S.SendInviteEmailsRequestInput, signal?: AbortSignal): Promise<S.SendInviteEmailsResponse>` calling `POST /api/v1/groups/:groupId/invite/emails`.
- **State & Pure Input Parser (`web/src/state/`):**
  - `invite-email-input.ts`: pure `parseInviteEmailInput(raw: string)` splitting on commas, semicolons, and whitespace/newlines, trimming, lowercasing, deduplicating, returning `{ ok: true, emails }` or `{ ok: false, errorKey }` (`'invites.emailClientEmpty'`, `'invites.emailClientTooMany'`, `'invites.emailClientInvalid'`). Reuses `@ssanta/shared`'s `NormalizedEmailAddressSchema` and `MAX_INVITE_EMAILS_PER_REQUEST` so client and server validation stay 100% identical!
  - `use-group-detail.ts`: extract a dedicated `useInviteEmailAction(...)` hook (with `groupId`/`groupGen`/`mounted` stale-reset guard and synchronous in-flight ref guard, keeping every function in `use-group-detail.ts` comfortably `< 100` lines) exposing `isSendingInviteEmails` and `sendInviteEmails(emails: readonly string[]): Promise<SendInviteEmailsActionResult>` on `GroupDetailState`. Updates both `group.invite.inviteEmailCount` and `inviteCredentials.inviteEmailCount` live in state without losing the active invite link/code, and returns `{ ok: true, sentCount, requestedCount, inviteEmailCount, inviteEmailCap } | { ok: false, errorKey, code? }`.
- **Stateless UI Component (`web/src/ui/GroupInviteEmailsForm.tsx` embedded in `GroupInviteCard.tsx`):**
  - Strictly zero `adapters/` or `firebase/*` imports, `< 100` physical lines per function, zero hardcoded strings.
  - Wired inside `GroupInviteCard.tsx` directly from `state: GroupDetailState` (`state.group?.status`, `state.inviteCredentials`, `state.isSendingInviteEmails`, `state.sendInviteEmails`) so `GroupDetailPage.tsx` needs **ZERO edits**.
  - Rendered **ONLY** when `s.inviteStatus === 'ready' && inv !== null` (replacing `<p ...>{t('invites.inviteEmailsComingSoon')}</p>` inside that ready block so the form never mounts while invite credentials are loading or errored).
  - Receives `{ inviteCredentials, groupStatus, isArchived, isBusy, onSendInviteEmails, t }`.
  - Computes disabled reason cleanly (`ARCHIVED`, `DRAWN`, `!inviteEnabled || !hasActiveToken || !inviteUrl`, or `inviteEmailCount >= inviteEmailCap`).
  - Uses `flex-wrap` header layout (title + quota badge) and `w-full` textarea + submit button (`min-h-12`) so long Russian (`ru`) copy never overflows narrow viewports or the `wide:col-span-4` embedded sidebar layout.
  - Displays quota badge (`t('invites.emailQuotaBadge', { used, cap })`), multiline textarea, client validation (including remaining quota check `emails.length > cap - used`), submit button (`min-h-12`), localized success / partial-delivery `role="status"` notice, and localized `role="alert"` error notice preserving draft input on error.

### 3.4 Firebase Rules, Indexes & Emulator Config (`firebase/`)

- **`firebase/firestore.rules`:** Global default-deny (`allow read, write: if false;`) already protects all 13 collections including `wishlistDigests` and `auditEvents`. Zero changes required.
- **`firebase/firestore.indexes.json`:** Already declares the exact `COLLECTION_GROUP` composite index required by the digest sweeper:
  - `collectionGroup: "wishlistDigests"`, `queryScope: "COLLECTION_GROUP"`, fields `[{ fieldPath: "status", order: "ASCENDING" }, { fieldPath: "sendAfterAt", order: "ASCENDING" }]`.
  - Zero index changes required; run `npm run test:rules` to verify rules remain 100% green.

### 3.5 Infrastructure, Resend DNS & Cloud Scheduler Runbook (`infra/`)

Update `infra/README.md` and `infra/docs/architecture.md` (in PR 6) with verified production setup steps for `ssanta-7d0b4` (`https://santa.kulikov.software`, Cloud Run `ssanta-backend` in `us-central1`):

1. **Resend Domain Verification on GoDaddy DNS:**
   - Add sending domain (e.g., `santa.kulikov.software` or `send.santa.kulikov.software`) in Resend dashboard.
   - Publish GoDaddy DNS records: SPF `TXT` (or `MX`/`TXT` on `send` subdomain), Resend DKIM `TXT`, and `_dmarc` `TXT` (`v=DMARC1; p=quarantine; ...`), and disable open/click tracking in Resend domain settings (privacy-first compliance).
   - Store `RESEND_API_KEY` in GCP Secret Manager and mount into Cloud Run `ssanta-backend` alongside `EMAIL_FROM_ADDRESS="Secret Santa <noreply@santa.kulikov.software>"`.
2. **Cloud Scheduler Job (`flush-wishlist-digests`):**
   - Schedule: `*/5 * * * *` (every 5 minutes) targeting `POST https://<cloud-run-service-url>/internal/jobs/flush-wishlist-digests` directly (never through Firebase Hosting `/api/**`).
   - Explicit request flags in `gcloud scheduler jobs create http`: pass `--http-method=POST --headers="Content-Type=application/json" --message-body="{}"` so JSON body parsing is unambiguous across proxies and Fastify 5.
   - Authentication: dedicated least-privilege GCP service account with `roles/run.invoker` sending an OIDC token (`audience = https://<cloud-run-service-url>`), configured on Cloud Run with both `INTERNAL_JOB_OIDC_AUDIENCE` and `INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` (`INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` is fail-closed required whenever `INTERNAL_JOB_OIDC_AUDIENCE` is configured in `NODE_ENV=production`), or `INTERNAL_JOB_SECRET` in GCP Secret Manager for header auth / VPS cron.
3. **VPS Portability Parity:**
   - Host `cron` entry (`*/5 * * * *`) calling `curl -fsS -X POST -H "X-Internal-Job-Secret: $INTERNAL_JOB_SECRET" http://127.0.0.1:8080/internal/jobs/flush-wishlist-digests` while reverse proxy blocks `/internal/*` externally.

## 4. Testing Strategy

- **Shared Unit & Template Security Tests (`shared/` — Vitest, PR 1):**
  - `shared/tests/notifications.test.ts`:
    - `SendInviteEmailsRequestSchema`: trims/lowercases/deduplicates emails, enforces `1..20` raw array bound before deduplication, rejects invalid emails, control characters, >254 chars, and `.strict()` unknown keys.
    - `SendInviteEmailsResponseSchema` & `FlushWishlistDigestsResponseSchema`: `.strict()` round-trip validation.
    - `email-templates.ts`: renders all 5 templates in both `en` and `ru`; verifies single-pass interpolation & sanitization with adversarial input `"$50 $& {{groupName}} <script>\r\nInjected"` across subject, HTML, and plain-text bodies (asserting zero `$&` corruption, zero `{{groupName}}` re-interpolation, zero double-escaping, HTML escaping of `<script>`, `"`, `'`, `&`, and CR/LF stripping across subject, HTML, and text); verifies `Intl.DateTimeFormat` invalid-date guard and `Intl.NumberFormat` incomplete-budget guard; verifies rejection of `javascript:` CTA URLs; verifies zero tracking pixels (`<img`, `pixel`, `utm_`); verifies `DRAW_READY`/`REDRAW_READY` contain zero giftee data and `ANONYMOUS_QA_MESSAGE` (`GIFTEE`) contains zero Santa identity or message body.
    - `en.json` & `ru.json` 1:1 i18n key parity remains green.
- **Backend Transport, Config & Redaction Tests (`backend/` — Vitest, PR 2):**
  - `backend/tests/resend-notification-sender.test.ts` & `backend/tests/email-batch-dispatcher.test.ts` (sharing deterministic `backend/tests/support/virtual-clock.ts`): mocks `ResendEmailClient` and tests `OutboundRatePacer` (`resend-rate-pacer.ts`) and bounded batch orchestration (`EMAIL_DISPATCH_CONCURRENCY = 5`), verifies `from`, `to`, `subject`, `html`, `text`, and `idempotencyKey` pass-through; verifies pre-pacing suppression for `@ssanta.test` / `@santa.test` and subdomains (zero outbound calls and zero pacing delay); verifies process-wide pacing at `minIntervalMs = 550` ms under concurrent callers and multi-recipient batches; verifies `DEFAULT_RESEND_MAX_RETRIES = 4` retries (5 total attempts) on retryable failures—`429` / `rate_limit_exceeded` (excluding quota exhaustion), transient `5xx` / `internal_server_error`, Resend SDK v6 network/transport `application_error` with `statusCode: null`, and thrown transport errors—reusing the exact same `idempotencyKey`, honoring case-insensitive `Retry-After` (delta-seconds and HTTP-date, clamped to `[minIntervalMs, 10_000 ms]`) or capped exponential backoff (`1000`/`2000`/`4000`/`8000` ms, max `10_000 ms`), and advancing shared pacer cooldown (`deferUntil`) on `429` rate-limit errors even when `maxRetries` is exhausted; explicitly tests fail-fast zero-retry handling with no `deferUntil` cooldown stall for permanent `4xx` errors (`400`, `401`, `403`, and `{ data: null, error: { name: 'validation_error', statusCode: 422, message: 'Invalid recipient alice@secret.test' } }`) **AND** non-transient `429` quota exhaustion (`daily_quota_exceeded`, `monthly_quota_exceeded`), plus exhausted thrown transport errors, asserting promise rejection with sanitized `'Resend email delivery failed'` and **zero PII** (`alice@secret.test`, `error.message`, `to`, `subject`, `html`, `text`, API key) in thrown errors and captured Pino logs (only sanitized retry/failure metadata `transport`, `category`, `locale`, `idempotencyKey`, `attempt`, `delayMs`, `errorName`, `statusCode`); verifies `ConsoleNotificationSender` logs strictly `{ transport, category, locale, idempotencyKey }`.
  - `backend/tests/env.test.ts` & `backend/tests/logger-redaction.test.ts`: verifies `RESEND_API_KEY` requires `EMAIL_FROM_ADDRESS`, rejects `INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` without `INTERNAL_JOB_OIDC_AUDIENCE`, rejects `INTERNAL_JOB_OIDC_AUDIENCE` without `INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` in `NODE_ENV=production` (while allowing it in `development`/`test`), rejects control chars / `,` / `;` / nested or unmatched `<` `>` / invalid email in `EMAIL_FROM_ADDRESS`, rejects control chars in `RESEND_API_KEY` & `INTERNAL_JOB_SECRET` and internal whitespace in `RESEND_API_KEY`, enforces `>= 32` chars for `INTERNAL_JOB_SECRET` in production, and verifies Pino redacts `to`, `recipient`, `recipients`, `html`, `text`, `subject`, `inviteEmail`, `inviteEmails`, `resendApiKey`, `internalJobSecret`, `digestId`, and `x-internal-job-secret` header.
- **Backend Invite-Email Contract & `FakeFirestore` Tests (`backend/` — Vitest, PR 3 — `T-04`, `T-14`, `T-15`):**
  - Auth/role checks (`401`, `403 EMAIL_NOT_VERIFIED`, `403 FORBIDDEN` for non-admin, `404` missing group).
  - Top-level `error.messageKey` validation checks: `errors.inviteEmailsEmpty`, `errors.inviteEmailsTooMany` (checked pre-dedup), `errors.inviteEmailInvalid`, vs `errors.validationFailed` on `.strict()` unknown fields / non-object body.
  - `Cache-Control: no-store`, case-insensitive deduplication, per-Admin/group rate limit (`5 / 10 min` -> `429 RATE_LIMITED` + `Retry-After`), `ARCHIVED` (`409 GROUP_ARCHIVED`), paused/revoked/`DRAWN` (`409 INVITE_DISABLED`), undecryptable ciphertext (`409 INVITE_DISABLED` `'errors.inviteRotateRequired'` with ZERO quota increment and ZERO audit event), legacy group with `inviteCodeCiphertext === null` succeeds (link only), missing `users/{actorUid}` falls back cleanly to `'en'`, cap enforcement (`inviteEmailCount + unique > 100` -> `409 INVITE_EMAIL_LIMIT_REACHED`), atomic `INVITE_EMAILS_SENT` audit event contains strictly `{ recipientCount }`, Admin locale used (`en` / `ru`), partial delivery (`1 <= deliveredCount < unique`) returns `200` with actual `sentCount` and conservative `inviteEmailCount`, total transport failure (`deliveredCount === 0`) refunds `inviteEmailCount` (clamped `>= 0`) and returns `500` (`errors.emailDeliveryFailed`), and Pino spy confirms zero recipient emails or raw invite links/codes logged.
- **Backend Draw, Re-Draw & Q&A Dispatch & Secrecy Tests (`backend/` — Vitest, PR 4 — `T-15`):**
  - `POST /draw` & `POST /redraw`: dispatches `DRAW_READY` / `REDRAW_READY` to all participating members in each user's preferred locale (`en`/`ru`), ignores `wishlistUpdates: false` and `anonymousQa: false` (`A-15`), excludes non-participating Admin (`A-6`), handles missing `users/{uid}` docs cleanly without crashing, asserts ZERO giftee display names/UIDs/emails in any sent email, asserts draw still returns `201` when `NotificationSender` throws, and Pino spy confirms zero PII.
  - `POST /qa/threads/:threadId/messages`:
    - Santa → Giftee: sends localized email when `anonymousQa !== false`, skips when `anonymousQa === false`, asserts ZERO Santa UID/name/email and ZERO message body in subject/HTML/text.
    - Giftee → Santa: sends localized email including `gifteeDisplayName` when `anonymousQa !== false`, skips when `anonymousQa === false`, asserts ZERO message body in subject/HTML/text.
    - Provider failure never breaks HTTP `201`; Pino spy confirms zero PII or message body.
- **Backend Internal Digest Sweeper & Concurrency Tests (`backend/` — Vitest, PR 5 — `T-16`):**
  - Fail-closed auth: `503` when neither secret nor OIDC audience configured; `401` on wrong/missing secret or invalid OIDC token; `200` with valid timing-safe `X-Internal-Job-Secret`; `200` with valid mocked OIDC token (and `401` if service account email mismatches).
  - Request body / `Content-Type` compatibility: explicitly tests **BOTH** empty `POST` with no body and omitted `Content-Type` **AND** `POST` with `Content-Type: application/json` and body `{}` (plus `400 VALIDATION_ERROR` on non-empty/unknown JSON body).
  - `Cache-Control: no-store`.
  - Sweeper behavior with `FakeFirestore` `collectionGroup('wishlistDigests')` + `'<='` operator (including null/undefined/type-mismatch safety):
    - Sends 1 localized email (`en`/`ru`) for due `PENDING` digest (`sendAfterAt <= now`), transitions doc to `SENT` with `sentAt`, asserts ZERO wishlist item titles/URLs/notes/prices in email, asserts hashed idempotency key does NOT contain raw `gifteeUid` or `digestId`.
    - Leaves future digests (`sendAfterAt > now`) untouched.
    - Cancels (`status: 'CANCELLED'`) digests when group is `REDRAW_REQUIRED`, `ARCHIVED`, `activeDrawId !== digest.drawId` (post-Re-Draw), member removed/opted out, or Santa has `wishlistUpdates === false`.
    - Idempotency / concurrency: running two sweeps back-to-back (or a concurrent edit advancing `sendAfterAt` before claim) never sends a duplicate email (`skippedCount` incremented cleanly).
    - Bounded batch (`<= 50`) and per-item claim or provider failure increments `failedCount` and logs zero `digestId` without aborting remaining digests.
- **Web Client, Hook & UI Component Tests (`web/` — Vitest + Testing Library, PR 6):**
  - `parseInviteEmailInput`: comma/newline/semicolon/space splitting, deduplication, empty/invalid/`> 20` rejection.
  - `groups-client.test.ts`: `sendInviteEmails` endpoint path, payload, `AbortSignal`, Zod response parsing.
  - `use-group-detail.test.ts`: `sendInviteEmails` updates `inviteEmailCount` in both `group.invite` and `inviteCredentials` while preserving active invite URL/code, guards against stale group switches/unmount, and handles error responses cleanly.
  - `GroupInviteEmailsForm` & `GroupInviteCard` tests in `en` and `ru`: does NOT render while `inviteStatus` is `'loading'` or `'error'`, ready state, quota display, client validation (invalid email, >20, exceeds remaining quota), sending/disabled states (paused, revoked / `!hasActiveToken || !inviteUrl`, `DRAWN`, `ARCHIVED`, cap reached), success & partial-delivery banners, draft preserved on error, responsive `flex-wrap`/`w-full` layout for `ru` copy, and zero `inviteEmailsComingSoon` placeholder remaining.

## 5. Planned Commit Stack

All stacked PRs stay strictly under **750 hand-written changed lines** (`additions + deletions`, excluding `.md` and lockfiles) each, with every PR independently compilable and 100% green across `npm run lint`, `npm run typecheck`, `npm run build`, and `npm test`:

| PR | Scope | Files Owned | Est. Hand-Written Lines |
| --- | --- | --- | --- |
| **PR 1** | `feat(shared)` — Notification Contracts, Pure Email Templates & i18n | `shared/src/domain/constants.ts`, `shared/src/contracts/notifications.ts`, `shared/src/domain/email-templates.ts`, `shared/src/index.ts`, `shared/src/i18n/locales/{en,ru}.json` (keeping `invites.inviteEmailsComingSoon` until PR 6b), `shared/tests/notifications.test.ts`, `shared/` docs | ~550 |
| **PR 2** | `feat(backend)` — `NotificationSender` Upgrade, Resend Adapter, Env Config & Redaction | `backend/package.json` (`resend`, `google-auth-library`), `eslint.config.mjs`, `backend/.env.example`, `backend/src/ports/notification-sender.ts`, `backend/src/adapters/{resend,console}-notification-sender.ts`, `backend/src/config/{env,logger}.ts`, `backend/src/application/app-error.ts`, `backend/src/index.ts` (Resend vs Console selection), `backend/tests/support/memory-log-capture.ts`, `backend/tests/{resend-notification-sender,env,logger-redaction}.test.ts` | ~690 |
| **PR 3a** | `feat(backend)` — Invite Email Repository, Port & Bounded Batch Dispatcher | `backend/src/ports/invite-email-repository.ts`, `backend/src/adapters/firestore-invite-email-repository.ts`, `backend/src/application/email-batch-dispatcher.ts`, `backend/tests/firestore-invite-email-repository.test.ts` | ~400 |
| **PR 3b** | `feat(backend)` — Admin Invite Emails Use Case, HTTP Route & Contract Tests | `backend/src/application/invite-email-use-cases.ts`, `backend/src/http/invites-route.ts`, `backend/src/http/build-server.ts`, `backend/src/index.ts`, `backend/tests/support/in-memory-invite-email-repository.ts`, `backend/tests/invite-emails-api.test.ts` (`T-04`, `T-14`, `T-15`) | ~700 |
| **PR 4a** | `feat(backend)` — Notification Target Repository & Draw/Q&A Dispatchers | `backend/src/ports/notification-target-repository.ts`, `backend/src/adapters/firestore-notification-target-repository.ts`, `backend/src/application/notification-dispatch.ts`, `backend/tests/firestore-notification-target-repository.test.ts` | ~440 |
| **PR 4b** | `feat(backend)` — Draw, Re-Draw & Anonymous Q&A Post-Commit Notification Wiring | `backend/src/application/{draw,qa}-use-cases.ts`, `backend/src/http/{draw,qa}-route.ts`, `backend/src/http/build-server.ts`, `backend/src/index.ts`, `backend/tests/support/in-memory-notification-target-repository.ts`, `backend/tests/draw-qa-notifications.test.ts` (`T-15`) | ~590 |
| **PR 5a** | `feat(backend)` — Wishlist Digest Repository, OIDC Verifier & `FakeFirestore` `<=` | `backend/src/adapters/firestore-group-mappers.ts`, `backend/tests/support/fake-firestore.ts`, `backend/src/ports/internal-job-oidc-verifier.ts`, `backend/src/adapters/google-oidc-token-verifier.ts`, `backend/src/ports/wishlist-digest-sweeper-repository.ts`, `backend/src/adapters/firestore-wishlist-digest-repository.ts`, `backend/tests/firestore-wishlist-digest-repository.test.ts` | ~490 |
| **PR 5b** | `feat(backend)` — Internal Wishlist Digest Sweeper Auth, Route, Tests & Backend Docs | `backend/src/application/internal-job-auth.ts`, `backend/src/application/wishlist-digest-use-cases.ts`, `backend/src/http/internal-jobs-route.ts`, `backend/src/http/build-server.ts`, `backend/src/index.ts`, `backend/tests/support/in-memory-wishlist-digest-repository.ts`, `backend/tests/wishlist-digest-job-api.test.ts` (`T-16`), `backend/` docs | ~700 |
| **PR 6a** | `feat(web)` — Invite Emails API Client, Input Parser & `useGroupDetail` Hook | `web/src/adapters/groups-client.ts`, `web/src/state/invite-email-input.ts`, `web/src/state/use-group-detail.ts`, `web/tests/{groups-client.test.ts,use-group-detail.test.tsx,GroupDetailPage.test.tsx,GroupDetailWishlistsQa.test.tsx,GroupDrawAndExclusions.test.tsx}` | ~270 |
| **PR 6b** | `feat(web)` — `GroupInviteEmailsForm`, `GroupInviteCard`, i18n Cleanup & M5 Launch Docs | `web/src/ui/GroupInviteEmailsForm.tsx`, `web/src/ui/GroupInviteCard.tsx`, `web/tests/GroupInviteEmailsForm.test.tsx`, remove `invites.inviteEmailsComingSoon` from `shared/src/i18n/locales/{en,ru}.json` & `shared/tests/notifications.test.ts`, `web/` & `infra/` production runbook docs, Feature `007` -> `Implemented`, Milestone `M5` -> `Complete`, and M5 completion changelog | ~580 |

## 6. Risks & Open Questions

- **Risk 1 — Accidental Leakage of Giftee Names, Santa Identity, Private Wishlist Items, or Q&A Message Bodies in Outbound Emails:** Even a single miswired field could break core secrecy promises (`PR-5`, `PR-6`, `PR-7`).
  - *Mitigation:* Structural isolation (`findDrawNotificationContext` never reads `assignments`; `findQaNotificationContext` never reads Santa's profile/member doc on `SANTA -> GIFTEE`; `claimDueWishlistDigest` never reads `wishlists/{gifteeUid}`), compile-time TypeScript discriminated union on `renderAnonymousQaMessageEmail`, and automated negative secrecy assertions (`T-15`, `T-16`).
- **Risk 2 — PII Leakage via `digestId` (`${drawId}_${gifteeUid}`) or `idempotencyKey` in Logs:** Logging raw `digestId` or raw recipient emails inside `idempotencyKey` would violate `architecture-guidelines.md` §5.3.
  - *Mitigation:* SHA-256 hash recipient emails and `${groupId}:${digestId}` before embedding in `idempotencyKey`, add `'digestId'` and all email fields to Pino `SENSITIVE_LOG_FIELDS`, and verify with Pino memory-stream capture tests.
- **Risk 3 — Cloud Run Request-Scoped CPU Throttling Dropping Background Emails:** Firing unawaited `void sendEmails()` after sending HTTP `201` on `/draw`, `/redraw`, or `/qa/messages` risks Cloud Run throttling or freezing the container mid-send.
  - *Mitigation:* Await best-effort bounded-concurrency (`5`) dispatch inside `try/catch` before returning HTTP `201`, guaranteeing delivery while never failing the API mutation on email provider errors.
- **Risk 4 — Duplicate Wishlist Digest Emails Under Overlapping Scheduler Runs:** Two concurrent Cloud Scheduler triggers could sweep the same due `PENDING` digest.
  - *Mitigation:* Each candidate digest is claimed individually inside an atomic Firestore transaction transitioning `PENDING -> SENT` **before** invoking Resend, and Resend receives a deterministic `Idempotency-Key` header as defense-in-depth.
- **Risk 5 — Pending UX Polish Stack (`#68`–`#73`) Merge Alignment on `GroupInviteCard.tsx`:** Pending UX PRs add an optional `embedded` sidebar mode (`wide:col-span-4`) to `GroupInviteCard.tsx` and introduce `InviteCiphertextDecryptionError` in `fix/ux-pr01-invite-decrypt-recovery`.
  - *Mitigation:* Encapsulate the entire invite-email UI in a self-contained `GroupInviteEmailsForm.tsx` component (using `flex-wrap` header + `w-full` textarea/button for narrow/Russian copy), rendered strictly inside `s.inviteStatus === 'ready' && inv` in `GroupInviteCard.tsx` and wired directly from `state: GroupDetailState` (requiring zero edits to `GroupDetailPage.tsx`), while `decryptCredentials` catches all decryption errors including `InviteCiphertextDecryptionError`.
