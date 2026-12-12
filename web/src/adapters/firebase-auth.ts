import { getApp, getApps, initializeApp, type FirebaseOptions } from 'firebase/app';
import * as fbAuth from 'firebase/auth';
import {
  POPUP_FALLBACK_REDIRECT_CODES,
  clearGoogleRedirectPending,
  consumeGoogleRedirectPending,
  extractFirebaseErrorCode,
  isEmbeddedWebView,
  markGoogleRedirectPending,
} from './google-oauth-environment';

const DEFAULT_EMULATOR_URL = 'http://127.0.0.1:9099';
const EMULATOR_OPTIONS: FirebaseOptions = {
  apiKey: 'demo-ssanta-local-key',
  authDomain: 'ssanta-local-dev.firebaseapp.com',
  projectId: 'ssanta-local-dev',
  appId: '1:000000000000:web:ssantalocaldev',
};
const CONNECTED_EMULATORS = new WeakSet<fbAuth.Auth>();
const IN_FLIGHT_REDIRECT_RESULTS = new WeakMap<fbAuth.Auth, Promise<AuthSessionUser | null>>();
const FIREBASE_ERROR_MAP: Readonly<Record<string, AuthErrorCode>> = {
  'auth/invalid-credential': 'invalid-credentials',
  'auth/wrong-password': 'invalid-credentials',
  'auth/user-not-found': 'invalid-credentials',
  'auth/invalid-email': 'invalid-credentials',
  'auth/email-already-in-use': 'email-already-in-use',
  'auth/weak-password': 'weak-password',
  'auth/too-many-requests': 'too-many-requests',
  'auth/popup-closed-by-user': 'popup-closed',
  'auth/cancelled-popup-request': 'popup-closed',
  'auth/popup-blocked': 'popup-blocked',
  'auth/operation-not-supported-in-this-environment': 'popup-blocked',
  'auth/account-exists-with-different-credential': 'account-exists-with-different-credential',
  'auth/web-storage-unsupported': 'redirect-failed',
  'auth/unauthorized-domain': 'unauthorized-domain',
  'auth/network-request-failed': 'network-error',
};

export type AuthErrorCode =
  | 'invalid-credentials'
  | 'email-already-in-use'
  | 'weak-password'
  | 'too-many-requests'
  | 'popup-closed'
  | 'popup-blocked'
  | 'in-app-browser'
  | 'account-exists-with-different-credential'
  | 'redirect-failed'
  | 'unauthorized-domain'
  | 'network-error'
  | 'unknown';
export type FirebaseAuthEnv = Readonly<Record<string, string | undefined>>;
declare global {
  interface ImportMeta {
    readonly env?: FirebaseAuthEnv;
  }
}
export class AuthClientError extends Error {
  constructor(readonly code: AuthErrorCode) {
    super(code);
    this.name = 'AuthClientError';
  }
}
export interface AuthSessionUser {
  readonly uid: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly displayName: string | null;
}
export interface AuthClient {
  onAuthStateChanged(listener: (user: AuthSessionUser | null) => void): () => void;
  signInWithGoogle(): Promise<AuthSessionUser | null>;
  consumeRedirectResult?(): Promise<AuthSessionUser | null>;
  signInWithEmail(email: string, password: string): Promise<AuthSessionUser>;
  registerWithEmail(email: string, password: string, displayName: string): Promise<AuthSessionUser>;
  sendVerificationEmail(): Promise<void>;
  sendPasswordReset(email: string): Promise<void>;
  reloadCurrentUser(): Promise<AuthSessionUser | null>;
  getIdToken(forceRefresh?: boolean): Promise<string | null>;
  signOut(): Promise<void>;
}

export function mapFirebaseAuthErrorCode(error: unknown): AuthErrorCode {
  if (error instanceof AuthClientError) return error.code;
  const code = extractFirebaseErrorCode(error);
  return code ? (FIREBASE_ERROR_MAP[code] ?? 'unknown') : 'unknown';
}

const toUser = (u: fbAuth.User, name?: string | null): AuthSessionUser => ({
  uid: u.uid,
  email: u.email,
  emailVerified: u.emailVerified,
  displayName: name !== undefined ? name : u.displayName,
});
const runAuthOp = async <T>(op: () => Promise<T>): Promise<T> => {
  try {
    return await op();
  } catch (error: unknown) {
    throw new AuthClientError(mapFirebaseAuthErrorCode(error));
  }
};

function createGoogleProvider(): fbAuth.GoogleAuthProvider {
  const provider = new fbAuth.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return provider;
}

async function signInWithGoogleFlow(auth: fbAuth.Auth): Promise<AuthSessionUser | null> {
  if (isEmbeddedWebView()) {
    throw new AuthClientError('in-app-browser');
  }
  const provider = createGoogleProvider();
  try {
    return toUser((await fbAuth.signInWithPopup(auth, provider)).user);
  } catch (error: unknown) {
    const code = extractFirebaseErrorCode(error);
    if (code && POPUP_FALLBACK_REDIRECT_CODES.has(code)) {
      markGoogleRedirectPending();
      try {
        await fbAuth.signInWithRedirect(auth, provider);
        return null;
      } catch (redirectError: unknown) {
        clearGoogleRedirectPending();
        throw new AuthClientError(mapFirebaseAuthErrorCode(redirectError));
      }
    }
    throw new AuthClientError(mapFirebaseAuthErrorCode(error));
  }
}

async function executeGoogleRedirectResult(auth: fbAuth.Auth): Promise<AuthSessionUser | null> {
  const hadPendingRedirect = consumeGoogleRedirectPending();
  let result: fbAuth.UserCredential | null;
  try {
    result = await fbAuth.getRedirectResult(auth);
  } catch (error: unknown) {
    throw new AuthClientError(mapFirebaseAuthErrorCode(error));
  }
  if (result?.user) {
    return toUser(result.user);
  }
  if (hadPendingRedirect && !auth.currentUser) {
    throw new AuthClientError('redirect-failed');
  }
  return null;
}

function consumeGoogleRedirectResult(auth: fbAuth.Auth): Promise<AuthSessionUser | null> {
  const inFlight = IN_FLIGHT_REDIRECT_RESULTS.get(auth);
  if (inFlight) {
    return inFlight;
  }
  const pending = executeGoogleRedirectResult(auth).finally(() => {
    if (IN_FLIGHT_REDIRECT_RESULTS.get(auth) === pending) {
      IN_FLIGHT_REDIRECT_RESULTS.delete(auth);
    }
  });
  IN_FLIGHT_REDIRECT_RESULTS.set(auth, pending);
  return pending;
}

export function createFirebaseAuthClient(env: FirebaseAuthEnv = import.meta.env ?? {}): AuthClient {
  const useEmu = env['VITE_USE_FIREBASE_EMULATORS'] === 'true';
  const fb = useEmu ? EMULATOR_OPTIONS : {};
  const app = getApps().length
    ? getApp()
    : initializeApp({
        apiKey: env['VITE_FIREBASE_API_KEY'] || fb.apiKey || '',
        authDomain: env['VITE_FIREBASE_AUTH_DOMAIN'] || fb.authDomain || '',
        projectId: env['VITE_FIREBASE_PROJECT_ID'] || fb.projectId || '',
        appId: env['VITE_FIREBASE_APP_ID'] || fb.appId || '',
      });
  const auth = fbAuth.getAuth(app);
  const cfg = auth as fbAuth.Auth & { readonly emulatorConfig?: unknown };
  if (useEmu && !CONNECTED_EMULATORS.has(auth) && !cfg.emulatorConfig) {
    const url = env['VITE_FIREBASE_AUTH_EMULATOR_URL'] || DEFAULT_EMULATOR_URL;
    fbAuth.connectAuthEmulator(auth, url, { disableWarnings: true });
    CONNECTED_EMULATORS.add(auth);
  }
  return {
    onAuthStateChanged: (cb) => fbAuth.onAuthStateChanged(auth, (u) => cb(u ? toUser(u) : null)),
    signInWithGoogle: () => signInWithGoogleFlow(auth),
    consumeRedirectResult: () => consumeGoogleRedirectResult(auth),
    signInWithEmail: (email, password) =>
      runAuthOp(async () =>
        toUser((await fbAuth.signInWithEmailAndPassword(auth, email, password)).user),
      ),
    registerWithEmail: (email, password, displayName) =>
      runAuthOp(async () => {
        const trimmed = displayName.trim();
        const { user } = await fbAuth.createUserWithEmailAndPassword(auth, email, password);
        if (trimmed) await fbAuth.updateProfile(user, { displayName: trimmed });
        await user.getIdToken(true);
        await fbAuth.sendEmailVerification(user);
        return toUser(user, trimmed || user.displayName);
      }),
    sendVerificationEmail: () =>
      runAuthOp(async () => {
        if (!auth.currentUser) throw new AuthClientError('unknown');
        await fbAuth.sendEmailVerification(auth.currentUser);
      }),
    sendPasswordReset: (email) => runAuthOp(() => fbAuth.sendPasswordResetEmail(auth, email)),
    reloadCurrentUser: () =>
      runAuthOp(async () => {
        const current = auth.currentUser;
        if (!current) return null;
        await fbAuth.reload(current);
        await current.getIdToken(true);
        return toUser(current);
      }),
    getIdToken: (forceRefresh = false) => {
      const current = auth.currentUser;
      return current ? runAuthOp(() => current.getIdToken(forceRefresh)) : Promise.resolve(null);
    },
    signOut: () => runAuthOp(() => fbAuth.signOut(auth)),
  };
}
