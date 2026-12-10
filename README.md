# Secret Santa (`ssanta`)

A privacy-first, open-source, ad-free, and tracking-free web platform for organizing Secret Santa gift exchanges with friends, families, and teams.

Built as a clean, open-source responsive web application backed by a trusted API, shared domain logic, and Firebase (Authentication & Firestore), `ssanta` makes running gift exchanges effortless with zero ads, zero third-party trackers, and no commercial upsells — from shareable invite links and exclusion rules to randomized draws, per-group wishlists, anonymous Q&A, email notifications, and multi-language support from day one.

## Core Capabilities (v1)

- **Frictionless Onboarding & Group Invites (`PR-1`, `PR-2`)** — Sign in via Firebase Auth (Google or verified Email/Password) and join any exchange through a shareable invite link (with optional Admin-triggered invite emails).
- **Rich Group Details (`PR-2`)** — Configure group name, budget limit, exchange date, and custom rules or description.
- **Flexible Admin Role (`PR-3`)** — Organizers can either participate in the draw or manage it as a non-participating host. The full match list stays hidden by default behind a confirmation dialog whenever an admin chooses to view it.
- **Exclusion Rules with Feasibility Validation (`PR-4`)** — Define exclusions (bidirectional pairs by default, e.g., spouses or partners, plus optional one-way exclusions) validated mathematically before any draw is attempted.
- **Atomic Draw & Re-Draw (`PR-5`)** — Server-executed randomized derangement matching with strict assignment secrecy; admins can trigger a re-draw behind an explicit confirmation warning.
- **Per-Group Wishlists (`PR-6`)** — Editable before and after the draw, with per-group visibility (*"Everyone in the group"* vs. *"Only my Secret Santa"*). Item claiming is intentionally out of scope for v1.
- **Anonymous Secret Santa Q&A (`PR-7`)** — Private relay messaging allowing a Secret Santa to ask their giftee clarifying questions (e.g., clothing size, preferences) without revealing their identity.
- **Email Notifications & Multi-Language UI (`PR-8`)** — Automated localized emails for optional Admin-triggered group invites, draw/re-draw readiness, debounced wishlist updates, and anonymous Q&A messages, paired with a multi-language interface from v1.

## Technology Stack

Locked in **Milestone M1** ([docs/architecture/tech-stack.md](docs/architecture/tech-stack.md)): a single-language **TypeScript 5.x (strict, ESM) + Node.js 22 LTS + `npm` workspaces** monorepo backed by Firebase and deployed on Google Cloud + Firebase Hosting (with full VPS container portability).

| Layer | Locked Stack & Responsibility |
| --- | --- |
| **Monorepo & Toolchain** | Node.js 22 LTS, `npm` (v10+) workspaces (`@ssanta/shared`, `@ssanta/web`, `@ssanta/backend`, `@ssanta/firebase-rules`), TypeScript 5.x strict mode, Vitest, Playwright, ESLint 9 (flat config + boundary rules), Prettier |
| **Shared Logic (`shared/`)** | Pure TypeScript + `zod` — domain models, exclusion-aware derangement matcher, API contract schemas, typed i18n key registry & launch locale JSON bundles (`en` + `ru`, portable for future mobile clients) |
| **Web Frontend (`web/`)** | React 19 + Vite 7 + TypeScript + Tailwind CSS v4 + `i18next` / `react-i18next` (`en`/`ru` shell in Feature `001` / M1); React Router v8 multi-screen routing + Firebase Web SDK (`firebase/auth` only; all data via `/api/v1/*`) in M2 |
| **Backend API (`backend/`)** | Fastify 5 + TypeScript + `zod` + Pino (redacted structured logging) with `/api/v1/health` & `NotificationSender` port in Feature `001` / M1; `firebase-admin` runtime wiring in M2; Resend delivery in M5 |
| **Firebase (`firebase/`)** | `@ssanta/firebase-rules` — Firebase Auth + Cloud Firestore Emulator Suite config, default-deny `firestore.rules`, `firestore.indexes.json`, and `@firebase/rules-unit-testing` harness in Feature `001` / M1 (live Firebase Auth UI & `firebase-admin` verification in M2) |
| **Infrastructure (`infra/`)** | Firebase Hosting (static `web/` SPA + `/api/**` rewrite) + Cloud Run (portable `backend/` Docker container) + GoDaddy custom domain DNS/TLS + GitHub Actions CI |

See [docs/architecture/overview.md](docs/architecture/overview.md), [docs/architecture/tech-stack.md](docs/architecture/tech-stack.md), [docs/architecture/data-model.md](docs/architecture/data-model.md), and [docs/architecture/api-contract.md](docs/architecture/api-contract.md) for the full architecture and contracts.

## Monorepo Structure

```text
ssanta/
├── AGENTS.md                   # Operating rules for AI agents and contributors
├── README.md                   # Project overview (this file)
├── docs/                       # Source-of-truth project documentation
│   ├── README.md               # Documentation index & source-of-truth rules
│   ├── product/                # Product vision, requirements, and roadmap
│   ├── architecture/           # System design, tech stack, data model, API contract, guidelines & principles
│   ├── workflow/               # Spec-first development process & templates
│   ├── features/               # Per-feature product specs & technical plans
│   └── changelog/              # Date-sortable task changelogs & decision history
├── shared/                     # (Scaffolded in Feature 001 / M1) Pure TS + Zod domain models, matcher, API contracts, i18n (`en`/`ru`)
├── web/                        # (Scaffolded in Feature 001 / M1) React 19 + Vite 7 + Tailwind v4 + `en`/`ru` i18n shell (React Router v8 & Firebase Auth UI in M2)
├── backend/                    # (Scaffolded in Feature 001 / M1) Fastify 5 + Zod + Pino `/api/v1/health` & `NotificationSender` port (`firebase-admin` in M2, Resend in M5)
├── firebase/                   # (Scaffolded in Feature 001 / M1) `@ssanta/firebase-rules` — default-deny Firestore rules, indexes, Auth+Firestore Emulator Suite config & test harness
└── infra/                      # (Scaffolded in Feature 001 / M1) Cloud Run Dockerfile, Hosting/GoDaddy DNS docs, GitHub Actions CI
```

## Documentation

**Documentation is the single source of truth.** Every feature starts by writing and reviewing specifications before writing code.

- **Start here (Contributors & AI Agents):** [AGENTS.md](AGENTS.md)
- **Documentation Index:** [docs/README.md](docs/README.md)
- **Product Vision & Requirements:** [docs/product/vision.md](docs/product/vision.md), [docs/product/requirements.md](docs/product/requirements.md), [docs/product/roadmap.md](docs/product/roadmap.md)
- **Architecture & Contracts:** [docs/architecture/overview.md](docs/architecture/overview.md), [docs/architecture/tech-stack.md](docs/architecture/tech-stack.md), [docs/architecture/data-model.md](docs/architecture/data-model.md), [docs/architecture/api-contract.md](docs/architecture/api-contract.md), [docs/architecture/architecture-guidelines.md](docs/architecture/architecture-guidelines.md), [docs/architecture/engineering-principles.md](docs/architecture/engineering-principles.md)
- **Development Workflow:** [docs/workflow/development-workflow.md](docs/workflow/development-workflow.md)
- **Feature Specs & Plans:** [docs/features/README.md](docs/features/README.md)
- **Changelog & Decision History:** [docs/changelog/README.md](docs/changelog/README.md)

## Current Status

- **Milestones M0 & M1 (Foundation, Tech Stack, Contracts & Monorepo Scaffold):** Complete — product vision, v1 requirements (`PR-1` through `PR-8`), phased roadmap, locked tech stack ([docs/architecture/tech-stack.md](docs/architecture/tech-stack.md)), Firestore data model ([docs/architecture/data-model.md](docs/architecture/data-model.md)), REST API contract ([docs/architecture/api-contract.md](docs/architecture/api-contract.md)), and Feature `001` ([spec.md](docs/features/001-monorepo-scaffold/spec.md)) monorepo scaffold (`shared/`, `web/`, `backend/`, `firebase/`, `infra/`) are merged to `master` with 92 passing tests.
- **Next / In Progress (Milestone M2 — Authentication, Profiles, Groups & Shareable Invite Links):** Feature `002` — *Authentication, User Profiles & Firebase Runtime Wiring* ([spec.md](docs/features/002-auth-and-profiles/spec.md), [plan.md](docs/features/002-auth-and-profiles/plan.md)) in specification/planning, followed by Feature `003` — *Groups, Member Controls & Shareable Invite Links* ([docs/features/README.md](docs/features/README.md)).
