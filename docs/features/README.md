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
3. Keep both documents updated if requirements, privacy/spoiler-safety guarantees, or design evolve during implementation or code review.
4. Link every Pull Request back to its feature `spec.md` and `plan.md`.

## Feature Index

No numbered features have been created yet — the repository is currently completing **Milestone M0** (foundation documentation). Planned features will follow the milestone sequence in [docs/product/roadmap.md](../product/roadmap.md):

| ID | Feature | Milestone | Status | Spec | Plan |
| --- | --- | --- | --- | --- | --- |
| *(Upcoming)* `001` | Tech Stack Selection, Data Model, API Contract & Monorepo Scaffold | M1 | Planned | — | — |
