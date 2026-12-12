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
const GOOGLE_BTN =
  'inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-3 rounded-xl border border-[#747775]/45 bg-white px-4 py-2 text-sm font-semibold text-[#1f1f1f] shadow-2xs transition-colors hover:bg-stone-50 active:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800';
const tabCls = (on: boolean) =>
  on ? 'ui-b1 flex-1' : 'ui-b2 flex-1 border-transparent bg-transparent';

function GoogleBrandMark(): ReactElement {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 shrink-0">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

function GoogleSignInButton(p: {
  readonly disabled: boolean;
  readonly onClick: () => void;
  readonly label: string;
}): ReactElement {
  return (
    <button type="button" disabled={p.disabled} onClick={p.onClick} className={GOOGLE_BTN}>
      <GoogleBrandMark />
      <span>{p.label}</span>
    </button>
  );
}

function AuthTabList(p: {
  readonly activeView: View;
  readonly onSelect: (next: View) => void;
  readonly t: TranslateFn;
}): ReactElement {
  return (
    <div role="tablist" className="flex gap-2 rounded-xl border border-slate-200 bg-slate-50 p-1">
      {TABS.map(([id, k]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={p.activeView === id}
          onClick={() => p.onSelect(id)}
          className={tabCls(p.activeView === id)}
        >
          {p.t(k)}
        </button>
      ))}
    </div>
  );
}

export function AuthPage(p: {
  readonly actions: AuthPageActions;
  readonly externalError?: I18nMessageKey | null;
  readonly onClearExternalError?: () => void;
  readonly t: TranslateFn;
}): ReactElement {
  const { actions: a, externalError = null, onClearExternalError, t } = p;
  const [view, setView] = useState<View>('sign-in');
  const [err, setErr] = useState<I18nMessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [sent, setSent] = useState(false);
  const go = (next: View): void => {
    setView(next);
    setErr(null);
    onClearExternalError?.();
    setSent(false);
  };
  const run = async (op: () => AuthRes, onOk?: () => void): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setErr(null);
    onClearExternalError?.();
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
  const activeErr = err ?? externalError;
  return (
    <section className="ui-card mx-auto w-full max-w-2xl space-y-5">
      {activeErr && (
        <div role="alert" className="ui-msg border-rose-200 bg-rose-50 text-rose-900">
          {t(activeErr)}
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
          <AuthTabList activeView={view} onSelect={go} t={t} />
          <h2 className="text-xl font-semibold">{heading}</h2>
          <GoogleSignInButton disabled={busy} onClick={onGoogle} label={t('auth.googleSignIn')} />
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
