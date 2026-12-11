import type { GroupDetail, GroupStatus, I18nMessageKey, Locale } from '@ssanta/shared';
import type { ReactElement } from 'react';
import { formatBudget, formatExchangeDate, formatIsoTimestamp } from '../state/formatters';
import type { TranslateFn } from './types';

const STATUS_META: Readonly<Record<GroupStatus, readonly [I18nMessageKey, string]>> = {
  OPEN: ['groups.status.OPEN', 'bg-emerald-100 text-emerald-900'],
  DRAWN: ['groups.status.DRAWN', 'bg-sky-100 text-sky-900'],
  REDRAW_REQUIRED: ['groups.status.REDRAW_REQUIRED', 'bg-amber-100 text-amber-950'],
  ARCHIVED: ['groups.status.ARCHIVED', 'bg-slate-200 text-slate-800'],
};
const BANNERS: Partial<Readonly<Record<GroupStatus, readonly [I18nMessageKey, string]>>> = {
  REDRAW_REQUIRED: ['groups.redrawRequiredNotice', 'border-amber-200 bg-amber-50 text-amber-950'],
  ARCHIVED: ['groups.archivedReadOnlyNotice', 'border-slate-300 bg-slate-100 text-slate-800'],
};
const PILL = 'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold';
const ORG = `${PILL} border border-amber-200 bg-amber-50 text-amber-900`;

export interface GroupHeaderCardProps {
  readonly group: GroupDetail;
  readonly locale: Locale;
  readonly t: TranslateFn;
}

export function GroupHeaderCard({ group: g, locale, t }: GroupHeaderCardProps): ReactElement {
  const [stKey, stCls] = STATUS_META[g.status];
  const isAdmin = g.currentUser.role === 'ADMIN';
  const rCls = isAdmin ? 'bg-indigo-100 text-indigo-900' : 'bg-slate-100 text-slate-800';
  const budget = formatBudget(g.budgetAmount, g.budgetCurrency, locale);
  const date = formatExchangeDate(g.exchangeDate, locale);
  const draw = g.activeDrawRound;
  const drawTxt = draw
    ? `${t('groups.status.DRAWN')} #${draw.roundNumber} · ${formatIsoTimestamp(draw.drawnAt, locale)}`
    : null;
  const banner = BANNERS[g.status];
  const row = (k: I18nMessageKey, v: string) => (
    <li className="flex flex-wrap gap-1.5">
      <span className="font-medium text-slate-800">{t(k)}:</span>
      <span>{v}</span>
    </li>
  );
  return (
    <section className="ui-card space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`${PILL} ${stCls}`}>{t(stKey)}</span>
        <span className={`${PILL} ${rCls}`}>
          {t(isAdmin ? 'dashboard.roleAdmin' : 'dashboard.roleMember')}
        </span>
        {!g.currentUser.isParticipating && (
          <span className={ORG}>{t('dashboard.nonParticipatingBadge')}</span>
        )}
      </div>
      <h2 className="break-words text-2xl font-bold text-slate-900">{g.name}</h2>
      <ul className="grid grid-cols-1 gap-2 text-sm text-slate-700 medium:grid-cols-2">
        <li>
          <p className="font-medium">{t('dashboard.membersCount', { count: g.members.length })}</p>
          <p className="text-slate-600">
            {t('members.participatingSummary', { count: g.participatingCount })}
          </p>
        </li>
        {budget && row('dashboard.budgetLabel', budget)}
        {date && row('dashboard.exchangeDateLabel', date)}
        {drawTxt && <li data-testid="active-draw-round">{drawTxt}</li>}
      </ul>
      {g.description && (
        <div className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
          <p className="text-xs font-semibold text-slate-600">{t('groups.descriptionLabel')}</p>
          <p className="whitespace-pre-line break-words text-sm text-slate-800">{g.description}</p>
        </div>
      )}
      {banner && (
        <p role="status" className={`ui-msg ${banner[1]}`}>
          {t(banner[0])}
        </p>
      )}
    </section>
  );
}
