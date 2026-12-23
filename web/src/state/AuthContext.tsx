import type { I18nMessageKey, Locale, UpdateProfileRequest, UserProfile } from '@ssanta/shared';
import type { Dispatch, ReactElement, ReactNode, SetStateAction } from 'react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { MeApiClient } from '../adapters/api-client';
import type { AuthClient, AuthSessionUser } from '../adapters/firebase-auth';
import { resolveAuthErrorMessageKey } from './auth-error-keys';
import { wishlistPhotoCache } from './wishlist-photo-cache';

export type AuthStatus =
  'initializing' | 'unauthenticated' | 'loading-profile' | 'profile-error' | 'authenticated';
interface AuthState {
  readonly status: AuthStatus;
  readonly sessionUser: AuthSessionUser | null;
  readonly profile: UserProfile | null;
  readonly profileErrorKey: I18nMessageKey | null;
}
export interface AuthContextValue extends AuthState {
  readonly authErrorKey: I18nMessageKey | null;
  readonly clearAuthError: () => void;
  readonly signInWithGoogle: () => Promise<void>;
  readonly signInWithEmail: (email: string, password: string) => Promise<void>;
  readonly registerWithEmail: (email: string, password: string, name: string) => Promise<void>;
  readonly sendVerificationEmail: () => Promise<void>;
  readonly sendPasswordReset: (email: string) => Promise<void>;
  readonly refreshVerificationStatus: () => Promise<boolean>;
  readonly retryProfileBootstrap: () => Promise<void>;
  readonly updateProfile: (patch: UpdateProfileRequest) => Promise<UserProfile>;
  readonly uploadAvatar: (file: File | Blob) => Promise<UserProfile>;
  readonly deleteAvatar: () => Promise<UserProfile>;
  readonly changeLocale: (nextLocale: Locale) => Promise<void>;
  readonly signOut: () => Promise<void>;
}
export interface AuthProviderProps {
  readonly authClient: AuthClient;
  readonly meClient: MeApiClient;
  readonly onLocaleSync?: (locale: Locale) => void;
  readonly children: ReactNode;
}
interface AuthRefs {
  registrationInFlight: boolean;
  requestId: number;
  sessionUser: AuthSessionUser | null;
  onLocaleSync: ((locale: Locale) => void) | undefined;
}
interface RedirectConsumeState {
  readonly client: AuthClient;
  readonly promise: Promise<AuthSessionUser | null>;
  handled: boolean;
}
type StateSetter = Dispatch<SetStateAction<AuthState>>;
type ErrorKeySetter = Dispatch<SetStateAction<I18nMessageKey | null>>;
type BootstrapFn = (u: AuthSessionUser, expectedName?: string) => Promise<UserProfile | null>;
const makeState = (
  status: AuthStatus,
  sessionUser: AuthSessionUser | null = null,
  profile: UserProfile | null = null,
  profileErrorKey: I18nMessageKey | null = null,
): AuthState => ({ status, sessionUser, profile, profileErrorKey });
const AuthContext = createContext<AuthContextValue | null>(null);

function createAuthActions(
  authClient: AuthClient,
  meClient: MeApiClient,
  refs: { current: AuthRefs },
  setState: StateSetter,
  setAuthErrorKey: ErrorKeySetter,
  bootstrap: BootstrapFn,
): Omit<AuthContextValue, keyof AuthState | 'authErrorKey'> {
  const apply = (profile: UserProfile): void => {
    if (refs.current.sessionUser?.uid === profile.uid) {
      setState((p) =>
        makeState('authenticated', p.sessionUser ?? refs.current.sessionUser, profile),
      );
    }
  };
  const clearSession = (): void => {
    wishlistPhotoCache.clear();
    refs.current.requestId += 1;
    setState(makeState('unauthenticated'));
  };
  return {
    clearAuthError: () => setAuthErrorKey(null),
    signInWithGoogle: async () => void (await authClient.signInWithGoogle()),
    signInWithEmail: async (e, p) => void (await authClient.signInWithEmail(e, p)),
    registerWithEmail: async (email, password, displayName) => {
      const trimmed = displayName.trim();
      refs.current.registrationInFlight = true;
      try {
        const user = await authClient.registerWithEmail(email, password, trimmed);
        if (refs.current.sessionUser?.uid !== user.uid) wishlistPhotoCache.clear();
        refs.current.sessionUser = user;
        refs.current.registrationInFlight = false;
        await bootstrap(user, trimmed);
      } catch (error: unknown) {
        refs.current.registrationInFlight = false;
        if (refs.current.sessionUser)
          void bootstrap(refs.current.sessionUser, trimmed || undefined);
        throw error;
      }
    },
    sendVerificationEmail: () => authClient.sendVerificationEmail(),
    sendPasswordReset: (email) => authClient.sendPasswordReset(email),
    refreshVerificationStatus: async () => {
      const id = (refs.current.requestId += 1);
      const reloaded = await authClient.reloadCurrentUser();
      if (refs.current.requestId !== id) return false;
      if (refs.current.sessionUser?.uid !== reloaded?.uid) wishlistPhotoCache.clear();
      refs.current.sessionUser = reloaded;
      if (!reloaded) {
        clearSession();
        return false;
      }
      const profile = await meClient.getMyProfile();
      if (refs.current.requestId !== id || !refs.current.sessionUser) return false;
      setState(makeState('authenticated', reloaded, profile));
      refs.current.onLocaleSync?.(profile.locale);
      return profile.emailVerified;
    },
    retryProfileBootstrap: async () =>
      refs.current.sessionUser ? void (await bootstrap(refs.current.sessionUser)) : clearSession(),
    updateProfile: async (patch) => {
      const updated = await meClient.updateMyProfile(patch);
      apply(updated);
      if (patch.locale !== undefined && refs.current.sessionUser?.uid === updated.uid) {
        refs.current.onLocaleSync?.(updated.locale);
      }
      return updated;
    },
    uploadAvatar: async (file) => {
      const updated = await meClient.uploadMyAvatar(file);
      apply(updated);
      return updated;
    },
    deleteAvatar: async () => {
      const updated = await meClient.deleteMyAvatar();
      apply(updated);
      return updated;
    },
    changeLocale: async (nextLocale) => {
      refs.current.onLocaleSync?.(nextLocale);
      if (refs.current.sessionUser) apply(await meClient.updateMyProfile({ locale: nextLocale }));
    },
    signOut: async () => {
      wishlistPhotoCache.clear();
      refs.current.requestId += 1;
      refs.current.registrationInFlight = false;
      refs.current.sessionUser = null;
      await authClient.signOut();
      setAuthErrorKey(null);
      setState(makeState('unauthenticated'));
    },
  };
}

function useConsumeRedirectResult(
  authClient: AuthClient,
  refs: { readonly current: AuthRefs },
  setAuthErrorKey: ErrorKeySetter,
): void {
  const redirectRef = useRef<RedirectConsumeState | null>(null);
  useEffect(() => {
    if (!authClient.consumeRedirectResult) {
      redirectRef.current = null;
      return;
    }
    let active = true;
    if (redirectRef.current?.client !== authClient) {
      redirectRef.current = {
        client: authClient,
        promise: authClient.consumeRedirectResult(),
        handled: false,
      };
    }
    const entry = redirectRef.current;
    void entry.promise.then(
      () => {
        if (active) {
          entry.handled = true;
        }
      },
      (error: unknown) => {
        if (active && !entry.handled) {
          entry.handled = true;
          if (!refs.current.sessionUser) {
            setAuthErrorKey(resolveAuthErrorMessageKey(error, 'auth.errors.unknown'));
          }
        }
      },
    );
    return () => {
      active = false;
    };
  }, [authClient, refs, setAuthErrorKey]);
}

export function AuthProvider({
  authClient,
  meClient,
  onLocaleSync,
  children,
}: AuthProviderProps): ReactElement {
  const [state, setState] = useState<AuthState>(() => makeState('initializing'));
  const [authErrorKey, setAuthErrorKey] = useState<I18nMessageKey | null>(null);
  const refs = useRef<AuthRefs>({
    registrationInFlight: false,
    requestId: 0,
    sessionUser: null,
    onLocaleSync,
  });
  refs.current.onLocaleSync = onLocaleSync;
  const bootstrap = useCallback<BootstrapFn>(
    async (user, expectedName) => {
      const id = (refs.current.requestId += 1);
      setState(makeState('loading-profile', user));
      try {
        let profile = await meClient.getMyProfile();
        if (refs.current.requestId !== id) return null;
        if (expectedName && profile.displayName !== expectedName) {
          profile = await meClient.updateMyProfile({ displayName: expectedName });
          if (refs.current.requestId !== id) return null;
        }
        setState(makeState('authenticated', user, profile));
        refs.current.onLocaleSync?.(profile.locale);
        return profile;
      } catch (error: unknown) {
        if (refs.current.requestId !== id) return null;
        const key = resolveAuthErrorMessageKey(error, 'common.profileLoadError');
        setState(makeState('profile-error', user, null, key));
        return null;
      }
    },
    [meClient],
  );
  useEffect(() => {
    let active = true;
    const unsubscribe = authClient.onAuthStateChanged((nextUser) => {
      if (!active) return;
      if ((refs.current.sessionUser?.uid ?? null) !== (nextUser?.uid ?? null)) {
        wishlistPhotoCache.clear();
      }
      refs.current.sessionUser = nextUser;
      if (!nextUser) {
        refs.current.requestId += 1;
        setState(makeState('unauthenticated'));
      } else {
        setAuthErrorKey(null);
        if (refs.current.registrationInFlight) setState(makeState('loading-profile', nextUser));
        else void bootstrap(nextUser);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [authClient, bootstrap]);
  useConsumeRedirectResult(authClient, refs, setAuthErrorKey);
  const actions = useMemo(
    () => createAuthActions(authClient, meClient, refs, setState, setAuthErrorKey, bootstrap),
    [authClient, bootstrap, meClient],
  );
  const value = useMemo<AuthContextValue>(
    () => ({ ...state, authErrorKey, ...actions }),
    [actions, authErrorKey, state],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
