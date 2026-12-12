import type { GroupStatus, GroupSummary, I18nMessageKey, Locale } from '@ssanta/shared';
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { formatBudget, formatExchangeDate } from '../state/formatters';
import type { TranslateFn } from './types';

const STATUS_META: Readonly<Record<GroupStatus, readonly [I18nMessageKey, string]>> = {
  OPEN: ['groups.status.OPEN', 'bg-emerald-100 text-emerald-900'],
  DRAWN: ['groups.status.DRAWN', 'bg-sky-100 text-sky-900'],
  REDRAW_REQUIRED: ['groups.status.REDRAW_REQUIRED', 'bg-amber-100 text-amber-950'],
  ARCHIVED: ['groups.status.ARCHIVED', 'bg-slate-200 text-slate-800'],
};
const PILL = 'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold';
const ORG_CLS = `${PILL} border border-amber-200 bg-amber-50 text-amber-900`;
const DOT_CLS = 'h-2 w-2 rounded-full bg-emerald-600';
const LINK_CLS = 'ui-b2 inline-flex items-center justify-center';

export interface GroupSummaryCardProps {
  readonly group: GroupSummary;
  readonly locale: Locale;
  readonly t: TranslateFn;
}

export function GroupSummaryCard({ group: g, locale, t }: GroupSummaryCardProps): ReactElement {
  const [statusKey, statusCls] = STATUS_META[g.status];
  const budget = formatBudget(g.budgetAmount, g.budgetCurrency, locale);
  const date = formatExchangeDate(g.exchangeDate, locale);
  const roleKey: I18nMessageKey =
    g.role === 'ADMIN' ? 'dashboard.roleAdmin' : 'dashboard.roleMember';
  const roleCls =
    g.role === 'ADMIN' ? 'bg-indigo-100 text-indigo-900' : 'bg-slate-100 text-slate-800';
  const border = g.hasActiveAssignment ? 'border-emerald-300' : 'border-slate-200';
  const cardCls = `ui-card flex h-full min-w-0 flex-col justify-between gap-4 ${border}`;
  const dot = (
    <span data-testid="active-assignment-indicator" className={DOT_CLS} aria-hidden="true" />
  );
  const row = (k: I18nMessageKey, v: string) => (
    <li className="flex flex-wrap gap-1.5">
      <span className="font-medium text-slate-700">{t(k)}:</span>
      <span>{v}</span>
    </li>
  );
  return (
    <article data-has-active-assignment={String(g.hasActiveAssignment)} className={cardCls}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`${PILL} ${statusCls}`}>
            {g.hasActiveAssignment && g.status === 'DRAWN' && dot}
            {t(statusKey)}
          </span>
          {g.hasActiveAssignment && g.status !== 'DRAWN' && (
            <span className={`${PILL} bg-emerald-100 text-emerald-900`}>
              {dot}
              {t('groups.status.DRAWN')}
            </span>
          )}
          <span className={`${PILL} ${roleCls}`}>{t(roleKey)}</span>
          {!g.isParticipating && (
            <span className={ORG_CLS}>{t('dashboard.nonParticipatingBadge')}</span>
          )}
        </div>
        <h3 className="break-words text-lg font-semibold text-slate-900">{g.name}</h3>
        <ul className="space-y-1 text-sm text-slate-600">
          <li>{t('dashboard.membersCount', { count: g.memberCount })}</li>
          {budget && row('dashboard.budgetLabel', budget)}
          {date && row('dashboard.exchangeDateLabel', date)}
        </ul>
      </div>
      <Link to={`/groups/${encodeURIComponent(g.id)}`} className={LINK_CLS}>
        {t('dashboard.viewGroupAction')}
      </Link>
    </article>
  );
}
