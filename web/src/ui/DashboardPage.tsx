import type { Locale } from '@ssanta/shared';
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import type { GroupsListState } from '../state/use-groups-list';
import { GroupSummaryCard } from './GroupSummaryCard';
import type { TranslateFn } from './types';

const SKELETONS = [0, 1] as const;
const GRID = 'grid grid-cols-1 items-stretch gap-4 expanded:grid-cols-2';
const ROW =
  'ui-card flex flex-col gap-4 medium:flex-row medium:items-center medium:justify-between';
const CTA = 'ui-b1 inline-flex shrink-0 items-center justify-center';
const CTA_SECONDARY = 'ui-b2 inline-flex shrink-0 items-center justify-center';

export interface DashboardPageProps {
  readonly name: string;
  readonly locale: Locale;
  readonly groupsState: GroupsListState;
  readonly t: TranslateFn;
}

function ChristmasBanner({ t }: { readonly t: TranslateFn }): ReactElement {
  return (
    <section className="ui-holiday-banner bg-emerald-900 bg-linear-to-br from-emerald-900 via-emerald-800 to-rose-900 text-white">
      <svg
        aria-hidden="true"
        viewBox="0 0 120 120"
        className="pointer-events-none absolute -top-3 right-2 h-28 w-28 text-amber-200/25"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      >
        <path d="M60 14v92M14 60h92M27 27l66 66M93 27L27 93" />
        <path d="M60 28l-8-8M60 28l8-8M60 92l-8 8M60 92l8 8M28 60l-8-8M28 60l-8 8M92 60l8-8M92 60l8 8" />
        <circle cx="22" cy="24" r="3" fill="currentColor" stroke="none" />
        <circle cx="100" cy="96" r="2.5" fill="currentColor" stroke="none" />
      </svg>
      <div className="relative flex items-start gap-4">
        <span
          aria-hidden="true"
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-amber-200/40 bg-white/15 text-amber-200 shadow-xs"
        >
          <svg
            viewBox="0 0 24 24"
            className="h-6 w-6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="8" width="18" height="4" rx="1" />
            <path d="M12 8v13M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
            <path d="M12 8H8.5a2.5 2.5 0 1 1 0-5C11 3 12 8 12 8Zm0 0h3.5a2.5 2.5 0 1 0 0-5C13 3 12 8 12 8Z" />
          </svg>
        </span>
        <div className="space-y-1">
          <h2 className="text-xl font-bold tracking-tight text-white medium:text-2xl">
            {t('dashboard.christmasBannerTitle')}
          </h2>
          <p className="max-w-xl text-sm text-amber-50/95 medium:text-base">
            {t('dashboard.christmasBannerBody')}
          </p>
        </div>
      </div>
    </section>
  );
}

function DashboardActions({
  t,
  centered = false,
}: {
  readonly t: TranslateFn;
  readonly centered?: boolean;
}): ReactElement {
  const align = centered ? 'items-center justify-center' : '';
  return (
    <div className={`flex flex-wrap gap-2.5 ${align}`.trim()}>
      <Link to="/groups/new" className={CTA}>
        {t('dashboard.createGroupAction')}
      </Link>
      <Link to="/join" className={CTA_SECONDARY}>
        {t('dashboard.joinWithCodeAction')}
      </Link>
    </div>
  );
}

export function DashboardPage(p: DashboardPageProps): ReactElement {
  const { groupsState: gs, locale, t } = p;
  const ready = gs.status === 'ready';
  const isEmpty = ready && gs.groups.length === 0;
  const errKey = gs.errorKey ?? 'common.unexpectedError';
  return (
    <div className="space-y-6">
      <ChristmasBanner t={t} />
      {isEmpty ? (
        <section className="ui-card space-y-4 border-amber-200/80 text-center">
          <h2 className="text-xl font-semibold text-stone-900">
            {t('dashboard.greeting', { name: p.name })}
          </h2>
          <div className="space-y-1.5">
            <h3 className="text-base font-semibold text-emerald-900">
              {t('dashboard.emptyTitle')}
            </h3>
            <p className="mx-auto max-w-md text-sm text-stone-600">{t('dashboard.emptyBody')}</p>
          </div>
          <DashboardActions t={t} centered />
        </section>
      ) : (
        <section className={`${ROW} border-emerald-900/15`}>
          <div className="space-y-1">
            <h2 className="text-xl font-semibold text-stone-900">
              {t('dashboard.greeting', { name: p.name })}
            </h2>
            <p className="text-sm text-stone-600">{t('dashboard.subtitle')}</p>
          </div>
          <DashboardActions t={t} />
        </section>
      )}
      {gs.status === 'loading' && (
        <section role="status" aria-live="polite" className="space-y-4">
          <p className="text-sm text-stone-600">{t('common.loading')}</p>
          <div className={GRID} aria-hidden="true">
            {SKELETONS.map((i) => (
              <div key={i} className="ui-card h-40 animate-pulse bg-amber-50/60" />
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
      {ready && gs.groups.length > 0 && (
        <ul className={GRID}>
          {gs.groups.map((g) => (
            <li key={g.id} className="grid min-w-0">
              <GroupSummaryCard group={g} locale={locale} t={t} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
