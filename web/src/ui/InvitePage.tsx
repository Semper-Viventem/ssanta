import type { GroupStatus, I18nMessageKey, InvitePreview, Locale } from '@ssanta/shared';
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { formatBudget, formatExchangeDate } from '../state/formatters';
import type { InvitePreviewState } from '../state/use-invite-preview';
import type { TranslateFn } from './types';

export type InvitePageAuthMode = 'auth-loading' | 'unauthenticated' | 'verified';
export interface InvitePageProps {
  readonly authMode: InvitePageAuthMode;
  readonly signInUrl: string;
  readonly previewState: InvitePreviewState;
  readonly locale: Locale;
  readonly t: TranslateFn;
}

const STATUS_META: Readonly<Record<GroupStatus, readonly [I18nMessageKey, string]>> = {
  OPEN: ['groups.status.OPEN', 'bg-emerald-100 text-emerald-900'],
  DRAWN: ['groups.status.DRAWN', 'bg-sky-100 text-sky-900'],
  REDRAW_REQUIRED: ['groups.status.REDRAW_REQUIRED', 'bg-amber-100 text-amber-950'],
  ARCHIVED: ['groups.status.ARCHIVED', 'bg-slate-200 text-slate-800'],
};
const PILL = 'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold';
const ERR = 'ui-msg border-rose-200 bg-rose-50 text-rose-900';
const NOTICE = 'ui-msg border-amber-200 bg-amber-50 text-amber-950';
const BACK = 'ui-b2 inline-flex items-center';

export function resolveCannotJoinNoticeKey(
  preview: Pick<InvitePreview, 'status' | 'inviteEnabled'>,
): I18nMessageKey {
  if (preview.status === 'ARCHIVED') return 'invites.archivedNotice';
  if (preview.status === 'DRAWN') return 'invites.drawnNotice';
  if (!preview.inviteEnabled) return 'invites.pausedNotice';
  return 'invites.groupFullNotice';
}

function formatErrorWithRetryAfter(
  t: TranslateFn,
  key: I18nMessageKey,
  secs: number | null,
  locale: Locale,
): string {
  const base = t(key);
  if (secs === null) return base;
  try {
    const unit = new Intl.NumberFormat(locale, {
      style: 'unit',
      unit: 'second',
      unitDisplay: 'short',
    });
    return `${base} (${unit.format(secs)})`;
  } catch {
    return `${base} (${secs})`;
  }
}

function InvitePreviewCard(p: {
  readonly preview: InvitePreview;
  readonly state: InvitePreviewState;
  readonly locale: Locale;
  readonly t: TranslateFn;
}): ReactElement {
  const { preview: pv, state: st, locale, t } = p;
  const [statusKey, statusCls] = STATUS_META[pv.status];
  const budget = formatBudget(pv.budgetAmount, pv.budgetCurrency, locale);
  const exchangeDate = formatExchangeDate(pv.exchangeDate, locale);
  const metaRow = (k: I18nMessageKey, v: string) => (
    <div className="flex flex-wrap gap-1.5">
      <dt className="font-medium text-slate-800">{t(k)}:</dt>
      <dd>{v}</dd>
    </div>
  );
  return (
    <section className="ui-card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
          {t('invites.previewHeading')}
        </p>
        <span className={`${PILL} ${statusCls}`}>{t(statusKey)}</span>
      </div>
      <div className="space-y-1">
        <h2 className="break-words text-2xl font-bold text-slate-900">{pv.name}</h2>
        <p className="text-sm text-slate-600">
          {t('invites.organizedBy', { name: pv.organizerDisplayName })}
        </p>
      </div>
      {(budget || exchangeDate) && (
        <dl className="grid grid-cols-1 gap-2 text-sm text-slate-700 medium:grid-cols-2">
          {budget && metaRow('dashboard.budgetLabel', budget)}
          {exchangeDate && metaRow('dashboard.exchangeDateLabel', exchangeDate)}
        </dl>
      )}
      {pv.description && (
        <div className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
          <p className="text-xs font-semibold text-slate-600">{t('groups.descriptionLabel')}</p>
          <p className="whitespace-pre-line break-words text-sm text-slate-800">{pv.description}</p>
        </div>
      )}
      {st.joinErrorKey && (
        <p role="alert" className={ERR}>
          {formatErrorWithRetryAfter(t, st.joinErrorKey, st.joinRetryAfterSeconds, locale)}
        </p>
      )}
      {!pv.canJoin && (
        <p role="status" className={NOTICE}>
          {t(resolveCannotJoinNoticeKey(pv))}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3 pt-1">
        {pv.canJoin && (
          <button
            type="button"
            disabled={st.isJoining}
            onClick={() => void st.joinGroup()}
            className="ui-b1"
          >
            {t(st.isJoining ? 'invites.joiningButton' : 'invites.joinButton')}
          </button>
        )}
        <Link to="/" className={BACK}>
          {t('invites.backToDashboard')}
        </Link>
      </div>
    </section>
  );
}

export function InvitePage(p: InvitePageProps): ReactElement {
  const { authMode, signInUrl, previewState: st, locale, t } = p;
  if (authMode === 'unauthenticated') {
    return (
      <section className="ui-card space-y-4">
        <h2 className="text-2xl font-bold text-slate-900">{t('invites.unauthenticatedHeading')}</h2>
        <p className="text-sm text-slate-600">{t('invites.unauthenticatedDescription')}</p>
        <Link to={signInUrl} className="ui-b1 inline-flex items-center">
          {t('invites.signInToViewAction')}
        </Link>
      </section>
    );
  }
  const waiting =
    authMode === 'auth-loading' ||
    st.status === 'idle' ||
    st.status === 'loading' ||
    st.preview?.alreadyMember === true;
  if (waiting) {
    return (
      <section className="ui-card">
        <p role="status" aria-live="polite" className="text-sm text-slate-600">
          {t('common.loading')}
        </p>
      </section>
    );
  }
  if (st.status === 'ready' && st.preview) {
    return <InvitePreviewCard preview={st.preview} state={st} locale={locale} t={t} />;
  }
  const msg =
    st.status === 'not-found'
      ? t('invites.invalidOrRevoked')
      : st.status === 'rate-limited'
        ? formatErrorWithRetryAfter(
            t,
            st.errorKey ?? 'errors.rateLimited',
            st.retryAfterSeconds,
            locale,
          )
        : t(st.errorKey ?? 'common.unexpectedError');
  return (
    <section className="ui-card space-y-4">
      <p role="alert" className={ERR}>
        {msg}
      </p>
      <div className="flex flex-wrap gap-3">
        {st.status !== 'not-found' && (
          <button type="button" onClick={st.reload} className="ui-b1">
            {t('common.retry')}
          </button>
        )}
        <Link to="/" className={BACK}>
          {t('invites.backToDashboard')}
        </Link>
      </div>
    </section>
  );
}
