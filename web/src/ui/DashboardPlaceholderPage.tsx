import type { Locale } from '@ssanta/shared';
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import type { HealthCheckState } from '../state/use-health-check';
import { HealthStatusBadge } from './HealthStatusBadge';
import type { TranslateFn } from './types';

export interface DashboardPlaceholderPageProps {
  readonly name: string;
  readonly locale: Locale;
  readonly health: HealthCheckState;
  readonly onRetry: () => void;
  readonly t: TranslateFn;
}

export function DashboardPlaceholderPage(p: DashboardPlaceholderPageProps): ReactElement {
  const t = p.t;
  return (
    <div className="space-y-6">
      <section className="ui-card space-y-4 border-emerald-200/80">
        <h2 className="text-xl font-semibold">{t('dashboard.greeting', { name: p.name })}</h2>
        <p className="text-sm text-slate-600">{t('dashboard.subtitle')}</p>
        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <h3 className="text-sm font-semibold">{t('dashboard.upcomingGroupsTitle')}</h3>
          <p className="text-sm text-slate-700">{t('dashboard.upcomingGroupsBody')}</p>
        </div>
        <Link to="/profile" className="ui-b1 inline-flex items-center">
          {t('dashboard.openProfileAction')}
        </Link>
      </section>
      <HealthStatusBadge state={p.health} locale={p.locale} onRetry={p.onRetry} translate={t} />
    </div>
  );
}
