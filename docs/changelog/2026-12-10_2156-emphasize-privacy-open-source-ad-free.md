# Refocus Documentation Positioning on Privacy-First, Open-Source, Ad-Free & Tracking-Free Values

- **Date (UTC):** 2026-12-10 21:56 UTC
- **Scope:** `product`, `arch`, `workflow`, `changelog`
- **Related Docs:** [README.md](../../README.md) · [AGENTS.md](../../AGENTS.md) · [vision.md](../product/vision.md) · [requirements.md](../product/requirements.md) · [architecture-guidelines.md](../architecture/architecture-guidelines.md)

## What Changed
- Removed overemphasized "spoiler-safe" / "spoiler-safety" headline framing across [README.md](../../README.md), [AGENTS.md](../../AGENTS.md), [docs/README.md](../README.md), [docs/product/](../product/vision.md), [docs/architecture/](../architecture/overview.md), [docs/workflow/](../workflow/development-workflow.md), and [docs/features/](../features/README.md), describing admin match-graph confirmation matter-of-factly as standard Secret Santa functionality.
- Highlighted `ssanta`'s core differentiators — **privacy-first, open-source, ad-free, and tracking-free** — in [README.md](../../README.md), [vision.md](../product/vision.md), [requirements.md](../product/requirements.md) (new Non-Functional Requirement), [AGENTS.md](../../AGENTS.md), [overview.md](../architecture/overview.md), [tech-stack.md](../architecture/tech-stack.md), and [architecture-guidelines.md](../architecture/architecture-guidelines.md) (§5.5 prohibiting third-party ad networks, behavioral analytics SDKs, and tracking pixels).
- Preserved all functional requirements (`PR-1`–`PR-8`), documented assumptions (`A-1`–`A-18`), and technical API contract identifiers (`SPOILER_CONFIRMATION_REQUIRED`, `confirmSpoilSurprise`).

## Why
- Hiding matches behind a confirmation dialog for the admin is standard Secret Santa behavior, not a headline selling point. What genuinely differentiates `ssanta` from commercial Secret Santa sites is being **privacy-first, open-source, ad-free, and tracking-free**.
