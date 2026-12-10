# `@ssanta/web` Architecture

`@ssanta/web` is the browser SPA for `ssanta` (React 19, Vite 7, TypeScript 5.x strict ESM/Bundler, Tailwind CSS v4, `i18next`), consuming domain contracts and `en`/`ru` localization bundles directly from `@ssanta/shared`.

## Module Layout

```text
web/
├── index.html                        # HTML5 mount shell (#root)
├── vite.config.ts / vitest.config.ts # React + Tailwind v4, port 5173 /api proxy, jsdom + RTL
├── src/
│   ├── styles/theme.css              # Tailwind v4 @theme breakpoints & shell max-width cap
│   ├── adapters/                     # i18n.ts (<html lang> sync) & health-client.ts (Zod HTTP)
│   ├── state/use-health-check.ts     # Unidirectional health hook + AbortController lifecycle
│   ├── ui/                           # Stateless BootstrapShellPage, LanguageSwitcher, HealthStatusBadge
│   ├── App.tsx / main.tsx            # Container wiring + StrictMode / I18nextProvider mount
└── tests/                            # setup.ts & BootstrapShell.test.tsx
```

## Key Design Invariants

- **Strict Inward Layering:** `src/App.tsx` composes `src/ui/` and `src/state/`; `src/state/` calls `src/adapters/`; `src/adapters/` depends on `@ssanta/shared`. Root `eslint.config.mjs` blocks `src/ui/` from importing `src/adapters/` and blocks backend or Firestore SDK imports across `web/src/`.
- **CSS-Only Responsive Tokens:** `src/styles/theme.css` defines `--breakpoint-medium: 37.5rem` (`600px`), `--breakpoint-expanded: 52.5rem` (`840px`), and `--container-shell: 40rem` (`640px`).
- **Typed Localization:** UI components accept `translate: (key: I18nMessageKey) => string`, preventing key typos and hardcoded copy while updating synchronously on locale changes.
