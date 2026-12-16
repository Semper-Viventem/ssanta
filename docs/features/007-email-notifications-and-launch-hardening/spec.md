# Feature Specification: 007 — Transactional Email Notifications, Debounced Wishlist Digests & Launch Hardening

- **Status:** Implemented
- **Related Product Requirements:** `PR-2`, `PR-5`, `PR-6`, `PR-7`, `PR-8`, `A-3`, `A-5`, `A-7`, `A-10`, `A-15`, `A-16`, `A-18` (from [docs/product/requirements.md](../../product/requirements.md))
- **Target Milestone:** `M5`
- **Technical Plan:** [plan.md](plan.md)

## 1. Problem Statement & User Value

Milestones `M1`–`M4` (Features `001`–`006`) delivered the complete interactive **Secret Santa (`ssanta`)** experience — verified Firebase Auth, user profiles and notification preferences, private groups, shareable invite links and short invite codes, Admin exclusions, atomic Secret Santa draws and re-draws, per-group wishlists with server-enforced visibility, and dual-thread anonymous Q&A — and live production is running on `https://santa.kulikov.software` (Firebase Hosting + Cloud Run `ssanta-backend`).

However, outbound transactional email delivery is still routed through a console stub, the optional Admin invite-email composer is not yet wired, and post-draw `PENDING` wishlist digests persisted by Feature `006` are not yet swept and delivered. Without real transactional email notifications, participants have to check the web app manually to learn when names are drawn, when an Admin runs a re-draw, when their assigned recipient updates their wishlist, or when a new anonymous Q&A message arrives.

Feature `007` completes Milestone `M5` by delivering all four v1 privacy-first transactional email categories via **Resend** behind the existing `NotificationSender` port, a fail-closed internal wishlist-digest sweeper endpoint for Cloud Scheduler / cron, the localized Admin invite-email composer in the web UI, and production launch hardening:

1. **Optional Admin-Triggered Group Invitation Emails (`POST /api/v1/groups/:groupId/invite/emails`, `PR-2`, `PR-8`, `A-18`):** Group Admins can enter up to `20` recipient email addresses at a time (capped at `100` cumulative emails per group and rate-limited per Admin/group) to send localized (`en` / `ru`) invitation emails containing the group's shareable invite link and paired short invite code (`XXXX-XXXX`).
2. **Mandatory Draw Ready & Admin Re-Draw Notifications (`DRAW_READY` & `REDRAW_READY`, `PR-5`, `PR-8`, `A-15`):** Executing an initial draw or Admin Re-Draw dispatches mandatory, localized transactional emails to every participating member — containing strictly safe metadata and an in-app link, **never** the assigned giftee's name or UID.
3. **Debounced Post-Draw Wishlist Update Digest & Sweeper (`POST /internal/jobs/flush-wishlist-digests`, `PR-6`, `PR-8`, `A-7`, `A-15`):** A fail-closed internal scheduled job sweeps due `PENDING` `wishlistDigests` (`sendAfterAt <= now`), atomically verifies draw/membership/preference state, cancels stale or opted-out digests, claims due digests at-most-once (`SENT`), and dispatches one clean localized digest email to the assigned Secret Santa — **never** leaking private wishlist item titles, URLs, notes, or prices.
4. **Anonymous Q&A Message Notifications (`ANONYMOUS_QA_MESSAGE`, `PR-7`, `PR-8`, `A-15`):** Posting a message in an active Q&A thread dispatches a localized notification to the counterpart when `notificationPrefs.anonymousQa !== false` — preserving complete Secret Santa anonymity when notifying the Giftee and **never** including raw message bodies in any outbound email.
5. **Resend Provider Adapter, Safe Fallback & Launch Hardening:** Official `resend` SDK behind `NotificationSender` with HTML-escaped, tracking-free `en`/`ru` templates, zero-PII structured logging, graceful local/pre-DNS fallback to `ConsoleNotificationSender`, and Cloud Scheduler + GoDaddy SPF/DKIM/DMARC production runbook updates.

## 2. User Stories

- As a **group admin**, I want to optionally email our group's shareable invite link and short invite code to participants directly from the group invite panel (with clear remaining quota feedback) so that friends or coworkers can join without me manually composing individual emails.
- As a **participating member**, I want to automatically receive an email in my preferred language (`en` or `ru`) as soon as names are drawn or re-drawn — linking safely to the app without spoiling my match in my inbox — so that I never miss an exchange round.
- As an **assigned Secret Santa**, I want to receive a single batched email after my giftee finishes updating their wishlist (unless I opted out in my profile) so that I see their latest ideas promptly without getting spammed for every single item edit.
- As a **giftee or Secret Santa**, I want to receive an email notification when a new anonymous Q&A message arrives (unless I opted out in my profile), with complete guarantee that my Secret Santa's identity and private message contents are never exposed in email headers, subjects, or bodies.
- As a **platform operator**, I want the wishlist-digest sweeper endpoint locked outside public Hosting rewrites behind fail-closed authentication and all email provider logs scrubbed of PII so production operates securely and reliably on Cloud Run or a VPS.

## 3. Functional Requirements & Acceptance Criteria

- [ ] **AC-1 (Admin Group Invitation Emails API — `POST /api/v1/groups/:groupId/invite/emails`):**
  - Requires Firebase Auth + verified email (`401 UNAUTHENTICATED` / `403 EMAIL_NOT_VERIFIED`) and verified group **`ADMIN`** role (`404 NOT_FOUND` if group missing; `403 FORBIDDEN` if non-admin).
  - Emits **`Cache-Control: no-store`** (alongside `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`).
  - Enforces a per-Admin/group sliding-window rate limit (`INVITE_EMAILS_RATE_LIMIT_MAX = 5` requests per `INVITE_EMAILS_RATE_LIMIT_WINDOW_MS = 600_000` ms / 10 minutes), returning `429 RATE_LIMITED` with `Retry-After` when exceeded (`A-18`).
  - Validates `.strict()` JSON body `{ emails }`:
    - Raw `emails` array MUST contain between `1` and `MAX_INVITE_EMAILS_PER_REQUEST` (`20`) entries (checked **before** deduplication so empty or oversized duplicate payloads are rejected with `400 VALIDATION_ERROR` and top-level `error.messageKey` set to `'errors.inviteEmailsEmpty'` or `'errors.inviteEmailsTooMany'`).
    - Every entry is trimmed, lowercased, checked for zero ASCII control characters, max length `MAX_EMAIL_LENGTH` (`254`), and valid email format (`400 VALIDATION_ERROR` with top-level `error.messageKey: 'errors.inviteEmailInvalid'` on any invalid entry). Non-object bodies or `.strict()` unknown fields retain `'errors.validationFailed'`.
    - Validated emails are deduplicated case-insensitively server-side while preserving order (`uniqueEmails`). Sending to the Admin's own email address or an existing group member's email address is permitted (joining via invite link/code is idempotent for existing members).
  - Inside a single atomic Firestore transaction (strictly read-before-write):
    - Rejects `ARCHIVED` groups with `409 GROUP_ARCHIVED` (`A-16`).
    - Rejects `inviteEnabled === false`, `inviteTokenHash === null`, `inviteTokenCiphertext === null`, or `status === 'DRAWN'` with `409 INVITE_DISABLED` (`A-3`).
    - Decrypts `inviteTokenCiphertext` (`groupId` AAD) — and `inviteCodeCiphertext` (`${groupId}:invite-code` AAD) when non-null — **before** mutating Firestore; if decryption fails (e.g., corrupted or rotated-key ciphertext), aborts cleanly with `409 INVITE_DISABLED` (`messageKey: 'errors.inviteRotateRequired'`) consuming **zero** email quota and writing **zero** audit events. *(Legacy pre-Feature-004 groups with `inviteCodeCiphertext === null` still succeed and send the invite link without a short code.)*
    - Checks `group.inviteEmailCount + uniqueEmails.length <= MAX_INVITE_EMAILS_PER_GROUP` (`100`, `A-18`); if exceeded, aborts with `409 INVITE_EMAIL_LIMIT_REACHED` (`messageKey: 'errors.inviteEmailLimitReached'`, `details: { cap: 100, sentCount: group.inviteEmailCount, requestedCount: uniqueEmails.length }`).
    - Atomically increments `groups/{groupId}.inviteEmailCount` by `uniqueEmails.length` (`updatedAt: now`) and appends `INVITE_EMAILS_SENT` audit event recording strictly `{ recipientCount: uniqueEmails.length }` (ZERO email addresses!).
  - Post-commit (outside the transaction):
    - Renders localized HTML + plain-text invitation emails using the Admin's preferred `users/{actorUid}.locale` (`en` fallback), containing strictly group name, organizer display name, optional formatted budget/exchange date, shareable invite URL, optional short invite code (`XXXX-XXXX`), and a clear privacy notice that sign-in is required to view details and join.
    - Dispatches to each deduplicated recipient via `NotificationSender.sendEmail(...)` with bounded concurrency (`EMAIL_DISPATCH_CONCURRENCY = 5`) and hashed non-PII idempotency keys (`invite:${groupId}:${updatedAtIso}:${sha256(email).slice(0, 16)}`).
    - If `deliveredCount === 0` (total transport failure), runs a best-effort compensating Firestore transaction decrementing `groups/{groupId}.inviteEmailCount` by `uniqueEmails.length` (clamped `>= 0`) so a provider outage never burns the group's 100-email lifetime cap, logs strictly non-PII failure metadata, and returns `500 INTERNAL_ERROR` (`messageKey: 'errors.emailDeliveryFailed'`).
    - Otherwise (`deliveredCount >= 1`), returns `200 OK` `{ sentCount: deliveredCount, inviteEmailCount, inviteEmailCap: 100 }`. On partial delivery (`1 <= deliveredCount < uniqueEmails.length`), `inviteEmailCount` intentionally retains conservative accounting for the attempted batch while `sentCount` reports actual `deliveredCount`.

- [ ] **AC-2 (Mandatory Draw Ready & Re-Draw Notifications — `DRAW_READY` & `REDRAW_READY`):**
  - Triggered post-commit after `POST /api/v1/groups/:groupId/draw` (`DRAW_READY`) and `POST /api/v1/groups/:groupId/redraw` (`REDRAW_READY`).
  - Mandatory transactional category (`A-15`): sent to **every** participating member (`isParticipating === true`) regardless of their `notificationPrefs.wishlistUpdates` or `notificationPrefs.anonymousQa` settings; non-participating Admins (`isParticipating === false`) do **not** receive draw assignment emails (`A-6`).
  - Each recipient receives an email localized in their own `users/{uid}.locale` (`en` fallback).
  - **Strict Secrecy:** Outbound email subject, HTML body, and plain-text body contain **ONLY** the group name, round indicator (initial draw vs. re-draw), and direct app link `${APP_BASE_URL}/groups/${encodeURIComponent(groupId)}` — **NEVER** the assigned giftee's display name, email, or UID, and never any assignment graph data.
  - **Best-Effort Delivery & Cloud Run Safety:** Awaited inside a `try/catch` with `Promise.allSettled` and bounded concurrency (`EMAIL_DISPATCH_CONCURRENCY = 5`) before returning HTTP `201` (preventing Cloud Run post-response CPU throttling from killing in-flight sends), while guaranteeing that email provider or profile-lookup failures **NEVER** fail or roll back the committed draw/re-draw HTTP `201` response. Logs strictly `{ groupId, category, attemptedCount, deliveredCount, failedCount }` (ZERO emails, names, or UIDs).
  - Uses deterministic non-PII idempotency keys (`draw:${drawId}:${sha256(uid).slice(0, 16)}` / `redraw:${drawId}:${sha256(uid).slice(0, 16)}`).

- [ ] **AC-3 (Debounced Wishlist Digest Sweeper — `POST /internal/jobs/flush-wishlist-digests`):**
  - Mounted strictly at `/internal/jobs/flush-wishlist-digests` (outside `/api/v1/*` and Firebase Hosting's public `/api/**` rewrite).
  - Emits **`Cache-Control: no-store`**, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.
  - **Dual-Mode Fail-Closed Authentication:**
    - Supports `X-Internal-Job-Secret` verified via timing-safe SHA-256 comparison against `INTERNAL_JOB_SECRET` (VPS cron, local dev, or Cloud Scheduler header auth).
    - Supports `Authorization: Bearer <OIDC-JWT>` verified via Google OIDC token verification against `INTERNAL_JOB_OIDC_AUDIENCE` and `INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` (`INTERNAL_JOB_OIDC_SERVICE_ACCOUNT_EMAIL` is fail-closed required whenever `INTERNAL_JOB_OIDC_AUDIENCE` is configured in `NODE_ENV=production`, and optional in `development`/`test` for local testing) for Cloud Scheduler / Cloud Run IAM auth.
    - **Fail-Closed:** If **neither** `INTERNAL_JOB_SECRET` nor `INTERNAL_JOB_OIDC_AUDIENCE` is configured, every request is rejected with **`503`** (`code: 'INTERNAL_ERROR'`, `messageKey: 'errors.internalJobAuthNotConfigured'`). If at least one mechanism is configured and the request fails verification, rejects with **`401 UNAUTHENTICATED`**.
  - **Bounded Sweep & Per-Digest Atomic Claim (`A-7`, `A-15`):**
    - Queries `collectionGroup('wishlistDigests').where('status', '==', 'PENDING').where('sendAfterAt', '<=', Timestamp.fromDate(now)).orderBy('sendAfterAt', 'asc').limit(MAX_WISHLIST_DIGEST_SWEEP_BATCH)` (`50`), backed by the existing `COLLECTION_GROUP` index `(status ASC, sendAfterAt ASC)` in `firebase/firestore.indexes.json`.
    - For each candidate digest, runs an individual atomic Firestore transaction (strict read-before-write) reading `wishlistDigests/{digestId}`, `groups/{groupId}`, `members/{santaUid}`, `members/{gifteeUid}`, and `users/{santaUid}`:
      - If missing, `digest.status !== 'PENDING'`, or `digest.sendAfterAt > now` (already claimed concurrently or debounced further by a newer edit): no write, increments `skippedCount`.
      - If `group` missing, `group.status !== 'DRAWN'`, `group.activeDrawId !== digest.drawId`, Santa or Giftee missing or `!isParticipating`, Santa user doc missing, or `users/{santaUid}.notificationPrefs.wishlistUpdates === false`: atomically updates `status: 'CANCELLED'`, `updatedAt: now`, increments `cancelledCount`, and skips sending.
      - Otherwise: atomically updates `status: 'SENT'`, `sentAt: now`, `updatedAt: now` **before** dispatching email (guaranteeing at-most-once delivery under concurrent sweeps!).
    - For each claimed digest, renders localized `WISHLIST_UPDATED` HTML + plain-text email in `users/{santaUid}.locale` (`en` fallback) containing **ONLY** `groupName`, `gifteeDisplayName`, `changeCount` (summary of batched updates), and `${APP_BASE_URL}/groups/${encodeURIComponent(groupId)}` — **NEVER** private wishlist item titles, URLs, notes, or prices!
    - Dispatches via `NotificationSender.sendEmail(...)` with non-PII hashed idempotency key `wishlist-digest:${sha256(groupId + ':' + digestId).slice(0, 16)}:${claimedAtIso}` (hashing `digestId` so the embedded `gifteeUid` is never exposed in logs or provider keys!). Increments `sentCount` on success or `failedCount` on provider failure.
    - Returns `200 OK` `{ scannedCount, sentCount, cancelledCount, skippedCount, failedCount }`.

- [ ] **AC-4 (Anonymous Q&A Message Notifications — `ANONYMOUS_QA_MESSAGE`):**
  - Triggered post-commit after `POST /api/v1/groups/:groupId/qa/threads/:threadId/messages`.
  - Resolves counterpart strictly server-side (`senderRole === 'SANTA'` → notify `gifteeUid`; `senderRole === 'GIFTEE'` → notify `santaUid`) and reads `users/{counterpartUid}`.
  - Honors opt-out preference (`A-15`): if `users/{counterpartUid}.notificationPrefs.anonymousQa === false`, skips sending cleanly.
  - **Strict Anonymity & Privacy (`PR-7`):**
    - **Santa → Giftee:** Email localized in Giftee's locale says *"Your Secret Santa sent you an anonymous message in {groupName}"* + `${APP_BASE_URL}/groups/${encodeURIComponent(groupId)}` — **ZERO** Santa UID, display name, email, avatar, or raw message body! Santa's profile/member document is never even fetched for this path.
    - **Giftee → Santa:** Email localized in Santa's locale says *"{gifteeDisplayName} replied in anonymous Q&A in {groupName}"* + `${APP_BASE_URL}/groups/${encodeURIComponent(groupId)}` — **ZERO** raw message body!
  - Uses idempotency key `qa:${messageId}` (opaque UUIDv4, zero PII).
  - Awaited best-effort inside `try/catch` before HTTP `201` return: provider failure **NEVER** fails or rolls back the `201` message response and logs zero PII or message content.

- [ ] **AC-5 (Resend Adapter, Safe Local Fallback & Localized HTML/Text Templates):**
  - `ResendNotificationSender` implements `NotificationSender` using the official `resend` SDK with `RESEND_API_KEY` and validated `EMAIL_FROM_ADDRESS` (rejecting newlines/control characters; if `RESEND_API_KEY` is configured without `EMAIL_FROM_ADDRESS`, startup fails fast).
  - **Reserved Test-Domain Suppression:** Before acquiring a pacing slot or invoking the Resend API, `ResendNotificationSender` suppresses outbound delivery for reserved synthetic test account domains (`ssanta.test`, `santa.test`, and their subdomains `*.ssanta.test` / `*.santa.test`, case-insensitive) across all notification categories so seeded/manual test accounts incur zero outbound API calls, zero artificial pacing delay, and never consume Resend free-tier quota or trigger provider bounces; suppressed sends resolve cleanly and log strictly `{ transport: 'resend', category, locale, idempotencyKey, suppressed: true, suppressedReason: 'test_email_domain' }` with zero PII.
  - **Process-Wide Outbound Rate Pacing & Transient Retry:**
    - `ResendNotificationSender` (paired with `OutboundRatePacer` in `backend/src/adapters/resend-rate-pacer.ts`) paces all non-suppressed outbound API calls process-wide across all notification flows (`GROUP_INVITE`, `DRAW_READY`, `REDRAW_READY`, `WISHLIST_UPDATED` digests, `ANONYMOUS_QA_MESSAGE`) with default `minIntervalMs = 550` (~1.8 req/s, safely below Resend's default 2 req/s API limit), while preserving `EMAIL_DISPATCH_CONCURRENCY = 5` in `dispatchBoundedEmailBatch` for batch worker orchestration.
    - Automatically retries retryable Resend SDK v6 delivery failures — `HTTP 429` / `rate_limit_exceeded` (excluding quota exhaustion), transient `5xx` / `internal_server_error`, Resend SDK v6 network/transport `application_error` with `statusCode: null`, and thrown transport errors — up to `DEFAULT_RESEND_MAX_RETRIES = 4` retries (5 total attempts) reusing the exact same deterministic `idempotencyKey`.
    - Computes retry delay by honoring Resend's case-insensitive `Retry-After` response header (supporting both delta-seconds and HTTP-date, clamped to `[minIntervalMs, 10_000 ms]`) or falling back to exponential backoff (`1000 ms`, `2000 ms`, `4000 ms`, `8000 ms`, capped at `10_000 ms`), and advances the shared pacer's cooldown (`deferUntil`) on `429` rate-limit errors even if the attempt exhausts `maxRetries` so sibling queued sends pause during the rate-limit window.
    - Fails fast with zero retries and no `deferUntil` cooldown stall on permanent `4xx` errors (`400`, `401`, `403`, `422 validation_error`) and non-transient `429` quota exhaustion (`daily_quota_exceeded`, `monthly_quota_exceeded`).
    - Logs only sanitized retry/failure metadata (`transport`, `category`, `locale`, `idempotencyKey`, `attempt`, `delayMs`, `errorName`, `statusCode`) — zero PII or email content.
  - When `RESEND_API_KEY` is omitted (local dev, tests, or pre-DNS production staging), the server cleanly falls back to `ConsoleNotificationSender` (emitting a startup warning in `production` and logging strictly `{ transport, category, locale, idempotencyKey }` — NEVER `to`, `subject`, `html`, or `text`).
  - All 5 email templates render via pure `@ssanta/shared` functions using `en.json` and `ru.json` bundles (zero hardcoded prose), escape all interpolated values in HTML (`escapeHtml`), strip ASCII control chars / CR / LF (`stripControlChars`) from all single-line user-controlled interpolated values across subjects, HTML, and plain-text bodies, validate `http://` / `https://` CTA URLs, include both HTML and plain-text bodies, and contain **zero tracking pixels, external analytics links, or ads**.

- [ ] **AC-6 (Web Admin Invite-Email Composer in `GroupInviteCard`):**
  - Replaces the `invites.inviteEmailsComingSoon` placeholder in `GroupInviteCard` with an inline, responsive `GroupInviteEmailsForm` (working cleanly in both standard card layout and embedded sidebar layout), rendered strictly when invite credentials are in the `'ready'` state (`inviteStatus === 'ready' && inviteCredentials !== null`).
  - Displays current quota (`inviteEmailCount / inviteEmailCap`) and remaining allowance.
  - Accepts multiple recipient emails separated by commas, semicolons, spaces, or newlines; normalizes (trim/lowercase/deduplicate) and validates client-side (`1..20` emails, valid email format, and remaining group quota check) before calling `POST /api/v1/groups/:groupId/invite/emails`.
  - Automatically disabled with a clear localized reason when the group is `ARCHIVED`, `DRAWN`, invite link is paused/revoked (`!inviteEnabled || !hasActiveToken || !inviteUrl`), or the `100`-email per-group cap is reached (`A-3`, `A-16`, `A-18`).
  - Updates `inviteEmailCount` live in state upon success (reflecting the attempted batch on partial delivery while displaying actual `sentCount`), clears the input on full/partial success, displays localized success feedback (including a clear partial-delivery note if `sentCount < uniqueSubmittedCount`), and preserves the user's input on error (`429 RATE_LIMITED`, `409`, `400`, `500` with server-side quota refund, network failure).
  - Full `en` and `ru` localization with zero hardcoded strings.

## 4. UX & Interaction States

`GroupInviteEmailsForm` renders inside `GroupInviteCard` using Tailwind CSS v4 responsive breakpoints (**Compact** `< 600px`, **Medium** `600px–839px`, **Expanded** `>= 840px`), `>= 48px` (`min-h-12`) touch targets, visible focus rings, and accessible `role="status"` / `role="alert"` regions:

- **Default / Ready State (`OPEN` or `REDRAW_REQUIRED`, invite enabled & active, quota remaining):**
  - Shows section label ("Invite by email"), quota badge (`{{used}} / {{cap}} sent`), multiline textarea for recipient email addresses with clear hint ("Separate multiple emails with commas or new lines — up to 20 per send"), and a primary **"Send invite emails"** submit button.
- **Loading / Submitting State:**
  - Disables textarea and submit button, switches button label to **"Sending..."**, and enforces a synchronous in-flight ref guard preventing duplicate sends on double-click.
- **Disabled / Unavailable States:**
  - **Invite Paused or Revoked / Group `DRAWN`:** Form inputs and submit button are disabled with a concise localized helper explaining that invites must be active and enabled before sending invite emails.
  - **Group `ARCHIVED`:** Disabled with read-only archived notice.
  - **Quota Reached (`inviteEmailCount >= inviteEmailCap`):** Disabled with localized limit-reached notice (`"This group has reached the 100-email invitation limit."`).
- **Success State:**
  - Clears textarea, updates displayed quota immediately, and shows an accessible `role="status"` confirmation (e.g., `"Sent 3 invitation emails."`, or `"Sent 2 of 3 invitation emails. Please verify any undelivered addresses."` on partial delivery).
- **Error State:**
  - Preserves textarea contents so the Admin never loses typed addresses, and renders an inline `role="alert"` with localized error guidance (invalid email format, too many addresses `> 20`, remaining group quota exceeded, rate limit `429`, rotate-required `409`, or delivery failure `500`).
- **Edge Cases:**
  - **Duplicate / Mixed-Case Input:** Entering `Alice@Example.com, alice@example.com` deduplicates cleanly to 1 recipient (`alice@example.com`) before counting against quota and sending.
  - **Admin Rotates/Revokes/Pauses Invite Mid-Draft:** Disables sending immediately if paused/revoked, and uses the latest active link/code on the server if rotated.
  - **Compact Mobile Viewport (`320px`–`375px`):** Quota badge, textarea, and full-width submit button wrap cleanly without horizontal overflow in both `en` and `ru`.

## 5. Privacy & Security Requirements

- **Assignment Secrecy (`PR-5`):**
  - `DRAW_READY` and `REDRAW_READY` emails NEVER include the assigned giftee's name, email, or UID. The backend's `NotificationTargetRepository.findDrawNotificationContext` never even reads the `assignments` subcollection, enforcing secrecy structurally.
- **Wishlist Privacy (`PR-6`, `A-7`):**
  - `WISHLIST_UPDATED` digest emails NEVER include wishlist item titles, product URLs, notes, or prices — only group name, giftee display name, update count, and an authenticated in-app link.
  - Stale pending digests are cancelled atomically on Re-Draw, Draw Invalidation, Group Archival, member removal/opt-out, or Santa preference opt-out (`wishlistUpdates === false`).
- **Anonymous Q&A Identity Masking (`PR-7`):**
  - `ANONYMOUS_QA_MESSAGE` emails NEVER include the raw Q&A message body.
  - When Santa messages Giftee, `findQaNotificationContext` never reads `members/{santaUid}` or `users/{santaUid}`, and TypeScript's discriminated union on `renderAnonymousQaMessageEmail` forbids passing any Santa identity field for `recipientRole: 'GIFTEE'`. Outbound `From` is strictly the neutral platform address (`EMAIL_FROM_ADDRESS`) with no `Reply-To` identifying the Santa.
- **Admin Match-Graph Access Control:**
  - Feature `007` never touches or exposes the Admin match graph (`POST /draw/disclose` remains unchanged).
- **Email Content & Header Injection Hardening:**
  - All user-controlled single-line strings (`groupName`, `organizerDisplayName`, `gifteeDisplayName`) are stripped of CR/LF/control characters (`stripControlChars`) across subjects, HTML, and plain-text bodies, and HTML-escaped (`&`, `<`, `>`, `"`, `'`) in HTML bodies.
  - `EMAIL_FROM_ADDRESS` is validated at startup against control/newline characters, `,`, `;`, nested/unmatched angle brackets, and invalid email addresses; `RESEND_API_KEY` and `INTERNAL_JOB_SECRET` are validated against ASCII control characters (and internal whitespace in `RESEND_API_KEY`).
  - CTA links are validated as `http://` or `https://` URLs built exclusively from server-configured `APP_BASE_URL` (HTTPS required in production).
- **Internal Job Endpoint Isolation:**
  - `POST /internal/jobs/flush-wishlist-digests` lives strictly outside `/api/v1/*` and Firebase Hosting's `/api/**` rewrite, fails closed (`503`) if unconfigured, and validates either timing-safe `X-Internal-Job-Secret` or GCP OIDC Bearer token (`401` on invalid/missing auth).
- **Logging & Error Redaction (`architecture-guidelines.md` §5.3):**
  - Pino `SENSITIVE_LOG_FIELDS` and `SENSITIVE_HEADER_PATHS` redact `to`, `recipient`, `recipients`, `html`, `text`, `subject`, `inviteEmail`, `inviteEmails`, `resendApiKey`, `RESEND_API_KEY`, `internalJobSecret`, `INTERNAL_JOB_SECRET`, and `x-internal-job-secret`.
  - Raw `digestId` (`${drawId}_${gifteeUid}`) and raw recipient emails are NEVER logged and NEVER embedded unhashed in `idempotencyKey` (both are SHA-256 hashed before forming idempotency keys).
  - `INVITE_EMAILS_SENT` audit events record strictly `{ recipientCount }`.
- **Ad-Free & Tracking-Free Compliance:**
  - Zero third-party ads, behavioral analytics SDKs, open-tracking pixels, or click-tracking link rewriters anywhere in `web/`, `backend/`, or outbound email templates (Resend click/open tracking remains disabled).

## 6. Internationalization (i18n) & Notifications Impact

- **User-Facing Strings (`web/` via `@ssanta/shared`):**
  - Zero hardcoded user-facing strings across `web/src/` and `backend/src/`.
  - Synchronized 1:1 additions in `shared/src/i18n/locales/en.json` and `ru.json`:
    - `invites.*`: `emailSectionTitle`, `emailQuotaBadge`, `emailInputLabel`, `emailInputPlaceholder`, `emailInputHint`, `emailSendButton`, `emailSendingButton`, `emailSentSuccess`, `emailSentPartial`, `emailDisabledPausedOrRevoked`, `emailDisabledDrawn`, `emailDisabledArchived`, `emailDisabledQuotaReached`, `emailClientEmpty`, `emailClientInvalid`, `emailClientTooMany`, `emailClientQuotaExceeded` *(and remove `invites.inviteEmailsComingSoon` once `GroupInviteCard` switches to `GroupInviteEmailsForm`)*.
    - `errors.*`: `inviteEmailInvalid`, `inviteEmailsEmpty`, `inviteEmailsTooMany`, `inviteEmailLimitReached`, `inviteRotateRequired`, `emailDeliveryFailed`, `internalJobAuthNotConfigured`.
- **Email Notification Templates (`shared/` `emails.*` namespace in `en.json` & `ru.json`):**
  - Shared chrome keys: `emails.brandName`, `emails.footerPrivacyNote`, `emails.fallbackLinkHint`, `emails.signInRequiredNote`.
  - `emails.groupInvite.*`: `subject`, `heading`, `intro`, `budgetLine`, `exchangeDateLine`, `codeLabel`, `ctaLabel`.
  - `emails.drawReady.*`: `subject`, `heading`, `body`, `ctaLabel`.
  - `emails.redrawReady.*`: `subject`, `heading`, `body`, `ctaLabel`.
  - `emails.wishlistUpdated.*`: `subject`, `heading`, `bodySingle`, `bodyMultiple`, `ctaLabel`.
  - `emails.qaMessage.*`: `subjectForGiftee`, `headingForGiftee`, `bodyForGiftee`, `subjectForSanta`, `headingForSanta`, `bodyForSanta`, `ctaLabel`.
- **Locale & Formatting:**
  - Invite emails use the Admin's `users/{actorUid}.locale` (`en` fallback) and format optional `budgetAmount`/`budgetCurrency` and `exchangeDate` via `Intl.NumberFormat` / `Intl.DateTimeFormat` for that locale.
  - Draw/Re-Draw, Wishlist Digest, and Anonymous Q&A emails each use the individual recipient's persisted `users/{uid}.locale` (`en` fallback).
  - **Count-Neutral Russian (`ru`) Copy:** All `ru.json` templates interpolating `{{count}}` or `{{sent}}`/`{{requested}}` (including `invites.emailSentSuccess`, `invites.emailSentPartial`, and `emails.wishlistUpdated.bodyMultiple`) MUST use count-neutral Russian phrasing (e.g., `"Отправлено приглашений: {{count}}"`, `"Отправлено приглашений: {{sent}} из {{requested}}"`, `"Обновлений в списке желаний: {{count}}"`) so grammar stays natural across all Russian plural classes (`1`, `2–4`, `5–20`, `21`, etc.) without proliferating plural-form keys.

## 7. Documented Assumptions & Rationale

- **Assumption 1 (Quota Reservation, Compensating Refund on Total Failure & Conservative Partial Accounting on `POST /invite/emails`):** `inviteEmailCount` is incremented atomically before calling `NotificationSender` (never holding a Firestore transaction open during external HTTP calls). If `deliveredCount === 0` (total transport failure), the server executes a best-effort compensating transaction decrementing `inviteEmailCount` by `uniqueEmails.length` (clamped `>= 0`) before returning `500 INTERNAL_ERROR` (`errors.emailDeliveryFailed`) so a provider outage never burns the group's 100-email lifetime cap and the Admin is never falsely told emails were sent. If partial delivery occurs (`1 <= deliveredCount < uniqueEmails.length`), the server retains conservative accounting (`inviteEmailCount` counts the attempted batch, `sentCount` reports actual `deliveredCount`) and returns `200 OK` `{ sentCount: deliveredCount, inviteEmailCount, inviteEmailCap }` (matching `api-contract.md` §3.4), with the UI surfacing a partial-delivery notice.
  - *Rationale:* Prevents concurrent quota-bypass races (`A-18`), keeps Firestore transactions fast and side-effect-free, protects the group's lifetime cap during full provider outages, and gives honest feedback to the Admin while preserving the exact canonical response contract.
- **Assumption 2 (Undecryptable Invite Ciphertext Handling):** If `inviteTokenCiphertext` (or non-null `inviteCodeCiphertext`) fails AES-256-GCM decryption during `POST /invite/emails`, decryption is executed prior to any Firestore write and returns `409 INVITE_DISABLED` (`errors.inviteRotateRequired`) without incrementing `inviteEmailCount`.
  - *Rationale:* Gives the Admin an actionable recovery path (rotate the invite link/code to re-encrypt under the active key) without burning email quota or returning a mysterious `500`.
- **Assumption 3 (Awaited Best-Effort Post-Commit Dispatch on Draw & Q&A):** Post-commit notification dispatches on `/draw`, `/redraw`, and `/qa/threads/:threadId/messages` are awaited inside `try/catch` (`Promise.allSettled` with bounded concurrency `5`) before sending the HTTP `201` response, rather than unawaited fire-and-forget promises.
  - *Rationale:* Cloud Run allocates CPU strictly while an HTTP request is active (default request-based billing); awaiting inside `try/catch` guarantees reliable delivery without risking killed background promises, while never rolling back or failing the `201` response if Resend is unreachable.
- **Assumption 4 (At-Most-Once Claim Before Send on Wishlist Digests):** `claimDueWishlistDigest` transitions a due digest from `PENDING` to `SENT` inside a Firestore transaction **before** calling Resend, rather than retrying indefinitely on provider failure.
  - *Rationale:* Prevents duplicate-email spam if two Cloud Scheduler runs overlap or a network timeout occurs after Resend accepts the request (`A-7`). Any subsequent wishlist edit cleanly re-queues a fresh `PENDING` digest.
- **Assumption 5 (Non-PII Hashed Idempotency Keys):** Both recipient email addresses (in invite idempotency keys) and `digestId` (`${drawId}_${gifteeUid}`, in wishlist digest idempotency keys) are SHA-256 truncated hashes inside `idempotencyKey`.
  - *Rationale:* Allows `idempotencyKey` to be safely logged for delivery debugging and passed to Resend's `Idempotency-Key` header while guaranteeing zero email or UID PII ever leaks into logs.
- **Assumption 6 (Graceful Console Fallback When `RESEND_API_KEY` Is Unset):** Omitting `RESEND_API_KEY` falls back to `ConsoleNotificationSender` (emitting a startup warning in `production`), whereas setting `RESEND_API_KEY` without `EMAIL_FROM_ADDRESS` fails startup fast.
  - *Rationale:* Keeps local development, automated CI, and pre-DNS Cloud Run deployments working smoothly while failing closed on partial/misconfigured Resend credentials.

## 8. Out of Scope (Non-Goals)

- **Email Bounce/Complaint Webhooks & Deliverability Dashboards:** Inbound Resend webhook processing and bounce suppression lists are deferred post-v1 (Resend handles standard suppression automatically).
- **Email Open / Click Tracking Analytics:** Explicitly prohibited by our privacy-first, ad-free, and tracking-free product positioning (`requirements.md` §2).
- **Inbound Email Reply-to-Q&A Relay:** Participants reply to anonymous Q&A strictly inside the authenticated web app (never via email reply-to addresses that risk leaking sender headers or identities).
- **Per-Group Notification Preference Overrides or Custom Digest Intervals:** v1 uses profile-level `notificationPrefs` (`wishlistUpdates`, `anonymousQa`) and the canonical `WISHLIST_DIGEST_DEBOUNCE_MINUTES = 15` window (`A-7`, `A-15`).
- **Additional Languages Beyond `en` and `ru`:** The i18n template system stays extensible to new ISO 639-1 bundles without code changes, while v1 launch copy covers `en` and `ru` (`A-5`).
