import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AuthClientError,
  createFirebaseAuthClient,
  mapFirebaseAuthErrorCode,
  type AuthClient,
} from '../src/adapters/firebase-auth';
import {
  GOOGLE_REDIRECT_PENDING_KEY,
  GOOGLE_REDIRECT_PENDING_TTL_MS,
  clearGoogleRedirectPending,
  consumeGoogleRedirectPending,
  isEmbeddedWebView,
  markGoogleRedirectPending,
} from '../src/adapters/google-oauth-environment';

const mocks = vi.hoisted(() => {
  const auth = { currentUser: null as unknown };
  const setCustomParameters = vi.fn();
  class MockGoogleAuthProvider {
    setCustomParameters = setCustomParameters;
  }
  return {
    auth,
    setCustomParameters,
    MockGoogleAuthProvider,
    signInWithPopup: vi.fn(),
    signInWithRedirect: vi.fn(),
    getRedirectResult: vi.fn(),
  };
});

vi.mock('firebase/app', () => ({
  getApps: vi.fn(() => [{}]),
  getApp: vi.fn(() => ({})),
  initializeApp: vi.fn(() => ({})),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => mocks.auth),
  connectAuthEmulator: vi.fn(),
  onAuthStateChanged: vi.fn(() => () => undefined),
  GoogleAuthProvider: mocks.MockGoogleAuthProvider,
  signInWithPopup: mocks.signInWithPopup,
  signInWithRedirect: mocks.signInWithRedirect,
  getRedirectResult: mocks.getRedirectResult,
  signInWithEmailAndPassword: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  updateProfile: vi.fn(),
  sendEmailVerification: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  reload: vi.fn(),
  signOut: vi.fn(),
}));

const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SAMPLE_FB_USER = {
  uid: 'google-u1',
  email: 'alice@example.com',
  emailVerified: true,
  displayName: 'Alice',
};

function stubUserAgent(ua: string): void {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(ua);
}

describe('isEmbeddedWebView user-agent detection', () => {
  it('detects common in-app WebViews including Telegram, WhatsApp, Instagram, Facebook, LINE, TikTok, WeChat, Twitter, LinkedIn, Snapchat, Android wv, and iOS WKWebView', () => {
    const webViews = [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Telegram/10.14',
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) WhatsApp/2.24.10.74',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21F79 Instagram 330.0.0.23.92',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21F79 [FBAN/FBIOS;FBAV/462.0.0.48.108]',
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 Line/14.5.0',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21F79 musical_ly_2022905050 Safari/604.1',
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 BytedanceWebview/d8a21c6',
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 MicroMessenger/8.0.50',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21F79 Twitter for iPhone Safari/604.1',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21F79 LinkedInApp/9.29.0 Safari/604.1',
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 Snapchat/13.2.0',
      'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UQ1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
    ];
    for (const ua of webViews) {
      expect(isEmbeddedWebView(ua)).toBe(true);
    }
  });

  it('returns false for empty strings and standard desktop or mobile browsers', () => {
    const standardBrowsers = [
      '',
      DESKTOP_CHROME_UA,
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/131.0.2903.70 Mobile/15E148 Safari/605.1.15',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
      'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Brave/131',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) OPiOS/16.0.0 Mobile/15E148',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 DuckDuckGo/7',
    ];
    for (const ua of standardBrowsers) {
      expect(isEmbeddedWebView(ua)).toBe(false);
    }
  });
});

describe('Google redirect pending TTL storage helpers', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('handles missing, fresh, expired, and cleared markers cleanly', () => {
    const startMs = 1_700_000_000_000;
    expect(consumeGoogleRedirectPending(startMs)).toBe(false);

    markGoogleRedirectPending(startMs);
    expect(window.sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY)).toBe(String(startMs));
    expect(consumeGoogleRedirectPending(startMs + GOOGLE_REDIRECT_PENDING_TTL_MS)).toBe(true);
    expect(window.sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY)).toBeNull();
    expect(consumeGoogleRedirectPending(startMs + 1)).toBe(false);

    markGoogleRedirectPending(startMs);
    expect(consumeGoogleRedirectPending(startMs + GOOGLE_REDIRECT_PENDING_TTL_MS + 1)).toBe(false);
    expect(window.sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY)).toBeNull();

    markGoogleRedirectPending(startMs);
    clearGoogleRedirectPending();
    expect(window.sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY)).toBeNull();
    expect(consumeGoogleRedirectPending(startMs + 1000)).toBe(false);
  });
});

describe('createFirebaseAuthClient Google popup & redirect fallback', () => {
  let client: AuthClient;

  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    mocks.auth.currentUser = null;
    stubUserAgent(DESKTOP_CHROME_UA);
    client = createFirebaseAuthClient({});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sets prompt=select_account on GoogleAuthProvider and resolves popup happy path', async () => {
    mocks.signInWithPopup.mockResolvedValueOnce({ user: SAMPLE_FB_USER });
    const user = await client.signInWithGoogle();
    expect(mocks.setCustomParameters).toHaveBeenCalledWith({ prompt: 'select_account' });
    expect(mocks.signInWithPopup).toHaveBeenCalledTimes(1);
    expect(mocks.signInWithRedirect).not.toHaveBeenCalled();
    expect(user).toEqual(SAMPLE_FB_USER);
  });

  it('fails fast with in-app-browser inside embedded WebViews without calling signInWithPopup', async () => {
    stubUserAgent(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Telegram/10.14',
    );
    await expect(client.signInWithGoogle()).rejects.toMatchObject({
      name: 'AuthClientError',
      code: 'in-app-browser',
    });
    expect(mocks.signInWithPopup).not.toHaveBeenCalled();
    expect(mocks.signInWithRedirect).not.toHaveBeenCalled();
  });

  it.each(['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'])(
    'falls back to signInWithRedirect and marks pending redirect on %s',
    async (firebaseCode) => {
      mocks.signInWithPopup.mockRejectedValueOnce({ code: firebaseCode });
      mocks.signInWithRedirect.mockResolvedValueOnce(undefined);
      const result = await client.signInWithGoogle();
      expect(result).toBeNull();
      expect(mocks.signInWithRedirect).toHaveBeenCalledTimes(1);
      expect(window.sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY)).not.toBeNull();
    },
  );

  it('clears pending marker and throws mapped AuthClientError when signInWithRedirect fails', async () => {
    mocks.signInWithPopup.mockRejectedValueOnce({ code: 'auth/popup-blocked' });
    mocks.signInWithRedirect.mockRejectedValueOnce({ code: 'auth/unauthorized-domain' });
    await expect(client.signInWithGoogle()).rejects.toMatchObject({
      name: 'AuthClientError',
      code: 'unauthorized-domain',
    });
    expect(window.sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY)).toBeNull();
  });

  it.each([
    ['auth/popup-closed-by-user', 'popup-closed'],
    ['auth/account-exists-with-different-credential', 'account-exists-with-different-credential'],
    ['auth/unauthorized-domain', 'unauthorized-domain'],
  ] as const)(
    'does not fall back to redirect on %s and throws %s',
    async (firebaseCode, expectedCode) => {
      mocks.signInWithPopup.mockRejectedValueOnce({ code: firebaseCode });
      await expect(client.signInWithGoogle()).rejects.toMatchObject({
        name: 'AuthClientError',
        code: expectedCode,
      });
      expect(mocks.signInWithRedirect).not.toHaveBeenCalled();
      expect(window.sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY)).toBeNull();
    },
  );
});

describe('createFirebaseAuthClient consumeRedirectResult', () => {
  let client: AuthClient;

  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    mocks.auth.currentUser = null;
    stubUserAgent(DESKTOP_CHROME_UA);
    client = createFirebaseAuthClient({});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns the signed-in user on redirect success and null when no redirect was pending', async () => {
    mocks.getRedirectResult.mockResolvedValueOnce({ user: SAMPLE_FB_USER });
    await expect(client.consumeRedirectResult?.()).resolves.toEqual(SAMPLE_FB_USER);

    mocks.getRedirectResult.mockResolvedValueOnce(null);
    await expect(client.consumeRedirectResult?.()).resolves.toBeNull();
  });

  it('throws redirect-failed when pending redirect returns null without an active currentUser', async () => {
    markGoogleRedirectPending();
    mocks.getRedirectResult.mockResolvedValueOnce(null);
    await expect(client.consumeRedirectResult?.()).rejects.toMatchObject({
      name: 'AuthClientError',
      code: 'redirect-failed',
    });
    expect(window.sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY)).toBeNull();
  });

  it('returns null if pending redirect returns null but currentUser is already signed in or marker expired', async () => {
    markGoogleRedirectPending();
    mocks.auth.currentUser = SAMPLE_FB_USER;
    mocks.getRedirectResult.mockResolvedValueOnce(null);
    await expect(client.consumeRedirectResult?.()).resolves.toBeNull();

    mocks.auth.currentUser = null;
    markGoogleRedirectPending(Date.now() - GOOGLE_REDIRECT_PENDING_TTL_MS - 1000);
    mocks.getRedirectResult.mockResolvedValueOnce(null);
    await expect(client.consumeRedirectResult?.()).resolves.toBeNull();
  });

  it('maps getRedirectResult rejection to AuthClientError including auth/web-storage-unsupported', async () => {
    expect(mapFirebaseAuthErrorCode({ code: 'auth/web-storage-unsupported' })).toBe(
      'redirect-failed',
    );
    mocks.getRedirectResult.mockRejectedValueOnce({
      code: 'auth/account-exists-with-different-credential',
    });
    const promise = client.consumeRedirectResult?.();
    await expect(promise).rejects.toBeInstanceOf(AuthClientError);
    await expect(promise).rejects.toMatchObject({
      code: 'account-exists-with-different-credential',
    });

    mocks.getRedirectResult.mockRejectedValueOnce({
      code: 'auth/web-storage-unsupported',
    });
    await expect(client.consumeRedirectResult?.()).rejects.toMatchObject({
      name: 'AuthClientError',
      code: 'redirect-failed',
    });
  });

  it('coalesces concurrent consumeRedirectResult calls into a single getRedirectResult invocation', async () => {
    let resolveRedirect: ((value: { user: typeof SAMPLE_FB_USER } | null) => void) | undefined;
    mocks.getRedirectResult.mockImplementationOnce(
      () => new Promise((resolve) => (resolveRedirect = resolve)),
    );
    const first = client.consumeRedirectResult?.();
    const second = client.consumeRedirectResult?.();
    expect(first).toBe(second);
    expect(mocks.getRedirectResult).toHaveBeenCalledTimes(1);
    resolveRedirect?.({ user: SAMPLE_FB_USER });
    await expect(first).resolves.toEqual(SAMPLE_FB_USER);
    await expect(second).resolves.toEqual(SAMPLE_FB_USER);

    markGoogleRedirectPending();
    let resolveFailedRedirect: ((value: null) => void) | undefined;
    mocks.getRedirectResult.mockImplementationOnce(
      () => new Promise((resolve) => (resolveFailedRedirect = resolve)),
    );
    const errFirst = client.consumeRedirectResult?.();
    const errSecond = client.consumeRedirectResult?.();
    expect(errFirst).toBe(errSecond);
    expect(mocks.getRedirectResult).toHaveBeenCalledTimes(2);
    resolveFailedRedirect?.(null);
    await expect(errFirst).rejects.toMatchObject({
      name: 'AuthClientError',
      code: 'redirect-failed',
    });
    await expect(errSecond).rejects.toMatchObject({
      name: 'AuthClientError',
      code: 'redirect-failed',
    });
  });
});
