# `@ssanta/firebase-rules`

Cloud Firestore default-deny security rules, composite indexes, Firebase Hosting/Emulator Suite configuration, and automated security-rules verification tests for **Secret Santa (`ssanta`)**.

## Responsibilities

- **Default-Deny Security Rules (`firestore.rules`):** Blocks all direct client SDK reads and writes across every document path (`allow read, write: if false;`). All application reads and writes are mediated by `@ssanta/backend` via the Firebase Admin SDK.
- **Composite & Collection-Group Indexes (`firestore.indexes.json`):** Declares the canonical composite indexes and `members.uid` collection-group override defined in [data-model.md](../docs/architecture/data-model.md) §5.
- **Firebase Hosting & Emulator Config (`firebase.json`, `.firebaserc`):** Configures local Auth (`9099`), Firestore (`8080`), and Emulator UI (`4000`) ports under local `"default"` project alias `ssanta-local-dev`, defines `"production": "ssanta-7d0b4"` for live deployments, and configures Firebase Hosting SPA rewrites and `/api/**` forwarding to Cloud Run (`ssanta-backend`).
- **Automated Rules Test Suite (`tests/firestore.rules.test.ts`):** Uses `@firebase/rules-unit-testing` and Vitest against the local Firestore Emulator to verify `PERMISSION_DENIED` across all 13 canonical collections, all CRUD/list operations, and `collectionGroup` queries (`members`, `wishlistDigests`) for unauthenticated visitors, group admins, participating members, and non-members.

## Prerequisites

- **Node.js 22 LTS**
- **Java 21+ JDK** (required by the local Firebase Firestore Emulator; pinned in GitHub Actions CI via Temurin Java 21)

## Local Emulator Ports

| Service | Host | Port |
| --- | --- | --- |
| Firebase Auth Emulator | `127.0.0.1` | `9099` |
| Cloud Firestore Emulator | `127.0.0.1` | `8080` |
| Firebase Emulator UI | `127.0.0.1` | `4000` |

## Commands

Run from repository root or inside `firebase/`:

```bash
npm run typecheck --workspace=@ssanta/firebase-rules
npm run test:rules --workspace=@ssanta/firebase-rules
```

When a Firestore Emulator is already running locally on `127.0.0.1:8080`, run the rules suite directly without restarting the emulator:

```bash
npm run test:rules:direct --workspace=@ssanta/firebase-rules
```

## Related Documentation

- Package Architecture: [docs/architecture.md](docs/architecture.md)
- Data Model & Security Rules Spec: [../docs/architecture/data-model.md](../docs/architecture/data-model.md)
- Feature 001 Plan: [../docs/features/001-monorepo-scaffold/plan.md](../docs/features/001-monorepo-scaffold/plan.md)
