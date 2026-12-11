import type { I18nMessageKey } from '@ssanta/shared';
import { useRef, useState, type ReactElement } from 'react';
import { EmailAuthForm, type EmailAuthValues } from './EmailAuthForm';
import { PasswordResetForm } from './PasswordResetForm';
import type { TranslateFn } from './types';

type View = 'sign-in' | 'register' | 'reset';
type AuthRes = Promise<I18nMessageKey | null>;
export interface AuthPageActions {
  readonly google: () => AuthRes;
  readonly signIn: (email: string, pw: string) => AuthRes;
  readonly register: (email: string, pw: string, name: string) => AuthRes;
  readonly reset: (email: string) => AuthRes;
}
const TABS = [
  ['sign-in', 'auth.signInTab'],
  ['register', 'auth.registerTab'],
] as const;
const tabCls = (on: boolean) =>
  on ? 'ui-b1 flex-1' : 'ui-b2 flex-1 border-transparent bg-transparent';

export function AuthPage(p: {
  readonly actions: AuthPageActions;
  readonly t: TranslateFn;
}): ReactElement {
  const { actions: a, t } = p;
  const [view, setView] = useState<View>('sign-in');
  const [err, setErr] = useState<I18nMessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [sent, setSent] = useState(false);
  const go = (next: View): void => {
    setView(next);
    setErr(null);
    setSent(false);
  };
  const run = async (op: () => AuthRes, onOk?: () => void): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setErr(null);
    try {
      const key = await op();
      if (key) setErr(key);
      else onOk?.();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const onForm = ({ email, password, displayName }: EmailAuthValues) =>
    run(() =>
      view === 'register' ? a.register(email, password, displayName) : a.signIn(email, password),
    );
  const onReset = (e: string) =>
    run(
      () => a.reset(e),
      () => setSent(true),
    );
  const onGoogle = () => void run(a.google);
  const heading = t(view === 'register' ? 'auth.registerHeading' : 'auth.signInHeading');
  return (
    <section className="ui-card mx-auto w-full max-w-2xl space-y-5">
      {err && (
        <div role="alert" className="ui-msg border-rose-200 bg-rose-50 text-rose-900">
          {t(err)}
        </div>
      )}
      {view === 'reset' ? (
        <PasswordResetForm
          busy={busy}
          sent={sent}
          onSubmit={onReset}
          onBack={() => go('sign-in')}
          t={t}
        />
      ) : (
        <>
          <div
            role="tablist"
            className="flex gap-2 rounded-xl border border-slate-200 bg-slate-50 p-1"
          >
            {TABS.map(([id, k]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={view === id}
                onClick={() => go(id)}
                className={tabCls(view === id)}
              >
                {t(k)}
              </button>
            ))}
          </div>
          <h2 className="text-xl font-semibold">{heading}</h2>
          <button type="button" disabled={busy} onClick={onGoogle} className="ui-b2 w-full">
            {t('auth.googleSignIn')}
          </button>
          <div className="flex items-center gap-3 text-xs font-medium uppercase text-slate-500">
            <span className="h-px flex-1 bg-slate-200" />
            <span>{t('auth.orDivider')}</span>
            <span className="h-px flex-1 bg-slate-200" />
          </div>
          <EmailAuthForm mode={view} busy={busy} onSubmit={onForm} t={t} />
          {view === 'sign-in' && (
            <button
              type="button"
              onClick={() => go('reset')}
              className="min-h-12 cursor-pointer text-sm font-semibold text-emerald-800 hover:underline"
            >
              {t('auth.forgotPasswordLink')}
            </button>
          )}
        </>
      )}
    </section>
  );
}
