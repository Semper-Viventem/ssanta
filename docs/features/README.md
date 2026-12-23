# Feature Specifications & Technical Plans

Every feature in **Secret Santa (`ssanta`)** lives in its own numbered directory under `docs/features/`:

```text
docs/features/
└── <NNN>-<slug>/
    ├── spec.md    # Product specification (from docs/workflow/templates/product-spec.md)
    └── plan.md    # Technical implementation plan (from docs/workflow/templates/technical-plan.md)
```

## Rules

1. Create `spec.md` (using [product-spec.md](../workflow/templates/product-spec.md)) and `plan.md` (using [technical-plan.md](../workflow/templates/technical-plan.md)) **before** writing implementation code.
2. Both `spec.md` and `plan.md` must pass an independent fresh-context `inherit` subagent review-and-fix loop with **zero open `High` or `Medium` findings** before coding begins.
3. Keep both documents updated if requirements, privacy/security guarantees, or design evolve during implementation or code review.
4. Link every Pull Request back to its feature `spec.md` and `plan.md`.

## Feature Index

Milestones **M0** (foundation documentation), **M1** (tech stack, contracts & monorepo scaffold), **M2** (authentication, profiles, groups, shareable invite links & short invite codes across `002`, `003`, and `004`), **M3** (exclusions, draw & re-draw, assignment reveal & opt-in admin match graph in `005`), **M4** (per-group wishlists, visibility controls & dual-thread anonymous Q&A in `006`), **M5** (transactional emails, debounced wishlist digests, multi-language polish & production launch hardening in `007`), and **M6** (post-v1 profile avatar upload & group-scoped admin member labels across `008` and `009`) are complete. Features follow the milestone sequence in [docs/product/roadmap.md](../product/roadmap.md):

| ID | Feature | Milestone | Status | Spec | Plan |
| --- | --- | --- | --- | --- | --- |
| `001` | Monorepo Scaffold, Shared Contracts, Emulator Rules & CI Baseline | M1 | Implemented | [spec.md](001-monorepo-scaffold/spec.md) | [plan.md](001-monorepo-scaffold/plan.md) |
| `002` | Authentication, User Profiles & Firebase Runtime Wiring | M2 | Implemented | [spec.md](002-auth-and-profiles/spec.md) | [plan.md](002-auth-and-profiles/plan.md) |
| `003` | Groups, Member Controls & Shareable Invite Links | M2 | Implemented | [spec.md](003-groups-and-invites/spec.md) | [plan.md](003-groups-and-invites/plan.md) |
| `004` | Invite Codes & Join-by-Code Flow | M2 | Implemented | [spec.md](004-invite-codes/spec.md) | [plan.md](004-invite-codes/plan.md) |
| `005` | Exclusions, Secret Santa Draw & Re-Draw, Assignment Reveal & Opt-In Admin Match Graph | M3 | Implemented | [spec.md](005-exclusions-and-draw/spec.md) | [plan.md](005-exclusions-and-draw/plan.md) |
| `006` | Per-Group Wishlists, Visibility Controls & Dual-Thread Anonymous Q&A Messaging | M4 | Implemented | [spec.md](006-wishlists-and-qa/spec.md) | [plan.md](006-wishlists-and-qa/plan.md) |
| `007` | Transactional Email Notifications, Debounced Wishlist Digests & Launch Hardening | M5 | Implemented | [spec.md](007-email-notifications-and-launch-hardening/spec.md) | [plan.md](007-email-notifications-and-launch-hardening/plan.md) |
| `008` | User Profile Avatar Upload & Management | M6 | Implemented | [spec.md](008-user-avatar-upload/spec.md) | [plan.md](008-user-avatar-upload/plan.md) |
| `009` | Group-Scoped Admin Member Labels | M6 | Implemented | [spec.md](009-group-member-admin-labels/spec.md) | [plan.md](009-group-member-admin-labels/plan.md) |
| `010` | Admin Wishlist Status Indicator, Empty-Wishlist Blocking & 24-Hour Cooldown Wishlist Reminders | M7 | Implemented | [spec.md](010-admin-wishlist-status-and-reminders/spec.md) | [plan.md](010-admin-wishlist-status-and-reminders/plan.md) |
| `011` | Wishlist Item Photos & Full-Screen Gallery | M7 | Implemented | [spec.md](011-wishlist-item-photos/spec.md) | [plan.md](011-wishlist-item-photos/plan.md) |
