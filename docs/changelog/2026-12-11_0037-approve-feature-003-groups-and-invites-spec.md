# 2026-12-11 — Approve Feature 003 Specification & Technical Plan (Groups, Member Controls & Shareable Invite Links)

- **Scope:** `docs/features/003-groups-and-invites/`, `docs/features/README.md`, `docs/architecture/data-model.md`, `infra/README.md`
- **Status:** Approved (passed two independent fresh-context `inherit` architectural review cycles with `0 High, 0 Medium` open findings)

## What Changed

- Authored and approved [docs/features/003-groups-and-invites/spec.md](../features/003-groups-and-invites/spec.md) and [docs/features/003-groups-and-invites/plan.md](../features/003-groups-and-invites/plan.md) specifying the complete Milestone M2 Part 2 slice (16 authenticated + email-verified endpoints across group lifecycle, encrypted shareable invite links, and member controls, plus Dashboard, Create Group, Group Detail, and Invite flows in `@ssanta/web`).
- Synced [docs/architecture/data-model.md](../architecture/data-model.md) (§3 named constants `ISO_CURRENCY_CODE_LENGTH`, `MAX_GROUP_NAME_LENGTH`, `MAX_GROUP_DESCRIPTION_LENGTH`; §4.2 versioned AES-256-GCM ciphertext format `v1.<ivB64>.<tagB64>.<ctB64>` with `groupId` AAD) and [infra/README.md](../../infra/README.md) (`APP_BASE_URL` and `INVITE_TOKEN_ENCRYPTION_KEY` milestone `M2` + production fail-closed Docker smoke-test command) ahead of implementation.
- Updated [docs/features/README.md](../features/README.md) to mark Feature `003` as `Approved` and list Feature `004` (`Exclusions, Draw & Re-Draw`) as upcoming in `M3`.

## Why (Decisions & Rationale)

- **Strict Path-Parameter Validation:** Added shared Zod path-parameter schemas (`FirestoreDocIdSchema`, `GroupIdParamsSchema`, `GroupMemberParamsSchema`, `InviteTokenParamsSchema`) per [api-contract.md](../architecture/api-contract.md) §1.3 to prevent `%2F` Firestore path-segment traversal and reserved/control-char IDs before reaching use cases.
- **Privacy & Fail-Closed Security Defaults:** Enforced `A-17` zero unauthenticated invite API calls, AES-256-GCM `groupId`-AAD invite token encryption with strict hex/RFC-4648 base64 key parsing, fail-closed `APP_BASE_URL` (`https:`) and `INVITE_TOKEN_ENCRYPTION_KEY` checks in `production`, and Fastify 5 `serializers.req` + `Referer` log redaction to prevent raw invite tokens from leaking into logs.
- **11-PR Stack Under 750 Hand-Written Lines:** Partitioned implementation into 11 self-contained, independently green, test-backed stacked Pull Requests (`feat/003-pr1-shared-group-invite-contracts` through `feat/003-pr11-web-invite-flow-and-docs`) while keeping `web/src/ui/**` strictly adapter-free by placing stateful route wrappers in `web/src/routes/group-routes.tsx`.
