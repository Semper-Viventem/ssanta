import { MAX_DISPLAY_NAME_LENGTH, type I18nMessageKey } from '@ssanta/shared';
import { useState, type FormEvent, type ReactElement } from 'react';
import type { TranslateFn } from './types';

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PW = 6;
const EMPTY = { email: '', password: '', displayName: '' };
export type EmailAuthValues = typeof EMPTY;
type Key = keyof EmailAuthValues;
type Errs = Partial<Record<Key, I18nMessageKey>>;
type Spec = readonly [Key, string, string, string, I18nMessageKey];
const NAME_F: Spec = ['displayName', 'auth-name', 'text', 'name', 'auth.displayNameLabel'];
const EMAIL_F: Spec = ['email', 'auth-email', 'email', 'email', 'auth.emailLabel'];

export interface EmailAuthFormProps {
  readonly mode: 'sign-in' | 'register';
  readonly busy: boolean;
  readonly onSubmit: (v: EmailAuthValues) => Promise<void> | void;
  readonly t: TranslateFn;
}

function validate(mode: 'sign-in' | 'register', v: EmailAuthValues): Errs {
  const e: Errs = {};
  if (!EMAIL_PATTERN.test(v.email)) e.email = 'auth.validation.emailInvalid';
  if (v.password.length < MIN_PW) e.password = 'auth.validation.passwordTooShort';
  if (mode === 'register' && !v.displayName) e.displayName = 'auth.validation.displayNameRequired';
  else if (mode === 'register' && v.displayName.length > MAX_DISPLAY_NAME_LENGTH)
    e.displayName = 'auth.validation.displayNameTooLong';
  return e;
}

export function EmailAuthForm(p: EmailAuthFormProps): ReactElement {
  const { mode, busy, onSubmit, t } = p;
  const [prevMode, setPrevMode] = useState(mode);
  const [vals, setVals] = useState(EMPTY);
  const [errs, setErrs] = useState<Errs>({});
  if (prevMode !== mode) {
    setPrevMode(mode);
    setErrs({});
  }
  const submit = (ev: FormEvent): void => {
    ev.preventDefault();
    if (busy) return;
    const v = {
      email: vals.email.trim(),
      password: vals.password,
      displayName: vals.displayName.trim(),
    };
    const next = validate(mode, v);
    setErrs(next);
    if (!Object.keys(next).length) void onSubmit(v);
  };
  const ac = mode === 'register' ? 'new-password' : 'current-password';
  const pwF: Spec = ['password', 'auth-password', 'password', ac, 'auth.passwordLabel'];
  const fields: Spec[] = mode === 'register' ? [NAME_F, EMAIL_F, pwF] : [EMAIL_F, pwF];
  const btn = t(
    busy ? 'auth.submitting' : mode === 'register' ? 'auth.registerSubmit' : 'auth.signInSubmit',
  );
  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      {fields.map(([k, id, type, autoComplete, lbl]) => {
        const set = (v: string) => setVals((s) => ({ ...s, [k]: v }));
        return (
          <div key={k} className="space-y-1">
            <label htmlFor={id} className="block text-sm font-medium">
              {t(lbl)}
            </label>
            <input
              id={id}
              type={type}
              autoComplete={autoComplete}
              value={vals[k]}
              onChange={(e) => set(e.target.value)}
              aria-invalid={Boolean(errs[k])}
              className="ui-in"
            />
            {errs[k] && (
              <p role="alert" className="text-xs font-medium text-rose-700">
                {t(errs[k])}
              </p>
            )}
          </div>
        );
      })}
      <button type="submit" disabled={busy} className="ui-b1 w-full">
        {btn}
      </button>
    </form>
  );
}
