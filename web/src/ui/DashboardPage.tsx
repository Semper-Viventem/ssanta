import type { Locale } from '@ssanta/shared';
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import type { GroupsListState } from '../state/use-groups-list';
import type { HealthCheckState } from '../state/use-health-check';
import { GroupSummaryCard } from './GroupSummaryCard';
import { HealthStatusBadge } from './HealthStatusBadge';
import type { TranslateFn } from './types';

const SKELETONS = [0, 1] as const;
const GRID = 'grid grid-cols-1 gap-4 medium:grid-cols-2';
const ROW =
  'ui-card flex flex-col gap-4 medium:flex-row medium:items-center medium:justify-between';
const CTA = 'ui-b1 inline-flex shrink-0 items-center justify-center';
const CTA_SECONDARY = 'ui-b2 inline-flex shrink-0 items-center justify-center';

export interface DashboardPageProps {
  readonly name: string;
  readonly locale: Locale;
  readonly groupsState: GroupsListState;
  readonly health: HealthCheckState;
  readonly onRetryHealth: () => void;
  readonly t: TranslateFn;
}

export function DashboardPage(p: DashboardPageProps): ReactElement {
  const { groupsState: gs, locale, t } = p;
  const ready = gs.status === 'ready';
  const errKey = gs.errorKey ?? 'common.unexpectedError';
  return (
    <div className="space-y-6">
      <section className={`${ROW} border-emerald-200/80`}>
        <div className="space-y-1">
          <h2 className="text-xl font-semibold">{t('dashboard.greeting', { name: p.name })}</h2>
          <p className="text-sm text-slate-600">{t('dashboard.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link to="/groups/new" className={CTA}>
            {t('dashboard.createGroupAction')}
          </Link>
          <Link to="/join" className={CTA_SECONDARY}>
            {t('dashboard.joinWithCodeAction')}
          </Link>
        </div>
      </section>
      {gs.status === 'loading' && (
        <section role="status" aria-live="polite" className="space-y-4">
          <p className="text-sm text-slate-600">{t('common.loading')}</p>
          <div className={GRID} aria-hidden="true">
            {SKELETONS.map((i) => (
              <div key={i} className="ui-card h-40 animate-pulse bg-slate-100" />
            ))}
          </div>
        </section>
      )}
      {gs.status === 'error' && (
        <section role="alert" className={`${ROW} border-rose-200 bg-rose-50 text-rose-900`}>
          <p className="text-sm font-medium">{t(errKey)}</p>
          <button type="button" onClick={gs.reload} className="ui-b2 shrink-0">
            {t('common.retry')}
          </button>
        </section>
      )}
      {ready && gs.groups.length === 0 && (
        <section className="ui-card space-y-4 text-center">
          <h3 className="text-lg font-semibold">{t('dashboard.emptyTitle')}</h3>
          <p className="mx-auto max-w-md text-sm text-slate-600">{t('dashboard.emptyBody')}</p>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <Link to="/groups/new" className={CTA}>
              {t('dashboard.emptyCreateAction')}
            </Link>
            <Link to="/join" className={CTA_SECONDARY}>
              {t('dashboard.joinWithCodeAction')}
            </Link>
          </div>
        </section>
      )}
      {ready && gs.groups.length > 0 && (
        <section className={GRID}>
          {gs.groups.map((g) => (
            <GroupSummaryCard key={g.id} group={g} locale={locale} t={t} />
          ))}
        </section>
      )}
      <HealthStatusBadge state={p.health} locale={locale} onRetry={p.onRetryHealth} translate={t} />
    </div>
  );
}
