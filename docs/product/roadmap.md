# Product & Engineering Roadmap

This roadmap organizes delivery into incremental, verifiable milestones aligned with our architecture ([docs/architecture/overview.md](../architecture/overview.md)) and engineering principles ([docs/architecture/engineering-principles.md](../architecture/engineering-principles.md)). Each milestone is broken down into feature specifications (`docs/features/<NNN>-<slug>/spec.md`) and technical plans (`docs/features/<NNN>-<slug>/plan.md`) following [docs/workflow/development-workflow.md](../workflow/development-workflow.md).

## Milestone Overview

| Milestone | Theme | Primary Goal | Requirements Covered |
| --- | --- | --- | --- |
| **M0** | Repository Foundation, Workflow & Product Specs *(Complete)* | Establish repository layout, `AGENTS.md`, product vision/requirements/roadmap, architecture guidelines, spec-first workflow, and changelog | Process & Product Foundation |
| **M1** | Tech Stack Selection, Data Model, API Contract & Monorepo Scaffold *(Complete)* | Finalize concrete tech stack, [data-model.md](../architecture/data-model.md), [api-contract.md](../architecture/api-contract.md), and compilable monorepo scaffold with `en`/`ru` i18n shell, `/api/v1/health` + `NotificationSender` port, Firebase Emulator Suite (`Auth` + `Firestore`) config & default-deny rules test harness, and CI/test baseline (live Firebase Auth UI & `firebase-admin` token verification wired in M2) | Technical Foundation |
| **M2** | Authentication, Profiles, Groups & Shareable Invites *(Complete)* | Firebase Auth (Google + Email/Password), user profiles, group creation/editing, Admin participation toggle, shareable invite links & short human-typeable invite codes (`004-invite-codes`, `Implemented`), and full localized `en`/`ru` flows | `PR-1`, `PR-2`, `PR-3` (core), `PR-8` (localized flows) |
| **M3** | Exclusions, Secret Santa Draw & Re-Draw *(Complete — Feature `005`: `005-exclusions-and-draw`, `Implemented`)* | Admin exclusion management (bidirectional default + one-way), feasibility validation, atomic randomized draw & re-draw, strict secrecy enforcement, and opt-in admin match-graph confirmation | `PR-3`, `PR-4`, `PR-5` |
| **M4** | Per-Group Wishlists, Privacy Controls & Anonymous Q&A *(Complete — Feature `006`: `006-wishlists-and-qa`, `Implemented`)* | Per-group wishlists with continuous editability, visibility toggles (Everyone vs. Secret Santa only), and dual-thread anonymous Q&A messaging with zero identity leakage | `PR-6`, `PR-7` |
| **M5** | Email Notifications, Multi-Language Polish & Production Launch *(Complete — Feature `007`: `007-email-notifications-and-launch-hardening`, live on `https://santa.kulikov.software`)* | Transactional email notifications (including debounced wishlist digests), full multi-language UI & email verification, security hardening, and production deployment on custom GoDaddy domain | `PR-8`, Hardening & Launch |
| **M6** | Post-v1 Profile & UX Enhancements *(Complete — Feature `008`: `008-user-avatar-upload`, `Implemented`; Feature `009`: `009-group-member-admin-labels`, `Implemented`)* | Privacy-first profile avatar upload, replacement, and removal (server-side `256×256` WebP normalization, EXIF stripping, private Cloud Storage, CDN-cached UUIDv4 serving) across all auth providers, plus group-scoped Admin member labels rendered consistently across all group surfaces and Santa-facing emails without disrupting draws or leaking Santa identity | `PR-1`–`PR-8` |

## Milestone Exit Criteria

### M0 — Repository Foundation, Workflow & Product Specs *(Complete)*
- Root documentation (`AGENTS.md`, `README.md`), `.gitignore`, and [docs/changelog/](../changelog/README.md) are in place.
- Product [vision.md](vision.md), [requirements.md](requirements.md) (including documented product assumptions and v1 out-of-scope boundaries), and [roadmap.md](roadmap.md) are authored and aligned.
- High-level [architecture overview](../architecture/overview.md), [tech stack](../architecture/tech-stack.md), [architecture guidelines](../architecture/architecture-guidelines.md), [engineering principles](../architecture/engineering-principles.md), and [development workflow](../workflow/development-workflow.md) are established.

### M1 — Tech Stack Selection, Data Model, API Contract & Monorepo Scaffold *(Complete)*
- Concrete shared monorepo language/workspace tooling, frontend, backend, hosting, and transactional email provider choices are finalized in [docs/architecture/tech-stack.md](../architecture/tech-stack.md) (building on the fixed Firebase Auth & Cloud Firestore pillars).
- Detailed Cloud Firestore document schema, security-rule ownership, and composite indexes ([data-model.md](../architecture/data-model.md)) and REST/RPC endpoint & authorization specifications ([api-contract.md](../architecture/api-contract.md)) are finalized and reviewed.
- Compilable project scaffold is in place with the `en`/`ru` i18n shell, `/api/v1/health` endpoint and `NotificationSender` port, Firebase Emulator Suite (`Auth` + `Firestore`) config and default-deny Firestore Security Rules test harness (with live Firebase Auth UI, React Router v8 multi-screen routing, and `firebase-admin` token verification wired in M2, and Resend email delivery in M5), linting/formatting, and passing smoke tests runnable via a single documented command.

### M2 — Authentication, Profiles, Groups & Shareable Invites *(Complete)*
- Users sign in with Google or Email/Password via Firebase Auth (with email verification for Email/Password accounts and password reset), manage their profile (display name, avatar/initials, preferred language, notification settings), and sign out cleanly (`PR-1`, Feature `002` — *Implemented*).
- Users create groups with name, budget/currency, exchange date, and rules; members can freely self-leave before the draw; Admins toggle whether they participate in the draw, edit group settings, remove pre-draw members, manage/revoke shareable invite links, and archive (reversible read-only) or permanently delete groups (`PR-2`, `PR-3`, Feature `003` — *Implemented*).
- Shareable invite links show only a generic localized sign-in prompt to unauthenticated visitors (zero private group metadata leaked prior to auth), then display the full group preview and one-click join flow immediately after Firebase Auth sign-in (`PR-2`, Feature `003` — *Implemented*).
- **M2 Invite UX Completion — Feature `004` (`004-invite-codes`, Short Human-Typeable Invite Codes & Join-by-Code Flow — *Implemented*):** Every group pairs its shareable invite link with an 8-character human-typeable invite code (`XXXX-XXXX`, unambiguous 30-char alphabet, case-insensitive, dash/whitespace optional) that pauses, rotates, and revokes atomically with the link, requires Firebase Auth + verified email before returning any group metadata (`A-17`), and enforces stricter server-side rate limits (`10` previews / `10 min`, `5` joins / `10 min` per user) (`PR-2`).
- Building on the English (`en`) and Russian (`ru`) launch locales locked in `PR-8`/`A-5` and bootstrapped in M1, full localized Auth, Profile, and Group flows — along with locale detection, language switcher, and persisted preferred language — are wired across all `M2` screens in both `en` and `ru` (`PR-8`).

### M3 — Exclusions, Secret Santa Draw & Re-Draw *(Complete — Feature `005`: `005-exclusions-and-draw` — Implemented)*
- Admins manage bidirectional (default) and optional one-way gift exclusions with atomic cleanup on roster changes and live plus server-side feasibility validation with actionable error explanations (`PR-4`).
- Atomic server-side Secret Santa draw assigns a valid, uniformly random no-self-gift permutation respecting all exclusions and excluding non-participating Admins (requiring `>= 3` participating members) (`PR-5`).
- Backend authorization tests prove regular participants can never retrieve who is buying for them or other group pairs (`PR-5`).
- Post-draw Admin membership adjustments (re-opening joining, removing a member, or toggling Admin participation) require explicit confirmation and transition a **Drawn** group into **`Re-Draw Required`** (pausing active Q&A and showing pending-re-draw notices until a valid Re-Draw with `>= 3` participating members is executed); Admin Re-Draw executes atomically behind a clear confirmation warning, replacing assignments and scoping a new draw round (`PR-3`, `PR-5`).
- Admin full match graph is hidden by default (never returned in default group payloads), gated every single time by an explicit **"Spoiling the Surprise"** confirmation dialog via a dedicated admin-only request, and resets automatically upon leaving or reloading the view (`PR-3`).

### M4 — Per-Group Wishlists, Privacy Controls & Anonymous Q&A *(Complete — Feature `006`: `006-wishlists-and-qa` — Implemented)*
- Participating members create, edit, and delete per-group wishlist items (title, optional URL, notes, approximate price) both before and after the draw with immediate auto-save on every mutation (`PR-6`).
- Per-group wishlist visibility (`Everyone in the group` default vs. `Secret Santa only` — never visible to other members or non-Santa Admins) is enforced strictly on the backend and reflected clearly in the UI, with wishlists preserved and access atomically transferred on Re-Draw (`PR-6`).
- Post-draw anonymous Q&A presents two unmistakably separate threads (**Your Giftee** vs. **Your Secret Santa**), with backend tests verifying strict `(Santa, Giftee)` pair isolation (never readable by other members or the group Admin), zero Santa identity leakage in API payloads, and clean archiving across re-draws (`PR-7`).

### M5 — Email Notifications, Multi-Language Polish & Production Launch *(Complete — Feature `007`: `007-email-notifications-and-launch-hardening`, live on `https://santa.kulikov.software`)*
- Localized transactional emails fire reliably across all 4 v1 categories: optional Admin-triggered group invite emails (rate-limited/capped per group), mandatory draw ready and admin re-draw notifications, debounced/batched wishlist updates (cancelling stale pending digests on Re-Draw), and anonymous Q&A messages (preserving anonymity and honoring user notification preferences) (`PR-2`, `PR-8`).
- All confirmed launch locales are complete across UI strings, date/currency formatting, and email templates, verified on both desktop and mobile browsers (`PR-8`).
- End-to-end security/secrecy audit, responsive UI QA, monitoring/logging, and production deployment are live on `https://santa.kulikov.software` with HTTPS, Cloud Scheduler wishlist-digest flushing, and verified Resend email sender records (SPF/DKIM/DMARC).

### M6 — Post-v1 Profile & UX Enhancements *(Complete — Feature `008`: `008-user-avatar-upload`, `Implemented`; Feature `009`: `009-group-member-admin-labels`, `Implemented`)*
- **Feature `008` (`008-user-avatar-upload`, User Profile Avatar Upload & Management — *Implemented*):** All authenticated users (Email/Password and Google Sign-In) can upload, replace, or remove their profile photo directly on `/profile`. Server-side `sharp` processing validates decoded JPEG/PNG/WebP bytes (`<= 5 MiB`, `<= 4096×4096` pixels), strips EXIF/GPS metadata, center-crops to `256×256` WebP, stores blobs in a private Cloud Storage bucket under UID-free random UUIDv4 keys (`avatars/{avatarId}.webp`), propagates `avatarUrlSnapshot` across group memberships, and serves avatars publicly via edge-cacheable `/api/v1/avatars/:avatarId` (`PR-1`, `PR-8`).
- **Feature `009` (`009-group-member-admin-labels`, Group-Scoped Admin Member Labels — *Implemented*):** Group Admins can assign, edit, or clear an optional group-scoped `adminLabel` (`1..60` trimmed chars, zero control chars) on any active group member (including themselves) in `OPEN`, `DRAWN`, and `REDRAW_REQUIRED` states via `PATCH /api/v1/groups/:groupId/members/:memberUid/label` without modifying global `displayName`, disrupting active draws, or triggering emails. Labels format consistently via shared `formatMemberDisplayName` across all group UI surfaces (with instant zero-refetch cross-card live sync) and Santa-facing wishlist/Q&A emails while keeping Secret Santa identities 100% anonymous (`PR-2`–`PR-8`, `A-6`, `A-12`, `A-16`).

---

**Related Documentation:**
- [Product Vision](vision.md)
- [Core Product Requirements](requirements.md)
- [Feature Specifications Index](../features/README.md)
- [Development Workflow](../workflow/development-workflow.md)
- [Changelog](../changelog/README.md)
