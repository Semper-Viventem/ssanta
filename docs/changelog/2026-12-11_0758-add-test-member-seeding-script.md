# Add Test Member Seeding & Cleanup Tool

- **Date (UTC):** 2026-12-11 07:58 UTC
- **Scope:** `backend`
- **Related Docs:** [backend/README.md](../../backend/README.md)

## What Changed

- Added reusable seeding/cleanup library `backend/scripts/seed-group-members-lib.ts` with dependency-injected Auth/Firestore ports, RFC 2606 `@ssanta.test` email generation, festive display names, fail-closed `NODE_ENV=production` guard, invite code/token/URL parsing, and fail-closed `@ssanta.test`-only cleanup protection.
- Added CLI entry point `backend/scripts/seed-group-members.ts` wired via `npm run seed:members` (root and `@ssanta/backend`) using Firebase Admin (emulators or dev project via `backend/.env`).
- Included `scripts/**/*.ts` in `backend/tsconfig.typecheck.json` (while keeping `backend/dist/` production builds free of `scripts/`), documented usage in `backend/README.md`, and added unit tests in `backend/tests/seed-group-members.test.ts`.

## Why

- Local development and future E2E test suites need a fast, repeatable way to populate groups with verified test members (via invite code, token, or URL) and cleanly tear them down afterward without ever risking real email delivery or accidental deletion of real accounts.
