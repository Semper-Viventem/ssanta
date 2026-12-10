# `@ssanta/web`

Responsive React 19 + Vite 7 + Tailwind CSS v4 + `i18next` SPA for **Secret Santa (`ssanta`)**.

## Responsibilities & Boundaries

- **UI (`src/ui/`):** Stateless components with zero hardcoded strings (`@ssanta/shared` `en`/`ru` bundles), CSS-only Compact / Medium (`600px`) / Expanded (`840px`) breakpoints, and `>= 48px` touch targets. Never imports `src/adapters/`.
- **State (`src/state/`):** `useHealthCheck` hook managing loading, healthy, and error states with `AbortController` cleanup.
- **Adapters (`src/adapters/`):** `createWebI18n` / `webI18n` (`<html lang>` sync) and `fetchHealthStatus` validating `GET /api/v1/health` with `HealthResponseSchema`. All API calls use relative `/api/v1/*` paths (proxied to `http://127.0.0.1:3001` in dev); never imports `@ssanta/backend`, `firebase-admin`, or `firebase/firestore`.

## Commands

```bash
npm run dev --workspace=@ssanta/web
npm run build --workspace=@ssanta/web
npm run typecheck --workspace=@ssanta/web
npm run test --workspace=@ssanta/web
```

- Architecture: [docs/architecture.md](docs/architecture.md) · Guidelines: [../docs/architecture/architecture-guidelines.md](../docs/architecture/architecture-guidelines.md)
