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
import { createGroupsApiClient, type GroupsApiClient } from './adapters/groups-client';
import {
  CreateGroupRoute,
  DashboardRoute,
  GroupDetailRoute,
  InviteRoute,
  JoinByCodeRoute,
} from './routes/group-routes';
import { AuthProvider, useAuth } from './state/AuthContext';
import { resolveAuthErrorMessageKey } from './state/auth-error-keys';
import { buildAuthRedirectUrl, sanitizeReturnToPath } from './state/return-to';
import { useAvatarUpload } from './state/use-avatar-upload';
import { useProfileEditor } from './state/use-profile-editor';
import { AppShellLayout } from './ui/AppShellLayout';
import { AuthPage } from './ui/AuthPage';
import { AuthStatusFeedback } from './ui/AuthStatusFeedback';
import { ProfilePage } from './ui/ProfilePage';
import { VerifyEmailPage } from './ui/VerifyEmailPage';
import type { TranslateFn } from './ui/types';

export interface AppProps {
  readonly authClient?: AuthClient;
  readonly meApiClient?: MeApiClient;
  readonly groupsApiClient?: GroupsApiClient;
}
const nav = (to: string): ReactElement => <Navigate to={to} replace />;
const mapErr = (e: unknown, fb: I18nMessageKey = 'auth.errors.unknown') =>
  resolveAuthErrorMessageKey(e, fb);
const wrap = (p: Promise<unknown>): Promise<I18nMessageKey | null> => p.then(() => null, mapErr);

function ProfileRoute(p: {
  readonly profile: UserProfile;
  readonly onSave: (patch: UpdateProfileRequest) => Promise<UserProfile>;
  readonly onUploadAvatar: (file: File) => Promise<UserProfile>;
  readonly onDeleteAvatar: () => Promise<UserProfile>;
  readonly onSignOut: () => void;
  readonly t: TranslateFn;
}): ReactElement {
  const editor = useProfileEditor(p.profile, p.onSave);
  const avatarUpload = useAvatarUpload(p.profile.uid, p.onUploadAvatar, p.onDeleteAvatar);
  return (
    <ProfilePage
      profile={p.profile}
      editor={editor}
      avatarUpload={avatarUpload}
      onSignOut={p.onSignOut}
      t={p.t}
    />
  );
}

function buildAuthActions(auth: ReturnType<typeof useAuth>) {
  return {
    google: () => wrap(auth.signInWithGoogle()),
    signIn: (e: string, pw: string) => wrap(auth.signInWithEmail(e, pw)),
    register: (e: string, pw: string, n: string) => wrap(auth.registerWithEmail(e, pw, n)),
    reset: (e: string) => wrap(auth.sendPasswordReset(e)),
  };
}

function ShellRoutes({
  locale,
  groups,
  t,
}: {
  readonly locale: Locale;
  readonly groups: GroupsApiClient;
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
      (v) => ({ verified: v, errorKey: null }),
      (e: unknown) => ({ verified: false, errorKey: mapErr(e, 'common.unexpectedError') }),
    );
  const authTo = buildAuthRedirectUrl(path, search);
  const verifyTo = buildAuthRedirectUrl(path, search, '/verify-email');
  const authVerify = buildAuthRedirectUrl(ret, '', '/verify-email');
  const u = auth.profile;
  const busy = auth.status === 'initializing' || auth.status === 'loading-profile';
  const verified = (el: ReactElement | null) =>
    !u ? nav(authTo) : !u.emailVerified ? nav(verifyTo) : el;
  const rp = { locale, groupsApiClient: groups, t };
  const dash = u && <DashboardRoute name={u.displayName} {...rp} />;
  const verify = u && (
    <VerifyEmailPage
      {...{ email: u.email, onCheck, onSignOut: signOut, t }}
      onResend={() => wrap(auth.sendVerificationEmail())}
    />
  );
  const profEl = u ? (
    <ProfileRoute
      profile={u}
      onSave={auth.updateProfile}
      onUploadAvatar={auth.uploadAvatar}
      onDeleteAvatar={auth.deleteAvatar}
      onSignOut={signOut}
      t={t}
    />
  ) : (
    nav(authTo)
  );
  const authEl = u ? (
    nav(u.emailVerified ? ret : authVerify)
  ) : (
    <AuthPage
      actions={buildAuthActions(auth)}
      externalError={auth.authErrorKey}
      onClearExternalError={auth.clearAuthError}
      t={t}
    />
  );
  const body = busy ? (
    <AuthStatusFeedback kind="loading" t={t} />
  ) : auth.status === 'profile-error' ? (
    <AuthStatusFeedback
      kind="error"
      errorKey={auth.profileErrorKey}
      onRetry={() => void auth.retryProfileBootstrap()}
      onSignOut={signOut}
      t={t}
    />
  ) : (
    <Routes>
      <Route path="/auth" element={authEl} />
      <Route
        path="/verify-email"
        element={!u ? nav('/auth') : u.emailVerified ? nav(ret) : verify}
      />
      <Route path="/" element={verified(dash)} />
      <Route path="/join" element={verified(<JoinByCodeRoute {...rp} />)} />
      <Route path="/groups/new" element={verified(<CreateGroupRoute {...rp} />)} />
      <Route path="/groups/:groupId" element={verified(<GroupDetailRoute {...rp} />)} />
      <Route path="/invite/:token" element={<InviteRoute {...rp} />} />
      <Route path="/profile" element={profEl} />
      <Route path="*" element={nav('/')} />
    </Routes>
  );
  return (
    <AppShellLayout
      locale={locale}
      path={path}
      showNav={auth.status === 'authenticated'}
      onLocale={onLocale}
      t={t}
    >
      {body}
    </AppShellLayout>
  );
}

export function App({ authClient, meApiClient, groupsApiClient }: AppProps): ReactElement {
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
  const groups = useMemo(
    () => groupsApiClient ?? createGroupsApiClient((r) => auth.getIdToken(r), undefined, getLocale),
    [auth, getLocale, groupsApiClient],
  );
  const translate = useCallback<TranslateFn>((k, p) => (p ? t(k, p) : t(k)), [t]);
  const onSync = useCallback((l: Locale): void => void i18n.changeLanguage(l), [i18n]);
  return (
    <AuthProvider authClient={auth} meClient={me} onLocaleSync={onSync}>
      <ShellRoutes locale={getLocale()} groups={groups} t={translate} />
    </AuthProvider>
  );
}
