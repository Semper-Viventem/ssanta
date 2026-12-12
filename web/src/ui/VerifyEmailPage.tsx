import type { I18nMessageKey } from '@ssanta/shared';
import { useEffect, useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import type { TranslateFn } from './types';

export const VERIFICATION_RESEND_COOLDOWN_SECONDS = 60;
const TICK_MS = 1000;
const TONE = {
  err: 'ui-msg border-rose-200 bg-rose-50 text-rose-900',
  ok: 'ui-msg border-emerald-200 bg-emerald-50 text-emerald-900',
  warn: 'ui-msg border-amber-300 bg-amber-50 text-amber-950',
} as const;
type Feedback = { readonly tone: keyof typeof TONE; readonly key: I18nMessageKey };
export interface VerifyEmailPageProps {
  readonly email: string;
  readonly onResend: () => Promise<I18nMessageKey | null>;
  readonly onCheck: () => Promise<{
    readonly verified: boolean;
    readonly errorKey: I18nMessageKey | null;
  }>;
  readonly onSignOut: () => void;
  readonly t: TranslateFn;
}

export function VerifyEmailPage(p: VerifyEmailPageProps): ReactElement {
  const { email, onResend, onCheck, onSignOut, t } = p;
  const [cd, setCd] = useState(0);
  const [fb, setFb] = useState<Feedback | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (cd <= 0) return undefined;
    const timer = setTimeout(() => setCd((s) => s - 1), TICK_MS);
    return () => clearTimeout(timer);
  }, [cd]);
  const act = async (kind: 'resend' | 'check'): Promise<void> => {
    setBusy(true);
    setFb(null);
    if (kind === 'resend') {
      const err = await onResend();
      if (err) setFb({ tone: 'err', key: err });
      else {
        setFb({ tone: 'ok', key: 'verification.resentNotice' });
        setCd(VERIFICATION_RESEND_COOLDOWN_SECONDS);
      }
    } else {
      const res = await onCheck();
      if (res.errorKey) setFb({ tone: 'err', key: res.errorKey });
      else if (!res.verified) setFb({ tone: 'warn', key: 'verification.stillUnverifiedNotice' });
    }
    setBusy(false);
  };
  const resendLbl =
    cd > 0 ? t('verification.resendCooldown', { seconds: cd }) : t('verification.resendButton');
  const checkLbl = t(busy ? 'auth.submitting' : 'verification.checkStatusButton');
  return (
    <section className="ui-card mx-auto w-full max-w-2xl space-y-4">
      <div className="space-y-1.5">
        <h2 className="text-xl font-semibold">{t('verification.heading')}</h2>
        <p className="text-sm text-slate-700">{t('verification.description', { email })}</p>
        <p className="text-sm font-semibold">{email}</p>
      </div>
      {fb && (
        <p
          role={fb.tone === 'err' ? 'alert' : 'status'}
          aria-live="polite"
          className={TONE[fb.tone]}
        >
          {t(fb.key)}
        </p>
      )}
      <div className="flex flex-col gap-3 medium:flex-row medium:flex-wrap">
        <button type="button" disabled={busy} onClick={() => void act('check')} className="ui-b1">
          {checkLbl}
        </button>
        <button
          type="button"
          disabled={busy || cd > 0}
          onClick={() => void act('resend')}
          className="ui-b2"
        >
          {resendLbl}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-4 border-t border-slate-200 pt-3">
        <Link
          to="/profile"
          className="inline-flex min-h-12 items-center text-sm font-semibold text-emerald-800 hover:underline"
        >
          {t('verification.goToProfileLink')}
        </Link>
        <button type="button" onClick={onSignOut} className="ui-b2">
          {t('nav.signOut')}
        </button>
      </div>
    </section>
  );
}
