import { describe, expect, it, vi } from 'vitest';
import {
  FirebaseTokenVerifier,
  TOKEN_REJECTION_ERROR_CODES,
  type FirebaseAuthClient,
  type FirebaseDecodedTokenClaims,
} from '../src/adapters/firebase-token-verifier.js';
import { AppError } from '../src/application/app-error.js';

const EXPECTED_TOKEN_REJECTION_CODES = [
  'auth/id-token-expired',
  'auth/id-token-revoked',
  'auth/argument-error',
  'auth/invalid-id-token',
  'auth/user-disabled',
  'auth/user-not-found',
] as const;

const UNAUTHENTICATED_MATCH = {
  statusCode: 401,
  code: 'UNAUTHENTICATED',
  messageKey: 'errors.unauthenticated',
};

function createAuthClientMock(
  impl: (token: string, checkRevoked?: boolean) => Promise<FirebaseDecodedTokenClaims>,
): { client: FirebaseAuthClient; verifyIdToken: ReturnType<typeof vi.fn> } {
  const verifyIdToken = vi.fn(impl);
  return { client: { verifyIdToken }, verifyIdToken };
}

describe('FirebaseTokenVerifier claim normalization', () => {
  it('returns normalized verified claims and calls verifyIdToken with checkRevoked=false', async () => {
    const { client, verifyIdToken } = createAuthClientMock(async () => ({
      uid: '  uid-123  ',
      email: '  Alice.Santa@Example.COM ',
      email_verified: true,
      name: '  Alice Claus  ',
      picture: '  https://cdn.example.com/alice.png  ',
    }));

    const user = await new FirebaseTokenVerifier(client).verifyIdToken('valid-token-value');

    expect(verifyIdToken).toHaveBeenCalledWith('valid-token-value', false);
    expect(user).toEqual({
      uid: 'uid-123',
      email: 'alice.santa@example.com',
      emailVerified: true,
      displayName: 'Alice Claus',
      avatarUrl: 'https://cdn.example.com/alice.png',
    });
  });

  it('normalizes blank or absent optional claims and unverified status', async () => {
    const { client } = createAuthClientMock(async () => ({
      uid: 'uid-456',
      email: 'bob@example.com',
      email_verified: false,
      name: '   ',
      picture: 42,
    }));

    await expect(
      new FirebaseTokenVerifier(client).verifyIdToken('unverified-token'),
    ).resolves.toEqual({
      uid: 'uid-456',
      email: 'bob@example.com',
      emailVerified: false,
      displayName: null,
      avatarUrl: null,
    });
  });
});

describe('FirebaseTokenVerifier error classification', () => {
  it.each<{ label: string; claims: FirebaseDecodedTokenClaims }>([
    { label: 'missing uid', claims: { email: 'alice@example.com' } },
    { label: 'blank uid', claims: { uid: '   ', email: 'alice@example.com' } },
    { label: 'non-string uid', claims: { uid: 123, email: 'alice@example.com' } },
    { label: 'missing email', claims: { uid: 'uid-1' } },
    { label: 'blank email', claims: { uid: 'uid-1', email: '   ' } },
    { label: 'malformed email', claims: { uid: 'uid-1', email: 'not-an-email' } },
  ])('throws 401 UNAUTHENTICATED for $label', async ({ claims }) => {
    const { client } = createAuthClientMock(async () => claims);
    await expect(
      new FirebaseTokenVerifier(client).verifyIdToken('bad-token'),
    ).rejects.toMatchObject(UNAUTHENTICATED_MATCH);
  });

  it('rejects blank bearer tokens without calling Firebase', async () => {
    const { client, verifyIdToken } = createAuthClientMock(async () => ({}));
    await expect(new FirebaseTokenVerifier(client).verifyIdToken('   ')).rejects.toMatchObject(
      UNAUTHENTICATED_MATCH,
    );
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it('declares exactly the 6 expected Firebase token rejection error codes', () => {
    expect(TOKEN_REJECTION_ERROR_CODES.size).toBe(6);
    for (const code of EXPECTED_TOKEN_REJECTION_CODES) {
      expect(TOKEN_REJECTION_ERROR_CODES.has(code)).toBe(true);
    }
  });

  it.each(EXPECTED_TOKEN_REJECTION_CODES)(
    'maps explicit Firebase rejection code %s to 401 UNAUTHENTICATED',
    async (code) => {
      const { client } = createAuthClientMock(async () => {
        throw Object.assign(new Error('raw firebase rejection'), { code });
      });
      await expect(new FirebaseTokenVerifier(client).verifyIdToken('tok')).rejects.toMatchObject(
        UNAUTHENTICATED_MATCH,
      );
    },
  );

  it.each([
    Object.assign(new Error('network down for secret-jwt-123'), { code: 'app/network-error' }),
    Object.assign(new Error('bad adc for secret-jwt-123'), { code: 'app/invalid-credential' }),
    Object.assign(new Error('internal error secret-jwt-123'), { code: 'auth/internal-error' }),
    new Error('unexpected failure containing secret-jwt-123'),
  ])('propagates infra errors as sanitized non-AppError without token text', async (err) => {
    const { client } = createAuthClientMock(async () => {
      throw err;
    });
    const caught = await new FirebaseTokenVerifier(client)
      .verifyIdToken('secret-jwt-123')
      .catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(AppError);
    expect((caught as Error).message).not.toContain('secret-jwt-123');
  });
});
