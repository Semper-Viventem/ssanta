# Project Changelog & Decision History

This directory stores chronological, per-task changelog entries documenting **what** changed and **why** (the reasoning, trade-offs, and decisions behind each change).

Other specifications and architecture docs in `docs/` can link directly to individual changelog files to preserve historical decision context over time.

## Naming Convention

Every changelog file MUST use a **UTC timestamp** prefix so alphabetical sorting always equals chronological order across all timezones and tools:

```text
docs/changelog/YYYY-MM-DD_HHMM-<short-kebab-slug>.md
```

**Examples:**
- `2026-12-10_2030-bootstrap-ssanta-documentation.md`
- `2026-12-12_1415-finalize-m1-tech-stack-and-hosting.md`

*(Run `date -u +"%Y-%m-%d_%H%M"` to get the exact UTC prefix.)*

## Agent & Contributor Rule

At the end of every task, create a concise changelog entry in `docs/changelog/` and **commit it alongside the task's changes** (see [AGENTS.md](../../AGENTS.md)).

## Entry Template

```markdown
# <Short Descriptive Title>

- **Date (UTC):** YYYY-MM-DD HH:MM UTC
- **Scope:** `<scope(s)>` (e.g., `product`, `arch`, `workflow`, `shared`, `web`, `backend`, `firebase`, `infra`)
- **Related Docs:** [link-to-spec-or-arch.md](../...)

## What Changed
- Concise bullet list of concrete changes made.

## Why
- Explain the motivation, problem solved, trade-offs considered, and rationale for the decision so future contributors understand *why* things are built this way.
```
