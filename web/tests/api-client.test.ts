import {
  AvatarMutationResponseSchema,
  ME_AVATAR_ENDPOINT_PATH,
  type ApiErrorCode,
  type I18nMessageKey,
  type UserProfile,
} from '@ssanta/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AVATAR_UPLOAD_TIMEOUT_MS,
  ApiClientError,
  createMeApiClient,
} from '../src/adapters/api-client';
import { authenticatedBinaryRequest } from '../src/adapters/http-client';

const UPLOADED_AVATAR_URL = '/api/v1/avatars/123e4567-e89b-42d3-a456-426614174000';
const PROFILE_WITH_AVATAR: UserProfile = {
  uid: 'u1',
  email: 'alice@example.com',
  emailVerified: true,
  displayName: 'Alice Wonderland',
  avatarUrl: UPLOADED_AVATAR_URL,
  locale: 'en',
  notificationPrefs: { wishlistUpdates: true, anonymousQa: true },
  createdAt: '2026-12-10T18:00:00.000Z',
  updatedAt: '2026-12-11T10:00:00.000Z',
};
const PROFILE_WITHOUT_AVATAR: UserProfile = {
  ...PROFILE_WITH_AVATAR,
  avatarUrl: null,
};

const jsonResponse = (body: unknown, status = 200, headers?: HeadersInit) =>
  new Response(JSON.stringify(body), headers ? { status, headers } : { status });

afterEach(() => {
  vi.useRealTimers();
});

describe('authenticatedBinaryRequest & MeApiClient avatar endpoints', () => {
  it('sends raw File bytes with Content-Type and Bearer token (no JSON.stringify) for uploadMyAvatar', async () => {
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'santa.jpg', {
      type: 'image/jpeg',
    });
    const fetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse({ profile: PROFILE_WITH_AVATAR }, 200),
    );
    const client = createMeApiClient(
      async () => 'jwt-token',
      fetcher,
      () => 'ru',
    );

    const updated = await client.uploadMyAvatar(file);
    expect(updated).toEqual(PROFILE_WITH_AVATAR);
    expect(fetcher).toHaveBeenCalledTimes(1);

    const [path, init] = fetcher.mock.calls[0]!;
    expect(path).toBe(ME_AVATAR_ENDPOINT_PATH);
    expect(init?.method).toBe('PUT');
    expect(init?.body).toBe(file);
    expect(typeof init?.body).not.toBe('string');
    expect(init?.headers).toEqual({
      Accept: 'application/json',
      Authorization: 'Bearer jwt-token',
      'Accept-Language': 'ru',
      'Content-Type': 'image/jpeg',
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('calls DELETE /api/v1/me/avatar and validates AvatarMutationResponseSchema for deleteMyAvatar', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse({ profile: PROFILE_WITHOUT_AVATAR }, 200),
    );
    const client = createMeApiClient(
      async () => 'jwt-token',
      fetcher,
      () => 'en',
    );

    const cleared = await client.deleteMyAvatar();
    expect(cleared).toEqual(PROFILE_WITHOUT_AVATAR);
    expect(fetcher).toHaveBeenCalledWith(ME_AVATAR_ENDPOINT_PATH, {
      method: 'DELETE',
      headers: {
        Accept: 'application/json',
        Authorization: 'Bearer jwt-token',
        'Accept-Language': 'en',
      },
      signal: expect.any(AbortSignal),
    });
  });
});

describe('authenticatedBinaryRequest error handling & timeout', () => {
  it('maps 400, 401, 413, 415, 429 (with Retry-After), and 503 error envelopes into ApiClientError', async () => {
    const errorCases: ReadonlyArray<{
      readonly status: number;
      readonly code: ApiErrorCode;
      readonly messageKey: I18nMessageKey;
      readonly retryAfter?: string;
      readonly expectedRetryAfter?: number;
    }> = [
      { status: 400, code: 'VALIDATION_ERROR', messageKey: 'errors.avatarInvalidImage' },
      { status: 401, code: 'UNAUTHENTICATED', messageKey: 'errors.unauthenticated' },
      { status: 413, code: 'PAYLOAD_TOO_LARGE', messageKey: 'errors.avatarTooLarge' },
      { status: 415, code: 'UNSUPPORTED_MEDIA_TYPE', messageKey: 'errors.avatarUnsupportedType' },
      {
        status: 429,
        code: 'RATE_LIMITED',
        messageKey: 'errors.rateLimited',
        retryAfter: '45',
        expectedRetryAfter: 45,
      },
      { status: 503, code: 'INTERNAL_ERROR', messageKey: 'errors.avatarStorageNotConfigured' },
    ];
    const file = new File([new Uint8Array([1, 2, 3])], 'pic.png', { type: 'image/png' });

    for (const c of errorCases) {
      const headers = c.retryAfter ? { 'Retry-After': c.retryAfter } : undefined;
      const fetcher = vi.fn<typeof fetch>(async () =>
        jsonResponse({ error: { code: c.code, messageKey: c.messageKey } }, c.status, headers),
      );
      const client = createMeApiClient(async () => 'jwt-token', fetcher);
      await expect(client.uploadMyAvatar(file)).rejects.toMatchObject({
        name: 'ApiClientError',
        statusCode: c.status,
        code: c.code,
        messageKey: c.messageKey,
        ...(c.expectedRetryAfter !== undefined ? { retryAfterSeconds: c.expectedRetryAfter } : {}),
      });
    }
  });

  it('rejects malformed response payloads, missing auth tokens, and honors AVATAR_UPLOAD_TIMEOUT_MS', async () => {
    const file = new File([new Uint8Array([1, 2])], 'pic.webp', { type: 'image/webp' });
    const unauthFetch = vi.fn<typeof fetch>();
    const unauthClient = createMeApiClient(async () => null, unauthFetch);
    await expect(unauthClient.uploadMyAvatar(file)).rejects.toMatchObject({
      statusCode: 401,
      code: 'UNAUTHENTICATED',
      messageKey: 'errors.unauthenticated',
    });
    expect(unauthFetch).not.toHaveBeenCalled();

    const invalidPayloadClient = createMeApiClient(
      async () => 'jwt-token',
      async () => jsonResponse({ unexpected: true }, 200),
    );
    await expect(invalidPayloadClient.uploadMyAvatar(file)).rejects.toBeInstanceOf(ApiClientError);

    vi.useFakeTimers();
    let capturedSignal: AbortSignal | undefined;
    const hangingFetch = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          capturedSignal = init?.signal ?? undefined;
          capturedSignal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        }),
    );

    const pending = authenticatedBinaryRequest(
      { getIdToken: async () => 'jwt-token', fetcher: hangingFetch },
      {
        method: 'PUT',
        path: ME_AVATAR_ENDPOINT_PATH,
        body: file,
        schema: AvatarMutationResponseSchema,
      },
    );
    const rejectionAssertion = expect(pending).rejects.toThrow('Aborted');
    await vi.advanceTimersByTimeAsync(AVATAR_UPLOAD_TIMEOUT_MS - 1);
    expect(capturedSignal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(capturedSignal?.aborted).toBe(true);
    await rejectionAssertion;
  });
});
