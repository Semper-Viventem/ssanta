# Feature Specification: 005 — Exclusions, Secret Santa Draw & Re-Draw, Assignment Reveal & Opt-In Admin Match Graph

- **Status:** Implemented
- **Related Product Requirements:** `PR-3`, `PR-4`, `PR-5`, `A-1`, `A-3`, `A-4`, `A-6`, `A-7`, `A-9`, `A-12`, `A-13`, `A-14`, `A-16` (from [docs/product/requirements.md](../../product/requirements.md))
- **Target Milestone:** `M3`
- **Technical Plan:** [plan.md](plan.md)

## 1. Problem Statement & User Value

With Milestones `M1` and `M2` complete, users can authenticate with verified accounts, configure their profiles, create private **Secret Santa (`ssanta`)** groups, invite participants via shareable links or short human-typeable invite codes, and manage group membership. However, organizers cannot yet define gift exclusions, execute a fair Secret Santa draw, handle post-draw re-draws, or reveal assignments to participants.

Feature `005` delivers the core Secret Santa exchange engine across `@ssanta/shared`, `@ssanta/backend`, and `@ssanta/web`:

- **Admin-Only Gift Exclusions with Live Feasibility Feedback (`PR-4`, `A-13`):** Organizers can prevent specific pairings — bidirectional by default (e.g., partners or spouses) or optional one-way rules — while keeping exclusion rules strictly invisible to regular participants. Live feasibility checks immediately explain why a draw is blocked (too few participants, a member with no valid recipient or giver, or an over-constrained exclusion conflict) before the draw is even attempted.
- **Fair, Atomic, Exclusion-Aware Draw & Re-Draw (`PR-5`, `A-1`, `A-3`, `A-4`, `A-7`, `A-14`):** Executing the draw atomically assigns a randomized valid derangement across all participating members (requiring at least 3 participants, excluding any non-participating Admin, zero self-gifts, honoring every exclusion), auto-pauses invite links and short invite codes (`A-3`), and eagerly creates opaque-ID anonymous Q&A threads ready for `M4`. When membership or exclusions change, the Admin can run a confirmed Re-Draw that atomically supersedes the prior round, archives prior-round Q&A threads (`A-4`), cancels stale pending wishlist digests (`A-7`), preserves wishlists, and samples independently without deadlocking small groups (`A-14`).
- **Strict Secrecy & Cozy Assignment Reveal (`PR-5`, `A-6`):** Participating members and participating Admins reveal strictly who they are buying a gift for via a dedicated `Cache-Control: no-store` endpoint — never learning who is buying for them or any other pair. Non-participating Admins are excluded from matching and shown a clear organizer-only note.
- **Opt-In Admin Match Graph with Mandatory Confirmation (`PR-3`):** Full pairings are never included in default group payloads and remain hidden by default even for the Admin. When an Admin needs to verify assignments or resolve a dispute, every single view requires an explicit confirmation warning that proceeding will reveal all pairings (including who is buying for the Admin if participating), is verified server-side, writes a privacy-safe audit record, and stays strictly ephemeral in local component memory until hidden, navigated away from, or reloaded.

## 2. User Stories

- As a **group admin**, I want to create and delete bidirectional (default) or one-way gift exclusion rules between participating members and see live draw feasibility feedback so that spouses or specific pairs are never matched and I know immediately if my rules make a draw impossible.
- As a **group admin**, I want to run the initial Secret Santa draw once at least 3 participating members and a feasible exclusion graph exist so that every participant receives a valid, secret match and new joins are automatically paused.
- As a **group admin**, I want to trigger an explicit Re-Draw when the group is `DRAWN` or `REDRAW_REQUIRED` so that assignments are cleanly regenerated after roster or exclusion changes while archiving prior-round Q&A threads and cancelling stale pending wishlist digests.
- As a **group admin**, I want the full assignment list to remain hidden by default and only appear after I explicitly confirm a warning dialog — and disappear automatically when I leave or reload the page — so that I can organize and participate without accidentally spoiling my own surprise.
- As a **participating member (or participating admin)**, I want to see a clear, festive reveal card showing who I am buying a gift for once the draw is complete, without ever seeing who is buying for me, other pairs, or admin exclusion rules.
- As a **non-participating admin**, I want to manage exclusions, run draws/re-draws, and view the opt-in match graph while seeing a clear confirmation that I am organizing without being matched myself.

## 3. Functional Requirements & Acceptance Criteria

- [x] **AC-1 (Pure Exclusion-Aware Derangement Matcher & Feasibility Validator in `@ssanta/shared`):**
  - `@ssanta/shared` exports a pure, framework- and IO-free matcher module (`shared/src/domain/draw-matcher.ts`) reusable across `backend/`, `web/`, and future mobile clients.
  - `checkDrawFeasibility({ participantUids, exclusions })`:
    - Treats `participantUids` as participating members only (excluding any non-participating Admin); rejects duplicate or empty UIDs.
    - When `participantUids.length < MIN_PARTICIPANTS_FOR_DRAW` (`3`, `A-1`), returns `{ feasible: false, participatingCount, minRequired: 3, reasonCode: 'MIN_PARTICIPANTS_NOT_MET', diagnostic: { kind: 'MIN_PARTICIPANTS_NOT_MET', affectedMemberUids: [] } }`.
    - Forbids self-gifts (`u -> u`) unconditionally and expands every `BIDIRECTIONAL` exclusion `(a, b)` into both forbidden directed edges `(a -> b)` and `(b -> a)`, while `ONE_WAY` forbids `(a -> b)` only.
    - Runs exact maximum bipartite matching (**Hopcroft-Karp**, $O(V^{2.5})$ — `< 0.5 ms` for `N <= MAX_GROUP_MEMBERS = 100`) to decide feasibility with 100% accuracy (`matchingSize === N`).
    - When infeasible, returns `reasonCode: 'DRAW_INFEASIBLE'` with an actionable structured `diagnostic`:
      - `NO_VALID_RECIPIENT`: lists giver UIDs with 0 allowed recipients,
      - `NO_VALID_GIVER`: lists recipient UIDs with 0 allowed givers, or
      - `EXCLUSION_CONFLICT`: extracts a minimal Hall's-theorem bottleneck subset `S` (`|N(S)| < |S|`) via alternating BFS from an unmatched giver so the Admin UI identifies the exact conflicting members.
  - `generateSecretSantaAssignments({ participantUids, exclusions, randomInt })`:
    - Accepts an injectable `randomInt: (maxExclusive: number) => number` (production backend injects `node:crypto`'s CSPRNG `randomInt`; unit tests inject deterministic seeded PRNGs).
    - Runs `checkDrawFeasibility` first and fails fast with the structured `feasibility` summary if infeasible.
    - Uses fast exact-uniform Fisher-Yates rejection sampling first, falling back on dense/constrained graphs to randomized residual perfect-matching construction (shuffled candidate selection + single-augmenting-path feasibility oracle via Berge's theorem) that guarantees **100% completion** on every feasible graph up to `N = 100` in milliseconds with zero exponential backtracking and zero sorted-UID bias.
    - Self-verifies output invariants before returning: exact bijection of size `N` over `participantUids`, zero self-gifts, zero duplicate recipients, and zero violated exclusions.
- [x] **AC-2 (Admin-Only Gift Exclusion Endpoints — `GET`, `POST`, `DELETE /api/v1/groups/:groupId/exclusions`):**
  - All three endpoints require Firebase Auth + verified email (`401 UNAUTHENTICATED` / `403 EMAIL_NOT_VERIFIED`) and verified group **`ADMIN`** role (`403 FORBIDDEN` for non-admin `MEMBER` per `A-13`; `404 NOT_FOUND` if group does not exist).
  - `GET /api/v1/groups/:groupId/exclusions` (`200 OK`, **`Cache-Control: no-store`**): returns `{ exclusions, feasibility }` where `exclusions` lists `{ id, sourceUid, targetUid, direction, createdAt }` and `feasibility` is live-computed from current participating members (`isParticipating === true`) and exclusions.
  - `POST /api/v1/groups/:groupId/exclusions` (`201 Created`, `Cache-Control: private, no-cache`):
    - Accepts `.strict()` `{ sourceUid, targetUid, direction?: 'BIDIRECTIONAL' | 'ONE_WAY' }` (defaults to `'BIDIRECTIONAL'`, `PR-4`).
    - Rejects `ARCHIVED` groups with `409 GROUP_ARCHIVED`.
    - Rejects self-exclusion (`sourceUid === targetUid`) or UIDs that are not active **participating** members (`isParticipating === true`) with `400 VALIDATION_ERROR`.
    - Normalizes `BIDIRECTIONAL` pairs lexicographically (`sourceUid < targetUid`, `canonicalPairKey = "${sourceUid}::${targetUid}"`); keeps `ONE_WAY` ordered (`canonicalPairKey = "${sourceUid}->${targetUid}"`).
    - Rejects duplicate or overlapping rules (exact duplicate, `ONE_WAY A->B` covered by existing `BIDIRECTIONAL {A, B}`, or `BIDIRECTIONAL {A, B}` when any rule between `A` and `B` already exists) and rejects groups at `MAX_EXCLUSIONS_PER_GROUP` (`250`) with `409 CONFLICT`.
    - Persists `groups/{groupId}/exclusions/{exclusionId}` including `participantUids: [sourceUid, targetUid]` so Feature `003`'s existing `array-contains` atomic cleanup on member removal, self-leave (`A-9`), and Admin opt-out (`A-6`) automatically purges affected exclusions.
    - Adding an exclusion while `status === 'DRAWN'` does **not** invalidate the active draw; it takes effect on the next Admin Re-Draw (`api-contract.md` §3.6).
    - Returns `{ exclusion, feasibility }`.
  - `DELETE /api/v1/groups/:groupId/exclusions/:exclusionId` (`200 OK`, `Cache-Control: private, no-cache`):
    - Validates `GroupExclusionParamsSchema` (`{ groupId, exclusionId }`), rejects `ARCHIVED` with `409 GROUP_ARCHIVED`, returns `404 NOT_FOUND` if missing, deletes the rule (without invalidating an active `DRAWN` round), and returns `{ deletedId, feasibility }`.
- [x] **AC-3 (Atomic Initial Draw — `POST /api/v1/groups/:groupId/draw`):**
  - Requires verified group **`ADMIN`** (`403 FORBIDDEN` for non-admin `MEMBER`, `404 NOT_FOUND` if missing).
  - Strictly requires `status === 'OPEN'` (`409 GROUP_ARCHIVED` if `ARCHIVED`; `409 CONFLICT` if `DRAWN` or `REDRAW_REQUIRED`).
  - Inside a single atomic Firestore transaction:
    - Reads `groups/{groupId}`, all `members/*`, and all `exclusions/*`.
    - Filters participating members (`isParticipating === true`); if `< 3`, rejects with **`422 MIN_PARTICIPANTS_NOT_MET`** (`details: { participatingCount, minRequired: 3 }`) without mutating state (`A-1`, `A-6`).
    - Runs `generateSecretSantaAssignments` with CSPRNG `crypto.randomInt`; if infeasible, rejects with **`422 DRAW_INFEASIBLE`** (`details` containing privacy-safe `diagnostic`) without mutating state.
    - Creates `draws/{drawId}` (`roundNumber: 1`, `status: 'ACTIVE'`, `participantCount: N`, `createdByUid: actorUid`, `createdAt`, `invalidatedAt: null`, `supersededAt: null`).
    - For each `(giverUid, receiverUid)` pair, generates an opaque random UUIDv4 `qaThreadId` (uncorrelated with UIDs) and writes `draws/{drawId}/assignments/{giverUid}` (`{ giverUid, receiverUid, drawId, qaThreadId, createdAt }`) and `qaThreads/{qaThreadId}` (`{ id: qaThreadId, groupId, drawId, santaUid: giverUid, gifteeUid: receiverUid, status: 'ACTIVE', lastMessageAt: null, createdAt }`).
    - Updates `groups/{groupId}` (`status: 'DRAWN'`, `activeDrawId: drawId`, `drawCount: 1`, `inviteEnabled: false`, `updatedAt: now` — auto-pausing both invite link and short invite code per `A-3`).
    - Appends privacy-safe `DRAW_EXECUTED` audit event (`metadata: { drawId, roundNumber: 1, participantCount: N }` — zero pairings).
  - Returns `201 Created` (`Cache-Control: private, no-cache`) with `DrawRoundSummary` (`{ drawId, roundNumber: 1, status: 'DRAWN', participatingCount: N, inviteEnabled: false, drawnAt }`) — **never** returns assignments or pairings.
- [x] **AC-4 (Atomic Admin Re-Draw — `POST /api/v1/groups/:groupId/redraw`):**
  - Requires verified group **`ADMIN`** and `.strict()` request body `{ confirmRedraw: true }` (omitting or passing `false` returns `400 VALIDATION_ERROR` with `'errors.confirmRedrawRequired'`).
  - Allowed strictly when `status === 'DRAWN'` or `status === 'REDRAW_REQUIRED'` (`409 GROUP_ARCHIVED` if `ARCHIVED`; `409 CONFLICT` if `OPEN`).
  - Inside a single atomic Firestore transaction (max `4 + 4N <= 404` writes, strictly below Firestore's 500-write transaction limit):
    - Reads `groups/{groupId}`, `members/*`, `exclusions/*`, prior `draws/{activeDrawId}`, prior `ACTIVE` `qaThreads` for `activeDrawId`, and prior `PENDING` `wishlistDigests` for `activeDrawId`.
    - Validates `participatingCount >= 3` (`422 MIN_PARTICIPANTS_NOT_MET`) and runs `generateSecretSantaAssignments` uniformly and independently without forcing exclusion of prior-round pairings (`A-14`; `422 DRAW_INFEASIBLE` if infeasible).
    - Marks prior `draws/{oldDrawId}` `status: 'SUPERSEDED'`, `supersededAt: now`.
    - Archives all prior `ACTIVE` `qaThreads` for `oldDrawId` (`status: 'ARCHIVED'`, `A-4`).
    - Cancels all prior `PENDING` `wishlistDigests` for `oldDrawId` (`status: 'CANCELLED'`, `updatedAt: now`, `A-7`, `PR-5`).
    - Preserves all `wishlists/{uid}` documents untouched (`PR-5`, `PR-6`).
    - Creates `draws/{newDrawId}` (`roundNumber: drawCount + 1`, `status: 'ACTIVE'`, `participantCount: N`), `N` new `assignments/{giverUid}`, and `N` fresh `qaThreads/{newThreadId}` (`status: 'ACTIVE'`, opaque UUIDv4 IDs).
    - Updates `groups/{groupId}` (`status: 'DRAWN'`, `activeDrawId: newDrawId`, `drawCount: drawCount + 1`, `inviteEnabled: false`, `updatedAt: now`).
    - Appends privacy-safe `REDRAW_EXECUTED` audit event (`metadata: { drawId: newDrawId, roundNumber: nextRoundNumber, participantCount: N }` — zero pairings).
  - Returns `201 Created` (`Cache-Control: private, no-cache`) with `DrawRoundSummary` — **never** returns assignments or prior-round pairings.
- [x] **AC-5 (Self-Only Assignment Reveal — `GET /api/v1/groups/:groupId/my-assignment`):**
  - Requires verified group member (`403 FORBIDDEN` for non-member; `404 NOT_FOUND` if group missing).
  - Emits mandatory **`Cache-Control: no-store`**.
  - Returns `404 NOT_FOUND` when caller is a non-participating Admin (`isParticipating === false`, `A-6`).
  - Returns `409 CONFLICT` when group is `OPEN`, `REDRAW_REQUIRED`, or `ARCHIVED` from a non-`DRAWN` state.
  - When `status === 'DRAWN'` or `ARCHIVED` with `preArchiveStatus === 'DRAWN'` (`A-16`), reads strictly `draws/{activeDrawId}/assignments/{callerUid}` and returns `200 OK` `{ drawId, roundNumber, giftee: { uid, displayName, avatarUrl }, gifteeWishlistSummary, qaThreadId }` (where `gifteeWishlistSummary` is `null` if no wishlist exists yet, or `{ itemCount, visibility, updatedAt }` if one exists).
  - Never returns who is buying for the caller, other pairs, or any other thread ID.
- [x] **AC-6 (Opt-In Admin Match-Graph Disclosure — `POST /api/v1/groups/:groupId/draw/disclose`):**
  - Requires verified group **`ADMIN`** (`403 FORBIDDEN` for non-admin `MEMBER` or non-member; `404 NOT_FOUND` if group missing).
  - Emits mandatory **`Cache-Control: no-store`**.
  - **Mandatory Server-Checked Confirmation:** After confirming Admin access, if `confirmSpoilSurprise` is omitted, `false`, or non-boolean, rejects with **`400 SPOILER_CONFIRMATION_REQUIRED`** (`messageKey: 'errors.spoilerConfirmationRequired'`) — even for a valid group Admin.
  - Requires effective drawn state (`status === 'DRAWN'` or `ARCHIVED` with `preArchiveStatus === 'DRAWN'`; otherwise `409 CONFLICT`).
  - Reads all `draws/{activeDrawId}/assignments/*` and `members/*`, atomically appends a privacy-safe `MATCH_GRAPH_DISCLOSED` audit event (`metadata: { drawId, roundNumber }` — zero pairs), and returns `200 OK` `{ drawId, roundNumber, pairs: [{ giver: { uid, displayName }, receiver: { uid, displayName } }] }`.
- [x] **AC-7 (Web Admin Exclusions, Draw/Re-Draw, Match-Graph Confirmation & Festive Assignment Reveal UI):**
  - **`MyAssignmentCard`** on `GroupDetailPage`:
    - For participating members and participating Admins when effectively drawn (`DRAWN` or `ARCHIVED` from `DRAWN`), fetches `GET /my-assignment` and renders a warm, festive reveal card showing **"You are Secret Santa for..."**, the giftee's avatar or initials fallback, display name, and draw round indicator.
    - Automatically refreshes if `activeDrawRound.drawId` changes after a Re-Draw, hides immediately if the group transitions to `REDRAW_REQUIRED`, and displays a clear organizer-only note for non-participating Admins in `DRAWN`.
  - **`GroupExclusionsCard`** (Admin-only on `GroupDetailPage`):
    - Fetches `GET /exclusions` and displays a live feasibility status indicator (ready vs. infeasible with clear localized explanation resolving `affectedMemberUids` to member display names), current exclusion list (`Alice ↔ Bob` for bidirectional, `Alice → Bob` for one-way, with Remove action), and Add Exclusion form (participating-member dropdowns + direction toggle defaulting to Bidirectional `↔`).
    - Automatically reloads when group membership or Admin participation changes so auto-cleaned rules and live feasibility stay synchronized; read-only/disabled when `ARCHIVED`.
  - **`GroupDrawCard`** (Admin-only on `GroupDetailPage`):
    - In `OPEN`: shows participating member count, readiness state, and primary **"Run Draw"** button (disabled when infeasible or `ARCHIVED`, gated behind a confirmation dialog).
    - In `DRAWN`: shows round number and drawn date, **"Run Re-Draw"** button (gated behind a clear warning dialog explaining all existing assignments and active Q&A threads will be replaced), and **"View all assignments"** button (hidden by default; gated every single time behind a warning dialog explaining it will reveal who is buying for whom, including who is buying for the Admin if participating).
    - In `REDRAW_REQUIRED`: shows a prominent warning notice and **"Run Re-Draw"** button (disabled if infeasible).
    - In `ARCHIVED`: disables draw/re-draw actions while still permitting opt-in **"View all assignments"** when `preArchiveStatus === 'DRAWN'`.
    - Disclosed pairs live **strictly in local component state** (`useState`), never persisted to `localStorage`, `sessionStorage`, URL, or `history.state`, with an explicit **"Hide assignments"** button and automatic clearing on unmount, navigation, group switch, reload, or re-draw.

## 4. UX & Interaction States

All new components render inside `GroupDetailPage` (`AppShellLayout`) using Tailwind CSS v4 responsive breakpoints (**Compact** `< 600px`, **Medium** `600px–839px`, **Expanded** `>= 840px`), `>= 48px` (`min-h-12`) touch targets, accessible labels/live regions, visible focus rings, and cohesive festive holiday styling (warm evergreen, holly crimson, soft cream, and muted gold accents):

- **Default / Loaded State:**
  - **Participant View (`MEMBER`):** Sees `GroupHeaderCard`, festive `MyAssignmentCard` (when `DRAWN` or `ARCHIVED` from `DRAWN`), and `GroupMemberList`. Zero exclusion controls, zero draw controls, and zero match-graph controls are rendered or fetched.
  - **Admin View (`ADMIN`):** Sees `GroupHeaderCard`, festive `MyAssignmentCard` (if effectively drawn; reveals giftee if participating or shows concise organizer-only card if non-participating), `GroupDrawCard`, `GroupExclusionsCard`, `GroupMemberList`, `GroupInviteCard`, `GroupAdminSettingsPanel`, and `GroupDangerZoneCard`.
- **Loading State:**
  - `MyAssignmentCard` and `GroupExclusionsCard` display localized loading states (`role="status"`, `aria-live="polite"`) while fetching.
  - Submitting **Add exclusion**, **Remove exclusion**, **Run Draw**, **Run Re-Draw**, or **View all assignments** disables action buttons and shows localized progress labels to prevent duplicate requests.
- **Empty State:**
  - **Zero Exclusions (`GroupExclusionsCard`):** Displays a concise localized hint explaining that no gift exclusions are set yet (all participating members can match with anyone except themselves).
  - **Pre-Draw (`OPEN`) Participant View:** `MyAssignmentCard` is omitted until the draw runs (no confusing error banner).
- **Error State:**
  - **Infeasible Draw / Insufficient Participants:** `GroupExclusionsCard` and `GroupDrawCard` surface clear localized warnings (`minRequired` count or named blocked/conflicting members resolved from `group.members`) and disable **Run Draw** / **Run Re-Draw** proactively; if a race condition still returns `422 MIN_PARTICIPANTS_NOT_MET` or `422 DRAW_INFEASIBLE` from the server, an inline `role="alert"` displays the localized error cleanly without mutating group state.
  - **Duplicate / Invalid Exclusion (`400` / `409`):** Displays an inline `role="alert"` in `GroupExclusionsCard` while keeping form selections editable.
  - **Assignment Load Failure:** `MyAssignmentCard` shows an inline error alert with a **Retry** button.
- **Edge Cases:**
  - **Non-Participating Admin (`A-6`):** Excluded from the exclusion member dropdowns and from `participatingCount`; `MyAssignmentCard` does NOT call `GET /my-assignment` (avoiding noisy `404`s) and instead displays a clear organizer-only note; Admin can still manage exclusions, run draws/re-draws, and view the opt-in match graph.
  - **Post-Draw Exclusions:** Adding or removing exclusions while `status === 'DRAWN'` updates live feasibility for the *next* Re-Draw and shows a subtle localized note that changes apply on the next Re-Draw without invalidating current matches.
  - **Post-Draw Roster Change (`REDRAW_REQUIRED`):** When an Admin removes a member, toggles participation, or re-opens invites on a `DRAWN` group, `MyAssignmentCard` immediately clears/hides the invalidated match, any open disclosed match graph clears immediately, `GroupExclusionsCard` refreshes to reflect auto-cleaned exclusions and updated feasibility, and `GroupDrawCard` highlights the **Run Re-Draw** action.
  - **Re-Draw Refresh:** After a confirmed Re-Draw succeeds, `GroupDetail` updates `activeDrawRound`, `inviteEnabled: false`, and `status: 'DRAWN'`, any previously open disclosed match graph is immediately hidden, and a participating Admin's `MyAssignmentCard` automatically reloads their new giftee.
  - **Ephemeral Admin Match Graph:** Navigating away, reloading the page, clicking **Hide assignments**, or running a Re-Draw immediately clears the pairs table from memory; clicking **View all assignments** again always re-triggers the confirmation dialog and a fresh `POST /draw/disclose` call.
  - **Compact Mobile Viewport (`320px`–`375px`):** Exclusion dropdowns, direction toggle, action buttons, and the disclosed `Giver → Receiver` table stack/wrap cleanly with zero horizontal overflow in both English and Russian.

## 5. Privacy & Security Requirements

- **Assignment Secrecy (`PR-5`):**
  - Default group payloads (`GET /api/v1/groups`, `GET /api/v1/groups/:groupId`), draw/re-draw responses (`POST /draw`, `POST /redraw`), and exclusion responses **NEVER** include assignments, match pairs, `giftee`, or `santaUid`.
  - `GET /api/v1/groups/:groupId/my-assignment` reads strictly `draws/{activeDrawId}/assignments/{callerUid}`, enforces `Cache-Control: no-store`, and returns only the caller's single giftee. Regular participants can never discover who is buying for them or any other pair.
  - Direct Firestore client access remains 100% blocked by global default-deny `firebase/firestore.rules`.
- **Admin-Only Exclusions (`A-13`):**
  - All `GET/POST/DELETE /api/v1/groups/:groupId/exclusions*` routes enforce `group.adminUid === actorUid` server-side (`403 FORBIDDEN` for non-admin `MEMBER`), and `GET /exclusions` emits `Cache-Control: no-store`.
- **Opt-In Admin Match-Graph Access Control (`PR-3`):**
  - `POST /api/v1/groups/:groupId/draw/disclose` enforces `ADMIN` role first (`403 FORBIDDEN` for non-admins), then strictly requires `{ confirmSpoilSurprise: true }` (`400 SPOILER_CONFIRMATION_REQUIRED` otherwise), emits `Cache-Control: no-store`, and records a privacy-safe `MATCH_GRAPH_DISCLOSED` audit event (`actorUid`, `drawId`, `roundNumber` — zero pairs).
  - Client keeps disclosed pairs strictly in local component `useState`, never persisting to storage, global state, or URL, and clearing on unmount, route change, or reload.
  - Viewing the match graph never grants access to `SANTA_ONLY` wishlists (`PR-6`) or other members' anonymous Q&A threads (`PR-7`).
- **Logging & Error Redaction (`architecture-guidelines.md` §5.3):**
  - Backend logs, `auditEvents` metadata, and HTTP error envelopes **NEVER** include Secret Santa assignments, match pairs, exclusion pairs, `giverUid`/`receiverUid`/`santaUid`/`gifteeUid`, display names, or emails.
  - `backend/src/config/logger.ts` extends `SENSITIVE_LOG_FIELDS` with `'exclusion'`, `'exclusions'`, `'sourceUid'`, `'targetUid'`, `'recipientUid'`, `'giftee'`, `'giver'`, and `'receiver'` (alongside existing `'assignments'`, `'pairs'`, `'giverUid'`, `'receiverUid'`, `'santaUid'`, `'gifteeUid'`) as defense-in-depth.
- **Ad-Free & Tracking-Free Compliance:**
  - Zero third-party ad networks, behavioral analytics SDKs, or tracking pixels are introduced anywhere in `shared/`, `backend/`, `firebase/`, or `web/`.

## 6. Internationalization (i18n) & Notifications Impact

- **User-Facing Strings (`web/` via `@ssanta/shared`):**
  - Zero hardcoded user-facing strings anywhere in `web/src/` or `backend/src/`.
  - Synchronized 1:1 additions to `shared/src/i18n/locales/en.json` and `ru.json` (verified by Vitest):
    - `exclusions.*`: section heading, subtitle, empty state, form labels, bidirectional/one-way labels, add/remove buttons, post-draw hint, limit notice, and all 5 feasibility status/diagnostic messages.
    - `draw.*`: section heading, open/drawn/re-draw-required copy, Run Draw & Run Re-Draw buttons and confirmation dialog copy, View All Assignments button, confirmation dialog warning copy, ephemeral match-graph header/notice/columns/Hide button.
    - `assignment.*`: festive reveal card heading, lead copy ("You are Secret Santa for..."), round indicator, non-participating Admin organizer note, archived read-only notice.
    - `errors.*`: `minParticipantsNotMet`, `drawInfeasible`, `spoilerConfirmationRequired`, `confirmRedrawRequired`, `selfExclusionNotAllowed`, `exclusionMemberInvalid`, `exclusionDuplicate`, `exclusionLimitReached`, `drawAlreadyRun`, `drawNotRunYet`, `assignmentUnavailable`.
- **Email Notifications (`backend/`):**
  - Live transactional Draw Ready and Re-Draw email delivery (`PR-8`, `A-15`) via Resend is scheduled for Milestone `M5`. Feature `005` cleanly completes all transactional persistence, audit events, and `wishlistDigests` cancellations (`A-7`) so `M5` plugs `NotificationSender` (`DRAW_READY` / `REDRAW_READY`) post-commit with zero schema or transaction changes.
- **Locale & Formatting:**
  - `drawnAt` timestamps render using locale-aware `Intl.DateTimeFormat` (`en` / `ru`).
  - Participant counts and round numbers use localized i18n interpolation (`{{count}}`, `{{round}}`, `{{names}}`).

## 7. Documented Assumptions & Rationale

- **Assumption 1 (Additive Optional `diagnostic` on `FeasibilitySummary`):** Extend `FeasibilitySummary` with an optional nullable `diagnostic?: { kind, affectedMemberUids } | null` field — *Rationale:* Preserves 100% wire compatibility with [api-contract.md](../../architecture/api-contract.md) §2 & §3.6 (additive optional fields are backwards-compatible within `/api/v1`), exposes zero PII or exclusion pairs (opaque UIDs only, strictly Admin-only), and allows the Admin UI to name the exact blocked or conflicting participants in localized prose.
- **Assumption 2 (Two-Stage Uniform + Guaranteed Polynomial Matcher):** Attempt exact-uniform Fisher-Yates rejection sampling first (`MAX_REJECTION_SAMPLING_ATTEMPTS = 256`), then fall back to randomized residual perfect-matching construction with a single-augmenting-path feasibility oracle — *Rationale:* Yields provably exact uniform permutations in microseconds on sparse/typical graphs while guaranteeing 100% completion in milliseconds with zero exponential blowup on arbitrarily dense or adversarial `N = 100` graphs.
- **Assumption 3 (Eager Opaque-ID `qaThreads` Creation in Draw/Re-Draw Transactions):** Create `N` `groups/{groupId}/qaThreads/{threadId}` documents with opaque random UUIDv4 IDs inside the atomic Draw and Re-Draw transactions (and archive prior-round threads on Re-Draw) right in `M3` — *Rationale:* Directly satisfies [data-model.md](../../architecture/data-model.md) §4.8, §4.9, and §7, populates real `qaThreadId` values on `assignments/{giverUid}` and `GET /my-assignment`, and ensures Milestone `M4` (Anonymous Q&A) works cleanly on existing `M3` draws without any data migration.
- **Assumption 4 (Deterministic Display Sorting of Disclosed Pairs):** Sort `POST /draw/disclose` response `pairs` lexicographically by `giver.displayName` (tie-breaking on `giver.uid`) — *Rationale:* Makes troubleshooting readable for the Admin without affecting the randomness of the underlying assignment bijection.
- **Assumption 5 (No New `AuditEventType` for Exclusion Edits):** Keep `AUDIT_EVENT_TYPES` strictly aligned with [data-model.md](../../architecture/data-model.md) §4.12 (`DRAW_EXECUTED`, `DRAW_INVALIDATED`, `REDRAW_EXECUTED`, `MATCH_GRAPH_DISCLOSED`) without adding exclusion-pair audit events — *Rationale:* Avoids contract drift and reinforces `data-model.md` §4.12's zero-exclusion-pair invariant in `auditEvents`.

## 8. Out of Scope (Non-Goals)

- **Per-Group Wishlists & Visibility Controls (`PR-6`):** Deferred to Milestone `M4` (`006-wishlists-and-qa`), though `GET /my-assignment` returns `gifteeWishlistSummary: null` (or real summary metadata if present) and Re-Draw already cancels `PENDING` `wishlistDigests` atomically (`A-7`).
- **Anonymous Q&A Messaging UI & Endpoints (`PR-7`):** Deferred to Milestone `M4` (`006-wishlists-and-qa`), though `qaThreads` documents are eagerly created and archived atomically by Draw/Re-Draw transactions.
- **Live Transactional Draw Ready & Re-Draw Emails (`PR-8`):** Deferred to Milestone `M5` alongside Resend integration.
- **Prior-Year Automatic Exclusion Rules (`A-11`) & Prior-Round Exclusion on Re-Draw (`A-14`):** Explicitly out of scope for v1; Re-Draws sample uniformly and independently across all valid exclusion-respecting permutations.
