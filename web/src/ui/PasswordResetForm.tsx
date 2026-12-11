import type { I18nMessageKey } from '@ssanta/shared';
import { useState, type FormEvent, type ReactElement } from 'react';
import { EMAIL_PATTERN } from './EmailAuthForm';
import type { TranslateFn } from './types';

export interface PasswordResetFormProps {
  readonly busy: boolean;
  readonly sent: boolean;
  readonly onSubmit: (email: string) => Promise<void> | void;
  readonly onBack: () => void;
  readonly t: TranslateFn;
}

export function PasswordResetForm(p: PasswordResetFormProps): ReactElement {
  const { busy, sent, onSubmit, onBack, t } = p;
  const [email, setEmail] = useState('');
  const [err, setErr] = useState<I18nMessageKey | null>(null);
  const submit = (ev: FormEvent): void => {
    ev.preventDefault();
    if (busy) return;
    const trimmed = email.trim();
    if (!EMAIL_PATTERN.test(trimmed)) return setErr('auth.validation.emailInvalid');
    setErr(null);
    void onSubmit(trimmed);
  };
  const okCls = 'ui-msg border-emerald-200 bg-emerald-50 text-emerald-900';
  return (
    <div className="space-y-4">
      <h2 className="text-xl font-semibold">{t('auth.resetHeading')}</h2>
      {sent && (
        <p role="status" aria-live="polite" className={okCls}>
          {t('auth.resetSentNotice')}
        </p>
      )}
      <form noValidate onSubmit={submit} className="space-y-4">
        <div className="space-y-1">
          <label htmlFor="reset-email" className="block text-sm font-medium">
            {t('auth.emailLabel')}
          </label>
          <input
            id="reset-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={Boolean(err)}
            className="ui-in"
          />
          {err && (
            <p role="alert" className="text-xs font-medium text-rose-700">
              {t(err)}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2 medium:flex-row">
          <button type="submit" disabled={busy} className="ui-b1 flex-1">
            {t(busy ? 'auth.submitting' : 'auth.sendResetSubmit')}
          </button>
          <button type="button" onClick={onBack} className="ui-b2">
            {t('auth.backToSignIn')}
          </button>
        </div>
      </form>
    </div>
  );
}
