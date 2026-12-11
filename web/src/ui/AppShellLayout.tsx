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
  readonly onSignOut?: () => void;
  readonly t: TranslateFn;
  readonly children: ReactNode;
}
const NAV = [
  ['/', 'nav.dashboard'],
  ['/profile', 'nav.profile'],
] as const;
const SHELL =
  'min-h-screen bg-slate-50 px-4 py-6 text-slate-900 medium:px-8 medium:py-10 expanded:py-14';
const SKIP = 'sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 ui-b1';
const navCls = (on: boolean) =>
  on
    ? 'ui-b1 inline-flex items-center'
    : 'ui-b2 inline-flex items-center border-transparent bg-transparent';

export function AppShellLayout(p: AppShellLayoutProps): ReactElement {
  const { t, path } = p;
  return (
    <div className={SHELL}>
      <a href="#main-content" className={SKIP}>
        {t('app.skipToContent')}
      </a>
      <div className="mx-auto w-full max-w-shell space-y-6">
        <header className="space-y-4">
          <div className="flex flex-col gap-4 medium:flex-row medium:items-start medium:justify-between">
            <div>
              <h1 className="text-2xl font-bold medium:text-3xl">{t('app.title')}</h1>
              <p className="text-sm text-slate-600 medium:text-base">{t('app.subtitle')}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <LanguageSwitcher
                currentLocale={p.locale}
                onSelectLocale={p.onLocale}
                translate={t}
              />
              {p.onSignOut && (
                <button type="button" onClick={p.onSignOut} className="ui-b2">
                  {t('nav.signOut')}
                </button>
              )}
            </div>
          </div>
          {p.showNav && (
            <nav
              aria-label={t('nav.primaryNavigation')}
              className="flex flex-wrap gap-2 border-t border-slate-200 pt-3"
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
