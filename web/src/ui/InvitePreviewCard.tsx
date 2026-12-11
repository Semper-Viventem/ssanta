import type { GroupStatus, I18nMessageKey, InvitePreview, Locale } from '@ssanta/shared';
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router';
import { formatBudget, formatExchangeDate } from '../state/formatters';
import type { TranslateFn } from './types';

const STATUS_CLS: Readonly<Record<GroupStatus, string>> = {
  OPEN: 'bg-emerald-100 text-emerald-900',
  DRAWN: 'bg-sky-100 text-sky-900',
  REDRAW_REQUIRED: 'bg-amber-100 text-amber-950',
  ARCHIVED: 'bg-slate-200 text-slate-800',
};
const PILL = 'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold';
const UNIT = { style: 'unit', unit: 'second', unitDisplay: 'short' } as const;
export interface InvitePreviewCardProps {
  readonly preview: InvitePreview;
  readonly isJoining: boolean;
  readonly joinErrorKey: I18nMessageKey | null;
  readonly joinRetryAfterSeconds: number | null;
  readonly onJoin: () => void;
  readonly secondaryAction?: ReactNode;
  readonly locale: Locale;
  readonly t: TranslateFn;
}
export function resolveCannotJoinNoticeKey(
  p: Pick<InvitePreview, 'status' | 'inviteEnabled'>,
): I18nMessageKey {
  if (p.status === 'ARCHIVED') return 'invites.archivedNotice';
  if (p.status === 'DRAWN') return 'invites.drawnNotice';
  return !p.inviteEnabled ? 'invites.pausedNotice' : 'invites.groupFullNotice';
}
export function formatErrorWithRetryAfter(
  t: TranslateFn,
  key: I18nMessageKey,
  secs: number | null,
  locale: Locale,
): string {
  if (secs === null) return t(key);
  try {
    return `${t(key)} (${new Intl.NumberFormat(locale, UNIT).format(secs)})`;
  } catch {
    return `${t(key)} (${secs})`;
  }
}
export function InvitePreviewCard(p: InvitePreviewCardProps): ReactElement {
  const { preview: pv, locale, t } = p;
  const budget = formatBudget(pv.budgetAmount, pv.budgetCurrency, locale);
  const date = formatExchangeDate(pv.exchangeDate, locale);
  const row = (k: I18nMessageKey, v: string | null) =>
    v && (
      <div className="flex flex-wrap gap-1.5">
        <dt className="font-medium text-slate-800">{t(k)}:</dt>
        <dd>{v}</dd>
      </div>
    );
  const joinErr =
    p.joinErrorKey && formatErrorWithRetryAfter(t, p.joinErrorKey, p.joinRetryAfterSeconds, locale);
  return (
    <section className="ui-card mx-auto w-full max-w-2xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
          {t('invites.previewHeading')}
        </p>
        <span className={`${PILL} ${STATUS_CLS[pv.status]}`}>
          {t(`groups.status.${pv.status}`)}
        </span>
      </div>
      <div className="space-y-1">
        <h2 className="break-words text-2xl font-bold text-slate-900">{pv.name}</h2>
        <p className="text-sm text-slate-600">
          {t('invites.organizedBy', { name: pv.organizerDisplayName })}
        </p>
      </div>
      {(budget || date) && (
        <dl className="grid grid-cols-1 gap-2 text-sm text-slate-700 medium:grid-cols-2">
          {row('dashboard.budgetLabel', budget)}
          {row('dashboard.exchangeDateLabel', date)}
        </dl>
      )}
      {pv.description && (
        <div className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
          <p className="text-xs font-semibold text-slate-600">{t('groups.descriptionLabel')}</p>
          <p className="whitespace-pre-line break-words text-sm text-slate-800">{pv.description}</p>
        </div>
      )}
      {joinErr && (
        <p role="alert" className="ui-msg border-rose-200 bg-rose-50 text-rose-900">
          {joinErr}
        </p>
      )}
      {!pv.canJoin && (
        <p role="status" className="ui-msg border-amber-200 bg-amber-50 text-amber-950">
          {t(resolveCannotJoinNoticeKey(pv))}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3 pt-1">
        {pv.canJoin && (
          <button type="button" disabled={p.isJoining} onClick={p.onJoin} className="ui-b1">
            {t(p.isJoining ? 'invites.joiningButton' : 'invites.joinButton')}
          </button>
        )}
        {p.secondaryAction}
        <Link to="/" className="ui-b2 inline-flex items-center">
          {t('invites.backToDashboard')}
        </Link>
      </div>
    </section>
  );
}
