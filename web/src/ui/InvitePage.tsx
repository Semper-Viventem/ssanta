import type { Locale } from '@ssanta/shared';
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import type { InvitePreviewState } from '../state/use-invite-preview';
import { InvitePreviewCard, formatErrorWithRetryAfter } from './InvitePreviewCard';
import type { TranslateFn } from './types';

export { resolveCannotJoinNoticeKey } from './InvitePreviewCard';

export type InvitePageAuthMode = 'auth-loading' | 'unauthenticated' | 'verified';
export interface InvitePageProps {
  readonly authMode: InvitePageAuthMode;
  readonly signInUrl: string;
  readonly previewState: InvitePreviewState;
  readonly locale: Locale;
  readonly t: TranslateFn;
}

const ERR = 'ui-msg border-rose-200 bg-rose-50 text-rose-900';
const BACK = 'ui-b2 inline-flex items-center';

export function InvitePage(p: InvitePageProps): ReactElement {
  const { authMode, signInUrl, previewState: st, locale, t } = p;
  if (authMode === 'unauthenticated') {
    return (
      <section className="ui-card mx-auto w-full max-w-2xl space-y-4">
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
      <section className="ui-card mx-auto w-full max-w-2xl">
        <p role="status" aria-live="polite" className="text-sm text-slate-600">
          {t('common.loading')}
        </p>
      </section>
    );
  }
  if (st.status === 'ready' && st.preview) {
    const { isJoining, joinErrorKey, joinRetryAfterSeconds } = st;
    return (
      <InvitePreviewCard
        {...{ preview: st.preview, isJoining, joinErrorKey, joinRetryAfterSeconds, locale, t }}
        onJoin={() => void st.joinGroup()}
      />
    );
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
    <section className="ui-card mx-auto w-full max-w-2xl space-y-4">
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
