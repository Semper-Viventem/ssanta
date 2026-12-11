import type { Locale } from '@ssanta/shared';
import { useId, type FormEvent, type ReactElement } from 'react';
import { Link } from 'react-router';
import type { JoinByCodeState } from '../state/use-join-by-code';
import { InvitePreviewCard, formatErrorWithRetryAfter } from './InvitePreviewCard';
import type { TranslateFn } from './types';

export interface JoinByCodePageProps {
  readonly state: JoinByCodeState;
  readonly locale: Locale;
  readonly t: TranslateFn;
}
const MUTED = 'text-sm text-slate-600';

function resolveAlert(st: JoinByCodeState, locale: Locale, t: TranslateFn): string | null {
  if (st.inputErrorKey) return t(st.inputErrorKey);
  if (st.phase === 'not-found') return t('invites.invalidOrRevokedCode');
  if (st.phase === 'rate-limited') {
    const k = st.errorKey ?? 'errors.rateLimited';
    return formatErrorWithRetryAfter(t, k, st.retryAfterSeconds, locale);
  }
  return st.phase === 'error' ? t(st.errorKey ?? 'common.unexpectedError') : null;
}

export function JoinByCodePage({ state: st, locale, t }: JoinByCodePageProps): ReactElement {
  const [inputId, hintId, errorId] = [useId(), useId(), useId()];
  if (st.phase === 'preview' && st.preview) {
    if (st.preview.alreadyMember) {
      return (
        <section className="ui-card mx-auto w-full max-w-2xl">
          <p role="status" aria-live="polite" className={MUTED}>
            {t('common.loading')}
          </p>
        </section>
      );
    }
    const { status, errorKey, retryAfterSeconds } = st.joinState;
    const isJoining = status === 'joining';
    return (
      <InvitePreviewCard
        {...{ preview: st.preview, isJoining, locale, t }}
        joinErrorKey={errorKey}
        joinRetryAfterSeconds={retryAfterSeconds}
        onJoin={() => void st.joinGroup()}
        secondaryAction={
          <button type="button" disabled={isJoining} onClick={st.resetToForm} className="ui-b2">
            {t('joinByCode.tryAnotherCodeAction')}
          </button>
        }
      />
    );
  }
  const busy = st.phase === 'loading';
  const alertMsg = resolveAlert(st, locale, t);
  const errId = st.inputErrorKey ? errorId : undefined;
  const onSubmit = (e: FormEvent<HTMLFormElement>): void => (e.preventDefault(), st.submitCode());
  const submitLabel = t(busy ? 'joinByCode.submittingAction' : 'joinByCode.submitAction');
  return (
    <section className="ui-card mx-auto w-full max-w-2xl space-y-4">
      <div className="space-y-1">
        <h2 className="text-2xl font-bold text-slate-900">{t('joinByCode.heading')}</h2>
        <p className={MUTED}>{t('joinByCode.subtitle')}</p>
      </div>
      <form noValidate onSubmit={onSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor={inputId} className="block text-sm font-medium text-slate-800">
            {t('joinByCode.inputLabel')}
          </label>
          <input
            id={inputId}
            value={st.input}
            onChange={(e) => st.setInput(e.target.value)}
            placeholder={t('joinByCode.inputPlaceholder')}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="characters"
            disabled={busy}
            aria-invalid={st.inputErrorKey !== null}
            aria-describedby={errId ? `${hintId} ${errId}` : hintId}
            className="ui-in font-mono text-base font-semibold tracking-widest"
          />
          <p id={hintId} className="text-xs text-slate-600">
            {t('joinByCode.inputHint')}
          </p>
        </div>
        {alertMsg && (
          <p id={errId} role="alert" className="ui-msg border-rose-200 bg-rose-50 text-rose-900">
            {alertMsg}
          </p>
        )}
        {busy && (
          <p role="status" aria-live="polite" className={MUTED}>
            {submitLabel}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button type="submit" disabled={busy} className="ui-b1">
            {submitLabel}
          </button>
          <Link to="/" className="ui-b2 inline-flex items-center">
            {t('invites.backToDashboard')}
          </Link>
        </div>
      </form>
    </section>
  );
}
