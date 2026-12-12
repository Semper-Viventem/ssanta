import type { I18nMessageKey } from '@ssanta/shared';
import { ApiClientError } from '../adapters/api-client';
import { AuthClientError, type AuthErrorCode } from '../adapters/firebase-auth';

const AUTH_ERROR_KEY_MAP: Readonly<Record<AuthErrorCode, I18nMessageKey>> = {
  'invalid-credentials': 'auth.errors.invalidCredentials',
  'email-already-in-use': 'auth.errors.emailAlreadyInUse',
  'weak-password': 'auth.errors.weakPassword',
  'too-many-requests': 'auth.errors.tooManyRequests',
  'popup-closed': 'auth.errors.popupClosed',
  'popup-blocked': 'auth.errors.popupBlocked',
  'in-app-browser': 'auth.errors.inAppBrowser',
  'account-exists-with-different-credential': 'auth.errors.accountExistsWithDifferentCredential',
  'redirect-failed': 'auth.errors.redirectFailed',
  'unauthorized-domain': 'auth.errors.unauthorizedDomain',
  'network-error': 'auth.errors.networkError',
  unknown: 'auth.errors.unknown',
};

export const mapAuthErrorCodeToMessageKey = (code: AuthErrorCode): I18nMessageKey =>
  AUTH_ERROR_KEY_MAP[code];

export function resolveAuthErrorMessageKey(
  error: unknown,
  fallback: I18nMessageKey = 'common.unexpectedError',
): I18nMessageKey {
  if (error instanceof AuthClientError) return AUTH_ERROR_KEY_MAP[error.code];
  if (error instanceof ApiClientError) return error.messageKey;
  return fallback;
}
