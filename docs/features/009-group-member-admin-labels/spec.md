# Feature Specification: 009 — Group-Scoped Admin Member Labels

- **Status:** Implemented
- **Related Product Requirements:** `PR-2`, `PR-3`, `PR-4`, `PR-5`, `PR-6`, `PR-7`, `PR-8`, `A-6`, `A-12`, `A-16` (from [docs/product/requirements.md](../../product/requirements.md))
- **Target Milestone:** `M6` *(Post-v1 Enhancement)*
- **Technical Plan:** [plan.md](plan.md)

## 1. Problem Statement & User Value

In **Secret Santa (`ssanta`)**, participants choose a single global profile `displayName` across all groups. In larger friend, family, or workplace gift exchanges, people often register with jokey aliases, gaming handles, or ambiguous first names (for example, `"Fukidid"`, `"xX_Elf_Xx"`, or two different `"Alex"` accounts). Once the draw runs, other participants — and especially their assigned Secret Santa — may have no idea who they are buying a gift for, who owns a wishlist, or who they are messaging in anonymous Q&A.

At the same time, forcing a group Admin to overwrite a user's global profile `displayName` would break the user's identity in unrelated groups and violate profile ownership.

Feature `009` introduces **group-scoped Admin member labels (`adminLabel`)**:

1. **Admin-Assigned Group Labels (`PATCH /api/v1/groups/:groupId/members/:memberUid/label`):** A group **Admin** can assign, edit, or clear an optional group-scoped `adminLabel` (`1..60` trimmed characters, control characters rejected, `null` when cleared) on **any active member in the group** (including the Admin themselves), without touching the member's global profile `displayName`.
2. **Zero Draw Disruption:** Labels are editable in `OPEN`, `DRAWN`, and `REDRAW_REQUIRED` states (and read-only in `ARCHIVED` → `409 GROUP_ARCHIVED`). Assigning, editing, or clearing a label **never** invalidates an active draw, **never** requires a Re-Draw, and **never** triggers an email notification.
3. **Clear, Consistent Dual-Name Formatting Across Every Group Surface:** A single pure formatter in `@ssanta/shared` — `formatMemberDisplayName(displayName, adminLabel)` — puts the Admin's recognizable name **first** and preserves the member's profile name in parentheses whenever they differ (for example, `"Alexey Petrov (Fukidid)"`), while deduplicating case-insensitive matches (`"Alex"` rather than `"Alex (Alex)"`). Every group-scoped member surface in `web/` — plus Santa-facing wishlist digest and anonymous Q&A reply emails — renders this label consistently while keeping Secret Santa identities 100% anonymous.
4. **Instant Cross-Card Live Sync:** When an Admin edits or clears a member's label inline in `GroupMemberList`, every sibling view on the group page (`MyAssignmentCard`, `GroupWishlistsCard`, `GroupExclusionsCard`, `GroupDrawCard`'s disclosed match graph, `AnonymousQaCard` for Santa's giftee, and the remove-member confirmation dialog) updates immediately without a page reload, redundant refetches, or closing an open match graph.

## 2. User Stories

- As a **group Admin** (participating or non-participating), I want to assign, edit, or clear a group-scoped label (such as a real name or department tag) on any member in my group — including myself — so that everyone can immediately recognize who each alias belongs to without altering anyone's global profile or invalidating an active draw.
- As a **group participant**, I want to see the Admin's recognizable label alongside each member's profile name in the member roster, group wishlists, my assigned giftee reveal card, and my outgoing anonymous Q&A thread so I always know who I am shopping for.
- As a **Secret Santa receiving email notifications**, I want wishlist-update digest emails and anonymous Q&A reply emails from my giftee to identify my giftee using their group label alongside their profile name so I recognize them directly in my inbox.
- As a **giftee using anonymous Q&A**, I want my Secret Santa's profile name and group label to remain 100% hidden in every API response, UI panel, and email so that adding group labels can never unmask my Secret Santa.

## 3. Functional Requirements & Acceptance Criteria

- [x] **AC-1 (Shared Constants, Formatting & Validation Contracts — `@ssanta/shared`):**
  - `@ssanta/shared` defines `MAX_MEMBER_ADMIN_LABEL_LENGTH = 60` in `shared/src/domain/constants.ts`.
  - `@ssanta/shared` adds `'MEMBER_LABEL_UPDATED'` to `AUDIT_EVENT_TYPES` in `shared/src/domain/enums.ts`.
  - `@ssanta/shared` defines `MemberAdminLabelSchema` (non-empty trimmed string `1..60` chars with zero ASCII control characters `\u0000–\u001F`, `\u007F`) and `NullableMemberAdminLabelInputSchema`:
    - `null` passes through as `null`.
    - Strings containing any ASCII control character (including `\n`, `\r`, `\t`, `\u0000`) are rejected **before** whitespace trimming with `errors.memberAdminLabelInvalid`.
    - Empty (`""`) or space-only (`"   "`) strings normalize to `null`.
    - Non-blank trimmed strings with length `1..60` pass as trimmed strings; length `> 60` or non-string/non-null types fail with `errors.memberAdminLabelInvalid`.
  - `@ssanta/shared` defines `UpdateMemberLabelRequestSchema` (`z.object({ adminLabel: NullableMemberAdminLabelInputSchema }).strict()`, where `adminLabel` is required) and `UpdateMemberLabelResponseSchema` (`z.object({ member: GroupMemberSchema }).strict()`).
  - `@ssanta/shared` adds `adminLabel: MemberAdminLabelSchema.nullable()` to:
    - `GroupMemberSchema` (`shared/src/contracts/member.ts`)
    - `GifteeSummarySchema` (`shared/src/contracts/draw.ts` — also reused by `SantaQaThreadSummarySchema` in `shared/src/contracts/qa.ts`)
    - `MatchGraphMemberSchema` (`shared/src/contracts/draw.ts`)
    - `WishlistOwnerSummarySchema` (`shared/src/contracts/wishlist.ts`)
  - `@ssanta/shared` exports pure helpers `resolveMemberNameParts(displayName, adminLabel)` and `formatMemberDisplayName(displayName, adminLabel)`:
    - If `adminLabel` is `null`, `undefined`, or blank after trimming → returns `displayName.trim()` (`{ primary: displayName.trim(), secondary: null }`).
    - If `displayName.trim() === ''` or `adminLabel.trim().toLowerCase() === displayName.trim().toLowerCase()` → returns `adminLabel.trim()` (`{ primary: adminLabel.trim(), secondary: null }`) so empty parentheticals (`"Alex ()"`) and redundant strings (`"Alex (Alex)"`) never appear (works for ASCII and Cyrillic Unicode).
    - Otherwise → returns `${adminLabel.trim()} (${displayName.trim()})` (`{ primary: adminLabel.trim(), secondary: displayName.trim() }`).

- [x] **AC-2 (Group-Scoped Persistence & Profile Snapshot Isolation):**
  - Firestore `groups/{groupId}/members/{uid}` stores `adminLabel: string | null`:
    - Initialized to `null` when creating a group (`createGroup`) or joining a group via invite link or invite code (`joinGroupByHash`).
    - Parsed with backward-compatible `.optional().default(null)` in `StoredMemberSchema` so existing pre-Feature-009 member documents read cleanly with `adminLabel: null` and zero database migration.
    - **Untouched by global profile updates:** When a user edits their global `displayName` or `avatarUrl` (via `PATCH /api/v1/me`, `PUT /api/v1/me/avatar`, or `DELETE /api/v1/me/avatar`), `FirestoreUserProfileRepository.updateWithMemberSnapshotFanout` updates only `{ displayNameSnapshot, avatarUrlSnapshot, updatedAt }` and preserves each group's `adminLabel`.
    - Deleted naturally with `members/{uid}` when a member leaves or is removed; re-joining starts fresh with `adminLabel: null`.

- [x] **AC-3 (Admin Member Label Endpoint — `PATCH /api/v1/groups/:groupId/members/:memberUid/label`):**
  - Requires **Authenticated + Email-Verified** caller (`401 UNAUTHENTICATED` if missing/invalid token; `403 EMAIL_NOT_VERIFIED` if unverified per `A-12`).
  - Resolves group and authorization transactionally:
    - Non-existent `groupId` → **`404 NOT_FOUND`**.
    - Caller is not the group `ADMIN` (`group.adminUid !== actorUid`, including regular `MEMBER`s and non-members) → **`403 FORBIDDEN`**.
    - Group `status === "ARCHIVED"` → **`409 GROUP_ARCHIVED`** (`errors.groupArchived`).
    - Target `members/{memberUid}` does not exist in `groupId` → **`404 NOT_FOUND`**.
  - Allowed for **any active member** in `groupId` — including the Admin themselves (`memberUid === actorUid`, whether participating or non-participating) — in `OPEN`, `DRAWN`, and `REDRAW_REQUIRED` group states.
  - Validates request body `{ adminLabel: string | null }`:
    - Control characters, `> 60` trimmed chars, omitted `adminLabel`, or non-string/non-null values return **`400 VALIDATION_ERROR`** with `messageKey: 'errors.memberAdminLabelInvalid'` and `details.fields: [{ path: 'adminLabel', messageKey: 'errors.memberAdminLabelInvalid' }]`.
    - Unrecognized extra body properties return **`400 VALIDATION_ERROR`** (`errors.validationFailed`).
  - Updates strictly `groups/{groupId}/members/{memberUid}` (`adminLabel`, `updatedAt`) and appends a zero-PII `MEMBER_LABEL_UPDATED` audit event with `metadata: { hasLabel: adminLabel !== null }` (no label text, display name, or email in audit metadata). If the normalized `adminLabel` equals the member's persisted `adminLabel`, returns `200 OK` idempotently without writing a redundant update or audit event.
  - **Never** modifies `group.status`, `activeDrawId`, `drawCount`, `exclusions`, `wishlists`, `qaThreads`, or `wishlistDigests`, and **never** triggers an email notification.
  - Emits **`Cache-Control: no-store`** (plus global `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`) and returns **`200 OK`** `{ member: GroupMember }`.

- [x] **AC-4 (Consistent Display Across All Group-Scoped Web Surfaces & Ordering):**
  - All group-scoped member surfaces render `adminLabel` using `@ssanta/shared` (`resolveMemberNameParts` / `formatMemberDisplayName`):
    1. **`GroupMemberList`:** Displays prominent `primary` (`adminLabel` when set, else `displayName`) and muted secondary `(${secondary})` underneath/beside when distinct. Avatar initials use `deriveInitials(primary)` so initials match the primary visible name, and image `alt` / initials `aria-label` use `formatMemberDisplayName(m.displayName, m.adminLabel)`.
    2. **`MyAssignmentCard`:** Displays the assigned giftee's `primary` name prominently and muted `(${secondary})` when distinct; avatar initials use `deriveInitials(primary)` and `alt` / `aria-label` use `formatMemberDisplayName(giftee.displayName, giftee.adminLabel)`.
    3. **`GroupWishlistsCard`:** Displays each wishlist owner's name using `formatMemberDisplayName(w.owner.displayName, w.owner.adminLabel)`. Backend `sortOtherWishlists` continues placing `isAssignedGiftee` first, then sorts remaining wishlists deterministically by `formatMemberDisplayName(owner.displayName, owner.adminLabel)` (with `uid` tiebreaker).
    4. **`GroupExclusionsCard`:** Displays `formatMemberDisplayName(m.displayName, m.adminLabel)` in both `<select>` participant pickers, existing exclusion rows, and infeasibility diagnostic member names.
    5. **`GroupDrawCard` (`MatchGraphPanel`):** Displays `formatMemberDisplayName(pair.giver.displayName, pair.giver.adminLabel)` and `formatMemberDisplayName(pair.receiver.displayName, pair.receiver.adminLabel)` in the disclosed match table. Backend `sortMatchGraphPairs` sorts pairs deterministically by the giver's `formatMemberDisplayName` (with `giver.uid` tiebreaker).
    6. **`AnonymousQaCard` & `QaThreadPanel` (`asSanta` / `role="SANTA"` ONLY):** Formats the giftee's name via `formatMemberDisplayName(qa.asSanta.giftee.displayName, qa.asSanta.giftee.adminLabel)` for the Santa tab label, Santa role banner, empty thread prompt, composer placeholder, and incoming giftee message sender label.
    7. **`GroupDetailPage` Remove-Member Confirmation Dialog:** Formats the target member's name via `formatMemberDisplayName(member.displayName, member.adminLabel)`.
  - **Global & Pre-Join Surfaces Unchanged:** `ProfilePage`, `DashboardPage`, `InvitePreviewCard` (`organizerDisplayName`), and `GROUP_INVITE` emails continue using global `displayName` / `displayNameSnapshot` only.

- [x] **AC-5 (Strict Santa Anonymity & Santa-Only Email Formatting):**
  - `renderWishlistUpdatedEmail` (`WishlistUpdatedEmailInput`) accepts optional `gifteeAdminLabel?: string | null`, sanitizes both `gifteeDisplayName` and `gifteeAdminLabel` via `stripControlChars` before calling `formatMemberDisplayName`, and renders the HTML-escaped result as `{{gifteeName}}`.
  - `renderAnonymousQaMessageEmail` (`recipientRole: 'SANTA'` branch **ONLY**) accepts optional `gifteeAdminLabel?: string | null`, sanitizes both `gifteeDisplayName` and `gifteeAdminLabel` via `stripControlChars` before calling `formatMemberDisplayName`, and renders the HTML-escaped result as `{{gifteeName}}`.
  - **Non-Negotiable Santa Anonymity Invariant:** `GifteeQaThreadSummarySchema` (`asGiftee`), `QaThreadPanel` (`role="GIFTEE"`), `renderAnonymousQaMessageEmail` (`recipientRole: 'GIFTEE'`), `renderDrawReadyEmail`, and `renderRedrawReadyEmail` **NEVER** fetch, accept, include, or render Santa's `displayName` or `adminLabel`.

- [x] **AC-6 (Inline Admin Editor UX & Instant Cross-Card Live Sync):**
  - For group Admins when `group.status !== 'ARCHIVED'`, each member row in `GroupMemberList` (including the Admin's own row) renders a subtle inline **Edit label** icon button (`Pencil` SVG, `h-12 w-12 medium:h-9 medium:w-9` touch target matching `RemoveMemberIcon`) with an accessible `aria-label` (`members.editLabelAriaLabel` interpolated with `{ name: formatMemberDisplayName(m.displayName, m.adminLabel) }`).
  - Non-Admin members never see the edit button; Admins never see it when `group.status === 'ARCHIVED'`.
  - Clicking the edit icon opens a compact inline editor inside that member row (only one row editor open at a time) containing:
    - Localized text input (`maxLength={60}`) pre-filled with `member.adminLabel ?? ''`, localized placeholder, helper hint, and live character counter (`{{count}} / 60`).
    - Localized **Save label** button (disabled while valid and unchanged, or in flight; invalid drafts remain submittable so inline validation errors surface), **Clear label** button (shown when `member.adminLabel !== null`), and **Cancel** button — all with `>= 48px` (`min-h-12 medium:min-h-9`) mobile touch targets.
    - Keyboard ergonomics: `Enter` saves; `Escape` cancels and closes (when not saving).
    - Client-side validation via `UpdateMemberLabelRequestSchema` from `@ssanta/shared` before sending a request, plus localized inline API error alerts (`role="alert"`) and polite status feedback (`role="status"`).
    - Synchronous in-flight ref guard preventing duplicate submissions, plus render-time reset on `group.id` change, archival, target member removal, or collapsing `GroupMemberList` ("Show fewer") when the edited row is no longer visible.
  - On `200 OK`, `useGroupDetail` updates that member in `group.members` and pure memoized reconciliation in `web/src/routes/group-routes.tsx` immediately propagates the updated `adminLabel` into `MyAssignmentCard`, `GroupWishlistsCard`, `AnonymousQaCard` (`asSanta` only), and any open `MatchGraphPanel` — with **zero** extra network requests and without closing the disclosed match graph.

## 4. UX & Interaction States

- **Default / Loaded State:**
  - **Member with `adminLabel === null` (or case-insensitive match to `displayName`):** Renders a single primary name line (`displayName` or `adminLabel`), role/organizer badges, and (for Admins on non-archived groups) the subtle `Pencil` edit icon button beside the `UserMinus` remove button (or alone on the Admin's own row).
  - **Member with distinct `adminLabel` (e.g., `adminLabel: "Alexey Petrov"`, `displayName: "Fukidid"`):** Renders `"Alexey Petrov"` in bold primary text (`text-sm font-semibold text-slate-900`) with muted secondary `"(Fukidid)"` (`text-xs text-slate-500`) right beneath/inline, and avatar initials `"AP"` derived from `"Alexey Petrov"`.
  - **Compact mobile (`< 600px`), medium (`600px–839px`), and expanded desktop (`>= 840px`):** Long labels and profile names wrap cleanly (`break-words` inside `min-w-0` containers); edit/remove icon buttons remain `48×48px` (`h-12 w-12`) on mobile and `36×36px` (`medium:h-9 medium:w-9`) on medium/desktop; inline editor inputs and action buttons stack cleanly with zero horizontal overflow.
- **Editing State (Inline Editor Open):**
  - Clicking the `Pencil` button expands a compact inline form inside the row, focuses the text input, and pre-populates `member.adminLabel ?? ''`.
  - Opening the editor on another member row closes the previously open row editor cleanly (discarding unsaved draft text).
  - Pressing `Escape` or clicking **Cancel** closes the editor without mutating state.
  - Pressing `Enter` or clicking **Save label** submits the trimmed value (`""` / spaces-only clears to `null`); clicking **Clear label** submits `{ adminLabel: null }` directly.
- **Loading / In-Flight State:**
  - While `PATCH /api/v1/groups/:groupId/members/:memberUid/label` is in flight: the text input, Save/Clear/Cancel buttons, and row edit/remove icon buttons are disabled; the Save button switches to `"Saving..."` (`members.labelSavingButton`); any prior inline error clears.
  - Other unrelated group cards remain usable; if the group is performing a global busy action (`isBusy === true`), the edit icon button is also disabled so mutations cannot race.
- **Success State:**
  - Editor closes immediately; the row displays the updated primary/secondary name and updated initials; all sibling cards on the page (`MyAssignmentCard`, `GroupWishlistsCard`, `GroupExclusionsCard`, `AnonymousQaCard` `asSanta`, and open `MatchGraphPanel`) reflect the updated label on the very same render; a polite status notice (`role="status"`, `aria-live="polite"`) confirms `members.labelSavedNotice` or `members.labelClearedNotice`.
- **Error State:**
  - Client-side validation error (e.g., pasted control character or `> 60` chars) or API error (`400`, `403`, `404`, `409 GROUP_ARCHIVED`, `500`, network failure) keeps the inline editor open with the Admin's draft intact and displays a localized inline `role="alert"` message inside the row.
- **Edge Cases:**
  - **Admin labeling themselves:** Fully supported whether `isParticipating` is `true` or `false`.
  - **Non-participating Admin (`isParticipating: false`):** Can label any active member in the group; their own `adminLabel` appears in `GroupMemberList` (and never enters draw/exclusion lists since they are not participating).
  - **Case-insensitive identical label:** If `displayName` is `"alex"` and Admin sets `adminLabel: "Alex"`, UI renders `"Alex"` without redundant `"(alex)"`.
  - **Member later edits global `displayName` on `/profile`:** `adminLabel` stays intact in every group; if the new `displayName` now matches `adminLabel` case-insensitively, the redundant parenthetical automatically disappears.
  - **Group archived (`status === "ARCHIVED"`):** Edit icon is hidden, any open inline editor auto-closes, and direct API calls return `409 GROUP_ARCHIVED`. Existing labels remain visible read-only across all archived group views.
  - **Target member removed concurrently:** API returns `404 NOT_FOUND`; if removed via the current session's `GroupDetailPage`, the open editor closes automatically.
  - **Disclosed Match Graph open while editing a label:** Editing a label updates giver/receiver names live inside `MatchGraphPanel` without clearing or re-prompting spoiler confirmation.
  - **Navigating between groups mid-save:** Generation/groupId guard discards stale responses and resets open inline editor state at render time so labels from Group A never leak into Group B.

## 5. Privacy & Security Requirements

- **Assignment Secrecy:** `PATCH /api/v1/groups/:groupId/members/:memberUid/label` reads and writes **only** `groups/{groupId}` and `groups/{groupId}/members/{memberUid}`. It never reads, returns, or modifies assignments, draws, exclusions, wishlists, or Q&A threads, and sets `Cache-Control: no-store`.
- **Admin Match-Graph Access Control:** Match-graph disclosure (`POST /api/v1/groups/:groupId/draw/disclose`) remains strictly Admin-only and gated behind explicit server-checked `{ confirmSpoilSurprise: true }` with `Cache-Control: no-store` and `MATCH_GRAPH_DISCLOSED` audit logging. Including `adminLabel` on `MatchGraphMemberSchema` exposes no additional pairings or secrets.
- **Strict Santa Anonymity Guarantees (`PR-7`):**
  - `GET /api/v1/groups/:groupId/qa/threads` (`asGiftee`) and `GET/POST .../messages` NEVER read `members/{santaUid}` and NEVER expose Santa's `uid`, `email`, `displayName`, `avatarUrl`, or `adminLabel`.
  - `FirestoreNotificationTargetRepository.findQaNotificationContext` when `senderRole === 'SANTA'` (notifying `recipientRole: 'GIFTEE'`) reads strictly `users/{gifteeUid}` and NEVER reads `members/{santaUid}` or includes Santa's `displayName` or `adminLabel`.
  - `renderDrawReadyEmail` and `renderRedrawReadyEmail` NEVER include any member `displayName` or `adminLabel`.
- **Wishlist Visibility (`PR-6`):** Adding `adminLabel` to `WishlistOwnerSummarySchema` does not alter server-side `SANTA_ONLY` vs. `EVERYONE` filtering; unauthorized `SANTA_ONLY` wishlists remain completely stripped server-side.
- **Group-Scoped Authorization & Direct Firestore Lockout:** Only the verified group `ADMIN` (`email_verified === true` and `group.adminUid === actorUid`) may mutate `adminLabel`; non-Admin members and non-members receive `403 FORBIDDEN` (or `404 NOT_FOUND` if the group does not exist). Global default-deny `firebase/firestore.rules` continues blocking 100% of direct client SDK reads/writes on `members/{uid}`.
- **Logging, Audit & Error Redaction:**
  - `'adminLabel'` and `'gifteeAdminLabel'` are added to Pino's `SENSITIVE_LOG_FIELDS` redaction list (`backend/src/config/logger.ts`) alongside `'displayName'` and `'displayNameSnapshot'`.
  - The `MEMBER_LABEL_UPDATED` audit event persists strictly `{ hasLabel: boolean }` — **zero** label text, display names, or emails.
  - Validation and error responses return only typed `I18nMessageKey` values — never echoing raw label input back in logs or error prose.
- **Ad-Free & Tracking-Free Compliance:** Zero third-party scripts, analytics, ads, or tracking pixels are introduced.

## 6. Internationalization (i18n) & Notifications Impact

- **User-Facing Strings (`web/`, via `shared/src/i18n/locales/{en,ru}.json`):**
  - New `members.*` keys (both `en` and `ru`, zero hardcoded UI prose):
    - `members.editLabelButton` (`"Edit label"` / `"Изменить пометку"`)
    - `members.editLabelAriaLabel` (`"Edit group label for {{name}}"` / `"Изменить групповую пометку для {{name}}"`)
    - `members.labelInputLabel` (`"Group label (optional)"` / `"Групповая пометка (необязательно)"`)
    - `members.labelInputPlaceholder` (`"e.g. Alex (Design)"` / `"напр. Алексей (Дизайн)"`)
    - `members.labelInputHint` (`"Visible only in this group. Does not change their profile name or affect the draw."` / `"Видна только в этой группе. Не меняет имя профиля и не влияет на жеребьёвку."`)
    - `members.labelCharCount` (`"{{count}} / {{max}}"` / `"{{count}} / {{max}}"`)
    - `members.labelSaveButton` (`"Save label"` / `"Сохранить"`)
    - `members.labelSavingButton` (`"Saving..."` / `"Сохранение..."`)
    - `members.labelClearButton` (`"Clear label"` / `"Очистить"`)
    - `members.labelSavedNotice` (`"Group label updated."` / `"Групповая пометка обновлена."`)
    - `members.labelClearedNotice` (`"Group label cleared."` / `"Групповая пометка удалена."`)
  - New `errors.*` key (both `en` and `ru`):
    - `errors.memberAdminLabelInvalid` (`"Group label must be 60 characters or fewer and cannot contain control characters."` / `"Групповая пометка должна содержать не более 60 символов и не может содержать управляющие символы."`)
- **Email Notifications (`backend/` & `shared/`):**
  - **No new transactional email** is triggered when an Admin sets, edits, or clears a member's `adminLabel`.
  - **Updated Santa-Recipient Templates (existing localized `en`/`ru` templates reused with zero copy changes):**
    - `WISHLIST_UPDATED` (`renderWishlistUpdatedEmail`): formats `{{gifteeName}}` via `formatMemberDisplayName(gifteeDisplayName, gifteeAdminLabel)`.
    - `ANONYMOUS_QA_MESSAGE` (`renderAnonymousQaMessageEmail` when `recipientRole === 'SANTA'`): formats `{{gifteeName}}` via `formatMemberDisplayName(gifteeDisplayName, gifteeAdminLabel)`.
  - **Unchanged Templates:** `GROUP_INVITE` (uses organizer's global `displayNameSnapshot`), `DRAW_READY`, `REDRAW_READY`, and `ANONYMOUS_QA_MESSAGE` (`recipientRole === 'GIFTEE'`) remain unchanged and never include any `adminLabel`.
- **Locale & Formatting:** All labels support full UTF-8 Unicode (Latin, Cyrillic, accented characters, punctuation) and all UI strings adapt dynamically to the active locale (`en` or `ru`).

## 7. Documented Assumptions & Rationale

- **Assumption 1 (Avatar Initials Derived From Primary Visible Name `adminLabel ?? displayName`):** When an `adminLabel` is set, avatar fallback initials (`deriveInitials`) in `GroupMemberList` and `MyAssignmentCard` are derived from `resolveMemberNameParts(displayName, adminLabel).primary` rather than `displayName`.
  - *Rationale:* Matching the avatar initials to the prominent name displayed right next to the circle prevents visual dissonance (e.g., showing `"AP"` beside `"Alexey Petrov (Fukidid)"` rather than `"FU"`), while keeping the full dual name in `alt` / `aria-label`.
- **Assumption 2 (Visible to All Group Members, Editable Strictly by Admin):** Once an Admin sets an `adminLabel` on a member, every member of that group sees the label consistently across group surfaces; regular members cannot edit labels (not even their own).
  - *Rationale:* The core problem is helping *everyone* in the group — especially each member's Secret Santa — recognize confusing aliases. Regular members already control their own global `displayName` on `/profile`, while the Admin curates consistent group-wide labels.
- **Assumption 3 (Admin Label Does Not Appear in Pre-Join Invite Previews or Global Views):** `InvitePreviewCard` (`organizerDisplayName`), `GROUP_INVITE` emails, `DashboardPage`, and `ProfilePage` continue using global `displayName` / `displayNameSnapshot`.
  - *Rationale:* Pre-join invitees are not yet group members (and minimizing pre-join metadata aligns with `A-17`), while `/profile` and `/` are cross-group global screens.
- **Assumption 4 (Rejection of Control Characters Prior to Whitespace Normalization):** Input strings containing ASCII control characters (including `\n`, `\r`, `\t`, `\u0000`) fail validation with `400 VALIDATION_ERROR` (`errors.memberAdminLabelInvalid`) rather than silently normalizing to `null`, while empty (`""`) and space-only (`"   "`) strings normalize to `null`.
  - *Rationale:* Rejecting control characters uniformly prevents multiline/header-injection inputs from slipping through while keeping standard clearing semantics (`""`, `"   "`, or `null`) ergonomic for users and API callers.
- **Assumption 5 (Deterministic Ordering by Formatted Display Name):** `sortMatchGraphPairs` and `sortOtherWishlists` (after `isAssignedGiftee`) sort by `formatMemberDisplayName(displayName, adminLabel)` with `uid` tiebreaker rather than raw `displayName`.
  - *Rationale:* Keeping lists sorted alphabetically by the visible primary name prevents confusing out-of-order rows when Admins label members with real names.
- **Assumption 6 (Idempotent No-Op on Unchanged Label):** Submitting the exact same normalized `adminLabel` already persisted on `members/{uid}` returns `200 OK` `{ member }` without performing a redundant Firestore write or appending a noisy `MEMBER_LABEL_UPDATED` audit event.
  - *Rationale:* Mirrors the existing idempotent behavior of `updateAdminParticipation` in `backend/src/adapters/firestore-group-invite-member-ops.ts`.

## 8. Out of Scope (Non-Goals)

- Self-service per-group nicknames edited by regular participants (only the group Admin manages `adminLabel` in Feature `009`).
- Private Admin-only secret notes hidden from other group members (`adminLabel` is intentionally shared across the group so Secret Santas can identify their giftees).
- Bulk CSV/batch label import or editing multiple member rows simultaneously.
- Modifying a user's global `users/{uid}.displayName` from inside a group.
- Sending email or push notifications when an Admin updates a member's label.
