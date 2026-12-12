# 2026-12-12 08:09 UTC — Approve Features 008 (Profile Avatar Upload) & 009 (Group-Scoped Admin Member Labels) Specifications

## Summary

Authored, independently reviewed (`0 High / 0 Medium`), and approved the product specifications and technical implementation plans for **Milestone M6**:
- **Feature `008`** ([spec.md](../features/008-user-avatar-upload/spec.md), [plan.md](../features/008-user-avatar-upload/plan.md)) — User Profile Avatar Upload & Management.
- **Feature `009`** ([spec.md](../features/009-group-member-admin-labels/spec.md), [plan.md](../features/009-group-member-admin-labels/plan.md)) — Group-Scoped Admin Member Labels.

Also updated Milestone `M5` / Feature `007` status docs to reflect live production deployment on `https://santa.kulikov.software`.

## Key Design Decisions

- **Feature `008` (Avatars):**
  - Server-side `sharp` image pipeline (`sharp.cache(false)`, `sharp.concurrency(1)`, `limitInputPixels = 4096 * 4096`, `animated: false`, EXIF `.rotate()`, `256×256` WebP output stripping all EXIF/GPS metadata) behind raw binary `PUT /api/v1/me/avatar` with pre-buffering `onRequest` auth (`401`) and `preParsing` storage (`503`), `Content-Type` (`415`), `Content-Length` (`413`), and sliding-window rate-limit (`429`, `10 / 10 min`) guards.
  - Private uniform-IAM Cloud Storage bucket (`FIREBASE_STORAGE_BUCKET`, e.g., `ssanta-7d0b4-avatars` in `us-central1`) using UID-free random UUIDv4 keys (`avatars/{avatarId}.webp`), served publicly via edge-cacheable `/api/v1/avatars/:avatarId` (`Cache-Control: public, max-age=31536000, immutable`, `Content-Security-Policy: default-src 'none'; sandbox`; `Cache-Control: no-store` on all error responses via shared `sendMappedHttpError`).
  - Shared `<UserAvatar>` primitive (with optional `ariaLabel?: string` for Feature `009` dual-name accessibility) and CI Alpine `docker run` runtime WebP smoke test verifying `sharp` native musl binaries.
- **Feature `009` (Group-Scoped Admin Member Labels):**
  - Optional `adminLabel` (`1..60` trimmed chars, zero control chars, nullable) stored strictly on `groups/{groupId}/members/{uid}`, untouched by global profile fan-out and editable by group Admins in `OPEN`, `DRAWN`, and `REDRAW_REQUIRED` states without invalidating active draws.
  - Pure `resolveMemberNameParts` / `formatMemberDisplayName` (`Admin Label (Profile Name)` when distinct) across all group UI surfaces and Santa-facing emails, with pure memoized cross-card reconciliation (`reconcile-member-labels.ts`) preserving zero refetches and open Match Graph views, while keeping Secret Santa identities 100% anonymous across `asGiftee` Q&A threads and emails.
