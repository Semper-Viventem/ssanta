# Core Product Requirements

This document defines the foundational product requirements for the **Secret Santa (`ssanta`)** web platform. Detailed feature-level specifications live under [docs/features/](../features/README.md) and trace directly back to these requirement IDs (`PR-1` through `PR-8`).

## 1. Functional Requirements

### PR-1: Authentication & User Profiles
All participants must authenticate with a verified account to ensure secure identity, reliable notifications, and strict secrecy enforcement.

- **Firebase Authentication:** Support sign-up and sign-in via **Google Sign-In** (verified by provider) and **Email/Password** backed by Firebase Auth.
- **Email Verification:** Email/Password accounts must verify their email address before creating or joining groups, with a clear in-app resend-verification flow (`A-12`).
- **Account Lifecycle:** Support email/password registration, password reset, and explicit sign-out across desktop and mobile browsers.
- **User Profile:** Store and allow editing of each user's:
  - Display name (shown to group members),
  - Avatar (from provider photo or generated initials fallback),
  - Preferred UI & email language (ISO 639-1 locale),
  - Email notification preferences (opt-in/out controls for configurable notification categories; see `PR-8` and `A-15`).
- **Authenticated Access:** All group data, wishlists, assignments, and messages require an authenticated session; unauthenticated visitors attempting to open a protected link (such as an invite URL) see only a generic localized sign-in prompt (with zero private group metadata exposed; see `A-17`), are routed through Firebase Auth, and are returned seamlessly to their destination.

### PR-2: Group Creation, Details, Shareable Invite Links & Invite Codes
Users must be able to create private Secret Santa groups and onboard participants effortlessly via shareable links, short human-typeable invite codes, and optional invite emails.

- **Group Creation:** Any signed-in, verified user can create a new group and automatically becomes its **Admin**.
- **Group Metadata & Rules:** Each group stores:
  - Group name (required),
  - Budget limit with currency (optional or configurable amount + currency code),
  - Gift exchange date (optional or configurable date),
  - Description / house rules (free-text notes such as theme, shipping deadline, or party location).
- **Shareable Invite Link, Short Invite Code & Optional Invite Emails:** Every group has both a unique, unguessable shareable invite URL and a paired short human-typeable invite code that the Admin can copy and share via any chat app, email, or in-person conversation.
  - **Short Human-Typeable Invite Code (`XXXX-XXXX`):** Every group receives an 8-character code formatted as `XXXX-XXXX` using the 30-character unambiguous alphabet `23456789ABCDEFGHJKMNPQRSTVWXYZ` (excluding `0`, `1`, `I`, `L`, `O`, and `U` to prevent transcription mistakes). Code input is case-insensitive with optional dashes and whitespace (e.g., `abcd 2345` or `ABCD-2345`). Invite codes pause, resume, rotate, and revoke **atomically alongside the shareable invite link**. Just like invite links, previewing or joining by invite code strictly requires Firebase Auth sign-in with a verified email before any group metadata is shown (`A-17`), and invite-code endpoints enforce stricter per-user server-side rate limits (**10 previews / 10 minutes** and **5 joins / 10 minutes** per user).
  - **Optional Admin Invite Emails:** Alongside manually copying/sharing the invite link or code, the Admin can optionally enter one or more recipient email addresses in the group invite UI to send localized invitation emails containing the group's shareable invite link (`PR-8`). Recipients still authenticate via Firebase Auth when opening the link to join; invite email sending is rate-limited and capped per group to prevent abuse (`A-18`).
  - **Signed-In Flow:** Opening the invite link or entering a valid invite code in the authenticated Join-by-Code flow shows a clean group preview (group name, organizer display name, budget, exchange date, rules) with a one-click **Join Group** action.
  - **Unauthenticated Flow:** Opening the invite link shows **only a generic localized sign-in/join prompt** — no private group metadata (group name, organizer display name, budget, exchange date, or rules) is exposed prior to authentication (`A-17`). Immediately after signing in (or registering and verifying email) via Firebase Auth, the visitor is returned to the invite route where they see the full group preview before clicking **Join Group**. Similarly, joining by short invite code is available only after signing in with a verified email (`A-17`).
  - **Idempotent Re-Visit:** A user who is already a member of the group is routed straight to the group page rather than seeing an error or creating a duplicate membership.
- **Group Lifecycle & Dashboard:** Signed-in users see a dashboard listing all groups they belong to (whether participating or organizing), with explicit status indicators:
  - **Open / Pre-Draw:** Group is open for setup, joining, and editing before assignments exist.
  - **Drawn:** An active Secret Santa assignment round is in place; joining via invite link or invite code is automatically paused (`A-3`).
  - **Re-Draw Required:** A post-draw membership change was made by the Admin; active Q&A is paused and participants see a pending-re-draw notice until the Admin runs a valid Re-Draw (`PR-3`, `PR-5`).
  - **Archived:** Read-only state disabling joining, edits, new Q&A messages, and draw actions; reversible by the Admin (`A-16`).

### PR-3: Admin Role & Group Controls
Group Admins must have complete control over organizing their exchange while keeping full assignments hidden unless explicitly requested.

- **Participation Toggle:** The Admin can choose whether to **participate in the draw** (default) or act as a **non-participating organizer** (spectator/coordinator who neither gives nor receives a gift).
  - This setting can be toggled freely while the group is **Open / Pre-Draw**, and can also be changed post-draw strictly as part of preparing a Re-Draw (see Post-Draw Membership Adjustments below).
  - If a participating Admin adds wishlist items pre-draw and then switches to non-participating, their draft wishlist is hidden and excluded from all group visibility while non-participating (it is preserved if they toggle back to participating before the draw, and is never visible to others while non-participating; see `A-6`).
- **Group Management:** Before and after the draw as appropriate, the Admin can:
  - Edit group details (name, budget, currency, exchange date, description/rules),
  - Copy, regenerate, or revoke the group's shareable invite link and paired short invite code, and optionally send localized group invite emails (`PR-2`, `PR-8`),
  - Remove members from the group (freely in **Open / Pre-Draw**, or post-draw under the Re-Draw workflow below),
  - Manage gift exclusions (`PR-4`),
  - Trigger the initial draw or an Admin Re-Draw (`PR-5`),
  - **Archive** the group (placing it in a reversible read-only **Archived** state that disables joining, edits, new Q&A messages, and draw actions; `A-16`) or **permanently delete** the group and all its data (with explicit confirmation).
- **Post-Draw Membership Adjustments (`Re-Draw Required`):**
  - On a **Drawn** group, membership-altering Admin actions — **re-opening joining**, **removing a member**, or **toggling Admin participation** — are permitted strictly as part of preparing a Re-Draw.
  - Performing any of these actions on a **Drawn** group requires an explicit Admin confirmation warning and immediately transitions the group into the **`Re-Draw Required`** state.
  - While in **`Re-Draw Required`**, active anonymous Q&A messaging is paused and participants see a clear notice that current assignments are invalidated / pending a Re-Draw until the Admin executes a valid Re-Draw with at least 3 participating members (`A-1`), or adds/adjusts members to meet the minimum of 3.
- **Match Graph Disclosure (Opt-In Confirmation):**
  - Even for the Admin, the full gift assignment graph (`Santa → Giftee` connections) is **hidden by default** at all times.
  - **Non-Eager Backend Delivery:** The full match graph is **never** included in default group payloads and is fetched only through a dedicated admin-only disclosure request after explicit confirmation.
  - Whenever the Admin requests to view the full match graph (e.g., to troubleshoot a dispute or verify assignments), the UI **MUST** display an explicit **"Spoiling the Surprise" confirmation dialog every single time**, clearly warning that proceeding will reveal who is buying for whom — including who is buying for the Admin if they are participating.
  - The graph is disclosed only after explicit confirmation in that dialog.
  - Disclosure is **strictly ephemeral to the active view**: navigating away, closing the view, or reloading the page immediately hides the graph again, requiring a fresh confirmation dialog on any subsequent attempt.

### PR-4: Gift Exclusions
Admins must be able to prevent specific pairings so the draw respects real-world relationships and group rules.

- **Admin-Managed Rules:** Only the group Admin can create, view, and delete exclusion rules for the group; regular participants never see exclusion rules (`A-13`).
- **Bidirectional by Default:** Adding an exclusion between Member A and Member B defaults to a **bidirectional exclusion** (`A ↛ B` and `B ↛ A`, e.g., spouses or partners).
- **Optional One-Way Exclusions:** Admins can optionally configure a **one-way exclusion** (`A ↛ B` only, while still allowing `B → A`).
- **Atomic Cleanup on Roster Changes:** Removing a member, a member self-leaving pre-draw (`A-9`), or an Admin switching to non-participating automatically and atomically removes any exclusion rules referencing that member so feasibility validation never contains orphaned rules.
- **Feasibility Validation:** The system validates whether at least one valid complete Secret Santa assignment exists given the current participating members (at least 3 participating members; see `A-1`) and exclusion rules:
  - Validation runs both proactively (surfacing warnings in the exclusions/draw readiness view) and authoritatively on the server right before committing a draw.
  - If the constraints make a valid assignment impossible (e.g., fewer than 3 participating members (`A-1`), a participant excluded from every other member, or an over-constrained exclusion graph), the system blocks the draw and displays clear, actionable feedback explaining why and how to resolve it.

### PR-5: Secret Santa Matching, Secrecy & Admin Re-Draw
The platform must generate fair, valid, strictly secret gift assignments and allow controlled re-draws if circumstances change.

- **Valid Randomized Assignment:** Running the draw (requiring at least 3 participating members; see `A-1`) produces a uniformly random valid permutation across all participating members such that:
  - Every participating member gives to exactly one participating member and receives from exactly one participating member,
  - No member is assigned to themselves (`u → u` is strictly forbidden),
  - Every configured exclusion rule (`PR-4`) is respected,
  - Non-participating Admins are completely excluded from the assignment graph.
  - Completing the draw transitions the group to the **Drawn** state and automatically pauses joining via the invite link (`A-3`).
- **Strict Secrecy Enforcement:**
  - Regular participants can ONLY ever see who they are buying a gift for (their assigned giftee's profile, visible wishlist, and anonymous Q&A thread).
  - Participants can never see who is buying for them or any other pair's assignment — enforced strictly by backend authorization and API response filtering (never sent to the client and hidden with CSS).
- **Admin Re-Draw:**
  - After a draw has occurred (whether the group is **Drawn** or in **Re-Draw Required** following a post-draw membership adjustment per `PR-3`), the Admin may trigger a **Re-Draw** once at least 3 participating members (`A-1`) and a feasible exclusion graph exist.
  - Re-Draw is gated behind a clear confirmation warning explaining that all existing assignments (and any active anonymous Q&A threads from the prior draw round) will be replaced and all participating members will be notified of their new match.
  - Re-Draws sample uniformly and independently from all valid exclusion-respecting permutations without forcing exclusion of prior-round pairings (`A-14`).
  - Executing a Re-Draw atomically replaces the active draw round, transitions the group back to **Drawn** (re-pausing invite-link joining if it had been re-opened), preserves per-group wishlists while atomically transferring `Secret Santa only` wishlist visibility to the new Secret Santa and cancelling/discarding any pending debounced wishlist-update emails queued for the prior Secret Santa (`PR-6`, `A-7`), archives/hides prior-round Q&A threads (`A-4`), and dispatches updated notifications (`PR-8`).

### PR-6: Per-Group Wishlists & Visibility Controls
Participants must be able to maintain tailored gift wishlists for each group they join while controlling who can see them.

- **Per-Group Isolation:** Wishlists are scoped strictly to a `(user, group)` pair, enabling a participant in multiple groups (e.g., family and workplace) to curate separate lists matching each group's budget and norms.
- **Wishlist Item Fields:** Each wishlist item supports:
  - Item title (required),
  - Product/store link (optional valid HTTP/HTTPS URL),
  - Notes (optional free text for size, color, delivery notes, or preferences),
  - Approximate price (optional numeric amount, formatted in the group's configured currency context; if the group has no budget/currency configured, displayed as a plain numeric/free-text amount with an optional currency tag).
- **Continuous Editability:** Participating members can add, edit, and delete wishlist items both **before and after the draw** (while the group is not **Archived**).
- **Per-Group Visibility Setting:** Each participant controls visibility for their wishlist within a given group:
  - **Visible to everyone in the group (default):** Visible to all members of that group before and after the draw (`A-2`).
  - **Visible only to my assigned Secret Santa:** Strictly visible **only to the wishlist owner and their assigned Secret Santa** (and owner-only before the draw) — **never** to other group members or a non-Santa Admin, even when the Admin inspects the match graph.
- **Re-Draw Preservation & Access Transfer:** Per-group wishlists are **preserved** across an Admin Re-Draw (`PR-5`). `Secret Santa only` access atomically transfers from the former Secret Santa to the newly assigned Secret Santa, and any pending debounced wishlist-update emails (`A-7`) queued for the prior Secret Santa are cancelled/discarded.
- **Server-Side Enforcement:** Visibility checks are enforced strictly on the backend so a private wishlist cannot be queried by non-authorized members.

*(Note: Wishlist item claiming / "mark as purchased" is explicitly out of scope for v1 — see Section 4.)*

### PR-7: Anonymous Q&A / Messaging
Assigned Secret Santas and their giftees must be able to communicate safely without compromising the Santa's anonymity.

- **Post-Draw Messaging:** Once a draw is active (in the **Drawn** state), a Secret Santa can send anonymous questions/messages to their assigned giftee (e.g., asking for shirt size, dietary restrictions, or preferences), and the giftee can reply within the same thread. Messaging is paused if the group enters **Re-Draw Required** or **Archived**.
- **Strict Pair Isolation:** Anonymous Q&A threads are strictly private to the matched `(Santa, Giftee)` pair — **never readable by other group members or the group Admin**, even if the Admin inspects the match graph (`PR-3`).
- **Unmistakable Dual-Thread UX:** Because each participating member is simultaneously a *Santa* to one person and a *Giftee* to another, the group UI MUST present these as **two clearly distinct, separately labeled conversations**:
  1. **Your Giftee Thread (`Ask [Giftee Name]`):** Clearly indicates you are writing **as a Secret Santa** to `[Giftee Name]` (you see their name; they only see `"Your Secret Santa"`).
  2. **Your Secret Santa Thread (`Messages from Your Secret Santa`):** Clearly indicates you are replying **as a Giftee** to `"Your Secret Santa"` (their real identity is completely hidden).
- **Zero Identity Leakage:** API responses, message payloads, timestamps/metadata, and email notifications for the **Your Secret Santa** thread (and any API responses or email notifications delivered to the Giftee) MUST never include the Secret Santa's user ID, display name, avatar, or email address.
- **Draw-Round Scoping:** Anonymous Q&A threads are tied to a specific draw round so an admin re-draw cleanly starts fresh threads for the new matches without exposing prior-round conversations (`A-4`).

### PR-8: Email Notifications & Multi-Language UI (i18n)
Participants must stay informed via timely, non-spammy emails and use the entire product in their preferred language.

- **Transactional Email Notifications (4 v1 Categories):** Send clear, localized emails for these four key events:
  1. **Group Invites (Optional, Admin-Triggered):** Sent when an Admin optionally enters one or more recipient email addresses in the group invite UI (`PR-2`), delivering the group's shareable invite link (rate-limited and capped per group to prevent abuse; `A-18`).
  2. **Draw Ready & Re-Draw (Mandatory):** Notifies each participating member that names have been drawn (or re-drawn) with a direct link to view their match in the app (without leaking assignments in unauthenticated links or exposing who is buying for whom).
  3. **Wishlist Updated (Debounced/Batched, Opt-Outable):** Notifies the assigned Secret Santa when their giftee adds or edits wishlist items after the draw — **debounced/batched** over a short quiet window (`A-7`) so editing multiple items in one session sends a single clean digest email rather than spamming one email per change.
  4. **New Anonymous Q&A Message (Opt-Outable):** Notifies the recipient (Giftee or Secret Santa) of a new message with a direct link to reply, strictly preserving the Secret Santa's anonymity in headers, subject, and body.
- **Notification Preferences:** Draw Ready and Re-Draw emails are mandatory transactional alerts, while Wishlist Updated and Anonymous Q&A email alerts are enabled by default and user-configurable (opt-out) in the user profile (`A-15`).
- **Multi-Language UI & Emails (i18n from Day One):**
  - All UI copy, buttons, status labels, validation errors, date/currency formats, and email templates are externalized into i18n resource bundles from initial implementation (no hardcoded user-facing prose).
  - **Locked v1 Launch Locales:** v1 launches with **English (`en`, canonical base fallback)** and **Russian (`ru`)**, while keeping the i18n architecture extensible to additional ISO 639-1 locales via JSON resource bundles without code changes (`A-5`).
  - Initial language is auto-detected from the browser's locale on first visit (falling back to `en` for unsupported locales), with an accessible language switcher in the UI and persistence in the user's profile so both web UI and outbound emails match the user's chosen language.

## 2. Non-Functional Requirements

| Category | Requirement |
| --- | --- |
| **Open-Source, Ad-Free & Tracking-Free** | Open-source codebase with zero third-party ad networks, zero behavioral analytics or tracking pixels, no affiliate upsells, and no selling or marketing reuse of participant emails or wishlists. |
| **Security & Secrecy** | Assignment secrecy, wishlist visibility (`PR-6`), admin match-graph confirmation gating (`PR-3`), and anonymous Q&A identity masking (`PR-7`) must be enforced strictly on the backend API and database authorization layer — never by client-side UI hiding alone. |
| **Responsive Web Usability** | Web-first design that works cleanly and accessibly across modern desktop and mobile browsers (touch-friendly targets, responsive layouts, keyboard navigation, and accessible contrast). |
| **Reliability & Atomicity** | Draw and re-draw operations must execute atomically (transactional persistence) so a group can never end up in a half-drawn or inconsistent assignment state. |
| **Internationalization (i18n)** | Full Unicode support, externalized locale bundles, locale-aware date and currency formatting, and localized transactional emails from v1. |
| **Privacy & Data Minimization** | All groups are private (no public directory or search indexing of group/invite pages). Collect only the minimum profile data required to run exchanges and send requested notifications. |
| **Testability** | Every requirement (`PR-1`–`PR-8`) must be covered by automated unit, integration, API authorization/secrecy, and end-to-end verification tests before release. |

## 3. Documented Product Assumptions & Rationale

The following product defaults and boundary decisions have been explicitly adopted for v1. Each assumption is documented with its rationale so it can be reviewed or adjusted cleanly at any milestone:

| # | Area | v1 Assumption | Rationale |
| --- | --- | --- | --- |
| **A-1** | Minimum participants for a draw | A group requires **at least 3 participating members** (excluding any non-participating Admin) to run a draw. | With 2 participating members (`A` and `B`), the only valid no-self-gift permutation is `A ↔ B`, which immediately reveals everyone's Secret Santa and eliminates the surprise. Requiring `>= 3` guarantees genuine secrecy. |
| **A-2** | Default wishlist visibility | New per-group wishlists default to **Visible to everyone in the group**, with **Visible only to my assigned Secret Santa** as the second option switchable with one click. | Most Secret Santa groups (friends, family, and teams) enjoy browsing each other's gift ideas ahead of the draw; participants who prefer private lists can switch to Secret-Santa-only with one click, with strict server-side visibility enforcement unchanged. |
| **A-3** | Invite link & code behavior after draw | Once a draw is completed (**Drawn**), joining via the group's invite link or short invite code (`XXXX-XXXX`) is **automatically paused** (visitors see a clear message that the exchange has already been drawn). Invite links and codes pause, resume, rotate, and revoke atomically together. If a latecomer must be added, the Admin can re-open joining (requiring explicit confirmation and transitioning the group into **`Re-Draw Required`**) and then execute a valid Re-Draw (`PR-3`, `PR-5`). | Prevents unassigned "stray" members from joining mid-exchange without a Santa or giftee and keeps group rosters consistent with the active assignment graph. |
| **A-4** | Q&A threads on Admin Re-Draw | Triggering an Admin Re-Draw **archives/hides prior-round anonymous Q&A threads** and starts clean threads scoped to the new draw round. | Prevents prior questions/answers from confusing brand-new pairings or accidentally leaking who previously had whom. |
| **A-5** | Initial v1 launch locales | Launch locales are locked as **English (`en`, canonical base fallback)** and **Russian (`ru`)**. The full i18n architecture (typed key registry, JSON locale bundles, locale detector, UI switcher, localized email templates) ships from day one and supports adding further ISO 639-1 locales via JSON bundles without code changes. | Launching with `en` + `ru` serves the primary target users with full, human-reviewed copy from day one while keeping zero retrofitting cost to add more languages later via JSON bundles. |
| **A-6** | Non-participating Admin scope | An Admin who opts out of participating in the draw does **not** get matched, does **not** expose a wishlist in that group, and has **no** anonymous Q&A threads. If a participating Admin adds pre-draw wishlist items and then switches to non-participating, that draft wishlist is hidden and excluded from all group visibility while non-participating (preserved if they toggle back to participating before the draw). | Keeps the participant list, wishlist UI, and matching algorithm strictly aligned to active gift exchangers with zero dead/empty states, while avoiding accidental data loss if an Admin toggles back pre-draw. |
| **A-7** | Wishlist update email batching | Post-draw wishlist edit notifications to the assigned Secret Santa are **debounced over a short quiet window** (e.g., ~10–15 minutes of inactivity) into a single summary email. Pending queued digests for a prior Secret Santa are cancelled/discarded on Admin Re-Draw (`PR-5`, `PR-6`). | Users commonly add or tweak 4–5 items in one sitting; batching keeps emails timely while preventing annoying notification spam and preventing stale alerts after a Re-Draw. |
| **A-8** | Single Admin per group (v1) | Each group has a **single Admin** (its creator), who can manage, archive, or delete the group. Multi-admin co-organizers and admin transfer are deferred post-v1. | Keeps role/permission checks, match-graph access, and auditability simple and predictable for v1. |
| **A-9** | Member self-leave rules | Members can **freely leave a group before the draw** (automatically cleaning up any exclusions referencing them; `PR-4`). After the draw, self-leaving is disabled with guidance to contact the group Admin, who can remove the member behind an explicit confirmation warning — transitioning the group to **`Re-Draw Required`** until the Admin executes a valid Re-Draw with `>= 3` participating members (`PR-3`, `PR-5`). | Prevents a participant from silently abandoning an active assignment cycle and leaving another member without a Santa or giftee. |
| **A-10** | Working brand name & domain | Repository and docs use **`ssanta` / "Secret Santa"** as the working name; brand name, sender display name, and canonical base URL are driven by configuration so the final brand and GoDaddy domain plug in cleanly at `M5`. | Unblocks all engineering and UX milestones without waiting on final branding/DNS cutover. |
| **A-11** | Single exchange round per group | Each group represents one active Secret Santa exchange (supporting admin re-draws if needed). Multi-year season archives and automatic "exclude last year's match" rules are deferred post-v1. | Delivers the complete classic Secret Santa experience cleanly for v1 while keeping the data model extensible for recurring seasons later. |
| **A-12** | Email verification policy (`PR-1`) | Google Sign-In accounts are treated as verified by provider; Email/Password accounts must verify their email address (with an in-app resend-verification UX) before creating or joining groups. | Ensures every participant identity and transactional notification destination is valid and owned by the user before entering an exchange. |
| **A-13** | Admin-only visibility of exclusion rules (`PR-4`) | Only the group Admin can view, create, or delete exclusion rules; regular participants cannot view group exclusions. | Prevents social awkwardness among group members and prevents participants from deducing their Secret Santa by process of elimination. |
| **A-14** | Uniform independent Re-Draw sampling (`PR-5`) | Admin Re-Draws sample uniformly and independently from all valid exclusion-respecting permutations without forcing exclusion of prior-round pairings. | Guarantees fresh randomization while avoiding unsolvable constraint deadlocks in small groups (e.g., 3–4 participants). |
| **A-15** | Notification opt-out tiers (`PR-8`) | Draw Ready and Re-Draw emails are mandatory transactional notifications; Wishlist Updated and Anonymous Q&A email alerts are enabled by default and user-configurable (opt-out) in the profile. | Ensures participants never miss critical assignment notifications while giving full control over recurring activity alerts. |
| **A-16** | Group archival semantics (`PR-2`, `PR-3`) | Archiving a group places it in a read-only **Archived** state (disabling joining, edits, new Q&A messages, and draw actions; reversible by the Admin to resume or kept as a historical record), whereas permanent deletion removes all group data. | Lets Admins cleanly close completed exchanges for reference without destroying history, while reserving deletion for irreversible removal. |
| **A-17** | Unauthenticated invite privacy & code rate limits (`PR-1`, `PR-2`) | Unauthenticated visitors opening a shareable invite link see only a generic localized sign-in/join prompt; full group metadata preview for both shareable invite links and short invite codes (`XXXX-XXXX`) is shown only after Firebase Auth sign-in with a verified email. Invite-code lookup and join endpoints enforce stricter per-user server-side rate limits (**10 previews / 10 min**, **5 joins / 10 min** per user). | Prevents leaking private group names, organizer names, budgets, dates, or house rules to unauthenticated link scrapers, crawlers, or accidental forwards, and blocks brute-force enumeration of short human-typeable invite codes while staying consistent with `PR-1`. |
| **A-18** | Admin invite-email abuse protection (`PR-2`, `PR-8`) | Optional Admin-triggered group invitation emails are rate-limited and capped per group. | Protects transactional email sender reputation and prevents spam abuse through the group invite form. |

## 4. Explicitly Out of Scope (v1)

The following capabilities are intentionally excluded from v1 to keep the core product focused, fast, and rock-solid:

- **Wishlist item claiming / "mark as purchased":** Explicitly excluded for v1 per product direction; wishlists are inspirational guides without purchase-status tracking.
- **Native mobile apps (iOS / Android):** v1 is web-first, optimized for desktop and mobile browsers.
- **Guest / no-account participation:** Every participant signs in via Firebase Auth (`PR-1`) so secrecy, wishlists, and notifications remain reliable.
- **Multi-admin delegation & ownership transfer:** Deferred post-v1 (`A-8`).
- **Multi-year recurring history / automatic prior-year exclusions:** Deferred post-v1 (`A-11`).
- **E-commerce checkout, affiliate shopping feeds, payment splitting, or shipping label integrations:** Wishlists accept optional external store URLs only.
- **Public, searchable, or open-discovery groups:** All groups are strictly private and joinable only via an Admin-shared invite link or short invite code.

---

**Related Documentation:**
- [Product Vision](vision.md)
- [Product & Engineering Roadmap](roadmap.md)
- [Architecture Overview](../architecture/overview.md)
- [Development Workflow](../workflow/development-workflow.md)
