import type { Locale } from '@ssanta/shared';
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router';
import { LanguageSwitcher } from './LanguageSwitcher';
import type { TranslateFn } from './types';

export interface AppShellLayoutProps {
  readonly locale: Locale;
  readonly path: string;
  readonly showNav: boolean;
  readonly onLocale: (locale: Locale) => void;
  readonly t: TranslateFn;
  readonly children: ReactNode;
}

const NAV = [
  ['/', 'nav.dashboard'],
  ['/profile', 'nav.profile'],
] as const;
const SHELL =
  'ui-shell-bg min-h-screen px-4 py-6 text-stone-900 medium:px-8 medium:py-10 expanded:py-14';
const HEADER =
  'space-y-4 rounded-2xl border border-emerald-900/15 bg-gradient-to-r from-white/95 via-amber-50/50 to-rose-50/45 px-5 py-4 shadow-sm shadow-emerald-950/5 backdrop-blur-xs medium:px-6';
const SKIP = 'sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 ui-b1';
const navCls = (on: boolean) =>
  on
    ? 'ui-b1 inline-flex items-center'
    : 'ui-b2 inline-flex items-center border-transparent bg-transparent hover:bg-white/80';

function HolidayEmblem(): ReactElement {
  return (
    <span
      aria-hidden="true"
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-800 to-emerald-950 text-amber-200 shadow-xs ring-1 ring-emerald-900/15"
    >
      <svg viewBox="0 0 28 28" fill="none" className="h-6 w-6">
        <path
          d="M14 3.5 9.2 10h2.5l-4 5.5h3.1l-4 5.5h14.4l-4-5.5h3.1l-4-5.5h2.5L14 3.5Z"
          fill="currentColor"
          className="text-emerald-300/95"
        />
        <rect x="12.5" y="21" width="3" height="3.2" rx="0.8" className="fill-amber-300" />
        <circle cx="14" cy="4.2" r="1.5" className="fill-amber-300" />
        <circle cx="12.1" cy="13.2" r="1.15" className="fill-rose-400" />
        <circle cx="16.2" cy="17.2" r="1.15" className="fill-rose-400" />
        <circle cx="11.4" cy="18.2" r="1" className="fill-amber-200" />
      </svg>
    </span>
  );
}

export function AppShellLayout(p: AppShellLayoutProps): ReactElement {
  const { t, path } = p;
  return (
    <div className={SHELL}>
      <a href="#main-content" className={SKIP}>
        {t('app.skipToContent')}
      </a>
      <div className="mx-auto w-full max-w-shell space-y-6">
        <header className={HEADER}>
          <div className="flex flex-col gap-4 medium:flex-row medium:items-start medium:justify-between">
            <div className="flex items-start gap-3.5">
              <HolidayEmblem />
              <div className="min-w-0">
                <h1 className="text-2xl font-bold tracking-tight text-slate-900 medium:text-3xl">
                  {t('app.title')}
                </h1>
                <p className="text-sm text-slate-700 medium:text-base">{t('app.subtitle')}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 self-end medium:self-auto">
              <LanguageSwitcher
                currentLocale={p.locale}
                onSelectLocale={p.onLocale}
                translate={t}
              />
            </div>
          </div>
          {p.showNav && (
            <nav
              aria-label={t('nav.primaryNavigation')}
              className="flex flex-wrap gap-2 border-t border-rose-200/60 pt-3"
            >
              {NAV.map(([to, k]) => (
                <Link
                  key={to}
                  to={to}
                  aria-current={path === to ? 'page' : undefined}
                  className={navCls(path === to)}
                >
                  {t(k)}
                </Link>
              ))}
            </nav>
          )}
        </header>
        <main id="main-content" className="space-y-6">
          {p.children}
        </main>
      </div>
    </div>
  );
}
