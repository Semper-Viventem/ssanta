import type { I18nMessageKey, Locale } from '@ssanta/shared';
import type { ReactElement } from 'react';
import type { HealthCheckState } from '../state/use-health-check';
import { HealthStatusBadge } from './HealthStatusBadge';
import { LanguageSwitcher } from './LanguageSwitcher';

export interface BootstrapShellPageProps {
  readonly currentLocale: Locale;
  readonly healthState: HealthCheckState;
  readonly onSelectLocale: (locale: Locale) => void;
  readonly onRetryHealth: () => void;
  readonly translate: (key: I18nMessageKey) => string;
}

export function BootstrapShellPage({
  currentLocale,
  healthState,
  onSelectLocale,
  onRetryHealth,
  translate,
}: BootstrapShellPageProps): ReactElement {
  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 text-slate-900 medium:px-8 medium:py-10 expanded:py-14">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-lg focus:bg-emerald-700 focus:px-4 focus:py-3 focus:text-sm focus:font-semibold focus:text-white"
      >
        {translate('app.skipToContent')}
      </a>
      <div className="mx-auto w-full max-w-shell space-y-6">
        <header className="flex flex-col gap-4 medium:flex-row medium:items-start medium:justify-between">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-950 medium:text-3xl">
              {translate('app.title')}
            </h1>
            <p className="text-sm text-slate-600 medium:text-base">{translate('app.subtitle')}</p>
          </div>
          <LanguageSwitcher
            currentLocale={currentLocale}
            onSelectLocale={onSelectLocale}
            translate={translate}
          />
        </header>
        <main id="main-content" className="space-y-6">
          <section className="rounded-2xl border border-emerald-200/80 bg-white p-5 shadow-xs medium:p-6">
            <p className="text-sm leading-relaxed text-slate-700 medium:text-base">
              {translate('app.milestoneNotice')}
            </p>
          </section>
          <HealthStatusBadge
            state={healthState}
            locale={currentLocale}
            onRetry={onRetryHealth}
            translate={translate}
          />
        </main>
      </div>
    </div>
  );
}
