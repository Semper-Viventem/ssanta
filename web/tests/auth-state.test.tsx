import { ME_ENDPOINT_PATH, type UserProfile } from '@ssanta/shared';
import { act, renderHook, waitFor } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ApiClientError, createMeApiClient, type MeApiClient } from '../src/adapters/api-client';
import {
  AuthClientError,
  mapFirebaseAuthErrorCode,
  type AuthClient,
  type AuthErrorCode,
  type AuthSessionUser,
} from '../src/adapters/firebase-auth';
import { AuthProvider, useAuth } from '../src/state/AuthContext';
import { resolveAuthErrorMessageKey } from '../src/state/auth-error-keys';

const USER = { uid: 'u1', email: 'a@b.co', emailVerified: true, displayName: 'Alice' };
const BASE: UserProfile = {
  ...USER,
  avatarUrl: null,
  locale: 'en',
  notificationPrefs: { wishlistUpdates: true, anonymousQa: true },
  createdAt: '2026-12-10T18:00:00.000Z',
  updatedAt: '2026-12-10T18:00:00.000Z',
};
const profileOf = (o: Partial<UserProfile> = {}): UserProfile => ({ ...BASE, ...o });
const AVATAR_STUBS = () => ({
  uploadMyAvatar: vi.fn(async () => profileOf()),
  deleteMyAvatar: vi.fn(async () => profileOf()),
});
const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function createFakeAuth() {
  let listener: ((u: AuthSessionUser | null) => void) | null = null;
  const noop = vi.fn(async () => undefined);
  const resolveUser = vi.fn(async () => USER);
  const authClient: AuthClient = {
    onAuthStateChanged: vi.fn((cb) => ((listener = cb), () => (listener = null))),
    signInWithGoogle: resolveUser,
    signInWithEmail: resolveUser,
    registerWithEmail: vi.fn(async () => USER),
    sendVerificationEmail: noop,
    sendPasswordReset: noop,
    reloadCurrentUser: vi.fn(async () => USER),
    getIdToken: vi.fn(async () => 'valid-token'),
    signOut: noop,
  };
  return { authClient, emit: (u: AuthSessionUser | null) => act(() => listener?.(u)) };
}

function mountAuth(authClient: AuthClient, meClient: MeApiClient, onLocaleSync = vi.fn()) {
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <AuthProvider authClient={authClient} meClient={meClient} onLocaleSync={onLocaleSync}>
      {children}
    </AuthProvider>
  );
  return { ...renderHook(() => useAuth(), { wrapper }), onLocaleSync };
}

describe('AuthProvider transitions & registration race', () => {
  it('covers all 5 AuthStatus transitions, retryProfileBootstrap, locale sync, and signOut', async () => {
    const { authClient, emit } = createFakeAuth();
    let resolveNext: ((p: UserProfile) => void) | undefined;
    const meClient: MeApiClient = {
      getMyProfile: vi
        .fn()
        .mockRejectedValueOnce(new ApiClientError(503, 'INTERNAL_ERROR', 'errors.internalError'))
        .mockImplementationOnce(() => new Promise((r) => (resolveNext = r))),
      updateMyProfile: vi.fn(),
      ...AVATAR_STUBS(),
    };
    const { result, onLocaleSync } = mountAuth(authClient, meClient);
    expect(result.current.status).toBe('initializing');
    emit(null);
    expect(result.current.status).toBe('unauthenticated');
    emit(USER);
    await waitFor(() => expect(result.current.status).toBe('profile-error'));
    expect(result.current.profileErrorKey).toBe('errors.internalError');
    act(() => void result.current.retryProfileBootstrap());
    expect(result.current.status).toBe('loading-profile');
    await act(async () => resolveNext?.(profileOf({ locale: 'ru' })));
    await waitFor(() => expect(result.current.status).toBe('authenticated'));
    expect(onLocaleSync).toHaveBeenCalledWith('ru');
    await act(async () => result.current.signOut());
    expect(result.current.status).toBe('unauthenticated');
  });

  it('defers GET /api/v1/me during registerWithEmail and repairs displayName via PATCH', async () => {
    const { authClient, emit } = createFakeAuth();
    let finish: ((u: AuthSessionUser) => void) | undefined;
    vi.mocked(authClient.registerWithEmail).mockImplementationOnce(
      () =>
        new Promise(
          (r) => (emit({ ...USER, emailVerified: false, displayName: null }), (finish = r)),
        ),
    );
    const meClient: MeApiClient = {
      getMyProfile: vi.fn(async () => profileOf({ emailVerified: false, displayName: 'alice' })),
      updateMyProfile: vi.fn(async () => profileOf({ emailVerified: false, displayName: 'Santa' })),
      ...AVATAR_STUBS(),
    };
    const { result } = mountAuth(authClient, meClient);
    emit(null);
    let pending: Promise<void> | undefined;
    act(() => void (pending = result.current.registerWithEmail('a@b.co', 'secret123', ' Santa ')));
    expect(meClient.getMyProfile).not.toHaveBeenCalled();
    await act(
      async () => (
        finish?.({ ...USER, emailVerified: false, displayName: 'Santa' }),
        await pending
      ),
    );
    expect(meClient.getMyProfile).toHaveBeenCalledTimes(1);
    expect(meClient.updateMyProfile).toHaveBeenCalledWith({ displayName: 'Santa' });
    expect(result.current.profile?.displayName).toBe('Santa');
  });
});

describe('AuthProvider stale session & catch-path recovery', () => {
  it('repairs displayName in catch path when registerWithEmail throws after account creation', async () => {
    const { authClient, emit } = createFakeAuth();
    let rejectReg: ((e: unknown) => void) | undefined;
    vi.mocked(authClient.registerWithEmail).mockImplementationOnce(
      () => new Promise((_r, reject) => (rejectReg = reject)),
    );
    const meClient: MeApiClient = {
      getMyProfile: vi.fn(async () => profileOf({ emailVerified: false, displayName: 'alice' })),
      updateMyProfile: vi.fn(async () => profileOf({ emailVerified: false, displayName: 'Santa' })),
      ...AVATAR_STUBS(),
    };
    const { result } = mountAuth(authClient, meClient);
    emit(null);
    let pending: Promise<void> | undefined;
    act(() => void (pending = result.current.registerWithEmail('a@b.co', 'secret123', ' Santa ')));
    emit({ ...USER, emailVerified: false, displayName: null });
    await act(async () => {
      rejectReg?.(new AuthClientError('too-many-requests'));
      await expect(pending).rejects.toBeInstanceOf(AuthClientError);
    });
    await waitFor(() => expect(result.current.status).toBe('authenticated'));
    expect(meClient.updateMyProfile).toHaveBeenCalledWith({ displayName: 'Santa' });
    expect(result.current.profile?.displayName).toBe('Santa');
  });

  it('ignores stale refreshVerificationStatus and prior-user updateProfile after signOut/user switch', async () => {
    const { authClient, emit } = createFakeAuth();
    let resolveReload: ((u: AuthSessionUser | null) => void) | undefined;
    vi.mocked(authClient.reloadCurrentUser).mockImplementationOnce(
      () => new Promise((r) => (resolveReload = r)),
    );
    let resolvePatch: ((p: UserProfile) => void) | undefined;
    const meClient: MeApiClient = {
      getMyProfile: vi
        .fn()
        .mockResolvedValueOnce(profileOf({ emailVerified: false }))
        .mockResolvedValueOnce(profileOf({ uid: 'u2', email: 'b@b.co', displayName: 'Bob' })),
      updateMyProfile: vi.fn(() => new Promise<UserProfile>((r) => (resolvePatch = r))),
      ...AVATAR_STUBS(),
    };
    const { result } = mountAuth(authClient, meClient);
    emit({ ...USER, emailVerified: false });
    await waitFor(() => expect(result.current.status).toBe('authenticated'));

    let refreshPromise: Promise<boolean> | undefined;
    act(() => void (refreshPromise = result.current.refreshVerificationStatus()));
    await act(async () => result.current.signOut());
    expect(result.current.status).toBe('unauthenticated');
    const refreshed = await act(async () => {
      resolveReload?.({ ...USER, emailVerified: true });
      return refreshPromise;
    });
    expect(refreshed).toBe(false);
    expect(result.current.status).toBe('unauthenticated');
    expect(result.current.profile).toBeNull();

    emit({ uid: 'u2', email: 'b@b.co', emailVerified: true, displayName: 'Bob' });
    await waitFor(() => expect(result.current.profile?.uid).toBe('u2'));
    let patchPromise: Promise<UserProfile> | undefined;
    act(() => void (patchPromise = result.current.updateProfile({ displayName: 'Old' })));
    await act(async () => {
      resolvePatch?.(profileOf({ uid: 'u1', displayName: 'Old' }));
      await patchPromise;
    });
    expect(result.current.profile?.uid).toBe('u2');
    expect(result.current.profile?.displayName).toBe('Bob');
  });
});

describe('AuthProvider verification, locale, error mapping & MeApiClient', () => {
  it('refreshes email verification and persists changeLocale via PATCH /api/v1/me', async () => {
    const { authClient, emit } = createFakeAuth();
    const meClient: MeApiClient = {
      getMyProfile: vi
        .fn()
        .mockResolvedValueOnce(profileOf({ emailVerified: false }))
        .mockResolvedValueOnce(profileOf({ emailVerified: true })),
      updateMyProfile: vi.fn(async () => profileOf({ emailVerified: true, locale: 'ru' })),
      ...AVATAR_STUBS(),
    };
    const { result, onLocaleSync } = mountAuth(authClient, meClient);
    emit({ ...USER, emailVerified: false });
    await waitFor(() => expect(result.current.status).toBe('authenticated'));
    expect(await act(async () => result.current.refreshVerificationStatus())).toBe(true);
    expect(result.current.profile?.emailVerified).toBe(true);
    await act(async () => result.current.changeLocale('ru'));
    expect(onLocaleSync).toHaveBeenCalledWith('ru');
    expect(meClient.updateMyProfile).toHaveBeenCalledWith({ locale: 'ru' });
  });

  it('maps all 12 Firebase Auth error codes and enforces MeApiClient contract', async () => {
    const firebaseCases: ReadonlyArray<[string, AuthErrorCode, string]> = [
      ['auth/invalid-credential', 'invalid-credentials', 'auth.errors.invalidCredentials'],
      ['auth/email-already-in-use', 'email-already-in-use', 'auth.errors.emailAlreadyInUse'],
      ['auth/weak-password', 'weak-password', 'auth.errors.weakPassword'],
      ['auth/too-many-requests', 'too-many-requests', 'auth.errors.tooManyRequests'],
      ['auth/popup-closed-by-user', 'popup-closed', 'auth.errors.popupClosed'],
      ['auth/popup-blocked', 'popup-blocked', 'auth.errors.popupBlocked'],
      [
        'auth/operation-not-supported-in-this-environment',
        'popup-blocked',
        'auth.errors.popupBlocked',
      ],
      [
        'auth/account-exists-with-different-credential',
        'account-exists-with-different-credential',
        'auth.errors.accountExistsWithDifferentCredential',
      ],
      ['auth/unauthorized-domain', 'unauthorized-domain', 'auth.errors.unauthorizedDomain'],
      ['auth/web-storage-unsupported', 'redirect-failed', 'auth.errors.redirectFailed'],
      ['auth/network-request-failed', 'network-error', 'auth.errors.networkError'],
      ['auth/unrecognized-code', 'unknown', 'auth.errors.unknown'],
    ];
    for (const [raw, code, key] of firebaseCases) {
      expect(mapFirebaseAuthErrorCode({ code: raw, message: 'raw' })).toBe(code);
      expect(resolveAuthErrorMessageKey(new AuthClientError(code))).toBe(key);
    }
    expect(resolveAuthErrorMessageKey(new AuthClientError('in-app-browser'))).toBe(
      'auth.errors.inAppBrowser',
    );
    expect(resolveAuthErrorMessageKey(new AuthClientError('redirect-failed'))).toBe(
      'auth.errors.redirectFailed',
    );
    expect(resolveAuthErrorMessageKey(new Error('raw'))).toBe('common.unexpectedError');

    const token = async () => 'jwt-1';
    const okFetch = vi.fn(async () => jsonRes(BASE));
    const okClient = createMeApiClient(token, okFetch, () => 'ru');
    await expect(okClient.getMyProfile()).resolves.toEqual(BASE);
    expect(okFetch).toHaveBeenCalledWith(ME_ENDPOINT_PATH, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: 'Bearer jwt-1',
        'Accept-Language': 'ru',
      },
      signal: expect.any(AbortSignal),
    });
    const err = { code: 'VALIDATION_ERROR', messageKey: 'errors.validationFailed' };
    const errApi = createMeApiClient(token, async () => jsonRes({ error: err }, 400));
    await expect(errApi.updateMyProfile({ displayName: 'Alice' })).rejects.toMatchObject({
      statusCode: 400,
      ...err,
    });
    const unauthFetch = vi.fn<typeof fetch>();
    const unauthApi = createMeApiClient(async () => null, unauthFetch);
    const unauth = {
      statusCode: 401,
      code: 'UNAUTHENTICATED',
      messageKey: 'errors.unauthenticated',
    };
    await expect(unauthApi.getMyProfile()).rejects.toMatchObject(unauth);
    expect(unauthFetch).not.toHaveBeenCalled();
  });
});

describe('AuthProvider avatar mutations', () => {
  it('updates profile on uploadAvatar/deleteAvatar and ignores stale cross-account avatar mutations', async () => {
    const uploadedUrl = '/api/v1/avatars/123e4567-e89b-42d3-a456-426614174000';
    const { authClient, emit } = createFakeAuth();
    let resolveStaleUpload: ((p: UserProfile) => void) | undefined;
    const meClient: MeApiClient = {
      getMyProfile: vi
        .fn()
        .mockResolvedValueOnce(profileOf())
        .mockResolvedValueOnce(profileOf({ uid: 'u2', email: 'b@b.co', displayName: 'Bob' })),
      updateMyProfile: vi.fn(async () => profileOf()),
      uploadMyAvatar: vi
        .fn<MeApiClient['uploadMyAvatar']>()
        .mockResolvedValueOnce(profileOf({ avatarUrl: uploadedUrl }))
        .mockImplementationOnce(() => new Promise((r) => (resolveStaleUpload = r))),
      deleteMyAvatar: vi.fn(async () => profileOf({ avatarUrl: null })),
    };
    const { result } = mountAuth(authClient, meClient);
    emit(USER);
    await waitFor(() => expect(result.current.status).toBe('authenticated'));

    const file = new File([new Uint8Array([1, 2, 3])], 'a.jpg', { type: 'image/jpeg' });
    await act(async () => {
      await result.current.uploadAvatar(file);
    });
    expect(result.current.profile?.avatarUrl).toBe(uploadedUrl);

    await act(async () => {
      await result.current.deleteAvatar();
    });
    expect(result.current.profile?.avatarUrl).toBeNull();

    let stalePromise: Promise<UserProfile> | undefined;
    act(() => void (stalePromise = result.current.uploadAvatar(file)));
    emit({ uid: 'u2', email: 'b@b.co', emailVerified: true, displayName: 'Bob' });
    await waitFor(() => expect(result.current.profile?.uid).toBe('u2'));
    await act(async () => {
      resolveStaleUpload?.(profileOf({ uid: 'u1', avatarUrl: uploadedUrl }));
      await stalePromise;
    });
    expect(result.current.profile?.uid).toBe('u2');
    expect(result.current.profile?.avatarUrl).toBeNull();
  });
});

describe('AuthProvider redirect result error surfacing', () => {
  it('surfaces consumeRedirectResult errors safely across onAuthStateChanged(null) and clears via clearAuthError', async () => {
    const { authClient, emit } = createFakeAuth();
    let rejectRedirect: ((error: unknown) => void) | undefined;
    const clientWithRedirect: AuthClient = {
      ...authClient,
      consumeRedirectResult: vi.fn(
        () => new Promise<AuthSessionUser | null>((_resolve, reject) => (rejectRedirect = reject)),
      ),
    };
    const meClient: MeApiClient = {
      getMyProfile: vi.fn(async () => profileOf()),
      updateMyProfile: vi.fn(async () => profileOf()),
      ...AVATAR_STUBS(),
    };
    const { result } = mountAuth(clientWithRedirect, meClient);
    await act(async () => {
      rejectRedirect?.(new AuthClientError('redirect-failed'));
    });
    await waitFor(() => expect(result.current.authErrorKey).toBe('auth.errors.redirectFailed'));

    emit(null);
    expect(result.current.status).toBe('unauthenticated');
    expect(result.current.authErrorKey).toBe('auth.errors.redirectFailed');

    act(() => result.current.clearAuthError());
    expect(result.current.authErrorKey).toBeNull();
  });

  it('clears authErrorKey when a signed-in user arrives and ignores late redirect errors after sign-in', async () => {
    const { authClient, emit } = createFakeAuth();
    const clientWithImmediateError: AuthClient = {
      ...authClient,
      consumeRedirectResult: vi.fn(async () => {
        throw new AuthClientError('account-exists-with-different-credential');
      }),
    };
    const meClient: MeApiClient = {
      getMyProfile: vi.fn(async () => profileOf()),
      updateMyProfile: vi.fn(async () => profileOf()),
      ...AVATAR_STUBS(),
    };
    const first = mountAuth(clientWithImmediateError, meClient);
    await waitFor(() =>
      expect(first.result.current.authErrorKey).toBe(
        'auth.errors.accountExistsWithDifferentCredential',
      ),
    );
    emit(USER);
    await waitFor(() => expect(first.result.current.status).toBe('authenticated'));
    expect(first.result.current.authErrorKey).toBeNull();
    first.unmount();

    const secondAuth = createFakeAuth();
    let rejectLate: ((error: unknown) => void) | undefined;
    const clientWithLateError: AuthClient = {
      ...secondAuth.authClient,
      consumeRedirectResult: vi.fn(
        () => new Promise<AuthSessionUser | null>((_resolve, reject) => (rejectLate = reject)),
      ),
    };
    const second = mountAuth(clientWithLateError, meClient);
    secondAuth.emit(USER);
    await waitFor(() => expect(second.result.current.status).toBe('authenticated'));
    await act(async () => {
      rejectLate?.(new AuthClientError('redirect-failed'));
    });
    expect(second.result.current.authErrorKey).toBeNull();
  });
});

describe('AuthProvider StrictMode redirect deduplication', () => {
  it('deduplicates single-shot consumeRedirectResult across React StrictMode double-mount and preserves authErrorKey', async () => {
    const { authClient, emit } = createFakeAuth();
    let pendingMarker = true;
    const consumeRedirectResult = vi.fn(async () => {
      const hadMarker = pendingMarker;
      pendingMarker = false;
      if (hadMarker) {
        throw new AuthClientError('redirect-failed');
      }
      return null;
    });
    const clientWithSingleShotRedirect: AuthClient = {
      ...authClient,
      consumeRedirectResult,
    };
    const meClient: MeApiClient = {
      getMyProfile: vi.fn(async () => profileOf()),
      updateMyProfile: vi.fn(async () => profileOf()),
      ...AVATAR_STUBS(),
    };
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <StrictMode>
        <AuthProvider authClient={clientWithSingleShotRedirect} meClient={meClient}>
          {children}
        </AuthProvider>
      </StrictMode>
    );
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.authErrorKey).toBe('auth.errors.redirectFailed'));
    expect(consumeRedirectResult).toHaveBeenCalledTimes(1);

    emit(null);
    expect(result.current.status).toBe('unauthenticated');
    expect(result.current.authErrorKey).toBe('auth.errors.redirectFailed');

    act(() => result.current.clearAuthError());
    expect(result.current.authErrorKey).toBeNull();
  });
});
