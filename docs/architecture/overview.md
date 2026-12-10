# System Architecture Overview

- **Status:** Conceptual Architecture Baseline (Exact Tech Stack `TBD` — Milestone M1)
- **Related Docs:** [AGENTS.md](../../AGENTS.md) · [Docs Index](../README.md) · [Product Vision](../product/vision.md) · [Requirements](../product/requirements.md) · [Roadmap](../product/roadmap.md) · [Tech Stack](tech-stack.md) · [Architecture Guidelines](architecture-guidelines.md) · [Engineering Principles](engineering-principles.md)

This document presents the high-level conceptual architecture of **Secret Santa (`ssanta`)** — a **privacy-first, open-source, ad-free, and tracking-free**, web-first, Firebase-backed monorepo platform for organizing private Secret Santa gift exchanges. Exact languages, web/backend frameworks, and hosting choices are intentionally left open for Milestone M1 (see [tech-stack.md](tech-stack.md)).

---

## 1. High-Level System Diagram

```mermaid
flowchart TB
    User["Participant / Admin Browser (Desktop & Mobile Web)"]

    subgraph Edge["infra/ — Custom Domain & Hosting Edge"]
        DNS["GoDaddy Custom Domain DNS + TLS (HTTPS)"]
        Hosting["Web Hosting & Backend Runtime (VPS or Google Cloud / Firebase)"]
    end

    subgraph Monorepo["ssanta Monorepo Components"]
        Web["web/ — Responsive Web App (UI, State, i18n, Firebase Auth Client)"]
        Backend["backend/ — Trusted Backend API (ID Token Verification, Draw Engine, Match Disclosure, Anonymous Q&A Relay)"]
        Shared["shared/ — Pure Domain Package (Models, Exclusion Validator, Derangement Matcher, DTOs, i18n Keys)"]
    end

    subgraph FirebasePlatform["Firebase Platform (firebase/ Rules & Config)"]
        FBAuth["Firebase Auth (Google & Email/Password Identity + ID Tokens)"]
        Firestore["Cloud Firestore (Users, Groups, Exclusions, Private Assignments, Wishlists, Anonymous Q&A)"]
    end

    Email["Transactional Email Service (Optional Invites, Draw/Re-Draw, Debounced Wishlist & Anonymous Q&A Alerts)"]

    User -->|"HTTPS"| DNS
    DNS --> Hosting
    Hosting -->|"serves static/SSR assets"| Web
    Hosting -->|"routes API requests"| Backend

    Web -->|"sign-in & token refresh"| FBAuth
    Web -->|"HTTPS API + Bearer Firebase ID Token"| Backend
    Web -.->|"consumes shared domain & contracts"| Shared
    Backend -.->|"consumes shared domain & contracts"| Shared

    Backend -->|"verifies ID tokens (Admin SDK)"| FBAuth
    Backend -->|"authoritative reads/writes (Admin SDK)"| Firestore
    Backend -->|"dispatches localized emails"| Email
    Email -.->|"delivers notifications"| User
```

---

## 2. Core System Components

| Component | Monorepo Path | Responsibility |
| --- | --- | --- |
| **Web Application** | `web/` | Responsive web interface for desktop and mobile browsers. Handles localized UI rendering, Firebase Auth sign-in flows (Google + Email/Password), group creation/joining, wishlist editing, opt-in admin match disclosure controls, and anonymous Q&A views. |
| **Trusted Backend API** | `backend/` | Verifies Firebase ID tokens on every request via the Firebase Admin SDK. Owns all secrecy-sensitive workflows: authoritative draw & re-draw execution, opt-in admin match-graph disclosure authorization, anonymous Q&A identity stripping, server-side wishlist visibility filtering, and notification triggering. |
| **Shared Domain Package** | `shared/` | Pure, framework-free domain models, validation schemas, exclusion-graph validator, Secret Santa derangement/matching algorithm, API DTO contracts, and i18n message keys imported by both `web/` and `backend/`. |
| **Firebase Auth & Cloud Firestore** | `firebase/` | Provides user authentication, profile identity, and document storage for groups, exclusions, private assignments, wishlists, and anonymous Q&A threads. Protected by strict Firestore Security Rules and tested locally with the Firebase Emulator Suite. |
| **Transactional Email Service** | Integrated via `backend/` | Delivers localized transactional emails aligned with `PR-2`/`PR-8` — optional Admin-triggered group invite emails containing the shareable invite link, draw/re-draw alerts, debounced wishlist update alerts, and anonymous Q&A alerts (preserving Santa anonymity) — with custom-domain sender authentication (SPF/DKIM/DMARC). |
| **Hosting & Custom Domain** | `infra/` | Deployment automation targeting either a personal VPS or Google Cloud / Firebase Hosting + serverless runtime, wired to the project owner's GoDaddy custom domain with automated HTTPS/TLS. |

---

## 3. Key Architectural Principles

1. **Shared Domain Logic in a Monorepo:** Keeping domain models, matching math, validation schemas, API contracts, and i18n keys in `shared/` guarantees a single source of truth across `web/` and `backend/` without duplicating rules.
2. **Defense-in-Depth Trust & Secrecy Boundary:** Sensitive Secret Santa invariants — never leaking the full assignment graph to participants, requiring explicit confirmation before disclosing the full match graph to an admin, stripping Santa identity in anonymous Q&A, and enforcing `SANTA_ONLY` wishlists — are enforced jointly by `backend/` authorization logic and `firebase/` Security Rules (see [architecture-guidelines.md](architecture-guidelines.md) §3).
3. **Responsive Web-First, Future Mobile-Ready:** v1 delivers a full responsive web experience for both desktop and mobile browsers (no native mobile app yet). Keeping business logic out of `web/` and inside `shared/` + `backend/` ensures a future mobile client can plug into the exact same API and contracts.
4. **Simple, Stateless Operational Footprint:** The backend API remains stateless (persisting all durable state in Cloud Firestore), allowing clean deployment to either a personal VPS or Google Cloud / Firebase with minimal maintenance overhead and straightforward portability.
5. **Localization (i18n) from Day One:** User-facing UI copy and email templates are externalized behind i18n message keys from the start so adding languages never requires retrofitting components or backend handlers.
6. **Privacy-First, Ad-Free & Tracking-Free:** `ssanta` is open-source software with zero third-party ad networks, behavioral analytics, or tracking scripts — collecting only the minimal identity and group state required to run an exchange.

---

## 4. Deferred Milestone M1 Architecture Deliverables

The following detailed architectural specifications are intentionally deferred until the tech stack decision is finalized in Milestone M1 (see [roadmap.md](../product/roadmap.md)):

- **[tech-stack.md](tech-stack.md)** *(Currently `TBD` — Scheduled for M1)*: Final selection of monorepo language/tooling, web framework, backend runtime, hosting target (VPS vs. Google Cloud / Firebase), transactional email provider, and testing/linting stack.
- **`data-model.md`** *(Planned — M1)*: Authoritative Cloud Firestore collection hierarchy, document schemas, security rules access matrix, and composite indexes.
- **`api-contract.md`** *(Planned — M1)*: Versioned HTTP/JSON endpoints, authentication and authorization requirements, request/response DTO schemas, error codes, and rate-limiting rules.
