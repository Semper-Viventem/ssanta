import {
  resolveSupportedLocale,
  type I18nMessageKey,
  type Locale,
  type UpdateProfileRequest,
  type UserProfile,
} from '@ssanta/shared';
import { useCallback, useMemo, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Route, Routes, useLocation, useSearchParams } from 'react-router';
import { createMeApiClient, type MeApiClient } from './adapters/api-client';
import { createFirebaseAuthClient, type AuthClient } from './adapters/firebase-auth';
import { AuthProvider, useAuth } from './state/AuthContext';
import { resolveAuthErrorMessageKey } from './state/auth-error-keys';
import { buildAuthRedirectUrl, sanitizeReturnToPath } from './state/return-to';
import { useHealthCheck, type HealthFetcher } from './state/use-health-check';
import { useProfileEditor } from './state/use-profile-editor';
import { AppShellLayout } from './ui/AppShellLayout';
import { AuthPage } from './ui/AuthPage';
import { AuthStatusFeedback } from './ui/AuthStatusFeedback';
import { DashboardPlaceholderPage } from './ui/DashboardPlaceholderPage';
import { ProfilePage } from './ui/ProfilePage';
import { VerifyEmailPage } from './ui/VerifyEmailPage';
import type { TranslateFn } from './ui/types';

export interface AppProps {
  readonly authClient?: AuthClient;
  readonly meApiClient?: MeApiClient;
  readonly healthFetcher?: HealthFetcher;
}
const nav = (to: string): ReactElement => <Navigate to={to} replace />;
const mapErr = (e: unknown, fb: I18nMessageKey = 'auth.errors.unknown') =>
  resolveAuthErrorMessageKey(e, fb);
const wrap = (p: Promise<unknown>): Promise<I18nMessageKey | null> => p.then(() => null, mapErr);

function DashRoute(p: {
  readonly name: string;
  readonly locale: Locale;
  readonly f?: HealthFetcher;
  readonly t: TranslateFn;
}): ReactElement {
  const { state, retry } = useHealthCheck(p.f);
  return (
    <DashboardPlaceholderPage
      name={p.name}
      locale={p.locale}
      health={state}
      onRetry={retry}
      t={p.t}
    />
  );
}

function ProfileRoute(p: {
  readonly profile: UserProfile;
  readonly onSave: (patch: UpdateProfileRequest) => Promise<UserProfile>;
  readonly onSignOut: () => void;
  readonly t: TranslateFn;
}): ReactElement {
  const editor = useProfileEditor(p.profile, p.onSave);
  return <ProfilePage profile={p.profile} editor={editor} onSignOut={p.onSignOut} t={p.t} />;
}

function ShellRoutes({
  locale,
  f,
  t,
}: {
  readonly locale: Locale;
  readonly f?: HealthFetcher;
  readonly t: TranslateFn;
}): ReactElement {
  const auth = useAuth();
  const { pathname: path, search } = useLocation();
  const [params] = useSearchParams();
  const ret = sanitizeReturnToPath(params.get('returnTo'));
  const signOut = (): void => void auth.signOut().catch(() => undefined);
  const onLocale = (l: Locale): void => void auth.changeLocale(l).catch(() => undefined);
  const onCheck = () =>
    auth.refreshVerificationStatus().then(
      (verified) => ({ verified, errorKey: null }),
      (e: unknown) => ({ verified: false, errorKey: mapErr(e, 'common.unexpectedError') }),
    );
  const actions = {
    google: () => wrap(auth.signInWithGoogle()),
    signIn: (e: string, pw: string) => wrap(auth.signInWithEmail(e, pw)),
    register: (e: string, pw: string, n: string) => wrap(auth.registerWithEmail(e, pw, n)),
    reset: (e: string) => wrap(auth.sendPasswordReset(e)),
  };
  const authTo = buildAuthRedirectUrl(path, search);
  const verifyTo = buildAuthRedirectUrl(path, search, '/verify-email');
  const authVerify = buildAuthRedirectUrl(ret, '', '/verify-email');
  const u = auth.profile;
  const busy = auth.status === 'initializing' || auth.status === 'loading-profile';
  const canOut = auth.status === 'authenticated' && path !== '/profile' && path !== '/verify-email';
  const dash = u && <DashRoute name={u.displayName} locale={locale} {...(f ? { f } : {})} t={t} />;
  const verify = u && (
    <VerifyEmailPage
      email={u.email}
      onResend={() => wrap(auth.sendVerificationEmail())}
      onCheck={onCheck}
      onSignOut={signOut}
      t={t}
    />
  );
  const errEl = (
    <AuthStatusFeedback
      kind="error"
      errorKey={auth.profileErrorKey}
      onRetry={() => void auth.retryProfileBootstrap()}
      onSignOut={signOut}
      t={t}
    />
  );
  const routes = (
    <Routes>
      <Route
        path="/auth"
        element={u ? nav(u.emailVerified ? ret : authVerify) : <AuthPage actions={actions} t={t} />}
      />
      <Route
        path="/verify-email"
        element={!u ? nav('/auth') : u.emailVerified ? nav(ret) : verify}
      />
      <Route path="/" element={!u ? nav(authTo) : !u.emailVerified ? nav(verifyTo) : dash} />
      <Route
        path="/profile"
        element={
          u ? (
            <ProfileRoute profile={u} onSave={auth.updateProfile} onSignOut={signOut} t={t} />
          ) : (
            nav(authTo)
          )
        }
      />
      <Route path="*" element={nav('/')} />
    </Routes>
  );
  const body = busy ? (
    <AuthStatusFeedback kind="loading" t={t} />
  ) : auth.status === 'profile-error' ? (
    errEl
  ) : (
    routes
  );
  return (
    <AppShellLayout
      locale={locale}
      path={path}
      showNav={auth.status === 'authenticated'}
      onLocale={onLocale}
      {...(canOut ? { onSignOut: signOut } : {})}
      t={t}
    >
      {body}
    </AppShellLayout>
  );
}

export function App({ authClient, meApiClient, healthFetcher }: AppProps): ReactElement {
  const { t, i18n } = useTranslation();
  const getLocale = useCallback(
    () => resolveSupportedLocale(i18n.resolvedLanguage ?? i18n.language),
    [i18n],
  );
  const auth = useMemo(() => authClient ?? createFirebaseAuthClient(), [authClient]);
  const me = useMemo(
    () => meApiClient ?? createMeApiClient((r) => auth.getIdToken(r), undefined, getLocale),
    [auth, getLocale, meApiClient],
  );
  const translate = useCallback<TranslateFn>((k, p) => (p ? t(k, p) : t(k)), [t]);
  const onSync = useCallback((l: Locale): void => void i18n.changeLanguage(l), [i18n]);
  return (
    <AuthProvider authClient={auth} meClient={me} onLocaleSync={onSync}>
      <ShellRoutes
        locale={getLocale()}
        {...(healthFetcher ? { f: healthFetcher } : {})}
        t={translate}
      />
    </AuthProvider>
  );
}
