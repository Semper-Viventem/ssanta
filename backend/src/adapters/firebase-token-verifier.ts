import { z } from 'zod';
import { AppError, unauthenticatedError } from '../application/app-error.js';
import type { TokenVerifier, VerifiedAuthUser } from '../ports/token-verifier.js';

export const TOKEN_REJECTION_ERROR_CODES: ReadonlySet<string> = new Set([
  'auth/id-token-expired',
  'auth/id-token-revoked',
  'auth/argument-error',
  'auth/invalid-id-token',
  'auth/user-disabled',
  'auth/user-not-found',
]);

const NonEmptyUidSchema = z.string().trim().min(1);
const NormalizedEmailSchema = z.string().trim().toLowerCase().email();

export interface FirebaseDecodedTokenClaims {
  readonly uid?: unknown;
  readonly email?: unknown;
  readonly email_verified?: unknown;
  readonly name?: unknown;
  readonly picture?: unknown;
}

export interface FirebaseAuthClient {
  verifyIdToken(idToken: string, checkRevoked?: boolean): Promise<FirebaseDecodedTokenClaims>;
}

function readOptionalTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readFirebaseErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

function extractVerifiedAuthUser(decoded: FirebaseDecodedTokenClaims): VerifiedAuthUser {
  const uidResult = NonEmptyUidSchema.safeParse(decoded.uid);
  const emailResult = NormalizedEmailSchema.safeParse(decoded.email);
  if (!uidResult.success || !emailResult.success) throw unauthenticatedError();
  return {
    uid: uidResult.data,
    email: emailResult.data,
    emailVerified: decoded.email_verified === true,
    displayName: readOptionalTrimmedString(decoded.name),
    avatarUrl: readOptionalTrimmedString(decoded.picture),
  };
}

export class FirebaseTokenVerifier implements TokenVerifier {
  public constructor(private readonly authClient: FirebaseAuthClient) {}

  public async verifyIdToken(token: string): Promise<VerifiedAuthUser> {
    if (token.trim().length === 0) throw unauthenticatedError();
    try {
      const decoded = await this.authClient.verifyIdToken(token, false);
      return extractVerifiedAuthUser(decoded);
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      const errorCode = readFirebaseErrorCode(error);
      if (errorCode !== null && TOKEN_REJECTION_ERROR_CODES.has(errorCode)) {
        throw unauthenticatedError();
      }
      throw new Error('Firebase Auth verification unavailable');
    }
  }
}
