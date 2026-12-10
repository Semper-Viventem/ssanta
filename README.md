# Secret Santa (`ssanta`)

A privacy-first, spoiler-safe web platform for organizing Secret Santa gift exchanges with friends, families, and teams.

Built as a responsive web application backed by a trusted API, shared domain logic, and Firebase (Authentication & Firestore), `ssanta` makes running gift exchanges effortless — from shareable invite links and exclusion rules to randomized draws, per-group wishlists, anonymous Q&A, email notifications, and multi-language support from day one.

## Core Capabilities (v1)

- **Frictionless Onboarding & Group Invites (`PR-1`, `PR-2`)** — Sign in via Firebase Auth (Google or verified Email/Password) and join any exchange through a shareable invite link (with optional Admin-triggered invite emails).
- **Rich Group Details (`PR-2`)** — Configure group name, budget limit, exchange date, and custom rules or description.
- **Flexible, Spoiler-Safe Admin Role (`PR-3`)** — Organizers can either participate in the draw or manage it as a non-participating host. The full match graph is hidden by default and requires accepting an explicit **"Spoiling the Surprise"** confirmation dialog every time an admin chooses to view it.
- **Exclusion Rules with Feasibility Validation (`PR-4`)** — Define exclusions (bidirectional pairs by default, e.g., spouses or partners, plus optional one-way exclusions) validated mathematically before any draw is attempted.
- **Atomic Draw & Re-Draw (`PR-5`)** — Server-executed randomized derangement matching with strict assignment secrecy; admins can trigger a re-draw behind an explicit confirmation warning.
- **Per-Group Wishlists (`PR-6`)** — Editable before and after the draw, with per-group visibility (*"Everyone in the group"* vs. *"Only my Secret Santa"*). Item claiming is intentionally out of scope for v1.
- **Anonymous Secret Santa Q&A (`PR-7`)** — Private relay messaging allowing a Secret Santa to ask their giftee clarifying questions (e.g., clothing size, preferences) without revealing their identity.
- **Email Notifications & Multi-Language UI (`PR-8`)** — Automated localized emails for optional Admin-triggered group invites, draw/re-draw readiness, debounced wishlist updates, and anonymous Q&A messages, paired with a multi-language interface from v1.

## Technology Stack

The exact web/backend language, frameworks, and hosting target (VPS vs. Google Cloud / Firebase Hosting) are intentionally **TBD** and will be decided in **Milestone M1** ([docs/architecture/tech-stack.md](docs/architecture/tech-stack.md)). The fixed platform pillars are:

| Layer | Role & Direction |
| --- | --- |
| **Shared Logic (`shared/`)** | Shared domain models, validation rules, exclusion-aware derangement matcher, API contracts, and i18n keys (portable for future mobile clients) |
| **Web Frontend (`web/`)** | Responsive Web application (desktop & mobile browsers), Firebase Auth, i18n UI, spoiler-safe UX *(exact framework TBD in M1)* |
| **Backend API (`backend/`)** | Trusted server using Firebase Admin SDK for atomic draw/re-draw, spoiler-safe access control, anonymous Q&A relay, and email notifications *(exact runtime TBD in M1)* |
| **Firebase (`firebase/`)** | Firebase Authentication, Firestore data storage & profiles, strict Firestore security rules, indexes, and Firebase Emulator Suite |
| **Infrastructure (`infra/`)** | Production deployment (VPS or Google Cloud / Firebase Hosting — TBD in M1), custom GoDaddy domain DNS/TLS configuration, and CI/CD pipelines |

See [docs/architecture/overview.md](docs/architecture/overview.md) and [docs/architecture/tech-stack.md](docs/architecture/tech-stack.md) for the full architecture and decision criteria.

## Planned Monorepo Structure

```text
ssanta/
├── AGENTS.md                   # Operating rules for AI agents and contributors
├── README.md                   # Project overview (this file)
├── docs/                       # Source-of-truth project documentation
│   ├── README.md               # Documentation index & source-of-truth rules
│   ├── product/                # Product vision, requirements, and roadmap
│   ├── architecture/           # System design, tech stack, guidelines & engineering principles
│   ├── workflow/               # Spec-first development process & templates
│   ├── features/               # Per-feature product specs & technical plans
│   └── changelog/              # Date-sortable task changelogs & decision history
├── shared/                     # (Planned — M1) Shared domain models, matching algorithm, API contracts, i18n keys
├── web/                        # (Planned — M1) Responsive Web frontend (Firebase Auth, i18n, UI)
├── backend/                    # (Planned — M1) Trusted Backend API (Firebase Admin SDK, draw, Q&A relay, email)
├── firebase/                   # (Planned — M1) Firestore security rules, indexes, emulator config
└── infra/                      # (Planned — M1) Deployment configs, GoDaddy domain/TLS docs, CI pipelines
```

## Documentation

**Documentation is the single source of truth.** Every feature starts by writing and reviewing specifications before writing code.

- **Start here (Contributors & AI Agents):** [AGENTS.md](AGENTS.md)
- **Documentation Index:** [docs/README.md](docs/README.md)
- **Product Vision & Requirements:** [docs/product/vision.md](docs/product/vision.md), [docs/product/requirements.md](docs/product/requirements.md), [docs/product/roadmap.md](docs/product/roadmap.md)
- **Architecture & Guidelines:** [docs/architecture/overview.md](docs/architecture/overview.md), [docs/architecture/tech-stack.md](docs/architecture/tech-stack.md), [docs/architecture/architecture-guidelines.md](docs/architecture/architecture-guidelines.md), [docs/architecture/engineering-principles.md](docs/architecture/engineering-principles.md)
- **Development Workflow:** [docs/workflow/development-workflow.md](docs/workflow/development-workflow.md)
- **Changelog & Decision History:** [docs/changelog/README.md](docs/changelog/README.md)

## Current Status

- **Milestone M0 (Repository & Documentation Foundation):** Complete — product vision, v1 requirements (`PR-1` through `PR-8`), phased roadmap, system architecture, tech-stack decision framework, architecture & engineering guidelines, spec-first workflow, and changelog system are in place.
- **Next Iteration (Milestone M1):** Finalize tech stack & hosting decision in [docs/architecture/tech-stack.md](docs/architecture/tech-stack.md), author `docs/architecture/data-model.md` and `docs/architecture/api-contract.md`, and scaffold the `shared/`, `web/`, `backend/`, `firebase/`, and `infra/` packages.
