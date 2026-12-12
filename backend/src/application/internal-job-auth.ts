import { createHash, timingSafeEqual } from 'node:crypto';
import type { InternalJobOidcVerifier } from '../ports/internal-job-oidc-verifier.js';
import { internalJobAuthNotConfiguredError, unauthenticatedError } from './app-error.js';

const SECRET_HASH_ALGORITHM = 'sha256';
const BEARER_TOKEN_PATTERN = /^Bearer\s+(\S+)$/i;

export interface InternalJobAuthConfig {
  readonly internalJobSecret?: string;
  readonly internalJobOidcAudience?: string;
  readonly internalJobOidcServiceAccountEmail?: string;
  readonly oidcVerifier?: InternalJobOidcVerifier;
}

export interface InternalJobAuthHeaders {
  readonly secretHeader?: string;
  readonly authorizationHeader?: string;
}

function sha256Digest(value: string): Buffer {
  return createHash(SECRET_HASH_ALGORITHM).update(value, 'utf8').digest();
}

export function verifyInternalJobSecret(expected: string, received: string): boolean {
  return timingSafeEqual(sha256Digest(expected), sha256Digest(received));
}

export async function authorizeInternalJobRequest(
  config: InternalJobAuthConfig,
  headers: InternalJobAuthHeaders,
): Promise<void> {
  const hasSecretAuth = config.internalJobSecret !== undefined;
  const hasOidcAuth =
    config.internalJobOidcAudience !== undefined && config.oidcVerifier !== undefined;
  if (!hasSecretAuth && !hasOidcAuth) {
    throw internalJobAuthNotConfiguredError();
  }

  if (
    config.internalJobSecret !== undefined &&
    headers.secretHeader !== undefined &&
    verifyInternalJobSecret(config.internalJobSecret, headers.secretHeader)
  ) {
    return;
  }

  if (
    config.internalJobOidcAudience !== undefined &&
    config.oidcVerifier !== undefined &&
    headers.authorizationHeader !== undefined
  ) {
    const token = BEARER_TOKEN_PATTERN.exec(headers.authorizationHeader.trim())?.[1];
    if (token !== undefined) {
      const valid = await config.oidcVerifier.verifyIdToken(
        token,
        config.internalJobOidcAudience,
        config.internalJobOidcServiceAccountEmail,
      );
      if (valid) {
        return;
      }
    }
  }

  throw unauthenticatedError();
}
